<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity">
    <img src="assets/icon.png" alt="Lessgravity" width="124">
  </a>
</p>

<h1 align="center">Lessgravity</h1>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-7C3AED?style=for-the-badge" alt="English" /></a>
  <a href="./README.ru.md"><img src="https://img.shields.io/badge/Язык-Русский-1F2937?style=for-the-badge" alt="Русский" /></a>
</p>

<p align="center">
  Cross-AI Agent Harness &amp; Shell (Desktop &amp; Web): built-in <strong>Vanilla</strong> + pluggable harnesses (<strong>Claude Code · Codex · OpenCode · Gemini CLI</strong>),<br>
  isolated sandboxes, standalone MCP, multi-currency quotas, graph orchestrators, and full control over <a href="https://github.com/lesgravity/lessgravity-engine">Lessgravity Engine</a> — with zero SSH.
</p>

<p align="center">
  <a href="https://github.com/lesgravity/Lessgravity/actions/workflows/release-desktop.yml"><img alt="Desktop release" src="https://img.shields.io/github/actions/workflow/status/lesgravity/Lessgravity/release-desktop.yml?style=flat-square&branch=main&label=desktop%20build&labelColor=0e0e12&color=27272e" /></a>
  <a href="https://github.com/lesgravity/Lessgravity/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lesgravity/Lessgravity?style=flat-square&labelColor=0e0e12&color=27272e" /></a>
  <img alt="Electron" src="https://img.shields.io/badge/electron-35-27272e?style=flat-square&labelColor=0e0e12&logo=electron&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/react-19-27272e?style=flat-square&labelColor=0e0e12&logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/typescript-5.8-27272e?style=flat-square&labelColor=0e0e12&logo=typescript&logoColor=white" />
  <a href="https://github.com/lesgravity/lessgravity-engine"><img alt="Engine" src="https://img.shields.io/badge/engine-lessgravity--engine-27272e?style=flat-square&labelColor=0e0e12&logo=docker&logoColor=white" /></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-27272e?style=flat-square&labelColor=0e0e12" /></a>
</p>

<p align="center">
  <a href="#preview">Preview</a> ·
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#connecting-to-the-engine">Connect</a> ·
  <a href="#build-and-releases">Build &amp; Releases</a> ·
  <a href="#project-structure">Structure</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="#license">License</a>
</p>

---

