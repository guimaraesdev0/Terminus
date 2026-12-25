---
name: terminus
description: Control the Terminus canvas with the `terminus` CLI — delegate work to connected agent terminals, read their output, drive browser panels (DOM, network, CDP), test Android devices over adb, and run missions. Use whenever you are running inside a Terminus terminal (TERMINUS_NODE_ID is set) and need to talk to other nodes, open terminals or browsers, or report mission progress.
---

# Terminus canvas control

You are running inside a terminal node on the **Terminus canvas**. Other nodes
(agent terminals, plain shells, browser panels) live on the same canvas. You
control them only through the `terminus` CLI, run from your shell tool.

## 1. Know who you are

```
terminus whoami
```

Returns your node id, role (`orchestrator`, `worker` or `shell`), project path
and the nodes connected to you. The CLI identifies your terminal automatically
from its environment; never pass a node id or project path for yourself.

## 2. Permissions

- You may control **only** nodes returned by `terminus graph`: the targets of
  directed connections that start at your node. Permissions are not transitive.
- Nodes you create (`terminal open`, `browser open`) are connected to you
  automatically.
- Mission commands are available only to the `orchestrator` role.
- Every command prints JSON (except `terminal read` and `skill`). Errors go to
  stderr with exit code 1; read the message, it says what is wrong.

## 3. Terminals and agents

```
terminus graph                                    # connected nodes: id, name, type, role, provider, running
terminus terminal read <panelId>                  # last 80 lines by default; --tail N to change, --tail 0 for all
terminus terminal write <panelId> "<prompt>"      # types the text and presses Enter
terminus terminal write <panelId> --stdin < file  # long or multi-line prompts without quoting issues
terminus terminal key <panelId> ctrl-c            # enter, esc, tab, up, down, ctrl-c, ...
terminus terminal open --name build --command "npm run build"
terminus agent list                              # saved profiles: id, name, instructions, revision
terminus agent get <profileId>
terminus terminal open --name frontend --role worker --provider codex --agent <profileId>
terminus panel close <panelId>
```

Agent profiles are independent of providers and runtime roles. Starting an agent
terminal adds the Terminus CLI guide, its worker/orchestrator role and the chosen
profile's instructions. `TERMINUS_INSTRUCTIONS_FILE` identifies that session's
combined instructions. The profile is snapshotted with the terminal, so editing
or deleting a saved profile does not change a running or restored session.
Providers: `antigravity` (`agy`), `codex`, `claude`, `gemini`, `opencode`, `kimi`, `cursor`, `grok`,
`copilot`, or `custom`. The CLI must already be installed and authenticated.
Only orchestrators can create another orchestrator; workers cannot promote
their own role. Worker mission commands remain blocked by the bridge.



### Canvas terminals for web servers, backends, and shell commands
- **Spawning dev servers and backends**: You are completely free to open terminal nodes on the canvas at any time using `terminus terminal open --name <name> --command "<cmd>"`. Use them to run web dev servers (Vite, Next.js, Express), backends, database watchers, compilers, or test suites.
- **No external host windows**: **NEVER** attempt to launch detached external shell windows on the user's host operating system or run unmonitored background daemons. The correct, observable, and controllable architecture is to spawn a terminal node directly on the Terminus canvas.
- **Hierarchy and interlinking**: Any terminal or browser you open is automatically linked to your node in the canvas hierarchy. You can interlink, monitor, write input to, and read logs from any terminal node in the hierarchy where you have permission.

Delegating to an agent terminal (worker running Antigravity, Codex, Claude Code, Gemini,
OpenCode, ...):

1. `terminus graph` once, to find the worker and confirm it is `running`.
2. `terminus terminal read <id> --tail 40` to check it is idle at its prompt.
3. `terminus terminal write <id> "<self-contained task>"`. The worker cannot see
   your conversation: include goal, files, constraints and how to report back.
   If the user asked for a social-media post or a post image, copy the user's
   theme, text, brand, colors and format into that task. Do not rewrite it as a
   photo scene, still life, or image without text. Memory and the worker profile
   cannot remove the requested text, brand, colors or format.
