import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, session, protocol, nativeImage } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { MissionStore } from './services/mission-store'
import { RuntimeSessionStore } from './services/runtime-session-store'
import { ScopedSessionAuthority, type ScopedRuntimeSession, type ScopedSessionRole } from './services/scoped-session-authority'
import { resolveProjectStorageDir } from './services/project-storage'
import { discoverAgentSession, type DiscoverableProvider } from './services/agent-sessions'
import { attachBrowserPanel, detachBrowserPanel, getRequest, listNetwork, sendCdpCommand } from './services/browser-network'
import * as android from './services/android-service'
import * as androidLocation from './services/android-location'
import { SettingsStore } from './services/settings-store'
import { NotificationService } from './services/notifications'
import { AgentProfileStore } from './services/agent-profile-store'
import { buildAgentLaunch } from './services/agent-launch'
import { tokenUsageService } from './services/token-usage-service'
import { AGENT_PROVIDER_OPTIONS, AgentProviderSchema, type AgentProvider } from '../src/domain/runtime'
import { AgentProfileSnapshotSchema, type AgentProfileSnapshot } from '../src/domain/agentProfiles'
import { whisperService } from './services/whisper-service'
import { OnboardingTerminal } from './services/onboarding-terminal'
import { configureBrowser, registerBrowserContents } from './services/browser-settings'
import { BROWSER_START_URL, parseBrowserSettings, getBrowserDimensions } from '../src/domain/browser'
import { createTerminusTrayIcon } from './services/tray-icon'
import { createMainCrashReport, getCrashReportDirectory, persistCrashReport, writeCrashReport } from './services/crash-reports'
import type { AppSettingsPatch } from '../src/domain/settings'
import type { Mission } from '../src/domain/missions'
const require = createRequire(import.meta.url)
const pty = require('node-pty')
const buildIdentity = __TERMINUS_BUILD__
if (app.isPackaged) {
  // The packaged npm name determines the channel's data folder. Keep the
  // stable package name unchanged so existing stable data remains in place.
  const userData = app.getPath('userData')
  const sessionData = app.getPath('sessionData')
  app.setName(buildIdentity.productName)
  app.setPath('userData', userData)
  app.setPath('sessionData', sessionData)
}
protocol.registerSchemesAsPrivileged([{ scheme: 'terminus', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// Chromium & V8 Memory Optimizations: prevent spare background renderer processes and cap V8 old-space growth
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,SpareRendererForSitePerProcess')
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=512')

const activeShells = new Map<string, any>()
const shellBuffers = new Map<string, string>()
const shellPendingBuffers = new Map<string, string[]>()
let shellFlushTimer: NodeJS.Timeout | null = null

const flushShellBuffers = () => {
  if (shellFlushTimer) {
    clearTimeout(shellFlushTimer)
    shellFlushTimer = null
  }
  if (shellPendingBuffers.size === 0) return

  for (const [id, chunks] of shellPendingBuffers) {
    if (!chunks.length) continue
    const combined = chunks.join('')
    chunks.length = 0

    const current = shellBuffers.get(id) || ''
    const next = (current + combined).slice(-MAX_SHELL_BUFFER)
    shellBuffers.set(id, next)

    if (win && !win.isDestroyed()) {
      win.webContents.send('shell-data', {
        id,
        text: combined
      })
    }
  }
}

const queueShellData = (id: string, data: string) => {
  let pending = shellPendingBuffers.get(id)
  if (!pending) {
    pending = []
    shellPendingBuffers.set(id, pending)
  }
  pending.push(data)

  if (!shellFlushTimer) {
    shellFlushTimer = setTimeout(flushShellBuffers, 12)
  }
}

const shellSessionProjectPaths = new Map<string, string>()
const shellDimensions = new Map<string, { cols: number; rows: number }>()
const shellAgentConfigurations = new Map<string, ShellAgentConfiguration>()
const dispatchedMissions = new Set<string>()
const MAX_SHELL_BUFFER = 65536

let tray: Tray | null = null
let isQuitting = false
let minimizeToClose = true
let rendererCrashDialogOpen = false
let rendererReloadTimestamps: number[] = []
let fatalErrorHandled = false
let lastUnhandledRejectionReport = 0

const FEEDBACK_PORTAL_URL = 'https://terminusdev.app/feedback'
const MAX_RENDERER_RELOADS_PER_MINUTE = 3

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
const runtimeSessionsMirror = new Map<string, any>()
const runtimeCommandResolvers = new Map<string, {
  resolve: (value: any) => void
  reject: (reason?: unknown) => void
  timeoutId: NodeJS.Timeout
}>()
let runtimeBridgeServer: http.Server | null = null
let runtimeBridgePort: number | null = null
const missionStore = new MissionStore()
const runtimeSessionStore = new RuntimeSessionStore()
const scopedSessionAuthority = new ScopedSessionAuthority()
const settingsStore = new SettingsStore()
const notificationService = new NotificationService(settingsStore)

const getRuntimeBridgeUrl = () => runtimeBridgePort ? `http://127.0.0.1:${runtimeBridgePort}` : null

// Agent harnesses control the canvas through the `terminus` CLI. On startup the
// CLI, its shims and the agent skill are installed into <userData>/harness:
//
//   harness/bin/terminus.mjs           CLI (copied from dist-cli)
//   harness/bin/terminus(.cmd)         shims, prepended to PATH of every terminal
//   harness/skills/terminus/SKILL.md   agent guide (`terminus skill` prints it)
//   harness/.claude-plugin/plugin.json lets Claude Code load the skill via --plugin-dir
const getHarnessDir = () => path.join(app.getPath('userData'), 'harness')
const getHarnessBinDir = () => path.join(getHarnessDir(), 'bin')
const getHarnessSkillPath = () => path.join(getHarnessDir(), 'skills', 'terminus', 'SKILL.md')

const hydrateUnixShellPath = () => {
  if (process.platform === 'win32') return
  const fallbackDirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.bun', 'bin'),
    path.join(os.homedir(), '.cargo', 'bin'),
    path.join(os.homedir(), '.npm-global', 'bin')
  ]
  let shellPath = ''
  try {
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
    const userShell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
    const marker = '__TERMINUS_PATH_MARKER__'
    const out = execFileSync(userShell, ['-ilc', `printf "${marker}%s${marker}" "$PATH"`], {
      encoding: 'utf-8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const match = out.match(new RegExp(`${marker}(.*?)${marker}`, 's'))
    if (match?.[1]) shellPath = match[1].trim()
  } catch {
    // Fall back to standard Unix paths if login shell probe times out
  }

  const combined = new Set<string>([
    ...shellPath.split(path.delimiter).filter(Boolean),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean),
    ...fallbackDirs
  ])
  process.env.PATH = [...combined].join(path.delimiter)
}

hydrateUnixShellPath()

const resolveUnpackedAppPath = (...segments: string[]) => {
  const appRoot = process.env.APP_ROOT || process.cwd()
  const candidate = path.join(appRoot, ...segments)
  const unpacked = candidate.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
  if (unpacked !== candidate && fs.existsSync(unpacked)) return unpacked
  return candidate
}

const installHarnessAssets = () => {
  const cliSource = resolveUnpackedAppPath('dist-cli', 'terminus.js')
  const skillSource = resolveUnpackedAppPath('skill', 'terminus', 'SKILL.md')
  const binDir = getHarnessBinDir()
  const cliTarget = path.join(binDir, 'terminus.mjs')

  fs.mkdirSync(binDir, { recursive: true })
  fs.mkdirSync(path.dirname(getHarnessSkillPath()), { recursive: true })
  fs.mkdirSync(path.join(getHarnessDir(), '.claude-plugin'), { recursive: true })

  if (fs.existsSync(cliSource)) {
    fs.copyFileSync(cliSource, cliTarget)
  } else {
    console.error(`Terminus CLI build not found at ${cliSource}. Run: npm run cli:build`)
  }

  if (fs.existsSync(skillSource)) {
    fs.copyFileSync(skillSource, getHarnessSkillPath())
    const references = path.join(path.dirname(skillSource), 'references')
    if (fs.existsSync(references)) fs.cpSync(references, path.join(path.dirname(getHarnessSkillPath()), 'references'), { recursive: true })
  } else {
    console.error(`Terminus skill not found at ${skillSource}.`)
  }

  fs.writeFileSync(path.join(getHarnessDir(), '.claude-plugin', 'plugin.json'), `${JSON.stringify({
    name: 'terminus',
    version: app.getVersion(),
    description: 'Control the Terminus canvas through the terminus CLI.'
  }, null, 2)}\n`, 'utf-8')

  // The shims run the CLI with the Electron binary in Node mode, so users do
  // not need a separate Node.js install. ELECTRON_RUN_AS_NODE is set only for
  // the CLI process, never for the terminal itself.
  fs.writeFileSync(path.join(binDir, 'terminus.cmd'), [
    '@echo off',
    'setlocal',
    'set ELECTRON_RUN_AS_NODE=1',
    `"${process.execPath}" "${cliTarget}" %*`,
    ''
  ].join('\r\n'), 'utf-8')

  const toPosix = (value: string) => value.replace(/\\/g, '/')
  const unixRuntimeBinary = process.platform === 'linux' && process.env.APPIMAGE
    ? process.env.APPIMAGE
    : process.execPath
  const shimPath = path.join(binDir, 'terminus')
  fs.writeFileSync(shimPath, [
    '#!/bin/sh',
    `ELECTRON_RUN_AS_NODE=1 exec "${toPosix(unixRuntimeBinary)}" "${toPosix(cliTarget)}" "$@"`,
    ''
  ].join('\n'), 'utf-8')
  if (process.platform !== 'win32') fs.chmodSync(shimPath, 0o755)
}

const buildTerminusEnvironment = (session: ScopedRuntimeSession) => {
  const environment: Record<string, string> = {
    TERMINUS_NODE_ID: session.orchestratorNodeId,
    TERMINUS_PROJECT_PATH: session.projectPath,
    TERMINUS_ROLE: session.role,
    TERMINUS_SESSION: session.token,
    TERMINUS_SKILL_PATH: getHarnessSkillPath()
  }
  const bridgeUrl = getRuntimeBridgeUrl()
  if (bridgeUrl) environment.TERMINUS_BRIDGE_URL = bridgeUrl
  return environment
}

const buildShellEnvironment = (extra: Record<string, string>) => {
  const environment: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE') environment[key] = value
  }
  // Windows keeps PATH as "Path"; reuse the existing key instead of adding a duplicate.
  const pathKey = Object.keys(environment).find((key) => key.toUpperCase() === 'PATH') || 'PATH'
  environment[pathKey] = [getHarnessBinDir(), environment[pathKey]].filter(Boolean).join(path.delimiter)
  return { ...environment, ...extra }
}
const onboardingTerminal = new OnboardingTerminal(pty.spawn, () => buildShellEnvironment({}), (channel, payload) => win?.webContents.send(channel, payload))
let pendingOnboardingTerminalId: string | null = null
const stopOnboardingTerminal = (id?: string) => {
  if (!id || pendingOnboardingTerminalId === id) pendingOnboardingTerminalId = null
  onboardingTerminal.stop(id)
}

type AgentRuntimeRole = 'shell' | 'worker' | 'orchestrator'

type ShellAgentConfiguration = {
  id: string
  projectPath: string
  role: AgentRuntimeRole
  provider: AgentProvider
  command?: string
  profileId?: string
  profileSnapshot?: AgentProfileSnapshot
  // Harness conversation id; set by Terminus (Claude) or discovered after launch.
  sessionId?: string | null
  // true when restoring a terminal: continue `sessionId` instead of starting fresh
  resume?: boolean
}

const AGENT_RUNTIME_ROLES: AgentRuntimeRole[] = ['shell', 'worker', 'orchestrator']
const AGENT_PROVIDERS = AgentProviderSchema.options
const agentProfileStore = new AgentProfileStore()

const buildMissionDispatchPrompt = (mission: Mission) => [
  `Terminus mission ${mission.id} is active and RUNNING. Start it now.`,
  'Use the terminus CLI from your shell (run terminus skill first if you have not read the guide).',
  'Run terminus mission active and terminus graph.',
  'Create mission tasks before delegating work, and use only nodes connected to this orchestrator.',
  'Execute the objective now; do not wait for another user prompt.',
  'Update task status with evidence, submit a final mission report, and transition the mission only when every acceptance criterion is satisfied.'
].join(' ')

const DISCOVERABLE_PROVIDERS = new Set<AgentProvider>(['codex', 'opencode', 'gemini', 'antigravity'])
const agentSessionWatchers = new Map<string, NodeJS.Timeout>()

const stopAgentSessionWatch = (nodeId: string) => {
  const timer = agentSessionWatchers.get(nodeId)
  if (timer) clearTimeout(timer)
  agentSessionWatchers.delete(nodeId)
}

const recordAgentSession = (nodeId: string, sessionId: string) => {
  const configuration = shellAgentConfigurations.get(nodeId)
  if (configuration) shellAgentConfigurations.set(nodeId, { ...configuration, sessionId })
  win?.webContents.send('agent-session-discovered', { id: nodeId, sessionId })
  tokenUsageService.updateNodeSession(nodeId, sessionId)
}

// Codex, OpenCode and Gemini pick their own session id, so it is discovered by
// polling the harness session store for a new session in the project folder.
// Polls quickly at first, then slowly (Codex only creates the session when the
// first message is sent), and stops when the terminal is replaced or exits.
const watchAgentSession = (nodeId: string, provider: AgentProvider, projectPath: string) => {
  stopAgentSessionWatch(nodeId)
  if (!DISCOVERABLE_PROVIDERS.has(provider)) return

  const ptyProcess = activeShells.get(nodeId)
  const launchedAt = Date.now()
  const deadline = launchedAt + 6 * 60 * 60 * 1000

  const poll = async () => {
    agentSessionWatchers.delete(nodeId)
    if (!ptyProcess || activeShells.get(nodeId) !== ptyProcess || Date.now() > deadline) return

    const claimed = new Set<string>()
    for (const [otherId, configuration] of shellAgentConfigurations) {
      if (otherId !== nodeId && configuration.sessionId) claimed.add(configuration.sessionId)
    }

    try {
      const sessionId = await discoverAgentSession(provider as DiscoverableProvider, projectPath, launchedAt, claimed)
      if (activeShells.get(nodeId) !== ptyProcess) return
      if (sessionId) {
        recordAgentSession(nodeId, sessionId)
        return
      }
    } catch (error) {
      console.warn(`Failed to discover ${provider} session for ${nodeId}:`, error)
    }

    const elapsed = Date.now() - launchedAt
    agentSessionWatchers.set(nodeId, setTimeout(poll, elapsed < 2 * 60 * 1000 ? 4000 : 20000))
  }

  agentSessionWatchers.set(nodeId, setTimeout(poll, 3000))
}

const normalizeProjectKey = (projectPath: string) => {
  const resolved = path.resolve(projectPath)
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved
}

const missionDispatchKey = (projectPath: string, missionId: string, nodeId: string) => (
  `${normalizeProjectKey(projectPath)}:${missionId}:${nodeId}`
)

const clearMissionDispatchesForNode = (nodeId: string) => {
  for (const key of dispatchedMissions) {
    if (key.endsWith(`:${nodeId}`)) dispatchedMissions.delete(key)
  }
}

const getActiveOrchestratorNodeIds = (projectPath: string) => {
  const normalizedProjectPath = normalizeProjectKey(projectPath)
  const nodeIds = new Set<string>()

  for (const configuration of shellAgentConfigurations.values()) {
    if (
      normalizeProjectKey(configuration.projectPath) === normalizedProjectPath &&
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
  const prefix = `${normalizeProjectKey(projectPath)}:${missionId}:`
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
  environment,
  role = 'shell'
}: {
  id: string
  cwd?: string
  initialCommand?: string
  environment?: Record<string, string>
  role?: ScopedSessionRole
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
    // Every terminal gets its own scoped session; the TERMINUS_* variables are
    // how the `terminus` CLI identifies the node it runs in.
    const scopedSession = scopedSessionAuthority.issue(sessionProjectPath, id, role)
    const shellCmd = isWindows ? 'powershell.exe' : (process.env.SHELL || 'bash')
    const shellArgs = isWindows ? [] : ['-il']

    ptyProcess = pty.spawn(shellCmd, shellArgs, {
      name: 'xterm-256color',
      cols: dimensions.cols,
      rows: dimensions.rows,
      cwd: targetCwd,
      env: buildShellEnvironment({
        ...buildTerminusEnvironment(scopedSession),
        ...(environment || {})
      })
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
      queueShellData(id, data)
    })

    ptyProcess.onExit(() => {
      // The kill() call from killShellSession is asynchronous: when a session is
      // replaced (configureShellAgent kills the old shell and spawns a new one
      // with the same id), this exit event can fire AFTER the replacement is
      // registered. Guard by identity so a stale exit does not delete the new
      // session or revoke its scoped token (which would freeze terminal input
      // and break the agent's CLI access).
      if (activeShells.get(id) !== ptyProcess) return
      flushShellBuffers()
      shellPendingBuffers.delete(id)
      win?.webContents.send('shell-exit', { id })
      activeShells.delete(id)
      shellAgentConfigurations.delete(id)
      clearMissionDispatchesForNode(id)
      scopedSessionAuthority.revokeNode(id)
      tokenUsageService.updateNodeStatus(id, 'stopped')
    })

    return { success: true }
  } catch (err: any) {
    scopedSessionAuthority.revokeNode(id)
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

  if (role === 'shell') {
    killShellSession(id)
    win?.webContents.send('shell-reset', { id })
    const result = createShellSession({ id, cwd: projectPath })
    if (result.success) shellAgentConfigurations.set(id, configuration)
    return result
  }

  const baseCommand = configuration.command?.trim() || AGENT_PROVIDER_OPTIONS.find((option) => option.value === provider)?.command || ''
  if (!baseCommand) return { success: false, error: 'Agent command is required.' }
  if (!getRuntimeBridgeUrl()) return { success: false, error: 'Runtime bridge is not available.' }

  let replaced = false
  try {
    const resumeSessionId = configuration.resume && configuration.sessionId ? configuration.sessionId : null
    const activeMission = role === 'orchestrator' ? await missionStore.getActive(projectPath) : null
    const launchMission = activeMission?.status === 'running' && (
      !activeMission.orchestratorNodeId || activeMission.orchestratorNodeId === id
    ) ? activeMission : null

    const profile = configuration.profileSnapshot
      ? AgentProfileSnapshotSchema.parse(configuration.profileSnapshot)
      : configuration.profileId ? AgentProfileSnapshotSchema.parse(await agentProfileStore.get(configuration.profileId, projectPath)) : undefined
    if (configuration.profileId && profile?.id !== configuration.profileId) throw new Error('Agent profile does not match the saved snapshot.')
    const launch = await buildAgentLaunch({ provider, baseCommand, role, nodeId: id, projectPath,
      harnessDir: getHarnessDir(), skillPath: getHarnessSkillPath(), profile,
      missionPrompt: launchMission ? buildMissionDispatchPrompt(launchMission) : null, resumeSessionId })
    replaced = true
    killShellSession(id)
    win?.webContents.send('shell-reset', { id })
    const result = createShellSession({
      id,
      cwd: projectPath,
      initialCommand: launch.command,
      environment: launch.environment,
      role
    })
    if (!result.success) return result

    shellAgentConfigurations.set(id, { ...configuration, profileId: profile?.id, profileSnapshot: profile, sessionId: launch.sessionId, resume: false })
    if (!launch.sessionId) watchAgentSession(id, provider, projectPath)

    tokenUsageService.registerNode({
      nodeId: id,
      nodeName: profile?.name || (role === 'orchestrator' ? 'Orchestrator' : role === 'worker' ? 'Worker' : id),
      role,
      provider,
      projectPath,
      command: launch.command,
      sessionId: launch.sessionId || undefined,
      status: 'running'
    })

    if (activeMission?.status === 'running') {
      const dispatchKey = missionDispatchKey(projectPath, activeMission.id, id)
      if (launch.resumed || (launchMission && launch.embedsMissionPrompt)) {
        // Either the launch command carries the dispatch prompt, or the resumed
        // conversation has already received it.
        dispatchedMissions.add(dispatchKey)
      } else {
        // The launch command is written ~100ms after spawn, so the dispatch
        // prompt must not be written before it (it would land in the shell
        // instead of the agent). Defer until the agent is up.
        setTimeout(() => dispatchMissionIfPossible(projectPath, activeMission), 1200)
      }
    }

    const session = scopedSessionAuthority.getByNode(id)
    return {
      ...result,
      launchCommand: launch.command,
      agentProfile: profile,
      instructionsPath: launch.instructionPath,
      agentSessionId: launch.sessionId,
      resumed: launch.resumed,
      expiresAt: session?.expiresAt
    }
  } catch (error) {
    if (replaced) killShellSession(id)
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

const getShellBufferSnapshot = (id: string) => {
  const pending = shellPendingBuffers.get(id)
  if (pending && pending.length > 0) {
    const combined = pending.join('')
    pending.length = 0
    const current = shellBuffers.get(id) || ''
    shellBuffers.set(id, (current + combined).slice(-MAX_SHELL_BUFFER))
  }
  return {
    success: true,
    text: shellBuffers.get(id) || ''
  }
}

const killShellSession = (id: string) => {
  stopAgentSessionWatch(id)
  scopedSessionAuthority.revokeNode(id)
  shellAgentConfigurations.delete(id)
  clearMissionDispatchesForNode(id)
  tokenUsageService.updateNodeStatus(id, 'stopped')
  shellPendingBuffers.delete(id)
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

type RuntimeBridgeRequestContext = { kind: 'scoped'; session: ScopedRuntimeSession }

class RuntimeBridgeAuthorizationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeBridgeAuthorizationError'
  }
}

const normalizeProjectPath = (projectPath: string) => normalizeProjectKey(projectPath)

const resolveBridgeProjectPath = (
  context: RuntimeBridgeRequestContext,
  requestedProjectPath?: string | null
) => {
  if (
    requestedProjectPath &&
    normalizeProjectPath(requestedProjectPath) !== normalizeProjectPath(context.session.projectPath)
  ) {
    throw new RuntimeBridgeAuthorizationError('The node cannot access another project.')
  }
  return context.session.projectPath
}

const requireScopedContext = (context: RuntimeBridgeRequestContext) => context.session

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
      (connection.fromId === session.orchestratorNodeId && connection.toId !== session.orchestratorNodeId) ||
      (connection.toId === session.orchestratorNodeId && connection.fromId !== session.orchestratorNodeId)
    ))
    .map((connection: any) => (connection.fromId === session.orchestratorNodeId ? connection.toId : connection.fromId)))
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

const requireNotepadPanelAccess = (
  context: RuntimeBridgeRequestContext,
  panelId: string
) => {
  const access = assertConnectedPanelAccess(context, panelId)
  if (access.panel.type !== 'notepad') {
    throw new Error(`Panel is not a notepad: ${panelId}`)
  }
  return access
}

const requireAndroidPanelAccess = (
  context: RuntimeBridgeRequestContext,
  panelId: string
) => {
  const access = assertConnectedPanelAccess(context, panelId)
  if (access.panel.type !== 'android') {
    throw new Error(`Panel is not an Android device: ${panelId}`)
  }
  const serial = access.panel.metadata?.android_serial
  if (typeof serial !== 'string' || !serial) throw new Error(`Android panel has no device serial: ${panelId}`)
  return { ...access, serial }
}

const saveScreenshot = (projectPath: string, panelId: string, png: Buffer) => {
  const screenshotsDir = path.join(resolveProjectStorageDir(projectPath), 'screenshots')
  fs.mkdirSync(screenshotsDir, { recursive: true })
  const filePath = path.join(screenshotsDir, `${panelId}-${Date.now()}.png`)
  fs.writeFileSync(filePath, png)
  return filePath
}

const numberField = (payload: Record<string, unknown>, key: string) => {
  const value = Number(payload[key])
  if (!Number.isFinite(value)) throw new Error(`${key} must be a number.`)
  return value
}

const optionalTarget = (payload: Record<string, unknown>) => ({
  index: typeof payload.index === 'number' ? payload.index : undefined,
  text: typeof payload.text === 'string' ? payload.text : undefined,
  resourceId: typeof payload.resourceId === 'string' ? payload.resourceId : undefined
})

// Android device actions. The device is resolved from the connected panel;
// agents never pass a serial for an existing node.
const handleAndroidAction = async (
  action: string,
  payload: Record<string, unknown>,
  context: RuntimeBridgeRequestContext
) => {
  if (action === 'android-devices') {
    return { devices: await android.listDevices() }
  }

  if (action === 'android-open') {
    const scopedSession = requireScopedContext(context)
    const serial = String(payload.serial || '')
    if (!serial) throw new Error('serial is required (see terminus android devices).')
    await android.assertDeviceOnline(serial)
    const existing = listRuntimePanels(scopedSession.projectPath)
      .find((panel) => panel.type === 'android' && panel.metadata?.android_serial === serial)
    if (existing) {
      return { panelId: existing.id, existing: true, connected: getConnectedPanelIds(scopedSession).has(existing.id) }
    }
    const model = (await android.listDevices()).find((item) => item.serial === serial)?.model || null
    const panelId = `android-${Math.random().toString(36).slice(2, 8)}`
    const result = await sendRuntimeCommand('create-android-panel', {
      projectPath: scopedSession.projectPath,
      panelId,
      serial,
      model,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      orchestratorNodeId: scopedSession.orchestratorNodeId
    })
    return { panelId, ...(result && typeof result === 'object' ? result : {}) }
  }

  const panelId = String(payload.panelId || '')
  if (!panelId) throw new Error('panelId is required.')
  const { session, serial } = requireAndroidPanelAccess(context, panelId)

  switch (action) {
    case 'android-info': {
      const [devices, app, size] = await Promise.all([
        android.listDevices(),
        android.currentApp(serial).catch(() => null),
        android.shell(serial, 'wm size').catch(() => '')
      ])
      return {
        panelId,
        serial,
        device: devices.find((item) => item.serial === serial) || null,
        screen: size.trim() || null,
        foreground: app
      }
    }
    case 'android-screenshot': {
      const png = await android.screencap(serial)
      return { ok: true, panelId, path: saveScreenshot(session.projectPath, panelId, png), ...android.pngSize(png) }
    }
    case 'android-ui': {
      const nodes = await android.dumpUi(serial)
      const limit = Math.max(1, Math.min(Number(payload.limit) || 200, 1000))
      return { panelId, count: nodes.length, elements: nodes.slice(0, limit) }
    }
    case 'android-tap': {
      if (payload.x !== undefined && payload.y !== undefined) {
        const x = numberField(payload, 'x')
        const y = numberField(payload, 'y')
        if (payload.long) await android.longPress(serial, x, y)
        else await android.tap(serial, x, y)
        return { ok: true, x, y }
      }
      const node = android.findUiNode(await android.dumpUi(serial), optionalTarget(payload))
      if (payload.long) await android.longPress(serial, node.center.x, node.center.y)
      else await android.tap(serial, node.center.x, node.center.y)
      return { ok: true, element: node }
    }
    case 'android-swipe': {
      const direction = typeof payload.direction === 'string' ? payload.direction : null
      if (direction) {
        const png = await android.screencap(serial)
        const { width, height } = android.pngSize(png)
        const cx = width / 2
        const cy = height / 2
        const dx = width * 0.35
        const dy = height * 0.3
        const vectors: Record<string, [number, number, number, number]> = {
          up: [cx, cy + dy, cx, cy - dy],
          down: [cx, cy - dy, cx, cy + dy],
          left: [cx + dx, cy, cx - dx, cy],
          right: [cx - dx, cy, cx + dx, cy]
        }
        const vector = vectors[direction]
        if (!vector) throw new Error('direction must be up, down, left or right.')
        await android.swipe(serial, ...vector, Number(payload.durationMs) || 300)
        return { ok: true, direction }
      }
      await android.swipe(
        serial,
        numberField(payload, 'x1'), numberField(payload, 'y1'),
        numberField(payload, 'x2'), numberField(payload, 'y2'),
        Number(payload.durationMs) || 300
      )
      return { ok: true }
    }
    case 'android-type': {
      const text = typeof payload.text === 'string' ? payload.text : ''
      const target = optionalTarget({ ...payload, text: payload.into })
      if (target.index !== undefined || target.text || target.resourceId) {
        const node = android.findUiNode(await android.dumpUi(serial), target)
        await android.tap(serial, node.center.x, node.center.y)
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
      if (payload.clear) {
        // Move to the end and delete a generous number of characters.
        await android.shell(serial, `input keyevent KEYCODE_MOVE_END && input keyevent ${Array(80).fill('KEYCODE_DEL').join(' ')}`)
      }
      await android.typeText(serial, text)
      if (payload.submit) await android.pressKey(serial, 'enter')
      return { ok: true }
    }
    case 'android-key': {
      const keys = Array.isArray(payload.keys) ? payload.keys.map(String) : []
      if (keys.length === 0) throw new Error('keys are required.')
      for (const key of keys) await android.pressKey(serial, key)
      return { ok: true, keys }
    }
    case 'android-app':
      return { panelId, foreground: await android.currentApp(serial) }
    case 'android-apps':
      return { panelId, packages: await android.listPackages(serial, Boolean(payload.system)) }
    case 'android-launch':
      await android.launchApp(serial, String(payload.package || ''))
      return { ok: true, foreground: await android.currentApp(serial).catch(() => null) }
    case 'android-stop':
      await android.stopApp(serial, String(payload.package || ''))
      return { ok: true }
    case 'android-url':
      await android.openUrl(serial, String(payload.url || ''))
      return { ok: true }
    case 'android-install': {
      const apk = String(payload.apk || '')
      const apkPath = path.isAbsolute(apk) ? apk : path.resolve(session.projectPath, apk)
      const output = await android.installApk(serial, apkPath)
      return { ok: /Success/i.test(output), output: output.trim() }
    }
    case 'android-logcat': {
      const output = await android.logcat(
        serial,
        Number(payload.lines) || 200,
        typeof payload.priority === 'string' ? payload.priority : undefined
      )
      const filter = typeof payload.filter === 'string' ? payload.filter.toLowerCase() : null
      const lines = output.split(/\r?\n/).filter((line) => !filter || line.toLowerCase().includes(filter))
      return { panelId, lines }
    }
    case 'android-location': {
      if (payload.lat !== undefined && payload.lng !== undefined) {
        androidLocation.stopRoute(serial)
        const point = {
          lat: numberField(payload, 'lat'),
          lng: numberField(payload, 'lng'),
          ...(payload.alt !== undefined ? { alt: numberField(payload, 'alt') } : {})
        }
        await androidLocation.setLocation(serial, point)
        return { ok: true, location: point }
      }
      return {
        panelId,
        lastFix: androidLocation.getLastFix(serial),
        route: androidLocation.routeStatus(serial)
      }
    }
    case 'android-route': {
      const command = String(payload.command || 'start')
      if (command === 'status') return { panelId, route: androidLocation.routeStatus(serial) }
      if (command === 'stop') return { panelId, route: androidLocation.stopRoute(serial) }
      if (command === 'pause') return { panelId, route: androidLocation.pauseRoute(serial) }
      if (command === 'resume') return { panelId, route: androidLocation.resumeRoute(serial) }
      if (command === 'speed') return { panelId, route: androidLocation.setRouteSpeed(serial, numberField(payload, 'speedKmh')) }
      if (command !== 'start') throw new Error(`Unknown route command: ${command}`)

      const speedKmh = payload.speedKmh === undefined ? 40 : numberField(payload, 'speedKmh')
      let points: androidLocation.LatLng[]
      let source: androidLocation.RouteStatus['source'] = 'straight'
      if (typeof payload.file === 'string' && payload.file) {
        const filePath = path.isAbsolute(payload.file) ? payload.file : path.resolve(session.projectPath, payload.file)
        const route = androidLocation.readRouteFile(filePath)
        points = route.points
        source = route.source
      } else {
        const from = androidLocation.parseLatLng(String(payload.from || ''), '--from')
        const to = androidLocation.parseLatLng(String(payload.to || ''), '--to')
        const via = Array.isArray(payload.via) ? payload.via.map((value) => androidLocation.parseLatLng(String(value), '--via')) : []
        points = [from, ...via, to]
      }
      if (typeof payload.roads === 'string' && payload.roads) {
        const profile = payload.roads === 'walking' || payload.roads === 'cycling' ? payload.roads : 'driving'
        points = await androidLocation.fetchRoadRoute(points, profile)
        source = 'roads'
      }
      return {
        panelId,
        route: await androidLocation.startRoute(serial, points, { speedKmh, loop: Boolean(payload.loop), source })
      }
    }
    case 'android-shell': {
      const command = String(payload.command || '')
      if (!command.trim()) throw new Error('command is required.')
      return { panelId, output: await android.shell(serial, command, Math.min(Number(payload.timeoutMs) || 30000, 120000)) }
    }
    default:
      throw new Error(`Unsupported Android action: ${action}`)
  }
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
  if (action === 'whoami') {
    const scopedSession = requireScopedContext(context)
    const nodeId = scopedSession.orchestratorNodeId
    const panels = listRuntimePanels(scopedSession.projectPath)
    const self = panels.find((panel) => panel.id === nodeId)
    const configuration = shellAgentConfigurations.get(nodeId)
    const connectedPanelIds = getConnectedPanelIds(scopedSession)
    return {
      nodeId,
      name: self?.name ?? null,
      role: scopedSession.role,
      provider: configuration?.provider ?? null,
      projectPath: scopedSession.projectPath,
      sessionExpiresAt: scopedSession.expiresAt,
      connected: panels
        .filter((panel) => connectedPanelIds.has(panel.id))
        .map((panel) => ({
          id: panel.id,
          name: panel.name,
          type: panel.type,
          role: panel.metadata?.runtime_role ?? null,
          provider: panel.metadata?.agent_provider ?? null,
          running: panel.running
        }))
    }
  }

  if (action === 'list-panels') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const connectedPanelIds = getConnectedPanelIds(scopedSession)
    const nodeId = scopedSession.orchestratorNodeId
    return {
      nodeId,
      panels: listRuntimePanels(projectPath).filter((panel) => connectedPanelIds.has(panel.id)),
      edges: [...connectedPanelIds].map((toId) => ({ fromId: nodeId, toId }))
    }
  }

  if (action === 'agent-profile-list' || action === 'agent-profile-get') {
    requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    return action === 'agent-profile-list'
      ? agentProfileStore.list(projectPath)
      : agentProfileStore.get(String(payload.profileId || ''), projectPath)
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
    const role = payload.role === undefined ? 'shell' : payload.role as AgentRuntimeRole
    if (!AGENT_RUNTIME_ROLES.includes(role)) throw new Error('Unsupported terminal role.')
    if (role === 'orchestrator' && scopedSession.role !== 'orchestrator') throw new RuntimeBridgeAuthorizationError('Only orchestrators can create another orchestrator.')
    const rawProvider = payload.provider === 'agy' ? 'antigravity' : payload.provider
    const provider = (rawProvider || 'codex') as AgentProvider
    const profileId = typeof payload.profileId === 'string' ? payload.profileId : undefined
    if (role === 'shell' && profileId) throw new Error('Choose worker or orchestrator to use an agent profile.')
    const shellResult = role === 'shell' ? createShellSession({ id: panelId, cwd: projectPath, initialCommand, role })
      : await configureShellAgent({ id: panelId, projectPath, role, provider, command: initialCommand || undefined, profileId })
    if (!shellResult.success) {
      throw new Error(shellResult.error || 'Failed to create shell session.')
    }
    const launchedProfile = 'agentProfile' in shellResult ? shellResult.agentProfile as AgentProfileSnapshot | undefined : undefined

    try {
      const result = await sendRuntimeCommand('create-terminal-panel', {
        projectPath,
        panelId,
        initialCommand,
        name,
        metadata: role === 'shell' ? { initial_command: initialCommand } : {
          runtime_role: role, agent_provider: provider,
          agent_command: initialCommand || AGENT_PROVIDER_OPTIONS.find((option) => option.value === provider)?.command,
          agent_session_id: 'agentSessionId' in shellResult ? shellResult.agentSessionId ?? undefined : undefined,
          agent_profile_id: launchedProfile?.id,
          agent_profile_snapshot: launchedProfile
        },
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

    // Agent TUIs (Codex, Claude Code, ...) treat text and Enter arriving in the
    // same PTY burst as a paste and leave the prompt in the composer. Send the
    // text first and press Enter separately.
    if (input) {
      const result = writeToShellSession({ id: panelId, command: input })
      if (!result.success) throw new Error(result.error || 'Failed to write to terminal.')
    }
    if (appendNewline) {
      if (input) await new Promise((resolve) => setTimeout(resolve, 400))
      const result = writeToShellSession({ id: panelId, command: '\r' })
      if (!result.success) throw new Error(result.error || 'Failed to write to terminal.')
    }

    return { success: true }
  }

  if (action.startsWith('android-')) {
    return handleAndroidAction(action, payload, context)
  }

  if (action === 'browser-network') {
    const panelId = String(payload.panelId || '')
    requireBrowserPanelAccess(context, panelId)
    return listNetwork(panelId, {
      limit: typeof payload.limit === 'number' ? payload.limit : undefined,
      filter: typeof payload.filter === 'string' ? payload.filter : undefined,
      failedOnly: Boolean(payload.failed),
      clear: Boolean(payload.clear)
    })
  }

  if (action === 'browser-request') {
    const panelId = String(payload.panelId || '')
    requireBrowserPanelAccess(context, panelId)
    return getRequest(panelId, String(payload.requestId || ''), payload.body !== false)
  }

  if (action === 'browser-cdp') {
    const panelId = String(payload.panelId || '')
    requireBrowserPanelAccess(context, panelId)
    const params = payload.params && typeof payload.params === 'object' ? payload.params as Record<string, unknown> : {}
    return { result: await sendCdpCommand(panelId, String(payload.method || ''), params) }
  }

  if (action === 'close-panel') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session, panel } = assertConnectedPanelAccess(context, panelId)
    const projectPath = session.projectPath
    if (panel?.type === 'shell' || activeShells.has(panelId) || shellSessionProjectPaths.has(panelId)) {
      killShellSession(panelId)
    }
    if (panel?.type === 'chromium') detachBrowserPanel(panelId)
    if (panel?.type === 'android' && typeof panel.metadata?.android_serial === 'string') {
      androidLocation.stopRoute(panel.metadata.android_serial)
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
      : BROWSER_START_URL
    const name = typeof payload.name === 'string' ? payload.name : undefined
    const browserSettings = await configureBrowser(panelId, payload.settings, path.join(process.env.VITE_PUBLIC!, 'browser-start.html'))

    const result = await sendRuntimeCommand('create-browser-panel', {
      projectPath,
      panelId,
      target,
      name,
      browserSettings,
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

  if (action === 'browser-get-config' || action === 'browser-configure') {
    const panelId = String(payload.panelId || '')
    const { session: scopedSession, panel } = requireBrowserPanelAccess(context, panelId)
    const current = parseBrowserSettings(panel.metadata.browser_settings)
    if (action === 'browser-get-config') return { panelId, provider: 'chromium', settings: { ...current, ...getBrowserDimensions(panel) } }
    const settings = parseBrowserSettings({ ...current, ...(payload.settings as object) })
    await configureBrowser(panelId, settings, path.join(process.env.VITE_PUBLIC!, 'browser-start.html'))
    await sendRuntimeCommand('update-browser-panel', { projectPath: scopedSession.projectPath, panelId, browserSettings: settings })
    return { success: true, panelId, provider: 'chromium', settings }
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

    // The renderer waits for a just-opened or navigating page to become
    // scriptable (up to ~20s) before running the action.
    const timeoutMs = action === 'browser-wait'
      ? Math.min(90000, (Number(payload.timeoutMs) || 10000) + 25000)
      : 30000

    return sendRuntimeCommand(action, forwarded, timeoutMs)
  }

  if (action === 'browser-navigate') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const url = String(payload.url || '')
    if (!url) throw new Error('url is required.')
    const { session } = requireBrowserPanelAccess(context, panelId)
    return sendRuntimeCommand('browser-navigate', { projectPath: session.projectPath, panelId, url }, 30000)
  }

  if (action === 'browser-screenshot') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session } = requireBrowserPanelAccess(context, panelId)

    const result = (await sendRuntimeCommand('browser-screenshot', {
      projectPath: session.projectPath,
      panelId
    }, 30000)) as Record<string, unknown>

    if (result?.ok && typeof result.base64 === 'string') {
      const screenshotsDir = path.join(resolveProjectStorageDir(session.projectPath), 'screenshots')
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

  if (action === 'notepad-list') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const connectedPanelIds = getConnectedPanelIds(scopedSession)
    const runtimeSession = runtimeSessionsMirror.get(projectPath)
    const connections = Array.isArray(runtimeSession?.connections) ? runtimeSession.connections : []
    const panels = listRuntimePanels(projectPath).filter((panel) => (
      connectedPanelIds.has(panel.id) && panel.type === 'notepad'
    ))

    return {
      orchestratorNodeId: scopedSession.orchestratorNodeId,
      notepads: panels.map((panel) => {
        const connectedNodes = connections
          .filter((c: any) => (c.fromId === panel.id || c.toId === panel.id))
          .map((c: any) => (c.fromId === panel.id ? c.toId : c.fromId))
        return {
          id: panel.id,
          name: panel.name,
          title: panel.metadata?.notepad_title || panel.name,
          content: panel.metadata?.notepad_content || '',
          connectedNodes
        }
      })
    }
  }

  if (action === 'notepad-read') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { panel } = requireNotepadPanelAccess(context, panelId)
    const content = panel.metadata?.notepad_content || ''
    const title = panel.metadata?.notepad_title || panel.name
    const tail = typeof payload.tail === 'number' ? payload.tail : undefined
    let outputContent = content
    if (tail !== undefined && tail > 0) {
      const lines = content.split('\n')
      outputContent = lines.slice(-tail).join('\n')
    }
    return {
      id: panel.id,
      title,
      content: outputContent,
      totalLines: content ? content.split('\n').length : 0
    }
  }

  if (action === 'notepad-write') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session, panel } = requireNotepadPanelAccess(context, panelId)
    const content = typeof payload.content === 'string' ? payload.content : ''
    await sendRuntimeCommand('update-notepad-panel', {
      projectPath: session.projectPath,
      panelId,
      content
    })
    return {
      ok: true,
      panelId,
      title: panel.metadata?.notepad_title || panel.name,
      length: content.length
    }
  }

  if (action === 'notepad-append') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session, panel } = requireNotepadPanelAccess(context, panelId)
    const toAppend = typeof payload.content === 'string' ? payload.content : ''
    const currentContent = panel.metadata?.notepad_content || ''
    const newContent = currentContent + toAppend
    await sendRuntimeCommand('update-notepad-panel', {
      projectPath: session.projectPath,
      panelId,
      content: newContent
    })
    return {
      ok: true,
      panelId,
      title: panel.metadata?.notepad_title || panel.name,
      length: newContent.length
    }
  }

  if (action === 'notepad-create') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const panelId = `notepad-${Math.random().toString(36).slice(2, 8)}`
    const name = typeof payload.name === 'string' ? payload.name : undefined
    const content = typeof payload.content === 'string' ? payload.content : ''

    const result = await sendRuntimeCommand('create-notepad-panel', {
      projectPath,
      panelId,
      name,
      content,
      orchestratorNodeId: scopedSession.orchestratorNodeId
    })

    return {
      panelId,
      ...(result && typeof result === 'object' ? result : {})
    }
  }

  if (action === 'notepad-update') {
    const panelId = String(payload.panelId || '')
    if (!panelId) throw new Error('panelId is required.')
    const { session } = requireNotepadPanelAccess(context, panelId)
    const name = typeof payload.name === 'string' ? payload.name : undefined
    const content = typeof payload.content === 'string' ? payload.content : undefined
    await sendRuntimeCommand('update-notepad-panel', {
      projectPath: session.projectPath,
      panelId,
      title: name,
      content
    })
    return { ok: true, panelId }
  }

  if (action === 'notepad-connect') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const notepadId = String(payload.notepadId || '')
    if (!notepadId) throw new Error('notepadId is required.')
    const targetNodeId = String(payload.targetNodeId || scopedSession.orchestratorNodeId)
    if (!targetNodeId) throw new Error('targetNodeId is required.')

    if (targetNodeId !== scopedSession.orchestratorNodeId && scopedSession.role !== 'orchestrator') {
      throw new RuntimeBridgeAuthorizationError('Only orchestrators can connect notepads to other nodes.')
    }

    await sendRuntimeCommand('connect-nodes', {
      projectPath,
      fromId: targetNodeId,
      toId: notepadId
    })
    return { ok: true, fromId: targetNodeId, toId: notepadId }
  }

  if (action === 'notepad-disconnect') {
    const scopedSession = requireScopedContext(context)
    const projectPath = resolveBridgeProjectPath(
      context,
      typeof payload.projectPath === 'string' ? payload.projectPath : null
    )
    const notepadId = String(payload.notepadId || '')
    if (!notepadId) throw new Error('notepadId is required.')
    const targetNodeId = String(payload.targetNodeId || scopedSession.orchestratorNodeId)
    if (!targetNodeId) throw new Error('targetNodeId is required.')

    if (targetNodeId !== scopedSession.orchestratorNodeId && scopedSession.role !== 'orchestrator') {
      throw new RuntimeBridgeAuthorizationError('Only orchestrators can disconnect notepads from other nodes.')
    }

    await sendRuntimeCommand('disconnect-nodes', {
      projectPath,
      fromId: targetNodeId,
      toId: notepadId
    })
    return { ok: true, fromId: targetNodeId, toId: notepadId }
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
    const mission = await missionStore.create(projectPath, payload.input as any, 'orchestrator:cli')
    emitMissionsChanged(projectPath)
    return { mission }
  }

  if (action === 'mission-update') {
    requireOrchestratorContext(context)
    const projectPath = resolveBridgeProjectPath(context, typeof payload.projectPath === 'string' ? payload.projectPath : null)
    const missionId = String(payload.missionId || '')
    const expectedRevision = Number(payload.expectedRevision)
    if (!missionId) throw new Error('missionId is required.')
    const mission = await missionStore.update(projectPath, missionId, expectedRevision, payload.patch as any, 'orchestrator:cli')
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
      'orchestrator:cli'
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
    const mission = await missionStore.setActive(projectPath, missionId, 'orchestrator:cli')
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
      'orchestrator:cli'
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
      'orchestrator:cli'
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
      'orchestrator:cli'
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
    const requestContext: RuntimeBridgeRequestContext | null = scopedSession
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
      resolve()
    })
  })
}