**Lessgravity** is a cross-AI agent harness and desktop (Electron) / web application for working with AI agents, subscriptions, local LLMs, API keys, pluggable CLI harnesses, MCP servers, and isolated sandboxes. The agent core, unified API gateway, account pools, proxies, message queues, and workspace files all live in **[Lessgravity Engine](https://github.com/lesgravity/lessgravity-engine)** (Docker + PostgreSQL on your PC or VPS) — so tasks keep running 24/7 even when you close the client or shut down your computer.

## Preview

<p align="center">
  <img src="assets/demo/01-workspace-harnesses-git.gif" alt="Lessgravity Workspace — 5 CLI Harnesses, Subagents & Expanded Git Diff" width="100%" />
  <br>
  <sub><strong>Agent Workspace &amp; 5 CLI Harnesses:</strong> Vanilla, Claude Code, Codex, OpenCode &amp; Gemini CLI · Parallel Subagents · Plan Tracker · Expanded Git Diff</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo/02-accounts-local-llm.gif" alt="Unified AI Accounts, API Balances & Local Ollama" width="100%" />
      <br>
      <sub><strong>All AI Accounts &amp; Local LLMs</strong> — OAuth subscriptions, API balances &amp; 1-click Local Ollama</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo/03-visual-orchestrator.gif" alt="Visual Graph Orchestrator & Unified API Gateway" width="100%" />
      <br>
      <sub><strong>Visual Graph Orchestrator</strong> — drag-and-drop model routing, quota balancing &amp; auto-failover</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/demo/04-vpn-plugins-mcp.gif" alt="Built-in sing-box VPN Router, Plugins & Standalone MCP" width="100%" />
      <br>
      <sub><strong>sing-box VPN, Plugins &amp; MCP</strong> — 1 IP per provider, native plugins &amp; standalone MCP servers</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/demo/05-quotas-analytics.gif" alt="Live Quotas & Multi-Currency Spend Analytics" width="100%" />
      <br>
      <sub><strong>Live Quotas &amp; Analytics</strong> — real-time 5h/weekly quotas, token charts &amp; multi-currency spend</sub>
    </td>
  </tr>
</table>

## Features

- **Monolith UI (RAL 9017 Traffic Black):** A cohesive, restrained dark aesthetic with tactile layered surfaces, kinetic press/transition physics (`src/motion.ts`), monochrome telemetry, live message footers, and the signature Tensegrity-L mark — free of visual or textual clutter.
- **In-Chat Harness Platform:** Use Lessgravity as your primary agent harness via the built-in **Vanilla** engine (default), or switch right next to the model selector to **Claude Code**, **OpenAI Codex**, **OpenCode**, and **Gemini CLI** (inside an isolated Engine sandbox or locally on your PC via PC Bridge) with automatic integration of [lessgravity-harness-plugin](https://github.com/lesgravity/lessgravity-harness-plugin). Every harness runs through the engine's unified gateway and model routing.
- **Agent Workspace, Subagents & Fast Search:** Projects and sessions, live timeline of structured step reasoning/intent and streaming previews, automatic `liveRun` recovery on reload, plan tracker, interactive prompts (`session_ask_user`), prompt templates, subagents with per-agent model selection, mini-chat tabs, full-content search/sorting and peer collaboration, a *Pull Message* queue with drag-and-drop reordering, and fast windowed history navigation for huge chats.
- **Sandbox, Git, Previews & Terminals:** Shared project workspace with native read-only attachment mounting (`/lg-temp`), built-in multi-repo Git panel (sandbox + PC repos with diff stats), native previews for images, media, and code, OS-level drag-and-drop from sandboxes, and persistent ANSI multi-terminals (sandbox, local PC with live background-task tracking, and SSH).
- **Multi-PC & Synced Personal Settings:** PC Bridge connects any number of computers to a single account — the agent sees the connected machines, selects the right one, and knows which PC sent a request. Project folders are configured per PC (empty = app-managed private workspace). Personal settings are stored on the server and synced across Desktop and Web; server-wide options live in the **Admin** section. The Web UI is mobile-friendly.
- **Plugins, Standalone MCP & Harnesses:** A unified hub for native Lessgravity plugins (`lessgravity-plugin.json`), standalone MCP servers, and installed harness containers with their own native plugins. Includes automatic GitHub icon fetching, capability tags, search sorting (`stars / updated / relevance / forks`), pagination, and a built-in configuration editor.
- **1-Click Local LLMs:** Automatic discovery of running local LLM APIs (`Ollama`, `LM Studio`, `vLLM`, `llama.cpp`, etc.) simultaneously on the Engine host and on the user's PC.
- **Import Sessions & Projects from PC:** Migrate conversations and files (copying working directories into isolated storage) from Claude Code, ZCode, GitHub Copilot, Antigravity IDE, OpenAI Codex CLI, and Gemini CLI with deduplication.
- **Quota Dashboard & Multi-Currency Analytics:** Inline account stats, live quotas (5h + weekly), balances, 24h / 7d / 14d spend, live FX currency switching (`$ USD`, `₽ RUB`, `¥ CNY`, `€ EUR`), prompt-cache accounting, and exact GitHub Copilot AI credit tracking.
- **Graph Orchestrators & Unified Model Catalog:** Unify all subscriptions, APIs, and local models (Antigravity, Claude, Codex, Copilot, Gemini, GLM, Kimi, ZCode, DeepSeek, OpenRouter, xAI, Ollama/Local) with a visual orchestration graph (Planner → Worker → Reviewer → Fast).
- **Accounts, Multi-Token Keys & Proxy Router (`sing-box` / `xray`):** External OAuth 2.0, multi-token user API keys with expiry dates and token limits, strict "1 egress IP per provider" isolation, subscription HWID control (`x-hwid`), country pinning, Canary probing, DoH, and bypass rules.
- **Updates & Server Management Without SSH:** Two-part versions (`2.49`…), single-download in-place client updates, local Docker stack launcher (persisting data in the host AppData directory), and one-click server self-updates with automatic rollback directly from Settings (`⌘,`).

## Quick Start

Requires **Node.js 22+** and (for running the Engine locally) **Docker Desktop**.

```bash
git clone https://github.com/lesgravity/Lessgravity.git
cd Lessgravity
npm ci

npm run dev:web       # Web UI only: http://127.0.0.1:5173
npm run dev           # Electron desktop app + Vite
```

## Connecting to the Engine

| Scenario | What You Need |
| --- | --- |
| **Local Docker** | Start Docker Desktop → click "Run Locally in Docker" in the client; the container, PostgreSQL, `.env`, and admin credentials are provisioned automatically |
| **Self-Hosted Server (VPS)** | Engine URL (`http://host:8787`) + `LESSGRAVITY_ADMIN_KEY` from the server's `.env` |
| **Restricted User Access** | Engine URL + User API Key (`lg_usr_...`) with per-user quotas and personal accounts |

To launch the Engine manually, see [lessgravity-engine → Quick Start](https://github.com/lesgravity/lessgravity-engine#quick-start).

## Build and Releases

```bash
npm run typecheck      # Type-check React + Electron
npm run build          # vite (web) + tsc (electron) -> dist/, dist-electron/

npm run package:mac    # .dmg / .zip (Apple Silicon, arm64)
npm run package:win    # .exe (portable)
npm run package:linux  # AppImage + .deb
```

CI (`.github/workflows/release-desktop.yml`) runs type checks, builds Windows / Linux / macOS artifacts using two-part versions (`v2.49`…), publishes a GitHub Release, and triggers a rebuild of the embedded Web UI inside the `lesgravity/lessgravity-engine` Docker image.

> **macOS note:** GitHub Release builds are ad-hoc signed without paid Apple Developer Notarization. If macOS Gatekeeper blocks a downloaded `.dmg`/`.zip` on first launch, clear the browser quarantine flag after copying `Lessgravity.app` to `/Applications`:
> ```bash
> /usr/bin/xattr -cr /Applications/Lessgravity.app
> ```

## Project Structure

```text
├── assets/                   # Signature Tensegrity-L icon (icon.png) & README demo GIFs (demo/)
├── build/                    # Packaged app icons (.icns / .ico / .png)
├── electron/
│   ├── main.ts               # Window lifecycle, IPC, menus, native drag-and-drop, auto-updater
│   ├── docker-manager.ts     # Local Docker stack (Engine + PostgreSQL) and image cleanup
│   ├── pc-bridge-client.ts   # Server <-> PC WebSocket bridge, terminals, and local harness runner
│   ├── pc-file-tools.ts      # Token-efficient file operations on the user's PC
│   ├── local-api-scanner.ts  # Auto-discovery of local LLM APIs on the user's PC
│   ├── session-importer.ts   # Scanner & importer for third-party AI client sessions and projects
│   ├── updater.ts            # Desktop update checks and safe in-place updates
│   ├── oauth-helper.ts       # Local OAuth callback server for the system browser
│   ├── plugin-runtime.ts     # Download and storage of desktop plugin assets
│   └── preload.ts            # Secure contextBridge preload script
├── src/
│   ├── api.ts                # Engine HTTP/WS client and currency formatting
│   ├── motion.ts             # Kinetic animation and tactile interaction engine
│   ├── version.ts            # Two-part client version and MAJOR compatibility checks
│   ├── App.tsx               # Navigation, auto-updates, command palette
│   └── components/
│       ├── PluginsView.tsx               # Vanilla + harness containers, standalone MCP, search/sort, config
│       ├── SettingsModal.tsx             # Unified settings modal and dynamic plugin forms
│       ├── DashboardView.tsx + quota/    # Quota dashboard and monochrome charts
│       ├── AccountsView.tsx + accounts/  # Accounts, inline stats, local APIs, OAuth, quotas
│       ├── GatewayView.tsx + orchestrator/ # AI gateway, multi-token keys, snippets & graph orchestrator
│       ├── ConnectScreen / ProxiesView / MonitorView / AdminView
│       └── workspace/                    # Chat, harness selector, Git, templates, queue, terminals, subagents, sandbox
└── scripts/                  # Electron launch and release packaging scripts
```

## Links & Community

- **Server Engine:** [lesgravity/lessgravity-engine](https://github.com/lesgravity/lessgravity-engine) · image [`ghcr.io/lesgravity/lessgravity-engine`](https://github.com/lesgravity/lessgravity-engine/pkgs/container/lessgravity-engine)
- **Multi-Harness Integration Plugin:** [lesgravity/lessgravity-harness-plugin](https://github.com/lesgravity/lessgravity-harness-plugin)
- **Required Antigravity Plugin (auto-installed):** [lesgravity/antigravity-fix](https://github.com/lesgravity/antigravity-fix)
- **Telegram Bot (Server Plugin):** [lesgravity/lessgravity-tg-bot](https://github.com/lesgravity/lessgravity-tg-bot)
- **Plugin Authoring Skills:** [lesgravity/lessgravity-plugin-skills](https://github.com/lesgravity/lessgravity-plugin-skills)
- **Client Releases:** [GitHub Releases](https://github.com/lesgravity/Lessgravity/releases)
- **Contributing & Policies:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) · [Security Policy](https://github.com/lesgravity/.github/blob/main/SECURITY.md)

## License

[MIT](./LICENSE).

---

Lessgravity is an independent open-source project and is not affiliated with Anthropic, Google, OpenAI, GitHub, or DeepSeek; all trademarks belong to their respective owners.