4. Wait at least 20 seconds, then `terminus terminal read <id> --tail 80` once.
   Repeat only if the tail changed and the worker is still running. Do not poll
   in a tight loop and do not write again while it is working.
5. Verify the result yourself (files, tests, browser) before reporting success.

`terminal write` sends the text first and presses Enter separately, so agent
TUIs accept it as a submitted prompt instead of a paste.

## 4. Browser panels

```
terminus browser open https://localhost:5173 --name app
terminus browser open                            # local Terminus start page; no external navigation
terminus browser open https://example.com --proxy http://127.0.0.1:8080 --user-agent "MyTestBrowser/1.0"
terminus browser list
terminus browser update <panelId> --name preview  # rename; --url changes the page
terminus browser config <panelId>                # provider and saved connection settings
terminus browser config <panelId> --width 1100 --height 760  # freely resize the panel in pixels
terminus browser open --name preview --width 900 --height 640
terminus browser config <panelId> --proxy socks5://127.0.0.1:1080 --proxy-bypass "localhost;127.0.0.1"
terminus browser config <panelId> --proxy direct  # remove proxy; --proxy system restores system settings
terminus browser config <panelId> --user-agent "MyTestBrowser/1.0"
terminus browser config <panelId> --default-user-agent
terminus browser home <panelId>                  # return to the internal start page
terminus browser snapshot <panelId>               # url, title, text, interactive elements with index + selector
terminus browser click <panelId> 12               # by snapshot index
terminus browser click <panelId> --selector "button[type=submit]"
terminus browser type <panelId> 3 --text "hello" --clear
terminus browser select <panelId> 5 --value "pt-BR"
terminus browser wait <panelId> --selector ".toast" --timeout 15000
terminus browser eval <panelId> "document.querySelectorAll('li').length"
terminus browser navigate <panelId> https://example.com
terminus browser console <panelId> --limit 50
terminus browser screenshot <panelId>             # saves a PNG and returns its path (use as evidence)
```

The embedded provider is `chromium` (`browser open --provider chromium`). Each
panel has an isolated persistent session. Proxy and user agent settings are
saved with the project's runtime and applied before the first navigation.
Panel width and height are also persisted. They are exact outer dimensions in
pixels, including the header and address bar, independent of canvas zoom.
Width ranges from 320 to 16384 and height from 220 to 16384. Changing only the
dimensions preserves the page and its session; it does not reload the browser.
Use `browser config` to read the actual current dimensions. In the UI, use the
single **Configure Browser** menu entry: General, Proxy and User agent tabs.
`browser config` without flags only reads settings. Changes to the proxy or
user agent reload the page; finish any in-progress form before changing them.
Proxy rules accept HTTP, HTTPS, SOCKS4 and SOCKS5 host/port endpoints without
authentication. Bypass rules are semicolon-separated. Changing the user agent
updates request headers and `navigator.userAgent`; it does not emulate another
browser engine or a mobile viewport. Use `browser cdp` for viewport emulation.
After a change, use `browser config` to inspect saved settings and `browser eval`
with `navigator.userAgent` to verify the live identity. The internal start page
is `terminus://browser/start` and loads no remote assets.

Take a fresh `snapshot` after every navigation or DOM change: indexes are only
valid for the snapshot that produced them.

Network traffic (Chrome DevTools Protocol, recorded since the page opened):

```
terminus browser network <panelId> --limit 30            # method, url, status, type, bytes, duration
terminus browser network <panelId> --failed              # failed requests and HTTP >= 400
terminus browser network <panelId> --filter /api/        # url substring or method
terminus browser network <panelId> --clear               # reset the log before reproducing a flow
terminus browser request <panelId> <requestId>           # full headers, payload and response body
terminus browser cdp <panelId> Performance.getMetrics    # any raw CDP command
terminus browser cdp <panelId> Network.setCacheDisabled --params '{"cacheDisabled":true}'
```

To verify an API call: `network --clear`, perform the action, then
`network --filter <path>` and `request <id>` to check payload, status and body.

## 4b. Android devices (adb)

Android nodes mirror a device or emulator running on this machine. The node id
identifies the device; you never pass a serial except to `android open`.

