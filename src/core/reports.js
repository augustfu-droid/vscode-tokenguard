'use strict';

const { formatUsd } = require('./pricing');

function formatWorkspaceScanMarkdown(scan, selectedModelId, licenseStatus) {
  const tierLabel = licenseStatus?.active ? `Pro (${licenseStatus.provider})` : 'Free MIT Core';
  const lines = [
    '# TokenGuard Workspace Report',
    '',
    `- **Root**: \`${scan.rootDir}\``,
    `- **Files Scanned**: ${scan.totalFiles.toLocaleString()} (skipped: ${scan.skipped.ignored} ignored, ${scan.skipped.binary} binary, ${scan.skipped.large} oversized)`,
    `- **Total Lines**: ${scan.totalLines.toLocaleString()}`,
    `- **Estimated Tokens**: **${scan.totalTokens.toLocaleString()}**`,
    `- **License Tier**: ${tierLabel}`,
    '',
    '## Top Context Hogs',
    '',
    '| File | Tokens | Share | Lines |',
    '| :--- | ---: | ---: | ---: |',
  ];

  for (const f of scan.topFiles) {
    const share = ((f.tokens / Math.max(1, scan.totalTokens)) * 100).toFixed(1);
    lines.push(`| \`${f.path}\` | ${f.tokens.toLocaleString()} | ${share}% | ${f.lines.toLocaleString()} |`);
  }

  lines.push('', '## Single-Pass Input Cost Across 2026 Models', '', '| Model | Input Cost | Context Window % |', '| :--- | ---: | ---: |');
  for (const c of scan.modelCosts) {
    const marker = c.model === selectedModelId ? ' *(active)*' : '';
    lines.push(`| ${c.label}${marker} | ${formatUsd(c.totalCostUsd)} | ${c.contextPct}% |`);
  }

  if (scan.hints.length > 0) {
    lines.push('', '## Savings Hints', '');
    for (const h of scan.hints) lines.push(`- ${h}`);
  }

  return lines.join('\n') + '\n';
}

function formatSecretAuditMarkdown(report) {
  const lines = [
    `# TokenGuard Security & Budget Gate — ${report.passed ? 'PASSED' : 'FAILED'}`,
    '',
    `- **Workspace**: \`${report.rootDir}\``,
    `- **Total Tokens**: ${report.totalTokens.toLocaleString()} (${report.estimatedCost.label}: ${formatUsd(report.estimatedCost.totalCostUsd)})`,
    `- **Errors**: ${report.errorCount} | **Warnings**: ${report.warningCount}`,
    '',
  ];

  if (report.violations.length === 0) {
    lines.push('No leaked secrets or oversized context-hog violations detected.');
  } else {
    lines.push('| Severity | Rule | Location | Detail |', '| :--- | :--- | :--- | :--- |');
    for (const v of report.violations) {
      lines.push(`| ${v.severity.toUpperCase()} | \`${v.ruleId}\` | \`${v.file}:${v.line}\` | ${v.message} |`);
    }
  }

  return lines.join('\n') + '\n';
}

function buildMcpConfigSnippet() {
  return JSON.stringify(
    {
      mcpServers: {
        tokenguard: {
          command: 'npx',
          args: ['-y', 'tokenguard-mcp', 'mcp'],
        },
      },
    },
    null,
    2,
  );
}

module.exports = {
  formatWorkspaceScanMarkdown,
  formatSecretAuditMarkdown,
  buildMcpConfigSnippet,
};
