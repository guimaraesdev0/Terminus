import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, session } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { MissionStore } from './services/mission-store'
import { RuntimeSessionStore } from './services/runtime-session-store'
import { ScopedSessionAuthority, type ScopedRuntimeSession } from './services/scoped-session-authority'
import { SettingsStore } from './services/settings-store'
import { NotificationService } from './services/notifications'
import { whisperService } from './services/whisper-service'
import { createTerminusTrayIcon } from './services/tray-icon'
import type { AppSettingsPatch } from '../src/domain/settings'
import type { Mission } from '../src/domain/missions'
const require = createRequire(import.meta.url)
const pty = require('node-pty')

const activeShells = new Map<string, any>()
const shellBuffers = new Map<string, string>()
const shellSessionProjectPaths = new Map<string, string>()
const shellDimensions = new Map<string, { cols: number; rows: number }>()
const shellAgentConfigurations = new Map<string, ShellAgentConfiguration>()
const dispatchedMissions = new Set<string>()
const MAX_SHELL_BUFFER = 200000

let tray: Tray | null = null
let isQuitting = false
let minimizeToClose = true

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, '..')

// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

let win: BrowserWindow | null
let mcpServerProcess: ChildProcessWithoutNullStreams | null = null
let mcpServerStartedAt: string | null = null
let mcpServerLastExitCode: number | null = null
let mcpServerLastError: string | null = null
let mcpServerLogs = ''
const MAX_MCP_LOG_BUFFER = 50000
const runtimeSessionsMirror = new Map<string, any>()
const runtimeCommandResolvers = new Map<string, {
  resolve: (value: any) => void
  reject: (reason?: unknown) => void
  timeoutId: NodeJS.Timeout
}>()
let activeProjectPath: string | null = null
let runtimeBridgeServer: http.Server | null = null
let runtimeBridgePort: number | null = null
const runtimeBridgeToken = randomUUID()
const missionStore = new MissionStore()
const runtimeSessionStore = new RuntimeSessionStore()
const scopedSessionAuthority = new ScopedSessionAuthority()
const settingsStore = new SettingsStore()
const notificationService = new NotificationService(settingsStore)

type McpServerConfig = {
  launchMode: 'internal' | 'custom'
  command: string
  args: string[]
  workingDirectory: string
  projectPath: string
  autoStart: boolean
}

const getMcpServerConfigPath = () => path.join(app.getPath('userData'), 'mcp-server.json')

const getDefaultMcpServerConfig = (): McpServerConfig => ({
  launchMode: 'internal',
  command: '',
  args: [],
  workingDirectory: process.env.APP_ROOT || process.cwd(),
  projectPath: '',
  autoStart: false
})

const appendMcpLog = (chunk: string) => {
  mcpServerLogs = (mcpServerLogs + chunk).slice(-MAX_MCP_LOG_BUFFER)
}

const emitMcpStatus = () => {
  const payload = getMcpServerStatus()
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send('mcp-server-status-changed', payload)
  })
}

const readMcpServerConfig = (): McpServerConfig => {
  const configPath = getMcpServerConfigPath()
  const defaults = getDefaultMcpServerConfig()

  try {
    if (!fs.existsSync(configPath)) {
      fs.writeFileSync(configPath, JSON.stringify(defaults, null, 2), 'utf-8')
      return defaults
    }

    const raw = fs.readFileSync(configPath, 'utf-8')
    const parsed = JSON.parse(raw)

    return {
      launchMode: parsed.launchMode === 'custom' ? 'custom' : 'internal',
      command: typeof parsed.command === 'string' ? parsed.command : defaults.command,
      args: Array.isArray(parsed.args) ? parsed.args.filter((item: unknown) => typeof item === 'string') : defaults.args,
      workingDirectory: typeof parsed.workingDirectory === 'string' && parsed.workingDirectory.trim()
        ? parsed.workingDirectory
        : defaults.workingDirectory,
      projectPath: typeof parsed.projectPath === 'string' ? parsed.projectPath : defaults.projectPath,
      autoStart: Boolean(parsed.autoStart)
    }
  } catch (err) {
    console.error('Failed to read mcp-server.json:', err)
    return defaults
  }
}

const writeMcpServerConfig = (partial: Partial<McpServerConfig>) => {
  const nextConfig = {
    ...readMcpServerConfig(),
    ...partial
  }

  fs.writeFileSync(getMcpServerConfigPath(), JSON.stringify(nextConfig, null, 2), 'utf-8')
  return nextConfig
}

const resolveInternalMcpScriptPath = () => path.join(process.env.APP_ROOT || process.cwd(), 'dist-mcp', 'server.js')
const getRuntimeBridgeUrl = () => runtimeBridgePort ? `http://127.0.0.1:${runtimeBridgePort}` : null
const getRuntimeBridgeState = (projectPath: string) => {
  const runtimeBridgeUrl = getRuntimeBridgeUrl()
  if (!runtimeBridgeUrl) return null

  return {
    runtimeBridgeUrl,
    runtimeBridgeToken,
    projectPath,
    updatedAt: new Date().toISOString()
  }
}

const writeRuntimeBridgeStateFile = (projectPath: string) => {
  if (!projectPath || !fs.existsSync(projectPath)) return

  const state = getRuntimeBridgeState(projectPath)
  if (!state) return

  const terminusPath = path.join(projectPath, '.terminus')
  if (!fs.existsSync(terminusPath)) return

  try {
    fs.writeFileSync(
      path.join(terminusPath, 'runtime-bridge.json'),
      JSON.stringify(state, null, 2),
      'utf-8'
    )
  } catch (error) {
    console.error(`Failed to write runtime bridge state for ${projectPath}:`, error)
  }
}

const refreshRuntimeBridgeStateFiles = () => {
  const projectPaths = new Set<string>()

  if (activeProjectPath) {
    projectPaths.add(activeProjectPath)
  }

  for (const projectPath of runtimeSessionsMirror.keys()) {
    projectPaths.add(projectPath)
  }

  for (const projectPath of projectPaths) {
    writeRuntimeBridgeStateFile(projectPath)
  }
}

const getMcpServerStatus = () => {
  const config = readMcpServerConfig()
  const internalScriptPath = resolveInternalMcpScriptPath()
  const effectiveProjectPath = activeProjectPath || config.projectPath

  return {
    running: Boolean(mcpServerProcess && !mcpServerProcess.killed),
    pid: mcpServerProcess?.pid ?? null,
    startedAt: mcpServerStartedAt,
    lastExitCode: mcpServerLastExitCode,
    lastError: mcpServerLastError,
    launchMode: config.launchMode,
    autoStart: config.autoStart,
    projectPath: config.projectPath,
    effectiveProjectPath,
    workingDirectory: config.workingDirectory,
    commandPreview: config.launchMode === 'internal'
      ? `${process.execPath} ${internalScriptPath}`
      : [config.command, ...config.args].filter(Boolean).join(' '),
    internalScriptPath,
    internalScriptExists: fs.existsSync(internalScriptPath),
    runtimeBridgeToken,
    runtimeBridgeUrl: getRuntimeBridgeUrl(),
    logs: mcpServerLogs
  }
}