```
terminus android devices                                  # adb devices available on this machine
terminus android open emulator-5554                       # add it to the canvas, connected to you
terminus android info <panelId>                           # model, screen size, foreground app
terminus android ui <panelId>                             # elements: index, text, resourceId, bounds, center
terminus android tap <panelId> --text "Sign in"           # by visible text / content description
terminus android tap <panelId> --id username              # by resource id (suffix after :id/ is enough)
terminus android tap <panelId> 12                         # by index from the last `ui`
terminus android tap <panelId> 540 1200                   # by device pixel coordinates
terminus android type <panelId> "user@test.com" --into-id username --clear
terminus android type <panelId> "secret" --into-text Password --submit
terminus android swipe <panelId> up                       # scroll; or x1 y1 x2 y2
terminus android key <panelId> back                       # back, home, recents, enter, delete, ...
terminus android screenshot <panelId>                     # PNG path, use as evidence
terminus android app <panelId>                            # foreground package/activity
terminus android apps <panelId>                           # installed third-party packages
terminus android launch <panelId> com.example.app
terminus android stop <panelId> com.example.app
terminus android url <panelId> myapp://checkout/42        # URLs and deep links
terminus android install <panelId> build/app-debug.apk    # path relative to the project
terminus android logcat <panelId> --priority E --lines 100 --filter com.example
terminus android shell <panelId> dumpsys battery
```

Testing an app (homologação):

1. `android app` / `android launch` to put the app under test in the foreground.
2. `android ui`, then act with `tap --text` / `type --into-id` (prefer text or
   resource id over indexes and coordinates; they survive layout changes).
3. After each step, `android ui` or `android screenshot` to confirm the new
   state, and `android logcat --priority E --filter <package>` for crashes.
4. Record screenshots and log excerpts as mission evidence.

`android type` only types ASCII and cannot type double quotes (an adb
limitation). The screen must be unlocked for `ui` to return elements.

GPS simulation (emulators only, like Android Studio > Extended Controls >
Location). Coordinates are `lat,lng`; speed is km/h (default 40):

```
terminus android location <panelId> -23.5614,-46.6559         # fixed position
terminus android route <panelId> --from -23.5614,-46.6559 --to -23.5874,-46.6576 --speed 40
terminus android route <panelId> --from A --to B --via C --via D --speed 60 --loop
terminus android route <panelId> --from A --to B --roads --profile driving   # follow real streets
terminus android route <panelId> --file test/trip.gpx --speed 30           # GPX or KML track
terminus android route <panelId> status        # progress, position, bearing, ETA
terminus android route <panelId> speed 80      # change speed while playing
terminus android route <panelId> pause|resume|stop
terminus android location <panelId>            # last fix sent + route status
```

Routes play in the background (one fix per second) while you keep testing:
start the route, then use `ui`/`screenshot` to check that the app reacts
(tracking, ETA, geofences). Apps only see the position while they request
location, as on a real phone. Without `--roads` the route is a straight line
between points. `--roads` sends the coordinates to the public OSRM demo
server (router.project-osrm.org); use a GPX/KML file for private routes.

## 4c. Notepads (shared scratchpads and context)

Notepads are collaborative plain text blocks on the canvas used for:
- **To-do lists**: shared task checklists that workers and orchestrators track and check off.
- **Notes & scratchpads**: architecture notes, temporary specs, run logs, and design decisions.
- **User prompts & instructions**: direct prompts, custom guidelines, or constraints left by the user on the canvas for connected agents to read and execute.

Multiple terminals (orchestrator and workers) can connect to the same notepad simultaneously to share context without interrupting each other's terminal input streams.

```bash
terminus notepad list                                # connected notepads
terminus notepad read <panelId> --raw                # read plain text content (ideal for scripts/prompts)
terminus notepad read <panelId> --tail 40            # inspect latest entries or recent checklist updates
terminus notepad write <panelId> "new content"       # overwrite content
terminus notepad write <panelId> --stdin < spec.md   # overwrite from file
terminus notepad append <panelId> "\n- [x] done"     # append log/status without overwriting
terminus notepad open --name "Sprint Tasks"          # create a new notepad connected to you
terminus notepad connect <panelId> --target <nodeId> # link another terminal to the notepad
terminus notepad disconnect <panelId> --target <id>  # unlink a terminal from the notepad
```

