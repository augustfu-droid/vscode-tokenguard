# TokenGuard — AI Token Budget, Cost & Secret Guard

**Stop guessing how many tokens your code burns before sending it to Cursor, Windsurf, Claude, Gemini, or GPT.**

![TokenGuard VS Code & Cursor Preview](media/preview-banner.png)

TokenGuard brings the zero-dependency local engine of [`tokenguard-mcp`](https://www.npmjs.com/package/tokenguard-mcp) straight into VS Code, Cursor, Windsurf, and VSCodium — **100% locally with zero runtime dependencies and zero telemetry**.

- **Install directly via `.vsix`:** [Download latest `.vsix` from GitHub Releases](https://github.com/augustfu-droid/vscode-tokenguard/releases/latest)
- **CLI & MCP Server (`npx`):** [`tokenguard-mcp` on npm](https://www.npmjs.com/package/tokenguard-mcp) · [Live 2026 Token Cost Calculator](https://kestreldevtools.site/calc.html) · [Kestrel DevTools Suite](https://kestreldevtools.site/#software)

---

## Key Features

### 1. Live Status Bar Token & Cost Meter *(Free MIT)*
- Instant BPE-calibrated token estimate (code- & CJK-aware) for the **active file** and **current selection**.
- Live **USD single-pass input cost** across 20+ Dec 2026 flagship & legacy models (`Claude Sonnet 5.5`, `Claude Fable 5.2`, `GPT-6.3 Astra`, `GPT-6.2 Sol`, `Gemini 4 Carbon`, `Gemini 4 Hydrogen`, `DeepSeek V4 Pro`, `DeepSeek V4.1 Flash`, `Qwen4-Max`, `GLM-5.4`, `Kimi K3.1 Pro`, `MiniMax M4`, `Grok 4.7`, plus legacy aliases).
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

### 4. Built-In `tokenguard-mcp` Setup + Shared Pro License
- Click the status bar item (`TokenGuard: Open Action Hub`) to copy a ready-to-paste `mcpServers` JSON snippet for `npx -y tokenguard-mcp mcp`.
- **Shared Pro License (`$19` one-time, no subscription — Card / Apple Pay / Alipay)**: Activating in either the VS Code extension or the CLI stores your activation in `~/.tokenguard/license.json`, unlocking:
  - **Skeleton Compression Mode** (60–85% token reduction keeping signatures, types, imports & exports)
  - **Workspace-Wide Secret & Budget Gate Audit** (with SARIF 2.1.0 export option)
- **How to retrieve & activate your key (3 steps · 3 devices + CI):**
  1. Copy your license key from the **Creem confirmation page** right after checkout (also included in your Creem **receipt email**).
  2. Lost the email? Sign in to the [Creem customer portal](https://www.creem.io/portal/login) with your checkout email to view your order and key anytime.
  3. Paste the key via Command Palette (`TokenGuard: Activate Pro License`) or CLI (`npx tokenguard-mcp activate <KEY>`). Covers up to **3 separate machines** simultaneously (reinstalling on the same machine does not consume a seat; run `npx tokenguard-mcp deactivate` on an old machine before moving to a 4th).

[Get TokenGuard Pro ($19 once)](https://kestreldevtools.site/#software) · [npm (`tokenguard-mcp`)](https://www.npmjs.com/package/tokenguard-mcp) · [GitHub](https://github.com/augustfu-droid/tokenguard-mcp)

---

### Companion Suite by Kestrel DevTools

- **[Agent Usage Radar](https://kestreldevtools.site/radar.html)** (`npx agent-usage-radar ui` · Official MCP Registry): Audit **actual historical token spend, cache hit rates & AIGC credits** across 38+ local AI tools (Codex, Claude Code, Antigravity, Hermes/WSL2, Cursor, Cline/Roo).
- **[RulesLint](https://kestreldevtools.site/rules.html)** (`npx rules-lint` · Official MCP Registry): Catch hidden Unicode backdoors, bloat & conflicts in `CLAUDE.md`, `AGENTS.md` & `.cursorrules`.
- **[MCP Bloat Auditor](https://open-vsx.org/extension/kestrel-devtools/mcp-bloat-vscode)** · **[CiteTruth](https://open-vsx.org/extension/kestrel-devtools/cite-truth-vscode)** · **[Free 2026 LLM Cost Calculator](https://kestreldevtools.site/calc.html)**

---

## Privacy & Security

- **100% local code scanning**: Your source code, diffs, and packed context bundles never leave your machine.
- **Zero telemetry**: No analytics, no crash tracking, no third-party npm runtime dependencies.
- **External requests only when activating/validating a Pro key** (or use offline `TG1.*` Ed25519 keys with zero network calls).
