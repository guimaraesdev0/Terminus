# Terminus Agent

> A local-first, canvas-based desktop runtime for orchestrating AI coding agents, terminals, browser panels, and evidence-driven missions through a scoped MCP control plane.

Terminus Agent turns a development workspace into a visual orchestration environment. Arrange terminals, browser panels, notes, and directed connections on a persistent canvas; assign structured missions; and let an authorized Codex orchestrator coordinate connected workers through the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/).

The project is currently an early-stage MVP (`0.0.1`) intended for local development and experimentation.

## Screenshots

### Home

![Terminus Agent home screen](./images/front.png)

The project launcher provides quick access to recent workspaces, project creation, and local directory attachment.

### Runtime Canvas

![Terminus Agent runtime canvas with connected agent and browser nodes](./images/panel.png)

The runtime canvas displays orchestrators, worker agents, browser panels, and the directed connections that define control boundaries.

## Highlights

- **Visual runtime canvas** - arrange shell and Chromium panels with automatic or manual layouts.
- **Multi-agent workflows** - run Codex, Claude Code, OpenCode, Kimi Code, or custom commands as workers.
- **Scoped orchestration** - Codex and OpenCode orchestrators and workers control only nodes connected by outgoing graph edges; missions are orchestrator-only.
- **Mission tracking** - define objectives, acceptance criteria, priorities, tasks, lifecycle states, evidence, and final reports.
- **Persistent workspaces** - restore runtime layouts and project state from the local `.terminus` directory.
- **Integrated terminals** - interact with real pseudo-terminal sessions powered by `node-pty` and xterm.js.
- **Browser panels** - create Chromium panels and manage their names and target URLs.
- **Local voice input** - transcribe microphone input on-device with Whisper models.
- **Desktop integration** - configurable notifications, themes, system tray behavior, and native builds.

## How It Works

```mermaid
flowchart LR
    U[User] --> D[Terminus Desktop App]
    D --> C[Persistent Runtime Canvas]
    D --> M[Mission Store]
    D <--> B[Local Runtime Bridge]
    O[Codex Orchestrator] <--> S[Terminus MCP Server]
    S <--> B
    O -->|directed, authorized edge| W[Worker Terminal]
    O -->|directed, authorized edge| P[Browser Panel]
```

The Electron main process owns native capabilities such as PTY sessions, persistence, notifications, and the local runtime bridge. The React renderer provides the project, mission, settings, and canvas interfaces. A separate MCP server exposes project, filesystem, mission, terminal, graph, and browser-panel operations to orchestrators and to scoped workers.

Each scoped session (orchestrator or worker) receives an in-memory token bound to its project and source node. Permissions are direct and non-transitive: a node may control only the nodes returned by `terminus_graph_list_connected`. MCP configuration is injected into the Codex or OpenCode process for that session and does not modify the user's global configuration.

## Technology Stack

| Area | Technology |
| --- | --- |
| Desktop runtime | Electron 30 |
| User interface | React 18, TypeScript, Vite, Tailwind CSS |
| Terminal | node-pty, xterm.js |
| Layout and motion | react-grid-layout, Framer Motion |
| Control plane | Model Context Protocol SDK, Zod |
| Local speech-to-text | Hugging Face Transformers, Whisper |
| Packaging | electron-builder |

## Prerequisites