const stopMcpServer = () => {
  if (!mcpServerProcess) {
    return { success: false, error: 'MCP server is not running.' }
  }

  try {
    mcpServerProcess.kill()
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
}

const startMcpServer = () => {
  if (mcpServerProcess && !mcpServerProcess.killed) {
    return { success: true, status: getMcpServerStatus() }
  }

  const config = readMcpServerConfig()
  const env = {
    ...process.env,
    TERMINUS_PROJECT_PATH: activeProjectPath || config.projectPath || process.env.TERMINUS_PROJECT_PATH || '',
    TERMINUS_RUNTIME_BRIDGE_URL: getRuntimeBridgeUrl() || '',
    TERMINUS_RUNTIME_BRIDGE_TOKEN: runtimeBridgeToken
  }

  try {
    let child: ChildProcessWithoutNullStreams

    if (config.launchMode === 'custom') {
      if (!config.command.trim()) {
        return { success: false, error: 'Custom MCP command is empty.' }
      }

      child = spawn(config.command, config.args, {
        cwd: config.workingDirectory || process.cwd(),
        env,
        shell: true,
        stdio: 'pipe'
      })
    } else {
      const scriptPath = resolveInternalMcpScriptPath()

      if (!fs.existsSync(scriptPath)) {
        return { success: false, error: `Internal MCP build not found at ${scriptPath}. Run: npm run mcp:build` }
      }

      child = spawn(process.execPath, [scriptPath], {
        cwd: config.workingDirectory || process.cwd(),
        env: {
          ...env,
          ELECTRON_RUN_AS_NODE: '1'
        },
        stdio: 'pipe'
      })
    }

    mcpServerProcess = child
    mcpServerStartedAt = new Date().toISOString()
    mcpServerLastExitCode = null
    mcpServerLastError = null
    mcpServerLogs = ''

    child.stdout.on('data', (chunk: Buffer) => {
      appendMcpLog(chunk.toString('utf-8'))
      emitMcpStatus()
    })

    child.stderr.on('data', (chunk: Buffer) => {
      appendMcpLog(chunk.toString('utf-8'))
      emitMcpStatus()
    })

    child.on('error', (error) => {
      mcpServerLastError = error.message
      appendMcpLog(`\n[error] ${error.message}\n`)
      emitMcpStatus()
    })

    child.on('exit', (code) => {
      mcpServerLastExitCode = code
      mcpServerProcess = null
      mcpServerStartedAt = null
      emitMcpStatus()
    })

    emitMcpStatus()

    return { success: true, status: getMcpServerStatus() }
  } catch (err: any) {
    mcpServerLastError = err.message
    return { success: false, error: err.message }
  }
}

type AgentRuntimeRole = 'shell' | 'worker' | 'orchestrator'
type AgentProvider = 'codex' | 'claude' | 'opencode' | 'kimi' | 'custom'

type ShellAgentConfiguration = {
  id: string
  projectPath: string
  role: AgentRuntimeRole
  provider: AgentProvider
  command?: string
}

const AGENT_RUNTIME_ROLES: AgentRuntimeRole[] = ['shell', 'worker', 'orchestrator']
const AGENT_PROVIDERS: AgentProvider[] = ['codex', 'claude', 'opencode', 'kimi', 'custom']

const MISSION_MCP_TOOLS = [
  'terminus_missions_list',
  'terminus_mission_get',
  'terminus_mission_create',
  'terminus_mission_update',
  'terminus_mission_get_active',
  'terminus_mission_set_active',
  'terminus_mission_transition',
  'terminus_mission_task_create',
  'terminus_mission_task_update',
  'terminus_mission_submit_report'
]

const RUNTIME_MCP_TOOLS = [
  'terminus_runtime_capabilities',
  'terminus_runtime_list_panels',
  'terminus_graph_list_connected',
  'terminus_terminal_open',
  'terminus_terminal_read',
  'terminus_terminal_write',
  'terminus_panel_close',
  'terminus_browser_open',
  'terminus_browser_update',
  'terminus_browser_list',
  'terminus_browser_snapshot',
  'terminus_browser_get_element',
  'terminus_browser_click',
  'terminus_browser_type',
  'terminus_browser_select',
  'terminus_browser_hover',
  'terminus_browser_focus',
  'terminus_browser_evaluate',
  'terminus_browser_wait',
  'terminus_browser_navigate',
  'terminus_browser_get_url',
  'terminus_browser_get_title',
  'terminus_browser_reload',
  'terminus_browser_back',
  'terminus_browser_forward',
  'terminus_browser_screenshot',
  'terminus_browser_get_console'
]

const ORCHESTRATOR_MCP_TOOLS = [...RUNTIME_MCP_TOOLS, ...MISSION_MCP_TOOLS]
const WORKER_MCP_TOOLS = [...RUNTIME_MCP_TOOLS]

const encodePowerShellNativeArgument = (value: string) => value
  .replace(/"/g, '\\"')
  .replace(/'/g, "''")

const codexConfigOverride = (key: string, value: unknown) => {
  const assignment = `${key}=${JSON.stringify(value)}`
  return `-c '${encodePowerShellNativeArgument(assignment)}'`
}

const quotePowerShellArgument = (value: string) => `'${value.replace(/'/g, "''")}'`

let cachedCodexMcpServerNames: string[] | null = null

const listConfiguredCodexMcpServerNames = () => {
  if (cachedCodexMcpServerNames) return cachedCodexMcpServerNames

  try {
    const result = spawnSync('codex', ['mcp', 'list', '--json'], {
      encoding: 'utf-8',
      shell: process.platform === 'win32',
      windowsHide: true,
      timeout: 10000
    })
    if (result.status !== 0 || !result.stdout) return []
    const parsed = JSON.parse(result.stdout)
    cachedCodexMcpServerNames = Array.isArray(parsed)
      ? parsed.map((server) => server?.name).filter((name): name is string => typeof name === 'string')
      : []
    return cachedCodexMcpServerNames
  } catch (error) {
    console.warn('Failed to inspect global Codex MCP configuration:', error)
    return []
  }
}

const buildMissionDispatchPrompt = (mission: Mission) => [
  `Terminus mission ${mission.id} is active and RUNNING. Start it now.`,
  'First call terminus_mission_get_active and terminus_graph_list_connected.',
  'Create mission tasks before delegating work, and use only nodes connected to this orchestrator.',
  'Execute the objective now; do not wait for another user prompt.',
  'Update task status with evidence, submit a final mission report, and transition the mission only when every acceptance criterion is satisfied.'
].join(' ')

const buildCodexMcpCommand = (baseCommand: string, enabledTools: string[], mission?: Mission | null) => {
  const mcpScriptPath = resolveInternalMcpScriptPath()
  if (!fs.existsSync(mcpScriptPath)) {
    throw new Error(`Internal MCP build not found at ${mcpScriptPath}. Run: npm run mcp:build`)
  }

  const envVars = [
    'ELECTRON_RUN_AS_NODE',
    'TERMINUS_PROJECT_PATH',
    'TERMINUS_RUNTIME_BRIDGE_URL',
    'TERMINUS_RUNTIME_BRIDGE_TOKEN',
    'TERMINUS_ORCHESTRATOR_NODE_ID',
    'TERMINUS_MCP_ROLE'
  ]

  const globalMcpOverrides = listConfiguredCodexMcpServerNames()
    .filter((name) => name !== 'terminus' && /^[A-Za-z0-9_-]+$/.test(name))
    .map((name) => codexConfigOverride(`mcp_servers.${name}.enabled`, false))

  const commandParts = [
    baseCommand,
    codexConfigOverride('features.apps', false),
    codexConfigOverride('apps._default.enabled', false),
    ...globalMcpOverrides,
    codexConfigOverride('mcp_servers.terminus.command', process.execPath),
    codexConfigOverride('mcp_servers.terminus.args', [mcpScriptPath]),
    codexConfigOverride('mcp_servers.terminus.env_vars', envVars),
    codexConfigOverride('mcp_servers.terminus.enabled', true),
    codexConfigOverride('mcp_servers.terminus.enabled_tools', enabledTools),
    codexConfigOverride('mcp_servers.terminus.required', true),
    codexConfigOverride('mcp_servers.terminus.startup_timeout_sec', 15),
    codexConfigOverride('mcp_servers.terminus.tool_timeout_sec', 60)
  ]

  if (mission?.status === 'running') {
    commandParts.push(quotePowerShellArgument(buildMissionDispatchPrompt(mission)))
  }

  return commandParts.join(' ')
}

const OPENCODE_MCP_SERVER_NAME = 'terminus'

const buildOpenCodeAgentConfig = ({
  projectPath,
  mcpScriptPath,
  runtimeBridgeUrl,
  runtimeBridgeToken,
  orchestratorNodeId,
  mcpRole,
  enabledTools
}: {
  projectPath: string
  mcpScriptPath: string
  runtimeBridgeUrl: string
  runtimeBridgeToken: string
  orchestratorNodeId: string
  mcpRole: 'orchestrator' | 'worker'
  enabledTools: string[]
}) => {
  if (!fs.existsSync(mcpScriptPath)) {
    throw new Error(`Internal MCP build not found at ${mcpScriptPath}. Run: npm run mcp:build`)
  }

  // OpenCode prefixes every MCP tool with the sanitized server name
  // (`McpCatalog.toolName`), and our MCP tool names already start with
  // `terminus_`, so the exposed ids are `terminus_terminus_*`.
  const toolPrefix = `${OPENCODE_MCP_SERVER_NAME}_`
  const exposedTools = Object.fromEntries(
    enabledTools.map((tool) => [`${toolPrefix}${tool}`, true])
  )

  return JSON.stringify({
    mcp: {
      [OPENCODE_MCP_SERVER_NAME]: {
        type: 'local',
        command: [process.execPath, mcpScriptPath],
        enabled: true,
        timeout: 15000,
        environment: {
          ELECTRON_RUN_AS_NODE: '1',
          TERMINUS_PROJECT_PATH: projectPath,
          TERMINUS_RUNTIME_BRIDGE_URL: runtimeBridgeUrl,
          TERMINUS_RUNTIME_BRIDGE_TOKEN: runtimeBridgeToken,
          TERMINUS_ORCHESTRATOR_NODE_ID: orchestratorNodeId,
          TERMINUS_MCP_ROLE: mcpRole
        }
      }
    },
    tools: {
      [`${toolPrefix}*`]: false,
      ...exposedTools
    }
  })
}

const missionDispatchKey = (projectPath: string, missionId: string, nodeId: string) => (
  `${path.resolve(projectPath).toLowerCase()}:${missionId}:${nodeId}`
)

const clearMissionDispatchesForNode = (nodeId: string) => {
  for (const key of dispatchedMissions) {
    if (key.endsWith(`:${nodeId}`)) dispatchedMissions.delete(key)
  }
}

const getActiveOrchestratorNodeIds = (projectPath: string) => {
  const normalizedProjectPath = path.resolve(projectPath).toLowerCase()
  const nodeIds = new Set<string>()

  for (const configuration of shellAgentConfigurations.values()) {
    if (
      path.resolve(configuration.projectPath).toLowerCase() === normalizedProjectPath &&
      configuration.role === 'orchestrator' &&
      activeShells.has(configuration.id)
    ) {
      nodeIds.add(configuration.id)
    }
  }

  const runtimeSession = runtimeSessionsMirror.get(projectPath)
  const panels = Array.isArray(runtimeSession?.panels) ? runtimeSession.panels : []
  for (const panel of panels) {
    if (
      panel?.type === 'shell' &&
      panel?.metadata?.runtime_role === 'orchestrator' &&
      activeShells.has(panel.id)
    ) {
      nodeIds.add(panel.id)
    }
  }

  return [...nodeIds]
}

const resolveMissionOrchestratorNodeId = (projectPath: string, mission: Mission) => {
  const nodeIds = getActiveOrchestratorNodeIds(projectPath)
  if (mission.orchestratorNodeId) {
    return nodeIds.includes(mission.orchestratorNodeId) ? mission.orchestratorNodeId : null
  }

  const selectedPanelId = runtimeSessionsMirror.get(projectPath)?.selectedPanelId
  if (typeof selectedPanelId === 'string' && nodeIds.includes(selectedPanelId)) return selectedPanelId
  return nodeIds[0] || null
}

const dispatchMissionIfPossible = (projectPath: string, mission: Mission | null) => {
  if (!mission || mission.status !== 'running') return false
  const nodeId = resolveMissionOrchestratorNodeId(projectPath, mission)
  if (!nodeId) return false

  const key = missionDispatchKey(projectPath, mission.id, nodeId)
  if (dispatchedMissions.has(key)) return false

  const ptyProcess = activeShells.get(nodeId)
  if (!ptyProcess) return false

  try {
    dispatchedMissions.add(key)
    // Codex treats text and Enter arriving in the same PTY burst as a paste,
    // leaving the prompt stuck in the composer. Keep the writes separated.
    ptyProcess.write(buildMissionDispatchPrompt(mission))
    setTimeout(() => {
      if (activeShells.get(nodeId) !== ptyProcess) return
      ptyProcess.write('\r')
    }, 400)
    console.info(`Dispatched mission ${mission.id} to orchestrator ${nodeId}.`)
    return true
  } catch (error) {
    dispatchedMissions.delete(key)
    console.error(`Failed to dispatch mission ${mission.id} to orchestrator ${nodeId}:`, error)
    return false
  }
}

const clearMissionDispatch = (projectPath: string, missionId: string) => {
  const prefix = `${path.resolve(projectPath).toLowerCase()}:${missionId}:`
  for (const key of dispatchedMissions) {
    if (key.startsWith(prefix)) dispatchedMissions.delete(key)
  }
}

const handleMissionLifecycleChange = (projectPath: string, mission: Mission | null) => {
  if (!mission) return
  if (mission.status === 'running') {
    dispatchMissionIfPossible(projectPath, mission)
  } else {
    clearMissionDispatch(projectPath, mission.id)
  }
}

const createShellSession = ({
  id,
  cwd,
  initialCommand,
  environment
}: {
  id: string
  cwd?: string
  initialCommand?: string
  environment?: Record<string, string>
}) => {
  const targetCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir()
  const sessionProjectPath = cwd || targetCwd

  if (activeShells.has(id)) {
    shellSessionProjectPaths.set(id, sessionProjectPath)
    return { success: true }
  }

  const isWindows = process.platform === 'win32'
  const dimensions = shellDimensions.get(id) || { cols: 80, rows: 30 }

  let ptyProcess: any

  try {
    const shellCmd = isWindows ? 'powershell.exe' : (process.env.SHELL || 'bash')
    const shellArgs = isWindows ? [] : ['-i']

    ptyProcess = pty.spawn(shellCmd, shellArgs, {
      name: 'xterm-256color',
      cols: dimensions.cols,
      rows: dimensions.rows,
      cwd: targetCwd,
      env: {
        ...process.env,
        ...(environment || {})
      } as any
    })

    activeShells.set(id, ptyProcess)
    shellSessionProjectPaths.set(id, sessionProjectPath)
    if (!shellBuffers.has(id)) {
      shellBuffers.set(id, '')
    }

    setTimeout(() => {
      if (initialCommand) {
        ptyProcess.write(initialCommand + '\r')
      } else {
        ptyProcess.write((isWindows ? 'cls' : 'clear') + '\r')
      }
    }, 100)

    ptyProcess.onData((data: string) => {
      if (activeShells.get(id) !== ptyProcess) return
      const nextBuffer = ((shellBuffers.get(id) || '') + data).slice(-MAX_SHELL_BUFFER)
      shellBuffers.set(id, nextBuffer)
      win?.webContents.send('shell-data', {
        id,
        text: data
      })
    })

    ptyProcess.onExit(() => {
      // The kill() call from killShellSession is asynchronous: when a session is
      // replaced (configureShellAgent kills the old shell and spawns a new one
      // with the same id), this exit event can fire AFTER the replacement is
      // registered. Guard by identity so a stale exit does not delete the new
      // session or revoke its scoped token (which would freeze terminal input
      // and break orchestrator MCP auth).
      if (activeShells.get(id) !== ptyProcess) return
      win?.webContents.send('shell-exit', { id })
      activeShells.delete(id)
      shellAgentConfigurations.delete(id)
      clearMissionDispatchesForNode(id)
      scopedSessionAuthority.revokeNode(id)
    })

    return { success: true }
  } catch (err: any) {
    console.error('Failed to spawn background native terminal session:', err)
    return { success: false, error: err.message }
  }
}

const configureShellAgent = async (configuration: ShellAgentConfiguration) => {
  const { id, projectPath, role, provider } = configuration
  if (!id || !projectPath) return { success: false, error: 'id and projectPath are required.' }
  if (!fs.existsSync(projectPath)) return { success: false, error: `Project path does not exist: ${projectPath}` }
  if (!AGENT_RUNTIME_ROLES.includes(role)) return { success: false, error: `Unsupported agent role: ${role}` }
  if (!AGENT_PROVIDERS.includes(provider)) return { success: false, error: `Unsupported agent provider: ${provider}` }

  killShellSession(id)
  scopedSessionAuthority.revokeNode(id)
  win?.webContents.send('shell-reset', { id })

  if (role === 'shell') {
    const result = createShellSession({ id, cwd: projectPath })
    if (result.success) shellAgentConfigurations.set(id, configuration)
    return result
  }

  const defaultCommands: Record<AgentProvider, string> = {
    codex: 'codex',
    claude: 'claude',
    opencode: 'opencode',
    kimi: 'kimi',
    custom: ''
  }
  const baseCommand = configuration.command?.trim() || defaultCommands[provider]
  if (!baseCommand) return { success: false, error: 'Agent command is required.' }

  if (role === 'worker') {
    const runtimeBridgeUrl = getRuntimeBridgeUrl()
    const canInjectMcp = (provider === 'codex' || provider === 'opencode') && Boolean(runtimeBridgeUrl)
    if (canInjectMcp && runtimeBridgeUrl) {
      try {
        const scopedSession = scopedSessionAuthority.issue(projectPath, id, 'worker')

        let launchCommand: string
        let environment: Record<string, string>
        if (provider === 'opencode') {
          launchCommand = baseCommand
          environment = {
            OPENCODE_CONFIG_CONTENT: buildOpenCodeAgentConfig({
              projectPath,
              mcpScriptPath: resolveInternalMcpScriptPath(),
              runtimeBridgeUrl,
              runtimeBridgeToken: scopedSession.token,
              orchestratorNodeId: id,
              mcpRole: 'worker',
              enabledTools: WORKER_MCP_TOOLS
            }),
            TERMINUS_AGENT_ROLE: 'worker',
            TERMINUS_AGENT_NODE_ID: id,
            TERMINUS_PROJECT_PATH: projectPath,
            TERMINUS_RUNTIME_BRIDGE_URL: runtimeBridgeUrl,
            TERMINUS_RUNTIME_BRIDGE_TOKEN: scopedSession.token,
            TERMINUS_ORCHESTRATOR_NODE_ID: id,
            TERMINUS_MCP_ROLE: 'worker'
          }
        } else {
          launchCommand = buildCodexMcpCommand(baseCommand, WORKER_MCP_TOOLS)
          environment = {
            ELECTRON_RUN_AS_NODE: '1',
            TERMINUS_AGENT_ROLE: 'worker',
            TERMINUS_AGENT_NODE_ID: id,
            TERMINUS_PROJECT_PATH: projectPath,
            TERMINUS_RUNTIME_BRIDGE_URL: runtimeBridgeUrl,
            TERMINUS_RUNTIME_BRIDGE_TOKEN: scopedSession.token,
            TERMINUS_ORCHESTRATOR_NODE_ID: id,
            TERMINUS_MCP_ROLE: 'worker'
          }
        }

        const result = createShellSession({
          id,
          cwd: projectPath,
          initialCommand: launchCommand,
          environment
        })
        if (!result.success) {
          scopedSessionAuthority.revokeNode(id)
        } else {
          shellAgentConfigurations.set(id, configuration)
        }
        return { ...result, launchCommand, expiresAt: scopedSession.expiresAt }
      } catch (error) {
        scopedSessionAuthority.revokeNode(id)
        return { success: false, error: error instanceof Error ? error.message : String(error) }
      }
    }

    const result = createShellSession({
      id,
      cwd: projectPath,
      initialCommand: baseCommand,
      environment: {
        TERMINUS_AGENT_ROLE: 'worker',
        TERMINUS_AGENT_NODE_ID: id,
        TERMINUS_PROJECT_PATH: projectPath
      }
    })
    if (result.success) shellAgentConfigurations.set(id, configuration)
    return result
  }

  if (provider !== 'codex' && provider !== 'opencode') {
    return {
      success: false,
      error: 'Orchestrator MCP injection is currently available for Codex and OpenCode. Other provider adapters are planned next.'
    }
  }

  const runtimeBridgeUrl = getRuntimeBridgeUrl()
  if (!runtimeBridgeUrl) return { success: false, error: 'Runtime bridge is not available.' }

  let scopedSession: ScopedRuntimeSession
  try {
    const activeMission = await missionStore.getActive(projectPath)
    const launchMission = activeMission?.status === 'running' && (
      !activeMission.orchestratorNodeId || activeMission.orchestratorNodeId === id
    ) ? activeMission : null

    scopedSession = scopedSessionAuthority.issue(projectPath, id, 'orchestrator')

    let launchCommand: string
    let environment: Record<string, string>
    if (provider === 'opencode') {
      // OpenCode picks up the Terminus MCP server and tool whitelist from the
      // inline runtime config override. Nothing is written to the user's
      // global or project config files.
      launchCommand = baseCommand
      environment = {
        OPENCODE_CONFIG_CONTENT: buildOpenCodeAgentConfig({
          projectPath,
          mcpScriptPath: resolveInternalMcpScriptPath(),
          runtimeBridgeUrl,
          runtimeBridgeToken: scopedSession.token,
          orchestratorNodeId: id,
          mcpRole: 'orchestrator',
          enabledTools: ORCHESTRATOR_MCP_TOOLS
        }),
        TERMINUS_PROJECT_PATH: projectPath,
        TERMINUS_RUNTIME_BRIDGE_URL: runtimeBridgeUrl,
        TERMINUS_RUNTIME_BRIDGE_TOKEN: scopedSession.token,
        TERMINUS_ORCHESTRATOR_NODE_ID: id,
        TERMINUS_MCP_ROLE: 'orchestrator'
      }
    } else {
      launchCommand = buildCodexMcpCommand(baseCommand, ORCHESTRATOR_MCP_TOOLS, launchMission)
      environment = {
        ELECTRON_RUN_AS_NODE: '1',
        TERMINUS_PROJECT_PATH: projectPath,
        TERMINUS_RUNTIME_BRIDGE_URL: runtimeBridgeUrl,
        TERMINUS_RUNTIME_BRIDGE_TOKEN: scopedSession.token,
        TERMINUS_ORCHESTRATOR_NODE_ID: id,
        TERMINUS_MCP_ROLE: 'orchestrator'
      }
    }

    const result = createShellSession({
      id,
      cwd: projectPath,
      initialCommand: launchCommand,
      environment
    })
    if (!result.success) {
      scopedSessionAuthority.revokeNode(id)
    } else {
      shellAgentConfigurations.set(id, configuration)
      if (provider === 'codex' && launchMission) {
        // The Codex launch command embeds the dispatch prompt, so mark it as
        // dispatched to avoid double-sending. OpenCode's TUI cannot take a
        // prompt argument, so it always falls through to the deferred PTY
        // dispatch below.
        dispatchedMissions.add(missionDispatchKey(projectPath, launchMission.id, id))
      } else if (activeMission?.status === 'running') {
        // The orchestrator's launch command is written ~100ms after spawn, so the
        // dispatch prompt must not be written before it (it would land in the shell
        // instead of the agent). Defer until the agent is up.
        setTimeout(() => dispatchMissionIfPossible(projectPath, activeMission), 1200)
      }
    }
    return { ...result, launchCommand, expiresAt: scopedSession.expiresAt }
  } catch (error) {
    scopedSessionAuthority.revokeNode(id)
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const writeToShellSession = ({ id, command }: { id: string; command: string }) => {
  const ptyProcess = activeShells.get(id)
  if (ptyProcess) {
    try {
      ptyProcess.write(command)
      return { success: true }
    } catch (err: any) {
      console.error(`Failed to write to shell process ${id}:`, err)
      return { success: false, error: err.message }
    }
  }
  return { success: false, error: 'Process not found' }
}

const resizeShellSession = ({ id, cols, rows }: { id: string; cols: number; rows: number }) => {
  const nextCols = Math.min(500, Math.max(2, Math.floor(cols)))
  const nextRows = Math.min(300, Math.max(1, Math.floor(rows)))
  if (!Number.isFinite(nextCols) || !Number.isFinite(nextRows)) return

  shellDimensions.set(id, { cols: nextCols, rows: nextRows })
  const ptyProcess = activeShells.get(id)
  if (!ptyProcess) return

  try {
    ptyProcess.resize(nextCols, nextRows)
  } catch (error) {
    console.error(`Failed to resize shell process ${id}:`, error)
  }
}

const getShellBufferSnapshot = (id: string) => ({
  success: true,
  text: shellBuffers.get(id) || ''
})

const killShellSession = (id: string) => {
  scopedSessionAuthority.revokeNode(id)
  shellAgentConfigurations.delete(id)
  clearMissionDispatchesForNode(id)
  const ptyProcess = activeShells.get(id)
  if (ptyProcess) {
    try {
      ptyProcess.kill()
    } catch (err) {
      console.error(`Failed to kill shell process ${id}:`, err)
    }
    activeShells.delete(id)
    shellBuffers.delete(id)
    shellSessionProjectPaths.delete(id)
    return { success: true }
  }
  shellBuffers.delete(id)
  shellSessionProjectPaths.delete(id)
  return { success: false }
}

const sendRuntimeCommand = (command: string, payload: Record<string, unknown>, timeoutMs = 10000) => {
  if (!win) {
    return Promise.reject(new Error('Renderer window is not available.'))
  }

  const requestId = randomUUID()

  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      runtimeCommandResolvers.delete(requestId)
      reject(new Error(`Renderer runtime command timed out: ${command}`))
    }, timeoutMs)

    runtimeCommandResolvers.set(requestId, { resolve, reject, timeoutId })
    win?.webContents.send('runtime-command', {
      requestId,
      command,
      payload
    })
  })
}

const listRuntimePanels = (projectPath?: string | null) => {
  const entries = projectPath ? [[projectPath, runtimeSessionsMirror.get(projectPath)]] : Array.from(runtimeSessionsMirror.entries())

  return entries
    .filter(([, session]) => session)
    .flatMap(([currentProjectPath, session]) => {
      const panels = Array.isArray(session?.panels) ? session.panels : []
      return panels.map((panel: any) => ({
        ...panel,
        projectPath: currentProjectPath,
        running: panel.type === 'shell' ? activeShells.has(panel.id) : undefined
      }))
    })
  }

type RuntimeBridgeRequestContext =
  | { kind: 'legacy' }
  | { kind: 'scoped'; session: ScopedRuntimeSession }

class RuntimeBridgeAuthorizationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeBridgeAuthorizationError'
  }
}

