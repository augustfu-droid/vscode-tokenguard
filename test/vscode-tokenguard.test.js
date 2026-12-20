'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { renderIconPng } = require('../scripts/generate-icon');
const { createExtensionController } = require('../src/extension');
const {
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
  issueOfflineSignedToken,
  verifyOfflineSignedToken,
} = require('../src/core/license');
const { estimateCostUsd, estimateTokens, formatCompactNumber, formatUsd } = require('../src/core/pricing');
const { buildMcpConfigSnippet, formatWorkspaceScanMarkdown } = require('../src/core/reports');
const { compressToSkeleton, packRepoContext, scanRepo } = require('../src/core/scanner');
const { checkRepoGuard, findSecretMatchesInText, formatCheckAsSarif } = require('../src/core/secrets');

async function makeTempFixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-tokenguard-'));
  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.writeFile(path.join(dir, 'README.md'), '# Demo Workspace\n\nFast AI helper.\n', 'utf8');
  await fs.writeFile(
    path.join(dir, 'src', 'index.ts'),
    `import { run } from './worker';\n\nexport interface BudgetCfg {\n  maxTokens: number;\n}\n\nexport async function main(cfg: BudgetCfg) {\n  const list: string[] = [];\n  ${'list.push("step");\n  '.repeat(55)}\n  return run(list.length + cfg.maxTokens);\n}\n`,
    'utf8',
  );
  await fs.writeFile(path.join(dir, '.gitignore'), 'ignored_out/\n', 'utf8');
  await fs.mkdir(path.join(dir, 'ignored_out'), { recursive: true });
  await fs.writeFile(path.join(dir, 'ignored_out', 'huge.txt'), 'a'.repeat(40000), 'utf8');
  return dir;
}

function createMockVscode(workspaceRoot, initialText = 'const x = 1;', fileName = 'index.ts') {
  const settings = {
    model: 'claude-sonnet-4',
    tokenBudget: 32000,
    maxFileTokensWarning: 25000,
    packFormat: 'xml',
    scanSecretsOnEdit: true,
    enableStatusBar: true,
  };

  const diagnosticsStore = new Map();
  const registeredCommands = new Map();
  const openedDocs = [];
  const messages = [];
  let clipboardText = '';
  let quickPickQueue = [];
  let inputBoxQueue = [];
  let infoResponse = undefined;

  const doc = {
    uri: { scheme: 'file', fsPath: path.join(workspaceRoot, fileName) },
    fileName: path.join(workspaceRoot, fileName),
    lineCount: initialText.split(/\r?\n/).length,
    getText: (range) => {
      if (!range) return doc._text;
      return doc._text.slice(range.start, range.end);
    },
    lineAt: (i) => ({ text: (doc._text.split(/\r?\n/)[i] || '') }),
    _text: initialText,
  };

  const statusItem = {
    text: '',
    tooltip: '',
    command: '',
    visible: false,
    show() { this.visible = true; },
    hide() { this.visible = false; },
    dispose() {},
  };

  const vscodeMock = {
    StatusBarAlignment: { Right: 2, Left: 1 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    Range: class Range {
      constructor(sl, sc, el, ec) {
        this.start = { line: sl, character: sc };
        this.end = { line: el, character: ec };
      }
    },
    Diagnostic: class Diagnostic {
      constructor(range, message, severity) {
        this.range = range;
        this.message = message;
        this.severity = severity;
      }
    },
    Uri: {
      parse: (s) => ({ toString: () => s }),
    },
    window: {
      activeTextEditor: { document: doc, selection: { isEmpty: true } },
      createStatusBarItem: () => statusItem,
      onDidChangeActiveTextEditor: () => ({ dispose() {} }),
      onDidChangeTextEditorSelection: () => ({ dispose() {} }),
      showTextDocument: async (opened) => opened,
      showQuickPick: async (items) => {
        const next = quickPickQueue.shift();
        if (typeof next === 'function') return next(items);
        return next ?? items[0];
      },
      showInputBox: async () => inputBoxQueue.shift(),
      showInformationMessage: async (msg) => {
        messages.push({ level: 'info', msg });
        return infoResponse;
      },
      showWarningMessage: async (msg) => {
        messages.push({ level: 'warn', msg });
        return undefined;
      },
      showErrorMessage: async (msg) => {
        messages.push({ level: 'error', msg });
        return undefined;
      },
    },
    workspace: {
      workspaceFolders: [{ uri: { fsPath: workspaceRoot } }],
      getWorkspaceFolder: () => ({ uri: { fsPath: workspaceRoot } }),
      asRelativePath: (uri) => path.relative(workspaceRoot, uri.fsPath || fileName).replace(/\\/g, '/'),
      getConfiguration: () => ({
        get: (key, fallback) => (key in settings ? settings[key] : fallback),
        update: async (key, val) => { settings[key] = val; },
      }),
      openTextDocument: async (opts) => {
        openedDocs.push(opts);
        return opts;
      },
      onDidChangeTextDocument: () => ({ dispose() {} }),
      onDidOpenTextDocument: () => ({ dispose() {} }),
      onDidSaveTextDocument: () => ({ dispose() {} }),
      onDidCloseTextDocument: () => ({ dispose() {} }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri, diags) => diagnosticsStore.set(uri.fsPath, diags),
        delete: (uri) => diagnosticsStore.delete(uri.fsPath),
        dispose() {},
      }),
    },
    commands: {
      registerCommand: (id, fn) => {
        registeredCommands.set(id, fn);
        return { dispose() {} };
      },
      executeCommand: async (id, ...args) => registeredCommands.get(id)(...args),
    },
    env: {
      clipboard: {
        writeText: async (txt) => { clipboardText = txt; },
      },
      openExternal: async () => true,
    },
  };

  return {
    vscodeMock,
    doc,
    statusItem,
    diagnosticsStore,
    registeredCommands,
    openedDocs,
    messages,
    getClipboard: () => clipboardText,
    pushQuickPick: (itemOrFn) => quickPickQueue.push(itemOrFn),
    pushInputBox: (val) => inputBoxQueue.push(val),
    setInfoResponse: (val) => { infoResponse = val; },
  };
}

