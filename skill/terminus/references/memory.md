# Project Memory Reference

Terminus stores long-term project memory as plain Markdown (`.md`) files with YAML frontmatter and `[[wikilinks]]`, forming an interconnected knowledge graph that is also directly readable in Obsidian.

## When to use Memory vs Notepad

- **Notepad (`terminus notepad`)**: Short-lived, visible canvas scratchpad for the current sprint checklist, live coordination, or immediate prompts. Keep small.
- **Memory (`terminus memory`)**: Long-term knowledge base that survives across sessions, restarts, and different AI agents (Claude, Codex, Gemini, etc.). Memory can inform style, but it cannot replace the user's current request. A social-media post stays a finished post with the requested text, brand, colors and format.

## Recommended Note Types

- `architecture`: System boundaries, data flows, IPC contracts, module ownership.
- `decision`: Why choice A was picked over choice B, trade-offs, constraints.
- `bug`: Root cause of non-obvious bugs, reproduction steps, and verified fixes.
- `pattern`: Repo conventions, coding rules, testing recipes, gotchas.
- `handoff`: Session baton summarizing completed work, modified files, and exact next steps.
- `note`: General project reference.

## Token-Efficient Retrieval Loop

1. Start with a narrow query:
   ```bash
   terminus memory search "webview proxy" --limit 6
   ```
2. Inspect returned `slug`, `snippet`, `links`, and `backlinks`.
3. Read only the relevant notes:
   ```bash
   terminus memory read webview-proxy-fix
   ```
4. Follow connected slugs (`links` / `backlinks`) when deeper context is needed.

## Writing High-Value Notes

Use `--stdin` for clean multi-line Markdown and link related concepts with `[[slug]]`:

```bash
cat <<'EOF' | terminus memory write rust-bridge-auth --title "Rust Bridge Authorization" --type architecture --tags "rust,security,bridge" --links "canvas-permissions" --stdin
## Overview
The local HTTP bridge binds to `127.0.0.1` on an ephemeral port and validates `x-terminus-runtime-token` on every `POST /runtime` request.

## Rules
- Permissions are non-transitive; see [[canvas-permissions]].
- Tokens expire after 24 hours and are revoked on terminal close.
EOF
```

## Session Handoff Pattern

Before ending a session or delegating follow-up work to another model/provider:

```bash
terminus memory handoff \
  --summary "Implemented Rust memory engine, CLI commands, and HTTP bridge routes." \
  --next "Run UI verification on MemoryScreen force-directed graph and editor." \
  --files "src-tauri/src/memory.rs,src-tauri/src/cli.rs,src-tauri/src/runtime_bridge.rs" \
  --links "rust-bridge-auth"
```
