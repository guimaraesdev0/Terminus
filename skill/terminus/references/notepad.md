# Notepad Node Reference (`terminus notepad`)

The **Notepad Node** is a collaborative plain text block on the Terminus canvas used for:
- **To-Do Lists**: shared task tracking and checklists for orchestrators and workers.
- **Notes & Scratchpads**: architecture notes, temporary specs, run logs, and design decisions.
- **User Prompts & Guidelines**: custom instructions, project constraints, and task briefs written directly by the user on the canvas for connected agents to read and follow.

It can be connected to multiple terminals simultaneously so orchestrators and workers can share state, read instructions, or update checklist items without interfering with each other's terminal input streams.

---

## 1. Commands

```bash
# List all notepads connected to this terminal
terminus notepad list

# Read the full content (JSON output)
terminus notepad read <notepadId>

# Read raw text directly (ideal for reading user prompts, scripts and env vars)
CONTENT=$(terminus notepad read <notepadId> --raw)

# Read the last N lines (e.g. checking recent updates or checklist items)
terminus notepad read <notepadId> --tail 30

# Overwrite notepad text
terminus notepad write <notepadId> "New plan:\n- [ ] Task 1\n- [ ] Task 2"
terminus notepad write <notepadId> --stdin < notes.txt

# Append text to the notepad (without erasing existing notes)
terminus notepad append <notepadId> "\n- [x] Task 1 completed by backend worker."
terminus notepad append <notepadId> --stdin < log-summary.txt

# Open a new notepad on the canvas (auto-connects to this terminal)
NOTE_ID=$(terminus notepad open --name "Sprint Plan" --content "- [ ] Setup DB" | jq -r .panelId)

# Interlink the notepad to another terminal (e.g. orchestrator connects worker)
terminus notepad connect <notepadId> --target <workerPanelId>

# Disconnect the notepad from a terminal
terminus notepad disconnect <notepadId> --target <workerPanelId>

# Rename the notepad
terminus notepad update <notepadId> --name "Sprint Plan (Completed)"

# Close and remove the notepad from the canvas
terminus notepad close <notepadId>
```

---

## 2. Common Patterns

### 1. User Prompts & Canvas Guidelines:
The user can place a notepad on the canvas with instructions, project constraints, or initial prompts. Any connected agent can read the user's instructions:
```bash
USER_PROMPT=$(terminus notepad read <notepadId> --raw)
echo "Executing user instructions from canvas: $USER_PROMPT"
```

### 2. Shared To-Do List:
```bash
# 1. Orchestrator sets up the checklist
NOTE_ID=$(terminus notepad open --name "To-Do" --content "- [ ] API Auth\n- [ ] Frontend Login" | jq -r .panelId)

# 2. Connect workers
terminus notepad connect $NOTE_ID --target shell-worker-auth
terminus notepad connect $NOTE_ID --target shell-worker-ui

# 3. Worker reads and checks off items
terminus notepad append $NOTE_ID "\n[auth] Token verification tested ok."
```

### 3. Scratchpad / Action Plan:
Before executing a large task, an agent writes its step-by-step plan into a notepad so the user and other agents can see the plan live on the canvas:
```bash
terminus notepad write $NOTE_ID "### Proposed Plan:\n1. Update schema\n2. Run migration\n3. Restart server"
```