test('pricing, formatting, and icon generator produce valid outputs', () => {
  const tokens = estimateTokens('export const greet = (n: string) => `Hi ${n}`;', '.ts');
  assert.ok(tokens >= 10 && tokens <= 25);
  assert.equal(formatCompactNumber(15420), '15.4k');
  assert.equal(formatUsd(0.0042), '$0.0042');
  const cost = estimateCostUsd(100_000, 0, 'claude-sonnet-4');
  assert.equal(cost.totalCostUsd, 0.3);
  const dec2026 = estimateCostUsd(100_000, 10_000, 'claude-sonnet-5.5');
  assert.equal(dec2026.model, 'claude-sonnet-5.5');
  assert.equal(dec2026.totalCostUsd, 0.3);
  assert.equal(estimateCostUsd(100_000, 0, 'gpt-6.3-astra').totalCostUsd, 0.8);
  assert.equal(estimateCostUsd(100_000, 0, 'gemini-4-carbon').totalCostUsd, 0.4);
  assert.equal(estimateCostUsd(100_000, 0, 'deepseek-v4-pro').totalCostUsd, 0.132);

  const png = renderIconPng(128);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(png.length > 500);
});

test('scanRepo, packRepoContext, and compressToSkeleton honor .gitignore and budget', async () => {
  const dir = await makeTempFixture();
  try {
    const scan = await scanRepo(dir);
    assert.equal(scan.totalFiles, 2);
    assert.ok(scan.skipped.ignored >= 1);

    const packedFull = await packRepoContext(dir, { budget: 4000, mode: 'full', format: 'xml', preScanned: scan });
    assert.equal(packedFull.filesIncluded, 2);
    assert.match(packedFull.output, /<repository mode="full"/);

    const packedSkel = await packRepoContext(dir, { budget: 4000, mode: 'skeleton', format: 'md', preScanned: scan });
    assert.equal(packedSkel.filesIncluded, 2);
    assert.ok(packedSkel.usedTokens < packedFull.usedTokens);
    assert.ok(packedSkel.compressionPct >= 35);
    assert.match(compressToSkeleton('def run():\n    x = 1\n    return x\n', '.py'), /def run\(\):/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('findSecretMatchesInText returns exact positions with redacted message & SARIF output', async () => {
  const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  const fakeGh = 'ghp' + '_' + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8';
  const matches = findSecretMatchesInText(`const a = "${fakeAws}";\nconst g = "${fakeGh}";\n`);
  assert.equal(matches.length, 2);
  assert.equal(matches[0].line, 0);
  assert.equal(matches[0].startCol, 11);
  assert.equal(matches[1].line, 1);
  assert.doesNotMatch(matches[0].message, new RegExp(fakeAws));
  assert.doesNotMatch(matches[1].message, new RegExp(fakeGh));

  const dir = await makeTempFixture();
  try {
    await fs.writeFile(path.join(dir, 'src', 'leak.js'), `export const k = "${fakeAws}";\n`, 'utf8');
    const scan = await scanRepo(dir);
    const report = await checkRepoGuard(scan, { maxTokens: 10 });
    assert.equal(report.passed, false);
    assert.ok(report.violations.some((v) => v.ruleId === 'secret-aws-access-key'));
    const sarif = formatCheckAsSarif(report);
    assert.equal(sarif.version, '2.1.0');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('license engine supports offline TG1 Ed25519 and Creem Worker without network leaks', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-tg-home-'));
  const prevHome = process.env.TOKENGUARD_HOME;
  process.env.TOKENGUARD_HOME = homeDir;

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/activate' && parsed.key === 'CREEM-VALID') {
        res.end(JSON.stringify({ valid: true, status: 'active', instance_id: 'inst_vs_1' }));
        return;
      }
      if (req.url === '/validate' && parsed.key === 'CREEM-VALID') {
        res.end(JSON.stringify({ valid: true, status: 'active', instance_id: 'inst_vs_1' }));
        return;
      }
      if (req.url === '/deactivate') {
        res.end(JSON.stringify({ deactivated: true }));
        return;
      }
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ valid: false, error: 'Denied' }));
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  try {
    const token = issueOfflineSignedToken({ id: 'vs_ord_1', tier: 'pro', exp: '2099-01-01T00:00:00Z' }, privateKey);
    assert.equal(verifyOfflineSignedToken(token, publicKey).valid, true);
    await activateLicense(token, { publicKeyPem: publicKey });
    const offlineSt = await getLicenseStatus({ publicKeyPem: publicKey, forceRemote: true });
    assert.equal(offlineSt.active, true);
    assert.equal(offlineSt.provider, 'offline');
    await deactivateLicense();

    await activateLicense('CREEM-VALID', { apiBase });
    const creemSt = await getLicenseStatus({ apiBase, forceRemote: true });
    assert.equal(creemSt.active, true);
    assert.equal(creemSt.instanceId, 'inst_vs_1');
    await deactivateLicense({ apiBase });
  } finally {
    server.close();
    if (prevHome === undefined) delete process.env.TOKENGUARD_HOME;
    else process.env.TOKENGUARD_HOME = prevHome;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('VS Code extension controller drives status bar, live diagnostics, pack, MCP copy, and Pro gate', async () => {
  const dir = await makeTempFixture();
  const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  const mock = createMockVscode(dir, `export const key = "${fakeAws}";\n`, 'src/secret.ts');
  let proActive = false;

  const controller = createExtensionController(mock.vscodeMock, {
    licenseApi: {
      DEFAULT_CHECKOUT_URL: 'https://augustfu-droid.github.io/tokenguard-mcp/',
      getLicenseStatus: async () => (proActive
        ? { active: true, tier: 'pro', provider: 'offline', instanceId: 'vs_1' }
        : { active: false, tier: 'free', reason: 'No license' }),
      activateLicense: async () => {
        proActive = true;
        return { provider: 'offline', instanceId: 'vs_1' };
      },
      deactivateLicense: async () => {
        proActive = false;
        return { deactivated: true, message: 'Deactivated' };
      },
    },
  });

  const context = { subscriptions: [] };
  try {
    controller.activate(context);
    await controller.refreshWorkspaceScan();
    await controller.refreshLicenseStatus();

    assert.equal(mock.statusItem.visible, true);
    assert.match(mock.statusItem.text, /tok/);
    assert.match(mock.statusItem.text, /Repo/);

    const diags = mock.diagnosticsStore.get(mock.doc.uri.fsPath);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].code, 'secret-aws-access-key');
    assert.doesNotMatch(diags[0].message, new RegExp(fakeAws));

    // Free pack copies XML bundle to clipboard
    mock.pushQuickPick((items) => items[0]); // Full Context (Free MIT)
    const packed = await controller.cmdPackContext();
    assert.equal(packed.filesIncluded, 2);
    assert.match(mock.getClipboard(), /<repository mode="full"/);

    // Copy MCP config snippet
    const mcpSnippet = await controller.cmdCopyMcpConfig();
    assert.equal(mcpSnippet, buildMcpConfigSnippet());

    // Workspace scan opens markdown report
    const scan = await controller.cmdScanWorkspace();
    assert.ok(mock.openedDocs.some((d) => d.content === formatWorkspaceScanMarkdown(scan, 'claude-sonnet-4', { active: false })));

    // Pro secret audit gates when free, then works after activation
    const gated = await controller.cmdScanSecrets();
    assert.equal(gated, null);

    mock.pushQuickPick((items) => items[0]); // Enter Pro key
    mock.pushInputBox('TG1.fake.sig');
    await controller.cmdActivatePro();
    assert.match(mock.statusItem.text, /Pro/);

    const auditReport = await controller.cmdScanSecrets();
    assert.equal(auditReport.passed, true);
  } finally {
    controller.deactivate();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