const normalizeProjectPath = (projectPath: string) => path.resolve(projectPath).toLowerCase()

const resolveBridgeProjectPath = (
  context: RuntimeBridgeRequestContext,
  requestedProjectPath?: string | null
) => {
  if (context.kind === 'legacy') {
    if (!requestedProjectPath) throw new Error('projectPath is required.')
    return requestedProjectPath
  }

  if (
    requestedProjectPath &&
    normalizeProjectPath(requestedProjectPath) !== normalizeProjectPath(context.session.projectPath)
  ) {
    throw new RuntimeBridgeAuthorizationError('The node cannot access another project.')
  }
  return context.session.projectPath
}

const requireScopedContext = (context: RuntimeBridgeRequestContext) => {
  if (context.kind !== 'scoped') {
    throw new RuntimeBridgeAuthorizationError('A scoped runtime session is required for runtime control.')
  }
  return context.session
}

const requireOrchestratorContext = (context: RuntimeBridgeRequestContext) => {
  const session = requireScopedContext(context)
  if (session.role !== 'orchestrator') {
    throw new RuntimeBridgeAuthorizationError('This action requires an orchestrator session.')
  }
  return session
}

const getConnectedPanelIds = (session: ScopedRuntimeSession) => {
  const runtimeSession = runtimeSessionsMirror.get(session.projectPath)
  const connections = Array.isArray(runtimeSession?.connections) ? runtimeSession.connections : []
  return new Set<string>(connections
    .filter((connection: any) => (
      connection.fromId === session.orchestratorNodeId &&
      connection.toId !== session.orchestratorNodeId
    ))
    .map((connection: any) => connection.toId))
}

