'use strict';

const path = require('node:path');
const {
  MODEL_PRICING,
  estimateCostUsd,
  estimateTokens,
  formatCompactNumber,
  formatUsd,
  resolveModel,
} = require('./core/pricing');
const { packRepoContext, scanRepo } = require('./core/scanner');
const { checkRepoGuard, findSecretMatchesInText, formatCheckAsSarif } = require('./core/secrets');
const {
  DEFAULT_CHECKOUT_URL,
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
} = require('./core/license');
const {
  buildMcpConfigSnippet,
  formatSecretAuditMarkdown,
  formatWorkspaceScanMarkdown,
} = require('./core/reports');

function getConfig(vscode) {
  const cfg = vscode.workspace.getConfiguration('tokenguard');
  return {
    model: cfg.get('model', 'claude-sonnet-5.5'),
    tokenBudget: Number(cfg.get('tokenBudget', 32000)) || 32000,
    maxFileTokensWarning: Number(cfg.get('maxFileTokensWarning', 25000)) || 25000,
    packFormat: cfg.get('packFormat', 'xml') === 'md' ? 'md' : 'xml',
    scanSecretsOnEdit: cfg.get('scanSecretsOnEdit', true) !== false,
    enableStatusBar: cfg.get('enableStatusBar', true) !== false,
  };
}

function getWorkspaceRoot(vscode) {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return null;
  const activeUri = vscode.window.activeTextEditor?.document?.uri;
  if (activeUri && typeof vscode.workspace.getWorkspaceFolder === 'function') {
    const match = vscode.workspace.getWorkspaceFolder(activeUri);
    if (match?.uri?.fsPath) return match.uri.fsPath;
  }
  return folders[0].uri.fsPath;
}

function isInspectableDocument(doc) {
  if (!doc || !doc.uri) return false;
  return doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled';
}

