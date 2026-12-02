# TokenGuard — AI Token Budget, Cost & Secret Guard

**Stop guessing how many tokens your code burns before sending it to Cursor, Windsurf, Claude, Gemini, or GPT.**

![TokenGuard VS Code & Cursor Preview](media/preview-banner.png)

TokenGuard brings the zero-dependency local engine of [`tokenguard-mcp`](https://www.npmjs.com/package/tokenguard-mcp) straight into VS Code, Cursor, Windsurf, and VSCodium — **100% locally with zero runtime dependencies and zero telemetry**.

- **Install directly via `.vsix`:** [Download `tokenguard-vscode-1.0.0.vsix` from GitHub Releases](https://github.com/augustfu-droid/vscode-tokenguard/releases/latest)
- **CLI & MCP Server (`npx`):** [`tokenguard-mcp` on npm](https://www.npmjs.com/package/tokenguard-mcp) · [Website & ROI Calculator](https://augustfu-droid.github.io/tokenguard-mcp/)

---

## Key Features

### 1. Live Status Bar Token & Cost Meter *(Free MIT)*
- Instant BPE-calibrated token estimate (code- & CJK-aware) for the **active file** and **current selection**.
- Live **USD single-pass input cost** across 10 major 2026 models (`Claude Sonnet 4`, `Claude Opus 4`, `Claude Haiku 3.5`, `Gemini 2.5 Pro`, `Gemini 2.5 Flash`, `GPT-4.1`, `GPT-4.1 Mini`, `OpenAI o3`, `DeepSeek V3`, `DeepSeek R1`).
- Background `.gitignore`-aware workspace scan showing total repository tokens right in the status bar.

### 2. Instant Secret-Leak & Context-Bloat Diagnostics *(Free Live Editor · Pro Workspace Audit)*
- Highlights accidental secrets inside open editors before you copy code into an AI chat or commit to Git:
  - AWS Access Keys (`AKIA...`)
  - GitHub Personal Access Tokens (`ghp_...`, `github_pat_...`)
  - OpenAI / Anthropic Keys (`sk-...`, `sk-ant-...`)
  - Stripe / Creem Live Keys (`sk_live_...`, `creem_live_...`)
  - Google API Keys (`AIza...`)
  - PEM Private Key Headers
- Detected secrets are **automatically redacted** inside diagnostic messages (`AKIAIO...MPLE`).
- Emits subtle info warnings when an open file exceeds `tokenguard.maxFileTokensWarning` (default `25,000` tokens).

### 3. One-Click Repo Context Packer *(Free Full Mode · Pro Skeleton Mode)*
- Pack the highest-signal files in your workspace strictly within a target token budget (`16k`, `32k`, `64k`, `128k`) as clean **XML** (`<repository><file ...>`) or **Markdown** bundles.
- Auto-skips lockfiles, `node_modules`, binaries, and `.gitignore` targets.
- Copies straight to clipboard or opens in a preview tab ready to paste into Claude, Cursor, or ChatGPT.

### 4. Built-In `tokenguard-mcp@1.0.1` Setup + Shared Pro License
- Click the status bar item (`TokenGuard: Open Action Hub`) to copy a ready-to-paste `mcpServers` JSON snippet for `npx -y tokenguard-mcp mcp`.
- **Shared Pro License (`$19` one-time, no subscription)**: Activating in either the VS Code extension or the CLI stores your activation in `~/.tokenguard/license.json`, unlocking:
  - **Skeleton Compression Mode** (60–85% token reduction keeping signatures, types, imports & exports)
  - **Workspace-Wide Secret & Budget Gate Audit** (with SARIF 2.1.0 export option)

[Get TokenGuard Pro ($19 once)](https://augustfu-droid.github.io/tokenguard-mcp/) · [npm (`tokenguard-mcp`)](https://www.npmjs.com/package/tokenguard-mcp) · [GitHub](https://github.com/augustfu-droid/tokenguard-mcp)

---

### Companion Tool: Agent Usage Radar (`npx agent-usage-radar scan`)

Need to audit **actual historical token usage, cache hit rates & AIGC credits** across Codex, Claude Code, Antigravity, Hermes (WSL2), Cursor & Cline/Roo? Check out [`augustfu-droid/agent-usage-radar`](https://github.com/augustfu-droid/agent-usage-radar) ([npm](https://www.npmjs.com/package/agent-usage-radar) · [Live Benchmark](https://kestreldevtools.site/radar.html)).

---

## Privacy & Security

- **100% local code scanning**: Your source code, diffs, and packed context bundles never leave your machine.
- **Zero telemetry**: No analytics, no crash tracking, no third-party npm runtime dependencies.
- **External requests only when activating/validating a Pro key** (or use offline `TG1.*` Ed25519 keys with zero network calls).