const assertConnectedPanelAccess = (
  context: RuntimeBridgeRequestContext,
  panelId: string
) => {
  const session = requireScopedContext(context)
  if (!getConnectedPanelIds(session).has(panelId)) {
    throw new RuntimeBridgeAuthorizationError(`Panel is not connected to this node: ${panelId}`)
  }
  const panel = listRuntimePanels(session.projectPath).find((item) => item.id === panelId)
  if (!panel) throw new Error(`Panel not found: ${panelId}`)
  return { session, panel }
}

const requireBrowserPanelAccess = (
  context: RuntimeBridgeRequestContext,
  panelId: string
) => {
  const access = assertConnectedPanelAccess(context, panelId)
  if (access.panel.type !== 'chromium') {
    throw new Error(`Panel is not a browser: ${panelId}`)
  }
  return access
}

const FORWARDABLE_BROWSER_ACTIONS = new Set<string>([
  'browser-snapshot',
  'browser-click',
  'browser-type',
  'browser-select',
  'browser-hover',
  'browser-focus',
  'browser-get-element',
  'browser-evaluate',
  'browser-wait',
  'browser-get-url',
  'browser-get-title',
  'browser-reload',
  'browser-back',
  'browser-forward',
  'browser-get-console'
])

const readJsonBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = []

  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }

  const raw = Buffer.concat(chunks).toString('utf-8')
  return raw ? JSON.parse(raw) : {}
}

