# Provider integrations

Verified against official documentation and locally available CLI help on 2026-10-08.
Each launch writes session instructions under the app's AppData harness directory.
The context combines runtime identity, the saved profile and the full Terminus guide.
Files never replace project AGENTS.md/CLAUDE.md or global provider configuration.

| CLI | Session instruction loading | Conversation restore |
| --- | --- | --- |
| Codex | Additional `developer_instructions` directs the agent to the session context; initial prompt requests reading it | `codex resume <id>`; id discovered from its session store |
| Claude Code | `--append-system-prompt-file` plus session-only plugin skills | Caller-chosen UUID; `--resume` only when a transcript exists |
| Gemini | `--prompt-interactive` reads session instructions without replacing the built-in system prompt | Discovered session id via `--resume`; the launch refreshes session context |
| OpenCode | Session context in `OPENCODE_CONFIG_CONTENT.instructions`, retaining prior inline configuration | Discovered session id via `--session` |
| Kimi Code | Custom agent inherits `default`; its `ROLE_ADDITIONAL` slot receives full context; `--skills-dir` loads the session skill | Caller-chosen UUID via `--session` |
| Cursor Agent | Session-only `--plugin-dir` with an always-applied rule and skill; initial prompt reads context | `create-chat` creates the id; `--resume` opens that exact chat |
| Grok Build | Additive `--rules` and initial prompt direct the agent to session context | New `--session-id`; existing `--resume` |
| Copilot CLI | Session-only plugin and `--interactive` bootstrap | Exact `--session-id` creates or restores the conversation |
| Custom | Command template must contain `{promptFile}` (context file) or `{prompt}` (bootstrap message) | No automatic resume adapter |

Cursor Agent and Grok Build are separate CLIs. `cursor-agent` avoids ambiguity
with a Grok executable named `agent`. Models are selected with each CLI's native
flags/configuration; Terminus does not substitute a model or authentication.

Native CLI permissions and account policies still apply. A successful launch
does not prove a model loaded its context: verify `terminus whoami` and
`terminus graph` from that agent's shell. Runtime permissions are enforced by
the bridge, regardless of profile instructions.

Use current CLI releases. If a version rejects a flag, update that CLI or use a
custom template matching its documented instruction-loading interface. Claude
may reuse a recorded system prompt on resume; restored profiles retain their
snapshot deliberately. Change a profile through the UI and start a fresh
session when you want new instructions immediately.

## Official sources

- [Codex configuration](https://developers.openai.com/codex/config-reference/)
- [Claude Code CLI](https://code.claude.com/docs/en/cli-reference)
- [Gemini CLI prompts and resume](https://geminicli.com/docs/cli/cli-reference/)
- [OpenCode instructions](https://opencode.ai/docs/config/#instructions)
- [Kimi agents](https://moonshotai.github.io/kimi-cli/en/customization/agents.html) and [built-in prompt slot](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/agents/default/system.md)
- [Cursor CLI parameters](https://cursor.com/docs/cli/reference/parameters) and [plugin format](https://cursor.com/docs/reference/plugins)
- [Grok Build CLI](https://docs.x.ai/build/cli/reference)
- [Copilot CLI reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference)