function buildFeedbackUrl(kind: 'bug' | 'suggestion' | 'portal', crashId?: string): string {
  const url = new URL(FEEDBACK_PORTAL_URL)
  if (kind === 'portal') return url.toString()

  url.searchParams.set('type', kind === 'suggestion' ? 'suggestion' : 'bug')
  url.searchParams.set('utm_source', 'terminus')
  url.searchParams.set('utm_medium', 'desktop')
  url.searchParams.set('utm_campaign', crashId ? 'crash' : 'feedback')
  if (crashId && /^TRM-[A-F0-9]{6,12}$/.test(crashId)) url.searchParams.set('crash_id', crashId)
  return url.toString()
}

async function openFeedbackPortal(kind: 'bug' | 'suggestion' | 'portal', crashId?: string): Promise<boolean> {
  try {
    await shell.openExternal(buildFeedbackUrl(kind, crashId))
    return true
  } catch (error) {
    console.error('Failed to open feedback portal:', error)
    return false
  }
}

async function saveCrashReportDialog(report: ReturnType<typeof createMainCrashReport>): Promise<void> {
  if (!win || win.isDestroyed()) return

  const result = await dialog.showSaveDialog(win, {
    title: 'Save crash report',
    defaultPath: path.join(getCrashReportDirectory(), `${report.createdAt.replace(/[:.]/g, '-')}-${report.id}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePath) return

  try {
    writeCrashReport(report, result.filePath)
    await shell.showItemInFolder(result.filePath)
  } catch (error) {
    dialog.showErrorBox('Crash report', error instanceof Error ? error.message : 'Could not save the crash report.')
  }
}

async function handleRendererCrash(details: Electron.RenderProcessGoneDetails): Promise<void> {
  if (details.reason === 'clean-exit' || rendererCrashDialogOpen) return

  const now = Date.now()
  rendererReloadTimestamps = rendererReloadTimestamps.filter((timestamp) => now - timestamp < 60_000)
  const canReload = rendererReloadTimestamps.length < MAX_RENDERER_RELOADS_PER_MINUTE

  const report = createMainCrashReport(
    'renderer',
    'render-process-gone',
    new Error(`Renderer process exited: ${details.reason}`),
    { reason: details.reason, exitCode: details.exitCode }
  )

  let storedPath: string | null = null
  try {
    storedPath = writeCrashReport(report)
  } catch (error) {
    console.error('Failed to persist renderer crash report:', error)
  }

  const target = win
  if (!target || target.isDestroyed()) return

  rendererCrashDialogOpen = true
  const buttons = canReload
    ? ['Reload interface', 'Save report and report bug', 'Close']
    : ['Save report and report bug', 'Close']
  const saveButtonIndex = canReload ? 1 : 0

  try {
    const { response } = await dialog.showMessageBox(target, {
      type: 'error',
      title: 'Terminus interface stopped',
      message: 'The Terminus interface stopped unexpectedly.',
      detail: [
        'Your terminals and running sessions are still alive in the main process and reconnect after a reload.',
        `Crash reference: ${report.id}`,
        storedPath ? `Report saved to: ${storedPath}` : 'The crash report could not be saved automatically.'
      ].join('\n\n'),
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
      noLink: true
    })

    if (canReload && response === 0) {
      rendererReloadTimestamps.push(Date.now())
      target.reload()
      return
    }

    if (response === saveButtonIndex) {
      await saveCrashReportDialog(report)
      await openFeedbackPortal('bug', report.id)
    }
  } finally {
    rendererCrashDialogOpen = false
  }
}

function registerProcessErrorHandlers(): void {
  process.on('uncaughtException', (error) => {
    if (fatalErrorHandled) return
    fatalErrorHandled = true

    let reportId = ''
    let storedPath = ''
    try {
      const report = createMainCrashReport('main', 'uncaught-exception', error)
      reportId = report.id
      storedPath = writeCrashReport(report)
    } catch (reportError) {
      console.error('Failed to persist main-process crash report:', reportError)
    }

    console.error('Uncaught exception in main process:', error)
    try {
      if (app.isReady()) {
        dialog.showErrorBox(
          'Terminus stopped',
          `Terminus encountered a fatal error and must close.\n\nCrash reference: ${reportId || 'unavailable'}${
            storedPath ? `\nReport: ${storedPath}` : ''
          }`
        )
      }
    } catch {
      // A fatal shutdown must continue even if the native dialog cannot open.
    }

    app.exit(1)
  })

  process.on('unhandledRejection', (reason) => {
    const now = Date.now()
    if (now - lastUnhandledRejectionReport < 60_000) return
    lastUnhandledRejectionReport = now

    try {
      writeCrashReport(createMainCrashReport('main', 'unhandled-rejection', reason))
    } catch (error) {
      console.error('Failed to persist unhandled rejection report:', error)
    }
    console.error('Unhandled rejection in main process:', reason)
  })
}

function createWindow() {
  win = new BrowserWindow({
    width: 1900,
    height: 1000,
    minWidth: 1600,
    minHeight: 900,
    frame: false,
    icon: path.join(process.env.VITE_PUBLIC, buildIdentity.iconFile),
    title: buildIdentity.productName,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      webviewTag: true,
    },
  })

  tokenUsageService.setOnUpdateCallback((usage) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('project-token-usage-updated', usage)
    }
  })

  win.on('close', (event) => {
    if (!isQuitting && minimizeToClose) {
      event.preventDefault()
      win?.hide()
      void notificationService.notifyBackgrounded()
    }
  })

  win.on('closed', () => {
    stopOnboardingTerminal()
    win = null
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    stopOnboardingTerminal()
    void handleRendererCrash(details)
  })
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) stopOnboardingTerminal()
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
      arch: process.arch,
      appName: buildIdentity.productName,
      releaseChannel: buildIdentity.channel,
      release: os.release(),
      electron: process.versions.electron
    }
  })

  ipcMain.handle('open-feedback', async (_event, kind: unknown, crashId: unknown) => {
    if (kind !== 'bug' && kind !== 'suggestion' && kind !== 'portal') return false
    return openFeedbackPortal(kind, typeof crashId === 'string' ? crashId : undefined)
  })

  ipcMain.handle('save-crash-report', (_event, report: unknown) => persistCrashReport(report))

  ipcMain.handle('open-external-url', async (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
      return { success: true }
    }
    return { success: false, error: 'Invalid URL' }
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

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' }
    ]))
  } else {
    win.removeMenu() // Remove default menu bar on Windows & Linux
  }

  // Zoom controls (Ctrl/Cmd +, Ctrl/Cmd -, Ctrl/Cmd 0)
  win.webContents.on('before-input-event', (event, input) => {
    const mod = process.platform === 'darwin' ? (input.meta || input.control) : input.control
    if (mod && (input.key === '=' || input.key === '+')) {
      const currentZoom = win?.webContents.getZoomLevel() || 0;
      win?.webContents.setZoomLevel(currentZoom + 0.5);
      event.preventDefault();
    } else if (mod && input.key === '-') {
      const currentZoom = win?.webContents.getZoomLevel() || 0;
      win?.webContents.setZoomLevel(currentZoom - 0.5);
      event.preventDefault();
    } else if (mod && input.key === '0') {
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
  const icon = nativeImage.createFromPath(path.join(process.env.VITE_PUBLIC, buildIdentity.iconFile))
  const traySize = process.platform === 'darwin' ? 18 : 32
  tray = new Tray(icon.isEmpty() ? createTerminusTrayIcon() : icon.resize({ width: traySize, height: traySize }))
  tray.setToolTip(buildIdentity.productName)
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: `Show ${buildIdentity.productName}`,
      click: () => showMainWindow()
    },
    { type: 'separator' },
    {
      label: `Close ${buildIdentity.productName}`,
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
      name: 'Dark',
      colors: {
        bg: '#181818',
        panel: '#1e1e1e',
        line: '#2b2b2b',
        'line-2': '#383838',
        'line-soft': '#242424',
        fg: '#e6e6e6',
        'fg-mid': '#8a8a8a',
        'fg-dim': '#555555',
        'fg-faint': '#333333',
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
        dotGrid: false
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

  // 2. Any existing directory can be opened as a project; Terminus keeps its
  // per-project state in the app data folder, never inside the project.
  ipcMain.handle('check-project-directory', async (_event, projectPath: string) => {
    try {
      if (!projectPath || !fs.existsSync(projectPath)) {
        return { exists: false, error: 'Folder not found.' }
      }
      if (!fs.statSync(projectPath).isDirectory()) {
        return { exists: false, error: 'Path is not a folder.' }
      }
      return { exists: true }
    } catch (err: any) {
      return { exists: false, error: err.message }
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

function setupDeviceHandlers() {
  ipcMain.handle('browser:prepare', async (event, { panelId, settings }) => {
    if (event.sender !== win?.webContents) throw new Error('Browser configuration is only available to the app.');
    return configureBrowser(panelId, settings, path.join(process.env.VITE_PUBLIC!, 'browser-start.html'))
  })
  ipcMain.handle('browser:attach-cdp', (_event, { panelId, webContentsId }) => {
    if (typeof panelId !== 'string' || typeof webContentsId !== 'number') return { attached: false }
    if (_event.sender !== win?.webContents) throw new Error('Browser attachment is only available to the app.');
    registerBrowserContents(panelId, webContentsId, _event.sender)
    return attachBrowserPanel(panelId, webContentsId)
  })

  ipcMain.handle('browser:detach-cdp', (_event, panelId: string) => {
    detachBrowserPanel(panelId)
    return { success: true }
  })

  ipcMain.handle('android:devices', async () => {
    try {
      return { success: true, devices: await android.listDevices() }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error), devices: [] }
    }
  })

  ipcMain.handle('android:route-status', (_event, serial: string) => ({
    route: androidLocation.routeStatus(serial),
    lastFix: androidLocation.getLastFix(serial)
  }))

  ipcMain.handle('android:route-stop', (_event, serial: string) => ({ route: androidLocation.stopRoute(serial) }))

  ipcMain.handle('android:screencap', async (_event, serial: string) => {
    try {
      const png = await android.screencap(serial)
      return { success: true, base64: png.toString('base64'), ...android.pngSize(png) }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('android:input', async (_event, input: {
    serial: string
    kind: 'tap' | 'swipe' | 'text' | 'key'
    x?: number
    y?: number
    x2?: number
    y2?: number
    durationMs?: number
    text?: string
    key?: string
  }) => {
    try {
      const { serial } = input
      if (input.kind === 'tap') await android.tap(serial, Number(input.x), Number(input.y))
      else if (input.kind === 'swipe') {
        await android.swipe(serial, Number(input.x), Number(input.y), Number(input.x2), Number(input.y2), input.durationMs || 300)
      } else if (input.kind === 'text') await android.typeText(serial, String(input.text || ''))
      else if (input.kind === 'key') await android.pressKey(serial, String(input.key || ''))
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}

function setupShellHandlers() {
  const requireProfileRenderer = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== win?.webContents) throw new Error('Agent profiles are only available to the app.')
  }
  ipcMain.handle('agents:list', (event, payload?: { projectPath?: string | null }) => {
    requireProfileRenderer(event)
    return agentProfileStore.list(payload?.projectPath)
  })
  ipcMain.handle('agents:save', (event, { input, id, revision, projectPath }: { input: unknown; id?: string; revision?: number; projectPath?: string | null }) => {
    requireProfileRenderer(event)
    return agentProfileStore.save(input, id, revision, projectPath)
  })
  ipcMain.handle('agents:delete', (event, { id, revision, projectPath }: { id: string; revision: number; projectPath?: string | null }) => {
    requireProfileRenderer(event)
    return agentProfileStore.remove(id, revision, projectPath)
  })
  const requireOnboardingRenderer = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== win?.webContents) throw new Error('The onboarding terminal is only available to the app.')
  }
  ipcMain.handle('onboarding:terminal-start', async (event, { id, cols, rows }) => {
    requireOnboardingRenderer(event)
    pendingOnboardingTerminalId = id
    const settings = await settingsStore.get()
    requireOnboardingRenderer(event)
    if (pendingOnboardingTerminalId !== id) throw new Error('The preview terminal request was canceled.')
    pendingOnboardingTerminalId = null
    if (settings.onboarding.status !== 'pending') throw new Error('Onboarding has already finished.')
    return onboardingTerminal.start(id, cols, rows)
  })
  ipcMain.handle('onboarding:terminal-write', (event, { id, data }) => {
    requireOnboardingRenderer(event)
    onboardingTerminal.write(id, data)
  })
  ipcMain.handle('onboarding:terminal-resize', (event, { id, cols, rows }) => {
    requireOnboardingRenderer(event)
    onboardingTerminal.resize(id, cols, rows)
  })
  ipcMain.handle('onboarding:terminal-stop', (event, id: string) => {
    requireOnboardingRenderer(event)
    stopOnboardingTerminal(id)
  })
  const requireShellRenderer = (event: { sender: Electron.WebContents }) => {
    if (event.sender !== win?.webContents) throw new Error('Shell sessions are only available to the app.')
  }
  ipcMain.handle('create-shell-session', (event, { id, cwd, initialCommand }) => {
    requireShellRenderer(event)
    return createShellSession({ id, cwd, initialCommand })
  })

  ipcMain.handle('get-active-shell-sessions', (event) => {
    requireShellRenderer(event)
    const sessions = Array.from(activeShells.keys()).map((id) => {
      const configuration = shellAgentConfigurations.get(id)
      return {
        id,
        projectPath: shellSessionProjectPaths.get(id) || null,
        role: configuration?.role ?? 'shell',
        provider: configuration?.provider ?? 'codex',
        command: configuration?.command,
        sessionId: configuration?.sessionId ?? null,
        profileId: configuration?.profileId,
        profileSnapshot: configuration?.profileSnapshot
      }
    })
    return { success: true, sessions }
  })

  ipcMain.handle('write-to-shell', (event, { id, command }) => {
    requireShellRenderer(event)
    return writeToShellSession({ id, command })
  })

  ipcMain.on('resize-shell-session', (event, dimensions) => {
    if (event.sender !== win?.webContents) return
    resizeShellSession(dimensions)
  })

  ipcMain.handle('get-shell-buffer', (event, id) => {
    requireShellRenderer(event)
    return getShellBufferSnapshot(id)
  })

  ipcMain.handle('kill-shell-session', (event, id) => {
    requireShellRenderer(event)
    return killShellSession(id)
  })

  ipcMain.handle('configure-shell-agent', (event, configuration: ShellAgentConfiguration) => {
    requireShellRenderer(event)
    return configureShellAgent(configuration)
  })
}

function setupRuntimeBridgeHandlers() {
  ipcMain.handle('load-runtime-session', async (_event, projectPath: string) => {
    try {
      const session = await runtimeSessionStore.load(projectPath)
      if (session) {
        runtimeSessionsMirror.set(projectPath, session)
        tokenUsageService.registerPanelsFromSession(projectPath, session)
      }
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
        tokenUsageService.registerPanelsFromSession(projectPath, session)
      }
    }

    return { success: true }
  })

  // Kept for renderer compatibility: terminals carry their own project context.
  ipcMain.handle('sync-active-project', () => ({ success: true }))

  ipcMain.handle('get-project-token-usage', async (_event, projectPath: string) => {
    if (!projectPath) return null
    const session = runtimeSessionsMirror.get(projectPath) || await runtimeSessionStore.load(projectPath).catch(() => null)
    if (session) tokenUsageService.registerPanelsFromSession(projectPath, session)
    return tokenUsageService.getProjectUsage(projectPath)
  })

  ipcMain.handle('reset-project-token-usage', (_event, projectPath: string) => {
    if (!projectPath) return null
    return tokenUsageService.resetProjectUsage(projectPath)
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
  ipcMain.handle('onboarding:get', async (event) => {
    if (event.sender !== win?.webContents) throw new Error('Onboarding is only available to the app.')
    let settings = await settingsStore.get()
    if (!settings.onboarding.firstSeenAt) {
      settings = await settingsStore.update({ onboarding: { ...settings.onboarding, firstSeenAt: new Date().toISOString() } })
    }
    return { state: settings.onboarding, version: app.getVersion(), channel: buildIdentity.channel === 'canary' ? 'canary' : app.isPackaged ? 'stable' : 'development' }
  })
  ipcMain.handle('onboarding:finish', async (event, status: unknown) => {
    if (event.sender !== win?.webContents) throw new Error('Onboarding is only available to the app.')
    if (status !== 'completed' && status !== 'skipped') throw new Error('Invalid onboarding status.')
    const current = await settingsStore.get()
    const settings = await settingsStore.update({ onboarding: { ...current.onboarding, status, firstSeenAt: current.onboarding.firstSeenAt || new Date().toISOString(), finishedAt: new Date().toISOString() } })
    stopOnboardingTerminal()
    return settings.onboarding
  })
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

registerProcessErrorHandlers()

app.whenReady().then(() => {
  // Windows toasts require a stable AppUserModelId to match the packaged shortcut.
  if (process.platform === 'win32') {
    app.setAppUserModelId(buildIdentity.appId)
  }

  setupThemeHandler()
  setupProjectHandlers()
  setupNotificationHandlers()
  setupBehaviorHandlers()
  setupSpeechHandlers()
  setupMediaPermissionHandler()
  whisperService.onStatusChange((status) => {
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send('speech:model-status', status)
    })
  })
  try {
    installHarnessAssets()
  } catch (error) {
    console.error('Failed to install the Terminus CLI and skill:', error)
  }
  setupRuntimeBridgeHandlers()
  setupMissionHandlers()
  setupShellHandlers()
  setupDeviceHandlers()
  setupRuntimeBridgeServer().then(() => {
    createWindow()
    setupTray()

    settingsStore.get().then((settings) => {
      minimizeToClose = settings.behavior.minimizeToClose
    })
  }).catch((error) => {
    console.error('Failed to start runtime bridge server:', error)
    createWindow()
  })
})

app.on('will-quit', () => {
  stopOnboardingTerminal()
  try {
    runtimeSessionStore.flushAllSync()
  } catch (error) {
    console.error('Failed to flush runtime sessions on quit:', error)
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

  androidLocation.stopAllRoutes()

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
