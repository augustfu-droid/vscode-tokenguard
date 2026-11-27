'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { estimateMultiModelCosts, estimateTokens } = require('./pricing');

const DEFAULT_IGNORE_DIRS = new Set([
  '.git', 'node_modules', '.next', '.nuxt', 'dist', 'build', 'out', 'target',
  'coverage', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.cache', '.turbo', '.idea', '.vscode', 'vendor', 'storage', '.tokenguard',
]);

const DEFAULT_IGNORE_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  'Cargo.lock', 'poetry.lock', 'Gemfile.lock', 'composer.lock', 'go.sum',
  '.DS_Store', 'Thumbs.db',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.flac', '.ogg',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.woff', '.woff2', '.ttf',
  '.eot', '.otf', '.exe', '.dll', '.so', '.dylib', '.wasm', '.pyc', '.class',
  '.sqlite', '.db', '.bin', '.dat', '.parquet', '.vsix',
]);

function globToRegex(pattern) {
  const cleaned = pattern.replace(/\/+$/, '');
  const escaped = cleaned
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '%%DOUBLE_STAR%%')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/%%DOUBLE_STAR%%/g, '.*');
  return new RegExp(`(^|/)${escaped}(/|$)`);
}

async function loadGitignoreMatchers(rootDir) {
  try {
    const raw = await fs.readFile(path.join(rootDir, '.gitignore'), 'utf8');
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
      .map(globToRegex);
  } catch {
    return [];
  }
}

function isProbablyBinary(buf) {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Scan a directory recursively, estimating token footprint and context hogs.
 */
async function scanRepo(rootDir = process.cwd(), options = {}) {
  const absRoot = path.resolve(rootDir);
  const maxFileSizeBytes = options.maxFileSizeBytes ?? 2 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 5000;
  const includeHidden = Boolean(options.includeHidden);
  const topN = options.topN ?? 15;
  const extraIgnore = (options.ignore || []).map(globToRegex);
  const gitignoreMatchers = options.respectGitignore === false ? [] : await loadGitignoreMatchers(absRoot);
  const matchers = [...gitignoreMatchers, ...extraIgnore];

  const files = [];
  let skippedBinary = 0;
  let skippedLarge = 0;
  let skippedIgnored = 0;

  async function walk(currentDir) {
    if (files.length >= maxFiles) return;
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(absRoot, fullPath).replace(/\\/g, '/');

      if (!includeHidden && entry.name.startsWith('.') && entry.name !== '.env.example' && entry.name !== '.github') {
        skippedIgnored += 1;
        continue;
      }

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name) || matchers.some((re) => re.test(relPath))) {
          skippedIgnored += 1;
          continue;
        }
        await walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;

      if (DEFAULT_IGNORE_FILES.has(entry.name) || matchers.some((re) => re.test(relPath))) {
        skippedIgnored += 1;
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) {
        skippedBinary += 1;
        continue;
      }

      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        continue;
      }

      if (stat.size > maxFileSizeBytes) {
        skippedLarge += 1;
        continue;
      }

      let buf;
      try {
        buf = await fs.readFile(fullPath);
      } catch {
        continue;
      }

      if (isProbablyBinary(buf)) {
        skippedBinary += 1;
        continue;
      }

      const content = buf.toString('utf8');
      const lines = content.length === 0 ? 0 : content.split(/\r?\n/).length;
      const tokens = estimateTokens(content, ext);

      files.push({
        path: relPath,
        absPath: fullPath,
        ext: ext || '(no ext)',
        bytes: stat.size,
        lines,
        tokens,
      });
    }
  }

  await walk(absRoot);

  files.sort((a, b) => b.tokens - a.tokens);
  const totalTokens = files.reduce((sum, f) => sum + f.tokens, 0);
  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const totalLines = files.reduce((sum, f) => sum + f.lines, 0);

  const byExtMap = new Map();
  for (const f of files) {
    const prev = byExtMap.get(f.ext) || { ext: f.ext, files: 0, tokens: 0 };
    prev.files += 1;
    prev.tokens += f.tokens;
    byExtMap.set(f.ext, prev);
  }
  const byExtension = [...byExtMap.values()].sort((a, b) => b.tokens - a.tokens);

  const hints = [];
  const hugeFiles = files.filter((f) => f.tokens >= 8000);
  if (hugeFiles.length > 0) {
    const hugeTokens = hugeFiles.reduce((s, f) => s + f.tokens, 0);
    hints.push(
      `${hugeFiles.length} file(s) exceed 8,000 tokens (${hugeTokens.toLocaleString()} tokens, ${Math.round((hugeTokens / Math.max(1, totalTokens)) * 100)}% of workspace).`,
    );
  }

  return {
    rootDir: absRoot,
    totalFiles: files.length,
    totalBytes,
    totalLines,
    totalTokens,
    skipped: { binary: skippedBinary, large: skippedLarge, ignored: skippedIgnored },
    topFiles: files.slice(0, topN).map(({ absPath: _omit, ...rest }) => rest),
    allFiles: files,
    byExtension: byExtension.slice(0, 12),
    modelCosts: estimateMultiModelCosts(totalTokens, 0),
    hints,
  };
}

/**
 * Extract high-signal code skeleton (imports, exports, types, signatures) for 60-85% compression.
 */