const writeJson = (response: ServerResponse, statusCode: number, payload: unknown) => {
  response.statusCode = statusCode
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(payload))
}

const emitMissionsChanged = (projectPath: string) => {
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send('missions-changed', { projectPath })
  })
}

const handleRuntimeBridgeAction = async (
  action: string,
  payload: Record<string, unknown>,
  context: RuntimeBridgeRequestContext
) => {
  if (action === 'list-panels') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const connectedPanelIds = getConnectedPanelIds(scopedSession)
    return {
      orchestratorNodeId: scopedSession.orchestratorNodeId,
      panels: listRuntimePanels(projectPath).filter((panel) => connectedPanelIds.has(panel.id))
    }
  }

  if (action === 'create-terminal') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )

    const panelId = `shell-${Math.random().toString(36).slice(2, 8)}`
    const initialCommand = typeof payload.initialCommand === 'string' ? payload.initialCommand : ''
    const name = typeof payload.name === 'string' ? payload.name : undefined

    const shellResult = createShellSession({ id: panelId, cwd: projectPath, initialCommand })
    if (!shellResult.success) {
      throw new Error(shellResult.error || 'Failed to create shell session.')
    }

    try {
      const result = await sendRuntimeCommand('create-terminal-panel', {
        projectPath,
        panelId,
        initialCommand,
        name,
        orchestratorNodeId: scopedSession.orchestratorNodeId
      })
      return {
        panelId,
        ...(result && typeof result === 'object' ? result : {})
      }
    } catch (error) {
      killShellSession(panelId)
      throw error
    }
  }

  if (action === 'read-terminal') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { panel } = assertConnectedPanelAccess(context, panelId)
    if (panel.type !== 'shell') throw new Error(`Panel is not a terminal: ${panelId}`)

    const buffer = getShellBufferSnapshot(panelId)
    return {
      panelId,
      running: activeShells.has(panelId),
      text: buffer.text
    }
  }

  if (action === 'write-terminal') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { panel } = assertConnectedPanelAccess(context, panelId)
    if (panel.type !== 'shell') throw new Error(`Panel is not a terminal: ${panelId}`)

    const input = typeof payload.input === 'string' ? payload.input : ''
    const appendNewline = payload.appendNewline !== false
    const result = writeToShellSession({
      id: panelId,
      command: appendNewline ? `${input}\r` : input
    })

    if (!result.success) {
      throw new Error(result.error || 'Failed to write to terminal.')
    }

    return { success: true }
  }

  if (action === 'close-panel') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session, panel } = assertConnectedPanelAccess(context, panelId)
    const projectPath = session.projectPath
    if (panel?.type === 'shell' || activeShells.has(panelId) || shellSessionProjectPaths.has(panelId)) {
      killShellSession(panelId)
    }

    await sendRuntimeCommand('remove-panel', { projectPath, panelId })
    return { success: true }
  }

  if (action === 'create-browser') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )

    const panelId = `chromium-${Math.random().toString(36).slice(2, 8)}`
    const target = typeof payload.target === 'string' && payload.target.trim()
      ? payload.target
      : 'https://www.google.com'
    const name = typeof payload.name === 'string' ? payload.name : undefined

    const result = await sendRuntimeCommand('create-browser-panel', {
      projectPath,
      panelId,
      target,
      name,
      orchestratorNodeId: scopedSession.orchestratorNodeId
    })

    return {
      panelId,
      ...(result && typeof result === 'object' ? result : {})
    }
  }

  if (action === 'update-browser') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session, panel } = assertConnectedPanelAccess(context, panelId)
    if (panel.type !== 'chromium') throw new Error(`Panel is not a browser: ${panelId}`)
    const projectPath = session.projectPath

    const target = typeof payload.target === 'string' ? payload.target : undefined
    const name = typeof payload.name === 'string' ? payload.name : undefined

    await sendRuntimeCommand('update-browser-panel', {
      projectPath,
      panelId,
      target,
      name
    })

    return { success: true }
  }

  if (FORWARDABLE_BROWSER_ACTIONS.has(action)) {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session } = requireBrowserPanelAccess(context, panelId)

    const forwarded: Record<string, unknown> = { projectPath: session.projectPath, panelId }
    const knownKeys = ['selector', 'index', 'text', 'clear', 'value', 'expression', 'url', 'timeoutMs', 'pollMs', 'maxText', 'maxElements', 'limit']
    for (const key of knownKeys) {
      if (payload[key] !== undefined) forwarded[key] = payload[key]
    }

    const timeoutMs = action === 'browser-wait'
      ? Math.min(70000, (Number(payload.timeoutMs) || 10000) + 5000)
      : undefined

    return timeoutMs
      ? sendRuntimeCommand(action, forwarded, timeoutMs)
      : sendRuntimeCommand(action, forwarded)
  }

  if (action === 'browser-navigate') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const url = String(payload.url || '')
    if (!url) throw new Error('url is required.')
    const { session } = requireBrowserPanelAccess(context, panelId)
    return sendRuntimeCommand('browser-navigate', { projectPath: session.projectPath, panelId, url })
  }

  if (action === 'browser-screenshot') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session } = requireBrowserPanelAccess(context, panelId)

    const result = (await sendRuntimeCommand('browser-screenshot', {
      projectPath: session.projectPath,
      panelId
    })) as Record<string, unknown>

    if (result?.ok && typeof result.base64 === 'string') {
      const screenshotsDir = path.join(session.projectPath, '.terminus', 'screenshots')
      fs.mkdirSync(screenshotsDir, { recursive: true })
      const fileName = `${panelId}-${Date.now()}.png`
      const filePath = path.join(screenshotsDir, fileName)
      fs.writeFileSync(filePath, Buffer.from(result.base64, 'base64'))
      return {
        ok: true,
        panelId,
        path: filePath,
        projectPath: session.projectPath
      }
    }

    return result
  }

  if (action === 'browser-list') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const connectedPanelIds = getConnectedPanelIds(scopedSession)
    const panels = listRuntimePanels(projectPath).filter((panel) => (
      connectedPanelIds.has(panel.id) && panel.type === 'chromium'
    ))

    const live = (await sendRuntimeCommand('browser-list', {
      projectPath,
      panelIds: panels.map((panel) => panel.id)
    }).catch(() => null)) as Record<string, unknown> | null

    const liveByPanelId = new Map<string, Record<string, unknown>>()
    if (live && Array.isArray(live.panels)) {
      for (const item of live.panels as Record<string, unknown>[]) {
        if (typeof item.panelId === 'string') {
          liveByPanelId.set(item.panelId, item)
        }
      }
    }

    return {
      orchestratorNodeId: scopedSession.orchestratorNodeId,
      panels: panels.map((panel) => {
        const liveInfo = liveByPanelId.get(panel.id)
        return {
          ...panel,
          mounted: Boolean(liveInfo),
          url: typeof liveInfo?.url === 'string' ? liveInfo.url : undefined,
          title: typeof liveInfo?.title === 'string' ? liveInfo.title : undefined
        }
      })
    }
  }

  if (action === 'mission-list') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const status = typeof payload.status === 'string' ? payload.status as any : undefined
    return { missions: await missionStore.list(projectPath, status) }
  }

  if (action === 'mission-get') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    if (!missionId) throw new Error('missionId is required.')
    return { mission: await missionStore.get(projectPath, missionId) }
  }

  if (action === 'mission-create') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const mission = await missionStore.create(projectPath, payload.input as any, 'orchestrator:mcp')
    emitMissionsChanged(projectPath)
    return { mission }
  }

  if (action === 'mission-update') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId) throw new Error('missionId is required.')
    const mission = await missionStore.update(projectPath, missionId, expectedRevision, payload.patch as any, 'orchestrator:mcp')
    emitMissionsChanged(projectPath)
    return { mission }
  }

  if (action === 'mission-transition') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId) throw new Error('missionId is required.')
    const mission = await missionStore.transition(
      projectPath,
      missionId,
      payload.status as any,
      expectedRevision,
      'orchestrator:mcp'
    )
    emitMissionsChanged(projectPath)
    handleMissionLifecycleChange(projectPath, mission)
    void notificationService.notifyMissionLifecycle(projectPath, mission)
    return { mission }
  }

  if (action === 'mission-get-active') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    return { mission: await missionStore.getActive(projectPath) }
  }

  if (action === 'mission-set-active') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = typeof payload.missionId === 'string' ? payload.missionId : null
    const mission = await missionStore.setActive(projectPath, missionId, 'orchestrator:mcp')
    emitMissionsChanged(projectPath)
    handleMissionLifecycleChange(projectPath, mission)
    return { mission }
  }

  if (action === 'mission-task-create') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId) throw new Error('missionId is required.')
    const mission = await missionStore.createTask(
      projectPath,
      missionId,
      expectedRevision,
      payload.input as any,
      'orchestrator:mcp'
    )
    emitMissionsChanged(projectPath)
    return { mission }
  }

  if (action === 'mission-task-update') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const taskId = String(payload.taskId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId || !taskId) throw new Error('missionId and taskId are required.')
    const mission = await missionStore.updateTask(
      projectPath,
      missionId,
      taskId,
      expectedRevision,
      payload.patch as any,
      'orchestrator:mcp'
    )
    emitMissionsChanged(projectPath)
    return { mission }
  }

  if (action === 'mission-submit-report') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId) throw new Error('missionId is required.')
    const mission = await missionStore.submitReport(
      projectPath,
      missionId,
      expectedRevision,
      payload.input as any,
      'orchestrator:mcp'
    )
    emitMissionsChanged(projectPath)
    return { mission }
  }

  throw new Error(`Unsupported runtime bridge action: ${action}`)
}

