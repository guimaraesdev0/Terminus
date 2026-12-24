const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { getChannel } = require('./release-settings.cjs');

const rootDir = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8'));

function detectBranch() {
  if (process.env.GITHUB_REF_NAME) return process.env.GITHUB_REF_NAME.trim();
  if (process.env.TERMINUS_BRANCH) return process.env.TERMINUS_BRANCH.trim();
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { cwd: rootDir, encoding: 'utf-8' }).trim();
  } catch {
    return 'main';
  }
}

function resolveReadmeChannel(branch) {
  if (process.env.TERMINUS_RELEASE_CHANNEL === 'stable' || process.env.TERMINUS_RELEASE_CHANNEL === 'canary') {
    return process.env.TERMINUS_RELEASE_CHANNEL;
  }
  return branch === 'main' ? 'stable' : 'canary';
}

function generateReadme({ version, branch, channel }) {
  const identity = getChannel(channel);
  const isCanary = channel === 'canary';
  const iconPath = `./public/${identity.iconFile}`;
  const accentHex = isCanary ? 'facc15' : 'a78bfa';
  const channelLabel = isCanary ? 'canary' : 'stable';
  const targetBranch = branch === 'main' ? 'main' : 'staging';

  return `<div align="center">
  <img src="${iconPath}" alt="${identity.productName}" width="96" height="96" />

  <h1>${identity.productName}</h1>

  <p>
    <strong>Local-first, canvas-native desktop runtime for orchestrating AI coding agents, terminals, browser portals, and Android devices.</strong>
  </p>

  <p>
    <a href="./package.json"><img src="https://img.shields.io/badge/version-${encodeURIComponent(version)}-${accentHex}?style=flat-square&labelColor=121214" alt="Version ${version}" /></a>
    <a href="https://github.com/guimaraesdev0/Terminus/tree/${targetBranch}"><img src="https://img.shields.io/badge/channel-${channelLabel}-${accentHex}?style=flat-square&labelColor=121214" alt="Channel ${channelLabel}" /></a>
    <a href="https://terminusdev.app/downloads"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-27272a?style=flat-square&labelColor=121214" alt="Platforms" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-27272a?style=flat-square&labelColor=121214" alt="MIT License" /></a>
  </p>

  <p>
    <a href="https://terminusdev.app">Website</a>
    <span>&nbsp;·&nbsp;</span>
    <a href="https://terminusdev.app/downloads">Downloads</a>
    <span>&nbsp;·&nbsp;</span>
    <a href="https://terminusdev.app/articles">Articles &amp; Changelog</a>
    <span>&nbsp;·&nbsp;</span>
    <a href="https://terminusdev.app/feedback">Feedback &amp; Bug Reports</a>
  </p>
</div>

---

## Overview

**Terminus** is a cross-platform desktop runtime built with React, TypeScript, Rust, and Tauri. Instead of isolating AI coding CLIs in disconnected terminal tabs, Terminus places real shells, AI agents, browser portals, Android emulators, and shared scratchpads onto a single infinite spatial canvas.

Every node on the canvas operates locally on your machine. Permissions between nodes are defined visually by the connections you draw on the canvas and enforced at the runtime level through cryptographically scoped session tokens and the bundled \`terminus\` CLI.

---

## Core Capabilities

### Spatial Infinite Canvas
- Arrange terminal sessions, AI workers, browser portals, Android devices, and plain-text notepads side by side on a persistent 2D workspace.
- Pan, zoom toward the cursor, fit all nodes to viewport, or snap panels into a structured grid.
- Canvas state, layout coordinates, node connections, and active agent sessions are persisted locally per project and restored automatically on launch.

### Graph-Scoped CLI Control Plane
- Every terminal spawned inside Terminus receives an isolated runtime token (\`TERMINUS_SESSION\`) and has the \`terminus\` CLI automatically injected into its \`PATH\`.
- Access control is strictly determined by the canvas graph: a node can only inspect, write to, or control panels directly connected to it.
- Permissions are non-transitive and enforced by the local HTTP Runtime Bridge (\`127.0.0.1\`).

### Multi-Provider AI Agent Orchestration
- Assign any terminal node a runtime role: \`shell\`, \`worker\`, or \`orchestrator\`.
- Connect an **Orchestrator** to multiple **Worker** nodes across different AI providers to decompose tasks, run parallel implementation and QA flows, and verify results.
- Create reusable **Agent Profiles** with custom instructions and role constraints without modifying your repository's \`AGENTS.md\` or \`CLAUDE.md\` files.

### Embedded Chromium Browser Portals (CDP)
- Launch isolated, persistent Chromium panels directly on the canvas (\`terminus browser open\`).
- Agents can take indexed DOM snapshots (\`snapshot\`), click elements, fill inputs, evaluate expressions, capture screenshots as verification evidence, and configure per-panel HTTP/SOCKS proxies or custom User-Agents.
- Built-in Chrome DevTools Protocol (CDP) network recorder lets agents inspect HTTP status codes, headers, request payloads, and failed API calls (\`terminus browser network\`).

### Android Device & Emulator Portals (ADB)
- Stream and control physical Android devices or emulators over ADB directly on the canvas (\`terminus android open\`).
- Agents can inspect the native UI accessibility tree (\`terminus android ui\`), tap by text or resource ID, type text, swipe, launch/install APKs, filter \`logcat\` errors, and capture screenshots.
- Includes background GPS location and route simulation (straight-line, OSRM road routing, or GPX/KML playback).

### Shared Canvas Notepads
- Lightweight plain-text blocks (\`terminus notepad\`) that can be linked to multiple terminals simultaneously.
- Used for shared to-do checklists, architecture notes, execution plans, and user prompts without polluting terminal scrollback.

### Evidence-Driven Missions
- Define structured objectives with explicit acceptance criteria and task breakdowns.
- Orchestrators create tasks, delegate work to connected workers, attach verification evidence (test outputs, screenshots, logs), and submit structured completion reports.

### Token Telemetry & Local Voice Input
- **Token Usage Auditing**: Reads local agent session transcripts to normalize input, output, cache read/write, and reasoning token metrics per node and per provider.
- **Offline Speech-to-Text**: Built-in local voice transcription powered by Whisper ONNX (\`@huggingface/transformers\`) to dictate prompts directly into terminals or notepads without external cloud APIs.

---

## Supported Agent Providers

Terminus integrates with your existing local CLI installations and credentials:

| Provider | Default Command | Session Discovery & Resume |
| :--- | :--- | :--- |
| **Claude Code** | \`claude\` | Session UUID tracking + \`--resume\` transcript restoration |
| **OpenAI Codex** | \`codex\` | Session store discovery + \`codex resume\` |
| **Google Gemini CLI** | \`gemini\` | Session store discovery + \`--resume\` |
| **OpenCode** | \`opencode\` | Session store discovery + \`--session\` |
| **Cursor Agent** | \`cursor-agent\` | Chat session creation + \`--resume\` |
| **Antigravity** | \`agy\` | Conversation store discovery + \`--conversation\` |
| **Kimi Code** | \`kimi\` | Session UUID tracking + \`--session\` |
| **Grok Build** | \`grok\` | Session UUID tracking + \`--resume\` |
| **GitHub Copilot CLI** | \`copilot\` | Session UUID tracking + \`--session-id\` |
| **Custom CLI** | User-defined | Template variables \`{promptFile}\` and \`{prompt}\` |

---

## \`terminus\` CLI Overview

Inside any Terminus terminal, agents and users can query and control connected canvas nodes using the \`terminus\` command:

\`\`\`bash
# Identity & connected graph
terminus whoami
terminus graph

# Terminal & worker control
terminus terminal open --name backend --role worker --provider claude
terminus terminal write <panelId> "Implement retry backoff and run unit tests"
terminus terminal read <panelId> --tail 60
terminus terminal key <panelId> ctrl-c

# Browser automation & CDP network inspection
terminus browser open http://localhost:3000 --name web-app
terminus browser snapshot <panelId>
terminus browser click <panelId> 4
terminus browser network <panelId> --failed
terminus browser screenshot <panelId>

# Android device automation over ADB
terminus android devices
terminus android open emulator-5554
terminus android ui <panelId>
terminus android tap <panelId> --text "Sign in"
terminus android logcat <panelId> --priority E --lines 50

# Shared canvas notepads
terminus notepad open --name "Sprint Checklist"
terminus notepad read <notepadId> --raw
terminus notepad append <notepadId> "- [x] API contract verified"

# Orchestrator missions
terminus mission active
terminus mission task-create <missionId> --rev 1 --title "Verify auth flow" --assign <workerId>
terminus mission task-update <missionId> <taskId> --rev 2 --status completed --evidence "All 18 tests passing"
\`\`\`

---

## Architecture & Repository Structure

\`\`\`text
.
├── src-tauri/
│   ├── src/                        # Rust + Tauri backend, PTY manager, HTTP Runtime Bridge, native CLI
│   └── tauri.conf.json             # App identity, window, and bundle configuration
├── public/
│   ├── prod-icon.png               # Stable channel application icon (main)
│   └── canary-icon.png             # Canary channel application icon (staging)
├── scripts/
│   ├── run-tauri.cjs               # Starts Tauri with the local Cargo toolchain
│   ├── prepare-release.cjs         # Channel icon resampler and build asset generator
│   ├── release-settings.cjs        # Channel identity and version resolver (stable vs canary)
│   ├── set-release-version.cjs     # Writes the release version into package.json, Cargo.toml, and tauri.conf.json
│   ├── prepare-tauri-release.cjs   # Applies channel identity to the Tauri bundle
│   ├── collect-tauri-artifacts.cjs # Renames Tauri bundles to the GitHub Release / landing filenames
│   └── sync-readme.cjs             # Synchronizes README icon, channel badge, and package.json version
├── skill/
│   └── terminus/                   # Built-in agent skill and CLI command reference installed into harness
└── src/
    ├── tauriBridge.ts              # Maps window.ipcRenderer onto Tauri IPC
    ├── components/                 # Spatial canvas nodes (Terminal, Browser, Android, Notepad) & UI
    ├── domain/                     # Zod schemas for runtime sessions, missions, profiles, and settings
    ├── screens/                    # Workspace canvas, Missions, Memory, Agents, Usage, and Settings screens
    └── utils/                      # Layout math, auto-update client, hotkeys, and speech services
\`\`\`

---

## Development & Build

### Prerequisites
- **Node.js** 20 or newer
- **npm** 10 or newer
- **Rust** stable, with the Tauri v2 platform prerequisites
- **ADB** (optional, required only for Android device nodes)

### Local Development

\`\`\`bash
# Install dependencies
npm install

# Start the Vite renderer and the Rust + Tauri desktop app
npm run dev
\`\`\`

### Verification & Production Packaging

\`\`\`bash
# Run release identity and icon pipeline tests
npm run release:test

# Synchronize README badges and channel icon with package.json
npm run readme:sync

# Type-check the renderer and package the native Tauri installer
npm run build
\`\`\`

---

## Release Channels

Terminus uses a two-channel release pipeline configured in [\`scripts/release-settings.cjs\`](./scripts/release-settings.cjs):

| Branch | Channel | Product Name | Icon | Versioning |
| :--- | :--- | :--- | :--- | :--- |
| \`main\` | **Stable** | Terminus | \`public/prod-icon.png\` | Exact \`package.json\` version (\`vX.Y.Z\`) |
| \`staging\` | **Canary** | Terminus Canary | \`public/canary-icon.png\` | Prerelease build (\`vX.Y.Z-canary.<run>\`) |

Both channels can be installed side by side on the same machine with isolated application IDs and user data directories.

---

## License

Licensed under the [MIT License](./LICENSE).
`;
}

const branch = detectBranch();
const channel = resolveReadmeChannel(branch);
const content = generateReadme({ version: pkg.version, branch, channel });
const readmePath = path.join(rootDir, 'README.md');
fs.writeFileSync(readmePath, content, 'utf-8');
console.log(`Synced README.md for branch "${branch}" (channel: ${channel}, version: ${pkg.version})`);