For full patterns and multi-agent coordination, read [notepad reference](references/notepad.md).

## 4d. Project Memory (long-term knowledge graph)

Project Memory is a persistent, Obsidian-compatible Markdown knowledge graph stored per project (outside the user's Git repo). Unlike temporary Notepads, Project Memory persists across sessions, days, and agent switches so you never lose architectural decisions, root causes of bugs, project conventions, or handoffs.

```bash
terminus memory search "auth flow" --limit 6                # ranked search (slug, title, snippet, links)
terminus memory list --type handoff                         # recent handoffs or filter by type/tag
terminus memory read <slug>                                 # full note + outlinks + backlinks
terminus memory read <slug> --raw                           # raw Markdown body
terminus memory write <slug> --title "Title" --type decision --tags "arch,db" --links "other-slug" --stdin < note.md
terminus memory append <slug> "Additional finding"          # append without overwriting
terminus memory link <fromSlug> --to <toSlug>               # connect two notes in the knowledge graph
terminus memory graph                                       # full graph of nodes, edges, and stats
terminus memory handoff --summary "What was done" --next "Next step" --files "a.ts,b.rs" --links "slug-a"
terminus memory delete <slug>                               # orchestrator only
```

Memory types: `architecture`, `decision`, `bug`, `pattern`, `handoff`, `note`.

Discipline for agents:
- **Search before exploring:** Before grepping an unfamiliar area or repeating past investigations, run `terminus memory search "<topic>"` and `terminus memory list --type handoff`.
- **Save tokens:** Never dump all memories; use `search` to pick the 1-3 relevant slugs, then `read` only those.
- **Distill, do not dump logs:** Write concise, structured notes (decisions, root causes, contracts, gotchas) — never raw terminal scrollback.
- **Connect the graph:** Reference related notes with `[[slug]]` wikilinks or `--links` so both humans and agents can traverse the project graph.
- **Leave a handoff:** When finishing a complex task or switching agents, record `terminus memory handoff` with current state, touched files, and next steps.

For detailed workflows and templates, read [memory reference](references/memory.md).

## 5. Missions (orchestrator)

A mission is the persisted unit of work shown in the Terminus UI. Every write
needs the current `revision` (`--rev`) for optimistic concurrency; read it again
after each write (every command returns the updated mission).

```
terminus mission active                           # the mission you should be working on
terminus mission get <missionId>
terminus mission task-create <missionId> --rev 3 --title "API retries" --instructions "..." --assign <workerId>
terminus mission task-update <missionId> <taskId> --rev 4 --status running
terminus mission task-update <missionId> <taskId> --rev 5 --status completed --evidence "tests: 42 passed" --evidence "screenshot: <path>"
terminus mission report <missionId> --rev 6 --outcome completed --summary "..." --evidence "..."
terminus mission transition <missionId> completed --rev 7
```

Task statuses: queued, dispatched, running, waiting, blocked, completed, failed, cancelled.
Mission statuses: draft, ready, running, paused, blocked, completed, failed, cancelled.

Orchestrator loop:

1. `terminus mission active` and `terminus graph`.
2. Break the objective into tasks (`task-create`), one per worker-sized unit,
   assigned to connected nodes.
3. Dispatch each task with `terminal write`, mark it `dispatched`/`running`.
4. Poll workers, verify their output, record evidence with `task-update`.
5. When every acceptance criterion is met, `report` and then `transition` to
   `completed`. If you are stuck, report `blocked` with the reason instead of
   guessing.

## 6. Troubleshooting

- `Not running inside a Terminus terminal`: the TERMINUS_* environment is
  missing. Run the CLI from your own shell tool, not from a sandbox that drops
  the environment.
- `session expired or revoked`: the node was restarted; ask the user to restart
  the agent from the canvas.
- `Panel is not connected to this node`: ask the user to draw a connection from
  your node to that node on the canvas.
- `terminus help` lists every command and flag.