const setupRuntimeBridgeServer = async () => {
  if (runtimeBridgeServer) return

  runtimeBridgeServer = http.createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/runtime') {
      writeJson(response, 404, { error: 'Not found' })
      return
    }

    const tokenHeader = request.headers['x-terminus-runtime-token']
    const token = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader
    const scopedSession = typeof token === 'string' ? scopedSessionAuthority.authenticate(token) : null
    const requestContext: RuntimeBridgeRequestContext | null = token === runtimeBridgeToken
      ? { kind: 'legacy' }
      : scopedSession
        ? { kind: 'scoped', session: scopedSession }
        : null

    if (!requestContext) {
      writeJson(response, 401, { error: 'Unauthorized' })
      return
    }

    try {
      const body = await readJsonBody(request)
      const action = typeof body.action === 'string' ? body.action : ''
      const payload = body.payload && typeof body.payload === 'object' ? body.payload as Record<string, unknown> : {}
      const result = await handleRuntimeBridgeAction(action, payload, requestContext)
      writeJson(response, 200, { ok: true, result })
    } catch (error) {
      writeJson(response, error instanceof RuntimeBridgeAuthorizationError ? 403 : 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })

  await new Promise<void>((resolve, reject) => {
    runtimeBridgeServer?.once('error', reject)
    runtimeBridgeServer?.listen(0, '127.0.0.1', () => {
      const address = runtimeBridgeServer?.address()
      runtimeBridgePort = address && typeof address === 'object' ? address.port : null
      refreshRuntimeBridgeStateFiles()
      resolve()
    })
  })
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1600,
    minHeight: 900,
    frame: false,
    icon: path.join(process.env.VITE_PUBLIC, 'electron-vite.svg'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      webviewTag: true,
    },
  })

  win.on('close', (event) => {
    if (!isQuitting && minimizeToClose) {
      event.preventDefault()
      win?.hide()
      void notificationService.notifyBackgrounded()
    }
  })

  win.on('closed', () => {
    win = null
  })

  // Window control IPCs
  ipcMain.on('window-minimize', () => win?.minimize())
  ipcMain.on('window-maximize', () => {
    if (win?.isMaximized()) {
      win.unmaximize()
    } else {
      win?.maximize()
    }
  })
  ipcMain.on('window-close', () => win?.close())
  ipcMain.handle('get-version', () => app.getVersion())
  
  ipcMain.handle('get-system-info', () => {
    return {
      platform: process.platform,
      arch: process.arch
    }
  })

  ipcMain.handle('get-memory-usage', () => {
    const total = os.totalmem()
    const free = os.freemem()

    return {
      total,
      free,
      used: total - free,
      app: process.memoryUsage().rss
    }
  })

  win.removeMenu() // Remove default menu bar

  // Zoom controls (Ctrl+, Ctrl-, Ctrl0)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.control && (input.key === '=' || input.key === '+')) {
      const currentZoom = win?.webContents.getZoomLevel() || 0;
      win?.webContents.setZoomLevel(currentZoom + 0.5);
      event.preventDefault();
    } else if (input.control && input.key === '-') {
      const currentZoom = win?.webContents.getZoomLevel() || 0;
      win?.webContents.setZoomLevel(currentZoom - 0.5);
      event.preventDefault();
    } else if (input.control && input.key === '0') {
      win?.webContents.setZoomLevel(0);
      event.preventDefault();
    }
  })

  // Test active push message to Renderer-process.
  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', (new Date).toLocaleString())
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    // win.loadFile('dist/index.html')
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
function setupTray() {
  if (tray) return
  tray = new Tray(createTerminusTrayIcon())
  tray.setToolTip('Terminus Agent')
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Show Terminus',
      click: () => showMainWindow()
    },
    { type: 'separator' },
    {
      label: 'Close Terminus',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ]))
  tray.on('click', () => showMainWindow())
}

