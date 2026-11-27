'use strict';

const fs = require('node:fs/promises');
const { estimateCostUsd } = require('./pricing');

const SECRET_RULES = [
  { id: 'aws-access-key', name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'github-pat', name: 'GitHub Personal Access Token', regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/g },
  { id: 'openai-anthropic-key', name: 'OpenAI / Anthropic API Key', regex: /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,})\b/g },
  { id: 'stripe-creem-live', name: 'Live Payment API Key', regex: /\b(?:sk_live_[A-Za-z0-9]{20,}|creem_live_[A-Za-z0-9_-]{16,})\b/g },
  { id: 'private-key-block', name: 'Private Key PEM Header', regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { id: 'google-api-key', name: 'Google API Key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g },
];

function redactSecret(match) {
  if (match.length <= 12) return '***REDACTED***';
  return `${match.slice(0, 6)}...${match.slice(-4)}`;
}

/**
 * Scan arbitrary source text and return exact 0-based line/column spans for editor diagnostics.
 * Matched keys are redacted in every returned message.
 */
function findSecretMatchesInText(text = '') {
  const findings = [];
  const lines = String(text).split(/\r?\n/);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const lineText = lines[lineIndex];
    for (const rule of SECRET_RULES) {
      const re = new RegExp(rule.regex.source, rule.regex.flags);
      let match;
      while ((match = re.exec(lineText)) !== null) {
        const raw = match[0];
        const redacted = redactSecret(raw);
        findings.push({
          ruleId: `secret-${rule.id}`,
          name: rule.name,
          line: lineIndex, // 0-based for VS Code Range
          startCol: match.index,
          endCol: match.index + raw.length,
          redacted,
          message: `Possible ${rule.name} detected (${redacted}) — remove before sharing with AI tools or committing to Git.`,
        });
        if (raw.length === 0) re.lastIndex += 1;
      }
    }
  }

  return findings;
}

/**
 * Audit pre-scanned workspace files for budget breaches, oversized files, and leaked keys.
 */
async function checkRepoGuard(scan, options = {}) {
  const maxTokens = options.maxTokens ? Number(options.maxTokens) : null;
  const maxFileTokens = options.maxFileTokens ? Number(options.maxFileTokens) : 25000;
  const maxCostUsd = options.maxCostUsd ? Number(options.maxCostUsd) : null;
  const model = options.model || 'claude-sonnet-4';
  const scanSecrets = options.scanSecrets !== false;

  const cost = estimateCostUsd(scan.totalTokens, 0, model);
  const violations = [];

  if (maxTokens !== null && scan.totalTokens > maxTokens) {
    violations.push({
      ruleId: 'budget-max-tokens',
      severity: 'error',
      file: '.',
      line: 1,
      message: `Repository context (${scan.totalTokens.toLocaleString()} tokens) exceeds budget limit (${maxTokens.toLocaleString()} tokens).`,
    });
  }

  if (maxCostUsd !== null && cost.totalCostUsd > maxCostUsd) {
    violations.push({
      ruleId: 'budget-max-cost',
      severity: 'error',
      file: '.',
      line: 1,
      message: `Single-pass input cost for ${cost.label} ($${cost.totalCostUsd.toFixed(4)}) exceeds limit ($${maxCostUsd.toFixed(4)}).`,
    });
  }

  for (const file of scan.allFiles) {
    if (file.tokens > maxFileTokens) {
      violations.push({
        ruleId: 'file-context-bloat',
        severity: 'warning',
        file: file.path,
        line: 1,
        message: `File "${file.path}" is ${file.tokens.toLocaleString()} tokens (threshold: ${maxFileTokens.toLocaleString()}).`,
      });
    }

    if (!scanSecrets) continue;
    let content;
    try {
      content = await fs.readFile(file.absPath, 'utf8');
    } catch {
      continue;
    }

    const matches = findSecretMatchesInText(content);
    for (const m of matches) {
      violations.push({
        ruleId: m.ruleId,
        severity: 'error',
        file: file.path,
        line: m.line + 1,
        message: m.message,
      });
    }
  }

  const errorCount = violations.filter((v) => v.severity === 'error').length;
  const warningCount = violations.filter((v) => v.severity === 'warning').length;

  return {
    passed: errorCount === 0,
    rootDir: scan.rootDir,
    totalFiles: scan.totalFiles,
    totalTokens: scan.totalTokens,
    estimatedCost: cost,
    errorCount,
    warningCount,
    violations,
  };
}

function formatCheckAsSarif(report) {
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: {
          driver: {
            name: 'TokenGuard',
            version: '1.0.0',
            informationUri: 'https://github.com/augustfu-droid/tokenguard-mcp',
          },
        },
        results: report.violations.map((v) => ({
          ruleId: v.ruleId,
          level: v.severity === 'error' ? 'error' : 'warning',
          message: { text: v.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: v.file },
                region: { startLine: v.line },
              },
            },
          ],
        })),
      },
    ],
  };
}

module.exports = {
  SECRET_RULES,
  redactSecret,
  findSecretMatchesInText,
  checkRepoGuard,
  formatCheckAsSarif,
};