function compressToSkeleton(content, ext = '') {
  const lower = String(ext).toLowerCase();
  const lines = String(content).split(/\r?\n/);

  if (['.md', '.txt'].includes(lower)) {
    const kept = [];
    for (let i = 0; i < lines.length; i++) {
      if (i < 20 || /^#{1,4}\s/.test(lines[i]) || /^```/.test(lines[i])) {
        kept.push(lines[i]);
      }
    }
    return kept.join('\n').trim();
  }

  if (['.json', '.yaml', '.yml', '.toml'].includes(lower)) {
    if (lines.length <= 60) return String(content).trim();
    return [...lines.slice(0, 45), `... (${lines.length - 45} lines omitted) ...`].join('\n');
  }

  if (lower === '.py') {
    const out = [];
    let inDocstring = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^(import |from |class |def |async def |@)/.test(trimmed)) {
        out.push(line);
        continue;
      }
      if (/^[A-Z][A-Z0-9_]{2,}\s*=/.test(trimmed)) {
        out.push(line);
        continue;
      }
      if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
        out.push(line);
        if ((trimmed.match(/"""|'''/g) || []).length === 1) {
          inDocstring = !inDocstring;
        }
        continue;
      }
      if (inDocstring) out.push(line);
    }
    return out.length > 0 ? out.join('\n') : lines.slice(0, 40).join('\n');
  }

  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.go', '.rs', '.java', '.kt', '.cs'].includes(lower)) {
    const out = [];
    const sigPattern = /^\s*(export\s+|import\s+|pub\s+|public\s+|private\s+|protected\s+|async\s+|function\s+|class\s+|interface\s+|type\s+|enum\s+|struct\s+|trait\s+|impl\s+|func\s+|fn\s+|const\s+[A-Z0-9_]+\s*=|const\s+\w+\s*=\s*(?:async\s+)?\(|\/\*\*|\*\s|\*\/)/;
    for (const line of lines) {
      if (sigPattern.test(line)) {
        out.push(line.replace(/\{\s*$/, '{ /* ... */ }'));
      }
    }
    return out.length > 0 ? out.join('\n') : lines.slice(0, 40).join('\n');
  }

  return lines.length <= 60 ? String(content).trim() : [...lines.slice(0, 50), `... (${lines.length - 50} lines omitted) ...`].join('\n');
}

function filePriorityScore(relPath, ext, tokens) {
  const lower = relPath.toLowerCase();
  let score = 50;
  if (/^readme/i.test(lower)) score += 60;
  if (/^(package\.json|pyproject\.toml|cargo\.toml|go\.mod|dockerfile|makefile)$/i.test(lower)) score += 50;
  if (/(^|\/)(index|main|app|server|cli|mod|lib)\.[a-z]+$/i.test(lower)) score += 35;
  if (lower.startsWith('src/') || lower.startsWith('lib/') || lower.startsWith('app/')) score += 25;
  if (/(^|\/)(test|tests|__tests__|spec|fixtures|mocks)\//i.test(lower)) score -= 25;
  if (['.json', '.csv', '.svg', '.xml', '.sql'].includes(ext)) score -= 20;
  if (tokens > 10000) score -= 25;
  return score;
}

/**
 * Pack repository context strictly within a token budget.
 */
async function packRepoContext(rootDir = process.cwd(), options = {}) {
  const budget = Math.max(500, Number(options.budget) || 32000);
  const mode = options.mode === 'skeleton' ? 'skeleton' : 'full';
  const format = options.format === 'md' ? 'md' : 'xml';

  const scan = options.preScanned || await scanRepo(rootDir, options);
  const candidates = scan.allFiles
    .map((f) => ({ ...f, priority: filePriorityScore(f.path, f.ext, f.tokens) }))
    .sort((a, b) => b.priority - a.priority || a.tokens - b.tokens);

  const packed = [];
  const omitted = [];
  let usedTokens = 120;
  let originalTokensOfPacked = 0;

  for (const file of candidates) {
    let raw;
    try {
      raw = await fs.readFile(file.absPath, 'utf8');
    } catch {
      continue;
    }

    const body = mode === 'skeleton' ? compressToSkeleton(raw, file.ext) : raw;
    const bodyTokens = estimateTokens(body, file.ext) + 20;

    if (usedTokens + bodyTokens <= budget) {
      packed.push({
        path: file.path,
        ext: file.ext,
        originalTokens: file.tokens,
        packedTokens: bodyTokens,
        body,
      });
      usedTokens += bodyTokens;
      originalTokensOfPacked += file.tokens;
    } else {
      omitted.push({ path: file.path, tokens: file.tokens });
    }
  }

  let output = '';
  if (format === 'xml') {
    const fileBlocks = packed.map((f) => `<file path="${f.path}" tokens="${f.packedTokens}">\n${f.body}\n</file>`);
    output = [
      `<repository mode="${mode}" budget="${budget}" used_tokens="${usedTokens}" files_included="${packed.length}" files_omitted="${omitted.length}">`,
      ...fileBlocks,
      '</repository>',
    ].join('\n');
  } else {
    const fileBlocks = packed.map((f) => {
      const lang = f.ext.replace(/^\./, '').replace('(no ext)', '');
      return `## ${f.path} (${f.packedTokens} tokens)\n\n\`\`\`${lang}\n${f.body}\n\`\`\``;
    });
    output = [
      `# Repository Context (${mode} mode — ${usedTokens.toLocaleString()} / ${budget.toLocaleString()} tokens)`,
      '',
      ...fileBlocks,
    ].join('\n\n');
  }

  const compressionPct = originalTokensOfPacked > 0
    ? Math.max(0, Math.round((1 - usedTokens / originalTokensOfPacked) * 100))
    : 0;

  return {
    mode,
    format,
    budget,
    usedTokens,
    originalTokensOfPacked,
    compressionPct,
    filesIncluded: packed.length,
    filesOmitted: omitted.length,
    includedPaths: packed.map((f) => f.path),
    omittedPaths: omitted.slice(0, 20),
    output,
  };
}

module.exports = {
  scanRepo,
  compressToSkeleton,
  packRepoContext,
};