function createExtensionController(vscode, deps = {}) {
  const scanFn = deps.scanRepo || scanRepo;
  const packFn = deps.packRepoContext || packRepoContext;
  const guardFn = deps.checkRepoGuard || checkRepoGuard;
  const licenseApi = deps.licenseApi || {
    DEFAULT_CHECKOUT_URL,
    activateLicense,
    deactivateLicense,
    getLicenseStatus,
  };

  let statusBarItem = null;
  let diagnosticCollection = null;
  let workspaceScanCache = null;
  let licenseCache = { active: false, tier: 'free' };
  let inFlightWorkspaceScan = null;
  let workspaceRescanPending = false;
  let workspaceRefreshTimer = null;
  let docRefreshTimer = null;

  function updateDocumentDiagnostics(doc) {
    if (!diagnosticCollection || !isInspectableDocument(doc)) return;
    const cfg = getConfig(vscode);
    if (!cfg.scanSecretsOnEdit) {
      diagnosticCollection.delete(doc.uri);
      return;
    }

    const text = doc.getText();
    const ext = path.extname(doc.fileName || '');
    const tokens = estimateTokens(text, ext);
    const diagnostics = [];

    for (const m of findSecretMatchesInText(text)) {
      const range = new vscode.Range(m.line, m.startCol, m.line, m.endCol);
      const diag = new vscode.Diagnostic(range, m.message, vscode.DiagnosticSeverity.Error);
      diag.code = m.ruleId;
      diag.source = 'TokenGuard';
      diagnostics.push(diag);
    }

    if (tokens > cfg.maxFileTokensWarning) {
      const endChar = typeof doc.lineAt === 'function' && doc.lineCount > 0
        ? Math.min(1, doc.lineAt(0).text.length)
        : 0;
      const diag = new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, endChar),
        `File context is ~${tokens.toLocaleString()} tokens (threshold: ${cfg.maxFileTokensWarning.toLocaleString()}). Consider excluding or using Skeleton Compression.`,
        vscode.DiagnosticSeverity.Information,
      );
      diag.code = 'file-context-bloat';
      diag.source = 'TokenGuard';
      diagnostics.push(diag);
    }

    diagnosticCollection.set(doc.uri, diagnostics);
  }

  function updateStatusBar() {
    if (!statusBarItem) return;
    const cfg = getConfig(vscode);
    if (!cfg.enableStatusBar) {
      statusBarItem.hide();
      return;
    }

    const editor = vscode.window.activeTextEditor;
    const model = resolveModel(cfg.model);
    const parts = [];
    const tooltipLines = [];

    if (editor && isInspectableDocument(editor.document)) {
      const text = editor.document.getText();
      const ext = path.extname(editor.document.fileName || '');
      const fileTokens = estimateTokens(text, ext);
      const fileCost = estimateCostUsd(fileTokens, 0, model.id);
      parts.push(`${formatCompactNumber(fileTokens)} tok (${formatUsd(fileCost.totalCostUsd)})`);
      tooltipLines.push(
        `Active File (${path.basename(editor.document.fileName || 'untitled')}): ${fileTokens.toLocaleString()} tokens | ${formatUsd(fileCost.totalCostUsd)} (${fileCost.contextPct}% of ${model.label})`,
      );

      const sel = editor.selection;
      if (sel && !sel.isEmpty) {
        const selText = editor.document.getText(sel);
        const selTokens = estimateTokens(selText, ext);
        const selCost = estimateCostUsd(selTokens, 0, model.id);
        parts.push(`Sel ${formatCompactNumber(selTokens)}`);
        tooltipLines.push(`Selection: ${selTokens.toLocaleString()} tokens (${formatUsd(selCost.totalCostUsd)})`);
      }
    } else {
      parts.push('TokenGuard');
    }

    if (workspaceScanCache) {
      const repoCost = estimateCostUsd(workspaceScanCache.totalTokens, 0, model.id);
      parts.push(`Repo ${formatCompactNumber(workspaceScanCache.totalTokens)}`);
      tooltipLines.push(
        `Workspace: ${workspaceScanCache.totalFiles.toLocaleString()} files | ${workspaceScanCache.totalTokens.toLocaleString()} tokens | ${formatUsd(repoCost.totalCostUsd)}`,
      );
      if (workspaceScanCache.topFiles.length > 0) {
        const top = workspaceScanCache.topFiles[0];
        tooltipLines.push(`Largest Context Hog: ${top.path} (${top.tokens.toLocaleString()} tokens)`);
      }
    }

    const tierTag = licenseCache.active ? ' · Pro' : '';
    statusBarItem.text = `$(pulse) ${parts.join(' · ')}${tierTag}`;
    tooltipLines.push(`Model: ${model.label} | Tier: ${licenseCache.active ? 'Pro' : 'Free MIT'}`);
    tooltipLines.push('Click to open TokenGuard Action Hub');
    statusBarItem.tooltip = tooltipLines.join('\n');
    statusBarItem.show();
  }

  async function refreshLicenseStatus() {
    try {
      licenseCache = await licenseApi.getLicenseStatus();
    } catch {
      licenseCache = { active: false, tier: 'free' };
    }
    updateStatusBar();
    return licenseCache;
  }

  async function refreshWorkspaceScan() {
    const rootDir = getWorkspaceRoot(vscode);
    if (!rootDir) {
      workspaceScanCache = null;
      updateStatusBar();
      return null;
    }
    if (inFlightWorkspaceScan) {
      workspaceRescanPending = true;
      return inFlightWorkspaceScan;
    }

    inFlightWorkspaceScan = (async () => {
      try {
        workspaceScanCache = await scanFn(rootDir, { topN: 15 });
        updateStatusBar();
        return workspaceScanCache;
      } catch {
        return workspaceScanCache;
      } finally {
        inFlightWorkspaceScan = null;
        if (workspaceRescanPending) {
          workspaceRescanPending = false;
          void refreshWorkspaceScan();
        }
      }
    })();

    return inFlightWorkspaceScan;
  }

  function scheduleWorkspaceRefresh() {
    if (workspaceRefreshTimer) clearTimeout(workspaceRefreshTimer);
    workspaceRefreshTimer = setTimeout(() => {
      workspaceRefreshTimer = null;
      void refreshWorkspaceScan();
    }, 600);
  }

  function scheduleDocumentRefresh(doc) {
    if (docRefreshTimer) clearTimeout(docRefreshTimer);
    docRefreshTimer = setTimeout(() => {
      docRefreshTimer = null;
      updateDocumentDiagnostics(doc);
      updateStatusBar();
    }, 180);
  }

  async function openMarkdownTab(content, language = 'markdown') {
    const doc = await vscode.workspace.openTextDocument({ content, language });
    await vscode.window.showTextDocument(doc, { preview: true });
    return doc;
  }

  async function showUpgradePrompt(featureName) {
    const choice = await vscode.window.showInformationMessage(
      `TokenGuard Pro ($19 one-time, shared with tokenguard-mcp) unlocks ${featureName}.`,
      'Get Pro License ($19)',
      'Enter License Key',
    );
    if (choice === 'Get Pro License ($19)') {
      await vscode.env.openExternal(vscode.Uri.parse(licenseApi.DEFAULT_CHECKOUT_URL));
    } else if (choice === 'Enter License Key') {
      await cmdActivatePro();
    }
  }

  async function cmdScanWorkspace() {
    const rootDir = getWorkspaceRoot(vscode);
    if (!rootDir) {
      await vscode.window.showWarningMessage('Open a workspace folder first to scan tokens.');
      return null;
    }
    const scan = await scanFn(rootDir, { topN: 20 });
    workspaceScanCache = scan;
    updateStatusBar();
    const cfg = getConfig(vscode);
    const md = formatWorkspaceScanMarkdown(scan, cfg.model, licenseCache);
    await openMarkdownTab(md, 'markdown');
    return scan;
  }

  async function cmdPackContext() {
    const rootDir = getWorkspaceRoot(vscode);
    if (!rootDir) {
      await vscode.window.showWarningMessage('Open a workspace folder first to pack context.');
      return null;
    }
    const cfg = getConfig(vscode);

    const modePick = await vscode.window.showQuickPick(
      [
        {
          label: 'Full Context (Free MIT)',
          description: 'High-signal files packed inside token budget',
          mode: 'full',
        },
        {
          label: `Skeleton Compression (60-85% reduction)${licenseCache.active ? ' [Pro Active]' : ' [Pro]'}`,
          description: 'Keep exports, types & signatures only',
          mode: 'skeleton',
        },
      ],
      { placeHolder: `Select pack mode (budget: ${cfg.tokenBudget.toLocaleString()} tokens, format: ${cfg.packFormat.toUpperCase()})` },
    );
    if (!modePick) return null;

    if (modePick.mode === 'skeleton') {
      const lic = await refreshLicenseStatus();
      if (!lic.active) {
        await showUpgradePrompt('Skeleton Compression Mode');
        return null;
      }
    }

    const packed = await packFn(rootDir, {
      budget: cfg.tokenBudget,
      mode: modePick.mode,
      format: cfg.packFormat,
    });

    await vscode.env.clipboard.writeText(packed.output);
    const action = await vscode.window.showInformationMessage(
      `Packed ${packed.filesIncluded} files (${packed.usedTokens.toLocaleString()}/${packed.budget.toLocaleString()} tokens) and copied to clipboard.`,
      'Open Preview Tab',
    );
    if (action === 'Open Preview Tab') {
      await openMarkdownTab(packed.output, cfg.packFormat === 'md' ? 'markdown' : 'xml');
    }
    return packed;
  }

  async function cmdCopyActiveFilePack() {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isInspectableDocument(editor.document)) {
      await vscode.window.showWarningMessage('Focus a text file first.');
      return null;
    }

    const doc = editor.document;
    const sel = editor.selection;
    const isSel = sel && !sel.isEmpty;
    const body = isSel ? doc.getText(sel) : doc.getText();
    const ext = path.extname(doc.fileName || '');
    const tokens = estimateTokens(body, ext);
    const cfg = getConfig(vscode);
    const cost = estimateCostUsd(tokens, 0, cfg.model);
    const relName = vscode.workspace.asRelativePath
      ? vscode.workspace.asRelativePath(doc.uri)
      : path.basename(doc.fileName || 'untitled');

    const bundle = `<file path="${relName}" selection="${Boolean(isSel)}" tokens="${tokens}">\n${body}\n</file>`;
    await vscode.env.clipboard.writeText(bundle);
    await vscode.window.showInformationMessage(
      `Copied ${relName} (${tokens.toLocaleString()} tokens · ${formatUsd(cost.totalCostUsd)} on ${cost.label}) to clipboard.`,
    );
    return { tokens, cost, bundle };
  }

  async function cmdSelectModel() {
    const cfg = vscode.workspace.getConfiguration('tokenguard');
    const current = cfg.get('model', 'claude-sonnet-4');
    const items = Object.entries(MODEL_PRICING).map(([id, m]) => ({
      label: m.label,
      description: `$${m.inputPer1M.toFixed(2)}/1M in · $${m.outputPer1M.toFixed(2)}/1M out · ${formatCompactNumber(m.contextWindow)} ctx${id === current ? ' (active)' : ''}`,
      modelId: id,
    }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Choose LLM model for TokenGuard cost estimates' });
    if (!picked) return null;
    await cfg.update('model', picked.modelId, vscode.ConfigurationTarget.Global);
    updateStatusBar();
    return picked.modelId;
  }

  async function cmdScanSecrets() {
    const rootDir = getWorkspaceRoot(vscode);
    if (!rootDir) {
      await vscode.window.showWarningMessage('Open a workspace folder first to run a secret & budget audit.');
      return null;
    }
    const lic = await refreshLicenseStatus();
    if (!lic.active) {
      await showUpgradePrompt('Workspace Secret Leak & Budget Gate Audit (SARIF 2.1.0)');
      return null;
    }

    const cfg = getConfig(vscode);
    const scan = await scanFn(rootDir, { topN: 20 });
    const report = await guardFn(scan, {
      maxTokens: cfg.tokenBudget,
      maxFileTokens: cfg.maxFileTokensWarning,
      model: cfg.model,
    });

    const md = formatSecretAuditMarkdown(report);
    await openMarkdownTab(md, 'markdown');

    if (!report.passed) {
      const btn = await vscode.window.showWarningMessage(
        `TokenGuard Audit found ${report.errorCount} error(s) and ${report.warningCount} warning(s).`,
        'Export SARIF JSON',
      );
      if (btn === 'Export SARIF JSON') {
        await openMarkdownTab(JSON.stringify(formatCheckAsSarif(report), null, 2), 'json');
      }
    }
    return report;
  }

  async function cmdCopyMcpConfig() {
    const snippet = buildMcpConfigSnippet();
    await vscode.env.clipboard.writeText(snippet);
    await vscode.window.showInformationMessage('Copied tokenguard-mcp@1.0.3 mcpServers JSON to clipboard.');
    return snippet;
  }

  async function cmdActivatePro() {
    const current = await refreshLicenseStatus();
    const picks = current.active
      ? [
          { label: `Pro License Active (${current.provider})`, description: `Instance: ${current.instanceId || 'local'}`, action: 'noop' },
          { label: 'Refresh / Re-validate License', description: 'Check remote status now', action: 'refresh' },
          { label: 'Deactivate Pro License on This Machine', description: 'Remove ~/.tokenguard/license.json', action: 'deactivate' },
        ]
      : [
          { label: 'Enter Pro License Key (Creem / TG1.* / Polar / Payhip / Gumroad)', description: 'Shares activation with tokenguard-mcp CLI', action: 'activate' },
          { label: 'Get TokenGuard Pro ($19 One-Time)', description: licenseApi.DEFAULT_CHECKOUT_URL, action: 'buy' },
        ];

    const picked = await vscode.window.showQuickPick(picks, { placeHolder: 'TokenGuard Pro License Management' });
    if (!picked) return current;

    if (picked.action === 'buy') {
      await vscode.env.openExternal(vscode.Uri.parse(licenseApi.DEFAULT_CHECKOUT_URL));
      return current;
    }
    if (picked.action === 'deactivate') {
      const res = await licenseApi.deactivateLicense();
      await refreshLicenseStatus();
      await vscode.window.showInformationMessage(res.message);
      return licenseCache;
    }
    if (picked.action === 'refresh') {
      const st = await licenseApi.getLicenseStatus({ forceRemote: true });
      licenseCache = st;
      updateStatusBar();
      await vscode.window.showInformationMessage(st.active ? `Pro license verified (${st.provider}).` : `License inactive: ${st.reason}`);
      return st;
    }
    if (picked.action === 'activate') {
      const key = await vscode.window.showInputBox({
        prompt: 'Paste your TokenGuard Pro key (Creem key or TG1.* offline token)',
        ignoreFocusOut: true,
        password: true,
      });
      if (!key) return current;
      try {
        const rec = await licenseApi.activateLicense(key);
        await refreshLicenseStatus();
        await vscode.window.showInformationMessage(`TokenGuard Pro activated via ${rec.provider}!`);
        return licenseCache;
      } catch (err) {
        await vscode.window.showErrorMessage(`Activation failed: ${err?.message || err}`);
        return licenseCache;
      }
    }
    return current;
  }

  async function cmdOpenHub() {
    const cfg = getConfig(vscode);
    const model = resolveModel(cfg.model);
    const repoSummary = workspaceScanCache
      ? `${workspaceScanCache.totalTokens.toLocaleString()} tokens (${workspaceScanCache.totalFiles} files)`
      : 'Not scanned yet';

    const choice = await vscode.window.showQuickPick(
      [
        { label: '$(graph) Scan Workspace Tokens & Cost', description: repoSummary, command: 'tokenguard.scanWorkspace' },
        { label: '$(package) Pack Repo Context Bundle', description: `${cfg.tokenBudget.toLocaleString()} budget (${cfg.packFormat.toUpperCase()})`, command: 'tokenguard.packContext' },
        { label: '$(clippy) Copy Active File / Selection Context', description: 'Tagged XML snippet with token count', command: 'tokenguard.copyActiveFilePack' },
        { label: '$(shield) Workspace Secret Leak & Budget Audit (Pro)', description: licenseCache.active ? 'Pro Active' : 'Requires Pro ($19)', command: 'tokenguard.scanSecrets' },
        { label: '$(settings-gear) Switch Cost Model', description: `Current: ${model.label}`, command: 'tokenguard.selectModel' },
        { label: '$(plug) Copy tokenguard-mcp@1.0.3 MCP Config', description: 'npx -y tokenguard-mcp mcp', command: 'tokenguard.copyMcpConfig' },
        { label: '$(key) Pro License Status / Activate', description: licenseCache.active ? `Active (${licenseCache.provider})` : 'Free MIT Core', command: 'tokenguard.activatePro' },
      ],
      { placeHolder: 'TokenGuard — AI Token Budget, Context Packer & Secret Guard' },
    );

    if (choice) {
      await vscode.commands.executeCommand(choice.command);
    }
  }

  function activate(context) {
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'tokenguard.openHub';

    diagnosticCollection = vscode.languages.createDiagnosticCollection('tokenguard');

    const commandMap = {
      'tokenguard.openHub': cmdOpenHub,
      'tokenguard.scanWorkspace': cmdScanWorkspace,
      'tokenguard.packContext': cmdPackContext,
      'tokenguard.copyActiveFilePack': cmdCopyActiveFilePack,
      'tokenguard.selectModel': cmdSelectModel,
      'tokenguard.scanSecrets': cmdScanSecrets,
      'tokenguard.copyMcpConfig': cmdCopyMcpConfig,
      'tokenguard.activatePro': cmdActivatePro,
    };

    const disposables = [statusBarItem, diagnosticCollection];
    for (const [cmd, handler] of Object.entries(commandMap)) {
      disposables.push(vscode.commands.registerCommand(cmd, handler));
    }

    disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) updateDocumentDiagnostics(editor.document);
        updateStatusBar();
      }),
      vscode.window.onDidChangeTextEditorSelection(() => updateStatusBar()),
      vscode.workspace.onDidChangeTextDocument((event) => scheduleDocumentRefresh(event.document)),
      vscode.workspace.onDidOpenTextDocument((doc) => updateDocumentDiagnostics(doc)),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        updateDocumentDiagnostics(doc);
        scheduleWorkspaceRefresh();
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => diagnosticCollection.delete(doc.uri)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('tokenguard')) {
          if (vscode.window.activeTextEditor) {
            updateDocumentDiagnostics(vscode.window.activeTextEditor.document);
          }
          updateStatusBar();
        }
      }),
    );

    if (context?.subscriptions) {
      context.subscriptions.push(...disposables);
    }

    if (vscode.window.activeTextEditor) {
      updateDocumentDiagnostics(vscode.window.activeTextEditor.document);
    }
    updateStatusBar();
    void refreshLicenseStatus();
    void refreshWorkspaceScan();
  }

  function deactivate() {
    if (workspaceRefreshTimer) {
      clearTimeout(workspaceRefreshTimer);
      workspaceRefreshTimer = null;
    }
    if (docRefreshTimer) {
      clearTimeout(docRefreshTimer);
      docRefreshTimer = null;
    }
  }

  return {
    activate,
    deactivate,
    updateDocumentDiagnostics,
    updateStatusBar,
    refreshWorkspaceScan,
    refreshLicenseStatus,
    cmdScanWorkspace,
    cmdPackContext,
    cmdCopyActiveFilePack,
    cmdSelectModel,
    cmdScanSecrets,
    cmdCopyMcpConfig,
    cmdActivatePro,
    cmdOpenHub,
    getState: () => ({
      workspaceScanCache,
      licenseCache,
      statusBarItem,
      diagnosticCollection,
    }),
  };
}

let activeController = null;

function activate(context) {
  const vscode = require('vscode');
  activeController = createExtensionController(vscode);
  activeController.activate(context);
  return activeController;
}

function deactivate() {
  if (activeController) {
    activeController.deactivate();
    activeController = null;
  }
}

module.exports = {
  activate,
  deactivate,
  createExtensionController,
};