function showMainWindow() {
  if (!win) {
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

app.on('before-quit', () => {
  isQuitting = true
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

function setupThemeHandler() {
  const themePath = path.join(app.getPath('userData'), 'theme.json')

  if (!fs.existsSync(themePath)) {
    const defaultTheme = {
      name: 'OLED',
      colors: {
        bg: '#000000',
        panel: '#050505',
        line: '#1a1a1a',
        'line-2': '#262626',
        'line-soft': '#111111',
        fg: '#e6e6e6',
        'fg-mid': '#8a8a8a',
        'fg-dim': '#555555',
        'fg-faint': '#2f2f2f',
        accent: '#a78bfa',
        'accent-dim': 'rgba(167, 139, 250, 0.55)',
        'accent-ghost': 'rgba(167, 139, 250, 0.12)',
        ok: '#6ee7b7',
        warn: '#fcd34d',
        err: '#fda4af',
      },
      fonts: {
        mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      settings: {
        dotGrid: true
      },
      terminal: {
        fontFamily: '"JetBrains Mono", "MesloLGS NF", "Fira Code", ui-monospace, SFMono-Regular, monospace',
        fontSize: 12
      }
    }
    fs.writeFileSync(themePath, JSON.stringify(defaultTheme, null, 2), 'utf-8')
  }

  ipcMain.handle('get-theme', () => {
    try {
      const data = fs.readFileSync(themePath, 'utf-8')
      let theme = JSON.parse(data)
      
      // Auto-migrate existing configs
      if (!theme.terminal) {
        theme.terminal = {
          fontFamily: '"JetBrains Mono", "MesloLGS NF", "Fira Code", ui-monospace, SFMono-Regular, monospace',
          fontSize: 12
        }
        fs.writeFileSync(themePath, JSON.stringify(theme, null, 2), 'utf-8')
      }
      
      return theme
    } catch (err) {
      console.error('Failed to read theme:', err)
      return null
    }
  })

  ipcMain.handle('save-theme', (_event, theme) => {
    try {
      fs.writeFileSync(themePath, JSON.stringify(theme, null, 2), 'utf-8')
      BrowserWindow.getAllWindows().forEach(w => w.webContents.send('theme-updated', theme))
      return true
    } catch (err) {
      console.error('Failed to save theme:', err)
      return false
    }
  })

  ipcMain.handle('get-system-fonts', async () => {
    try {
      const fontList = require('font-list')
      const fonts = await fontList.getFonts({ disableQuoting: true })
      return fonts
    } catch (err) {
      console.error('Failed to get system fonts:', err)
      return []
    }
  })
}

function setupProjectHandlers() {
  const projectsConfigPath = path.join(app.getPath('userData'), 'recent-projects.json')

  // Helper to read recent projects list
  const readProjectsConfig = () => {
    try {
      if (fs.existsSync(projectsConfigPath)) {
        const data = fs.readFileSync(projectsConfigPath, 'utf-8')
        return JSON.parse(data)
      }
    } catch (err) {
      console.error('Failed to read recent-projects.json:', err)
    }
    return { recent: null, history: [] }
  }

  // Helper to write recent projects list
  const writeProjectsConfig = (config: any) => {
    try {
      fs.writeFileSync(projectsConfigPath, JSON.stringify(config, null, 2), 'utf-8')
      return true
    } catch (err) {
      console.error('Failed to write recent-projects.json:', err)
      return false
    }
  }

  // 1. Select directory IPC
  ipcMain.handle('select-directory', async () => {
    if (!win) return null
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })

  // 2. Check if a directory is a terminus project (has .terminus and valid config.json)
  ipcMain.handle('check-terminus-project', async (_event, projectPath: string) => {
    try {
      const terminusPath = path.join(projectPath, '.terminus')
      const configPath = path.join(terminusPath, 'config.json')

      if (!fs.existsSync(terminusPath) || !fs.statSync(terminusPath).isDirectory()) {
        return { exists: false }
      }

      if (fs.existsSync(configPath)) {
        const configData = fs.readFileSync(configPath, 'utf-8')
        try {
          const config = JSON.parse(configData)
          return { exists: true, config }
        } catch (parseErr) {
          return { exists: true, config: null, error: 'Invalid config.json JSON structure' }
        }
      }

      return { exists: true, config: null, error: 'config.json not found inside .terminus' }
    } catch (err: any) {
      return { exists: false, error: err.message }
    }
  })

  // 3. Create terminus project structure in a directory
  ipcMain.handle('create-terminus-project', async (_event, { projectPath, name, description }) => {
    try {
      const terminusPath = path.join(projectPath, '.terminus')
      
      // Ensure .terminus exists
      if (!fs.existsSync(terminusPath)) {
        fs.mkdirSync(terminusPath, { recursive: true })
      }

      // Create config.json
      const configPath = path.join(terminusPath, 'config.json')
      const config = {
        projectName: name,
        projectDescription: description,
        theme: "violet",
        language: "en-US",
        parallelExecution: true
      }
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8')

      // Create memory.md
      const memoryPath = path.join(terminusPath, 'memory.md')
      const memoryContent = `# Project Memory: ${name}\n\nSpace for persistent notes and shared context among autonomous agents.\n`
      fs.writeFileSync(memoryPath, memoryContent, 'utf-8')

      // Create required subdirectories
      const subdirs = [
        'agents',
        'contracts',
        'missions',
        'reports',
        'workflows',
        'sessions',
        'state',
        'cache'
      ]

      for (const dir of subdirs) {
        const dirPath = path.join(terminusPath, dir)
        if (!fs.existsSync(dirPath)) {
          fs.mkdirSync(dirPath, { recursive: true })
        }
      }

      return { success: true, config }
    } catch (err: any) {
      console.error('Failed to create terminus project:', err)
      return { success: false, error: err.message }
    }
  })

  // 4. Get recent projects list
  ipcMain.handle('get-recent-projects', async () => {
    return readProjectsConfig()
  })

  // 5. Save/Add a project to recent projects and history
  ipcMain.handle('save-recent-project', async (_event, project: any) => {
    try {
      const config = readProjectsConfig()
      
      // Normalize path formatting
      const normalizedPath = path.normalize(project.pt)
      const cleanedProject = {
        ...project,
        pt: normalizedPath,
        id: project.id || String(Date.now()) // Ensure id exists
      }

      config.recent = cleanedProject

      // Update history: remove duplicates based on path, prepend, and limit to 5
      const newHistory = (config.history || []).filter((p: any) => path.normalize(p.pt) !== normalizedPath)
      newHistory.unshift(cleanedProject)
      config.history = newHistory.slice(0, 5)

      writeProjectsConfig(config)
      return { success: true, config }
    } catch (err: any) {
      console.error('Failed to save recent project:', err)
      return { success: false, error: err.message }
    }
  })

  // 6. List files in a project directory
  ipcMain.handle('list-directory-files', async (_event, projectPath: string) => {
    try {
      if (fs.existsSync(projectPath)) {
        return fs.readdirSync(projectPath)
      }
      return []
    } catch (err) {
      console.error('Failed to list files:', err)
      return []
    }
  })

  // 7. Open a project directory in native OS explorer
  ipcMain.handle('open-project-folder', async (_event, projectPath: string) => {
    try {
      if (fs.existsSync(projectPath)) {
        await shell.openPath(projectPath)
        return { success: true }
      }
      return { success: false, error: 'Path does not exist' }
    } catch (err: any) {
      console.error('Failed to open project folder:', err)
      return { success: false, error: err.message }
    }
  })
}

function setupShellHandlers() {
  ipcMain.handle('create-shell-session', (_event, { id, cwd, initialCommand }) => {
    return createShellSession({ id, cwd, initialCommand })
  })

  ipcMain.handle('get-active-shell-sessions', () => {
    const sessions = Array.from(activeShells.keys()).map((id) => {
      const configuration = shellAgentConfigurations.get(id)
      return {
        id,
        projectPath: shellSessionProjectPaths.get(id) || null,
        role: configuration?.role ?? 'shell',
        provider: configuration?.provider ?? 'codex',
        command: configuration?.command
      }
    })
    return { success: true, sessions }
  })

  ipcMain.handle('write-to-shell', (_event, { id, command }) => {
    return writeToShellSession({ id, command })
  })

  ipcMain.on('resize-shell-session', (_event, dimensions) => {
    resizeShellSession(dimensions)
  })

  ipcMain.handle('get-shell-buffer', (_event, id) => {
    return getShellBufferSnapshot(id)
  })

  ipcMain.handle('kill-shell-session', (_event, id) => {
    return killShellSession(id)
  })

  ipcMain.handle('configure-shell-agent', (_event, configuration: ShellAgentConfiguration) => {
    return configureShellAgent(configuration)
  })
}

function setupRuntimeBridgeHandlers() {
  ipcMain.handle('load-runtime-session', async (_event, projectPath: string) => {
    try {
      const session = await runtimeSessionStore.load(projectPath)
      if (session) runtimeSessionsMirror.set(projectPath, session)
      refreshRuntimeBridgeStateFiles()
      return { success: true, session }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('sync-runtime-sessions', (_event, sessions) => {
    runtimeSessionsMirror.clear()

    if (sessions && typeof sessions === 'object') {
      for (const [projectPath, session] of Object.entries(sessions)) {
        runtimeSessionsMirror.set(projectPath, session)
        runtimeSessionStore.scheduleSave(projectPath, session)
      }
    }

    refreshRuntimeBridgeStateFiles()

    return { success: true }
  })

  ipcMain.handle('sync-active-project', (_event, projectPath: string | null) => {
    const previousProjectPath = activeProjectPath
    activeProjectPath = projectPath
    refreshRuntimeBridgeStateFiles()

    if (previousProjectPath !== activeProjectPath && mcpServerProcess && readMcpServerConfig().launchMode === 'internal') {
      stopMcpServer()
      startMcpServer()
    }

    return { success: true }
  })

  ipcMain.on('runtime-command-response', (_event, payload) => {
    const requestId = payload?.requestId
    if (!requestId || !runtimeCommandResolvers.has(requestId)) return

    const pending = runtimeCommandResolvers.get(requestId)
    if (!pending) return

    clearTimeout(pending.timeoutId)
    runtimeCommandResolvers.delete(requestId)

    if (payload.success) {
      pending.resolve(payload.result)
    } else {
      pending.reject(new Error(payload.error || 'Runtime command failed.'))
    }
  })
}

function setupMissionHandlers() {
  ipcMain.handle('missions:list', (_event, projectPath: string) => {
    return missionStore.list(projectPath)
  })

  ipcMain.handle('missions:get', (_event, { projectPath, missionId }) => {
    return missionStore.get(projectPath, missionId)
  })

  ipcMain.handle('missions:create', async (_event, { projectPath, input }) => {
    const mission = await missionStore.create(projectPath, input, 'user')
    emitMissionsChanged(projectPath)
    return mission
  })

  ipcMain.handle('missions:update', async (_event, { projectPath, missionId, expectedRevision, patch }) => {
    const mission = await missionStore.update(projectPath, missionId, expectedRevision, patch, 'user')
    emitMissionsChanged(projectPath)
    return mission
  })

  ipcMain.handle('missions:transition', async (_event, { projectPath, missionId, expectedRevision, status }) => {
    const mission = await missionStore.transition(projectPath, missionId, status, expectedRevision, 'user')
    emitMissionsChanged(projectPath)
    handleMissionLifecycleChange(projectPath, mission)
    void notificationService.notifyMissionLifecycle(projectPath, mission)
    return mission
  })

  ipcMain.handle('missions:delete', async (_event, { projectPath, missionId, expectedRevision }) => {
    const result = await missionStore.delete(projectPath, missionId, expectedRevision)
    emitMissionsChanged(projectPath)
    return result
  })

  ipcMain.handle('missions:get-active', (_event, projectPath: string) => {
    return missionStore.getActive(projectPath)
  })

  ipcMain.handle('missions:set-active', async (_event, { projectPath, missionId }) => {
    const mission = await missionStore.setActive(projectPath, missionId, 'user')
    emitMissionsChanged(projectPath)
    handleMissionLifecycleChange(projectPath, mission)
    return mission
  })
}

function setupMcpServerHandlers() {
  ipcMain.handle('get-mcp-server-config', () => {
    return readMcpServerConfig()
  })

  ipcMain.handle('save-mcp-server-config', (_event, nextConfig: Partial<McpServerConfig>) => {
    try {
      const savedConfig = writeMcpServerConfig(nextConfig)
      emitMcpStatus()
      return { success: true, config: savedConfig }
    } catch (err: any) {
      console.error('Failed to save MCP server config:', err)
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('get-mcp-server-status', () => {
    return getMcpServerStatus()
  })

  ipcMain.handle('start-mcp-server', () => {
    return startMcpServer()
  })

  ipcMain.handle('stop-mcp-server', () => {
    const result = stopMcpServer()
    emitMcpStatus()
    return result
  })
}

function setupNotificationHandlers() {
  ipcMain.handle('notifications:get-config', async () => {
    const settings = await settingsStore.get()
    return {
      ...settings,
      channel: notificationService.getChannelStatus()
    }
  })

  ipcMain.handle('notifications:set-config', async (_event, patch: AppSettingsPatch) => {
    try {
      const settings = await settingsStore.update(patch || {})
      return { success: true, settings }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Failed to save notification settings:', message)
      return { success: false, error: message }
    }
  })

  ipcMain.handle('notifications:test', () => {
    const sent = notificationService.sendTest()
    return { success: sent }
  })
}

function setupBehaviorHandlers() {
  ipcMain.handle('behavior:get-config', async () => {
    return settingsStore.get()
  })

  ipcMain.handle('behavior:set-config', async (_event, patch: AppSettingsPatch) => {
    try {
      const settings = await settingsStore.update(patch || {})
      minimizeToClose = settings.behavior.minimizeToClose
      return { success: true, settings }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Failed to save behavior settings:', message)
      return { success: false, error: message }
    }
  })
}

function setupSpeechHandlers() {
  ipcMain.handle('speech:get-config', async () => {
    return settingsStore.get()
  })

  ipcMain.handle('speech:set-config', async (_event, patch: AppSettingsPatch) => {
    try {
      const settings = await settingsStore.update(patch || {})
      return { success: true, settings }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Failed to save speech settings:', message)
      return { success: false, error: message }
    }
  })

  ipcMain.handle('speech:get-model-status', () => {
    return whisperService.getStatus()
  })

  ipcMain.handle('speech:load-model', async () => {
    try {
      const settings = await settingsStore.get()
      await whisperService.loadModel(settings.speech.modelSize || 'base')
      return { success: true, status: whisperService.getStatus() }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Failed to load speech model:', message)
      return { success: false, error: message, status: whisperService.getStatus() }
    }
  })

  ipcMain.handle('speech:transcribe', async (_event, payload: { audio: Float32Array | number[]; language: string }) => {
    try {
      const settings = await settingsStore.get()
      const provider = settings.speech.provider || 'local'
      if (provider !== 'local') {
        return { success: false, error: `Speech provider "${provider}" is not configured yet.` }
      }
      const samples = payload?.audio instanceof Float32Array
        ? payload.audio
        : new Float32Array(payload?.audio ?? [])
      const text = await whisperService.transcribe(samples, payload?.language || 'pt-BR')
      console.log(`[speech] transcribed ${samples.length} samples: "${text}"`)
      return { success: true, text }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Speech transcription failed:', message)
      return { success: false, error: message }
    }
  })
}

function setupMediaPermissionHandler() {
  // The renderer captures the microphone with getUserMedia to feed the wave
  // visualizer and the local Whisper transcription, so media must be granted
  // by default. The Web Speech API is not used (it is unavailable in
  // Electron/Chromium), so speechRecognition stays rejected.
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media'
  })
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      return callback(true)
    }
    return callback(false)
  })
}

app.whenReady().then(() => {
  // Windows toasts require a stable AppUserModelId to match the packaged shortcut.
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.terminus.agent')
  }

  setupThemeHandler()
  setupProjectHandlers()
  setupMcpServerHandlers()
  setupNotificationHandlers()
  setupBehaviorHandlers()
  setupSpeechHandlers()
  setupMediaPermissionHandler()
  whisperService.onStatusChange((status) => {
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send('speech:model-status', status)
    })
  })
  setupRuntimeBridgeHandlers()
  setupMissionHandlers()
  setupShellHandlers()
  setupRuntimeBridgeServer().then(() => {
    createWindow()
    setupTray()

    settingsStore.get().then((settings) => {
      minimizeToClose = settings.behavior.minimizeToClose
    })

    const mcpConfig = readMcpServerConfig()
    if (mcpConfig.autoStart) {
      startMcpServer()
    }
  }).catch((error) => {
    console.error('Failed to start runtime bridge server:', error)
    createWindow()
  })
})

app.on('will-quit', () => {
  try {
    runtimeSessionStore.flushAllSync()
  } catch (error) {
    console.error('Failed to flush runtime sessions on quit:', error)
  }

  if (mcpServerProcess) {
    try {
      mcpServerProcess.kill()
    } catch (err) {
      console.error('Failed to kill MCP server on quit:', err)
    }
    mcpServerProcess = null
  }

  if (runtimeBridgeServer) {
    try {
      runtimeBridgeServer.close()
    } catch (err) {
      console.error('Failed to close runtime bridge server on quit:', err)
    }
    runtimeBridgeServer = null
    runtimeBridgePort = null
  }

  // Kill all remaining active shells to prevent zombie processes
  for (const ptyProcess of activeShells.values()) {
    try {
      ptyProcess.kill()
    } catch (err) {
      console.error('Failed to kill shell process on quit:', err)
    }
  }
  activeShells.clear()
  shellBuffers.clear()
  shellSessionProjectPaths.clear()
  shellDimensions.clear()
  scopedSessionAuthority.revokeAll()
})