- [Node.js](https://nodejs.org/) 20 LTS or newer (recommended)
- npm
- At least one supported agent CLI installed and authenticated if you plan to run agent workers

The available providers are Codex, Claude Code, OpenCode, Kimi Code, and custom shell commands. Codex and OpenCode are the only providers supported in the orchestrator role.

## Quick Start

```bash
git clone <repository-url>
cd terminus-agent
npm install
npm run mcp:build
npm run dev
```

`npm run dev` starts the Vite development server and launches the Electron application. Use the Electron window—not only the Vite URL—when working with PTY, IPC, and embedded Chromium features.

## First Workflow

1. Create or open a Terminus project.
2. Open **Missions**, create a mission, and mark it as active.
3. Open **Runtime** and add the terminals and browser panels needed for the workflow.
4. Right-click a terminal and select **Configure Agent**.
5. Configure one terminal as a worker with the desired provider.
6. Configure a Codex terminal as the orchestrator.
7. Draw directed connections from the orchestrator to every node it is allowed to control.
8. Start the orchestrator and verify the injected Terminus tools with `/mcp` in Codex.
9. Ask the orchestrator to execute the active mission. It can create tasks, dispatch work, collect evidence, submit a report, and transition the mission.

## Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite and Electron development environment |
| `npm run mcp:build` | Compile the MCP server into `dist-mcp` |
| `npm run mcp:start` | Start the compiled MCP server over stdio |
| `npm run mcp:agent` | Start the MCP launcher with automatic project discovery |
| `npm run mcp:dev` | Build and start the MCP server |
| `npm run lint` | Run ESLint with zero warnings allowed |
| `npm run preview` | Preview the production renderer build |
| `npm run build` | Type-check, build, and package the desktop application |

For a complete local verification pass:

```bash
npm run lint
npx tsc --noEmit
npm run mcp:build
npx vite build
```

## Project Structure

```text
terminus-agent/
├── electron/          # Electron main process, preload, and native services
├── mcp/               # MCP server, tools, services, and launcher
├── public/            # Static renderer assets
├── src/               # React application, screens, components, and domain models
├── electron-builder.json5
├── package.json
└── vite.config.ts
```

Project-specific runtime data is stored locally under `.terminus/` inside each managed project. This includes configuration, missions, active-mission state, memory, agent definitions, and the persisted runtime session. Generated `.terminus` data should be reviewed before committing because it may describe local paths or workflow context.

## MCP Capabilities

The MCP server currently exposes tools in the following areas:

- server capability discovery;
- project inspection and scaffolding;
- project-scoped memory and text-file operations;
- agent definition discovery;
- connected-node graph inspection;
- terminal creation, buffer reading, input, and closure;
- browser-panel creation, URL updates, renaming, closure, and full page automation (snapshots, element inspection, clicks, typing, selection, navigation, JavaScript evaluation, screenshots, and console access);
- mission creation, updates, lifecycle transitions, task tracking, evidence, and reports.

See [`mcp/README.md`](./mcp/README.md) for the current tool inventory and MCP-specific development notes.

## Security Model

- The runtime bridge is local to the desktop application.
- Orchestrator credentials are held in memory and scoped to a project and source node.
- Directed graph permissions are not transitive.
- Workers receive a scoped MCP server that can control only their directly connected panels; mission tools remain orchestrator-only.
- Codex and OpenCode MCP settings are injected through ephemeral process overrides rather than written to global configuration.
- Filesystem tools validate paths against the selected project root.

Treat custom worker commands and agent CLIs as trusted local processes: they execute with the permissions of the current operating-system user.

## Current Limitations

- Browser automation operates on the visible `<webview>` panel; hidden or minimized panels may not render for `capturePage`, and pages inside `iframe`/shadow DOM are not covered by the main-document snapshot.
- Only Codex and OpenCode receive MCP injection, in both the orchestrator and worker roles. Other supported providers run as plain workers without MCP.
- Worker delegation uses PTY input and output rather than a structured provider-agnostic dispatch protocol.
- A complete policy engine, durable run recovery, idempotent dispatch, comprehensive audit logging, and signed distribution are not yet implemented.
- Automated test coverage and CI workflows are not yet included in the repository.

## Contributing

This repository does not yet include formal contribution guidelines. Before submitting a change, keep it focused, run the verification commands above, and document any user-visible behavior or MCP contract changes.

## License

No license file is currently included. Until a license is added, all rights remain with the copyright holder and reuse is not automatically granted.
