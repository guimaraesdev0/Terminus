import { TerminusMcpError } from '../errors.js';
import { discoverProjectPath, readRuntimeBridgeState } from '../discovery.js';
import { RuntimeCapabilities, RuntimePanelSummary } from '../types.js';

export interface RuntimeAdapter {
  readonly id: string;
  getCapabilities(): RuntimeCapabilities;
  listPanels(projectPath?: string): Promise<RuntimePanelSummary[]>;
  createTerminal(projectPath: string, initialCommand?: string, name?: string): Promise<unknown>;
  readTerminal(panelId: string): Promise<{ panelId: string; running: boolean; text: string }>;
  writeTerminal(panelId: string, input: string, appendNewline?: boolean): Promise<{ success: boolean }>;
  closePanel(panelId: string, projectPath?: string): Promise<{ success: boolean }>;
  createBrowser(projectPath: string, target?: string, name?: string): Promise<unknown>;
  updateBrowser(panelId: string, target?: string, name?: string, projectPath?: string): Promise<{ success: boolean }>;
  browserAction(action: string, payload: Record<string, unknown>): Promise<unknown>;
  listMissions(projectPath: string, status?: string): Promise<unknown>;
  getMission(projectPath: string, missionId: string): Promise<unknown>;
  createMission(projectPath: string, input: Record<string, unknown>): Promise<unknown>;
  updateMission(projectPath: string, missionId: string, expectedRevision: number, patch: Record<string, unknown>): Promise<unknown>;
  transitionMission(projectPath: string, missionId: string, expectedRevision: number, status: string): Promise<unknown>;
  getActiveMission(projectPath: string): Promise<unknown>;
  setActiveMission(projectPath: string, missionId: string | null): Promise<unknown>;
  createMissionTask(projectPath: string, missionId: string, expectedRevision: number, input: Record<string, unknown>): Promise<unknown>;
  updateMissionTask(projectPath: string, missionId: string, taskId: string, expectedRevision: number, patch: Record<string, unknown>): Promise<unknown>;
  submitMissionReport(projectPath: string, missionId: string, expectedRevision: number, input: Record<string, unknown>): Promise<unknown>;
}

export class UnsupportedRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'unsupported-runtime-adapter';

  getCapabilities(): RuntimeCapabilities {
    return {
      adapterId: this.id,
      available: false,
      features: {
        createBrowserPanel: false,
        createTerminalPanel: false,
        readTerminal: false,
        writeTerminal: false,
        closePanel: false,
        listPanels: false,
        browserSnapshot: false,
        browserEvaluate: false,
        browserInteract: false,
        browserScreenshot: false
      },
      notes: [
        'Runtime bridge not configured yet.',
        'Next step: connect MCP to the Electron runtime session manager.'
      ]
    };
  }

  async listPanels(): Promise<RuntimePanelSummary[]> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async createTerminal(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async readTerminal(): Promise<{ panelId: string; running: boolean; text: string }> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async writeTerminal(): Promise<{ success: boolean }> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async closePanel(): Promise<{ success: boolean }> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async createBrowser(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async updateBrowser(): Promise<{ success: boolean }> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async browserAction(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async listMissions(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async getMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async createMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async updateMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async transitionMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async getActiveMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async setActiveMission(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async createMissionTask(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async updateMissionTask(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }

  async submitMissionReport(): Promise<unknown> {
    throw new TerminusMcpError('Runtime bridge is not configured.');
  }
}

class HttpRuntimeAdapter implements RuntimeAdapter {
  readonly id = 'electron-runtime-bridge';

  constructor(
    private readonly baseUrl: string,
    private readonly token: string
  ) {}

  getCapabilities(): RuntimeCapabilities {
    return {
      adapterId: this.id,
      available: true,
      features: {
        createBrowserPanel: true,
        createTerminalPanel: true,
        readTerminal: true,
        writeTerminal: true,
        closePanel: true,
        listPanels: true,
        browserSnapshot: true,
        browserEvaluate: true,
        browserInteract: true,
        browserScreenshot: true
      },
      notes: [
        'Connected to the Electron runtime bridge.',
        'Browser panels support snapshots, element inspection, clicks, typing, selection, navigation, JavaScript evaluation, screenshots and console access.',
        'Terminal support can create panels, read buffers, write input, and close panels.'
      ]
    };
  }

  async listPanels(projectPath?: string): Promise<RuntimePanelSummary[]> {
    const result = await this.callBridge<{ panels?: RuntimePanelSummary[] }>('list-panels', { projectPath });
    return Array.isArray(result?.panels) ? result.panels as RuntimePanelSummary[] : [];
  }

  async createTerminal(projectPath: string, initialCommand?: string, name?: string): Promise<unknown> {
    return this.callBridge('create-terminal', { projectPath, initialCommand, name });
  }

  async readTerminal(panelId: string): Promise<{ panelId: string; running: boolean; text: string }> {
    return this.callBridge<{ panelId: string; running: boolean; text: string }>('read-terminal', { panelId });
  }

  async writeTerminal(panelId: string, input: string, appendNewline = true): Promise<{ success: boolean }> {
    return this.callBridge<{ success: boolean }>('write-terminal', { panelId, input, appendNewline });
  }

  async closePanel(panelId: string, projectPath?: string): Promise<{ success: boolean }> {
    return this.callBridge<{ success: boolean }>('close-panel', { panelId, projectPath });
  }

  async createBrowser(projectPath: string, target?: string, name?: string): Promise<unknown> {
    return this.callBridge('create-browser', { projectPath, target, name });
  }

  async updateBrowser(panelId: string, target?: string, name?: string, projectPath?: string): Promise<{ success: boolean }> {
    return this.callBridge<{ success: boolean }>('update-browser', { panelId, target, name, projectPath });
  }

  async browserAction(action: string, payload: Record<string, unknown>): Promise<unknown> {
    return this.callBridge(action, payload);
  }

  async listMissions(projectPath: string, status?: string): Promise<unknown> {
    return this.callBridge('mission-list', { projectPath, status });
  }

  async getMission(projectPath: string, missionId: string): Promise<unknown> {
    return this.callBridge('mission-get', { projectPath, missionId });
  }

  async createMission(projectPath: string, input: Record<string, unknown>): Promise<unknown> {
    return this.callBridge('mission-create', { projectPath, input });
  }

  async updateMission(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    patch: Record<string, unknown>
  ): Promise<unknown> {
    return this.callBridge('mission-update', { projectPath, missionId, expectedRevision, patch });
  }

  async transitionMission(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    status: string
  ): Promise<unknown> {
    return this.callBridge('mission-transition', { projectPath, missionId, expectedRevision, status });
  }

  async getActiveMission(projectPath: string): Promise<unknown> {
    return this.callBridge('mission-get-active', { projectPath });
  }

  async setActiveMission(projectPath: string, missionId: string | null): Promise<unknown> {
    return this.callBridge('mission-set-active', { projectPath, missionId });
  }

  async createMissionTask(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    input: Record<string, unknown>
  ): Promise<unknown> {
    return this.callBridge('mission-task-create', { projectPath, missionId, expectedRevision, input });
  }

  async updateMissionTask(
    projectPath: string,
    missionId: string,
    taskId: string,
    expectedRevision: number,
    patch: Record<string, unknown>
  ): Promise<unknown> {
    return this.callBridge('mission-task-update', { projectPath, missionId, taskId, expectedRevision, patch });
  }

  async submitMissionReport(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    input: Record<string, unknown>
  ): Promise<unknown> {
    return this.callBridge('mission-submit-report', { projectPath, missionId, expectedRevision, input });
  }

  private async callBridge<T>(action: string, payload: Record<string, unknown>): Promise<T> {
    const response = await fetch(`${this.baseUrl}/runtime`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-terminus-runtime-token': this.token
      },
      body: JSON.stringify({ action, payload })
    });

    const data = await response.json() as {
      ok?: boolean;
      error?: string;
      result?: unknown;
    };

    if (!response.ok || !data?.ok) {
      throw new TerminusMcpError(data?.error || `Runtime bridge request failed: ${action}`);
    }

    return data.result as T;
  }
}

export class RuntimeService {
  constructor(private readonly adapter: RuntimeAdapter = createDefaultRuntimeAdapter()) {}

  getCapabilities(): RuntimeCapabilities {
    return this.adapter.getCapabilities();
  }

  listPanels(projectPath?: string) {
    return this.adapter.listPanels(projectPath);
  }

  createTerminal(projectPath: string, initialCommand?: string, name?: string) {
    return this.adapter.createTerminal(projectPath, initialCommand, name);
  }

  readTerminal(panelId: string) {
    return this.adapter.readTerminal(panelId);
  }

  writeTerminal(panelId: string, input: string, appendNewline = true) {
    return this.adapter.writeTerminal(panelId, input, appendNewline);
  }

  closePanel(panelId: string, projectPath?: string) {
    return this.adapter.closePanel(panelId, projectPath);
  }

  createBrowser(projectPath: string, target?: string, name?: string) {
    return this.adapter.createBrowser(projectPath, target, name);
  }

  updateBrowser(panelId: string, target?: string, name?: string, projectPath?: string) {
    return this.adapter.updateBrowser(panelId, target, name, projectPath);
  }

  browserList(projectPath?: string) {
    return this.adapter.browserAction('browser-list', { projectPath });
  }

  browserSnapshot(panelId: string, options: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-snapshot', { panelId, ...options });
  }

  browserGetElement(panelId: string, target: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-get-element', { panelId, ...target });
  }

  browserClick(panelId: string, target: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-click', { panelId, ...target });
  }

  browserType(panelId: string, target: Record<string, unknown>, text: string, clear = false) {
    return this.adapter.browserAction('browser-type', { panelId, ...target, text, clear });
  }

  browserSelect(panelId: string, target: Record<string, unknown>, value: string) {
    return this.adapter.browserAction('browser-select', { panelId, ...target, value });
  }

  browserHover(panelId: string, target: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-hover', { panelId, ...target });
  }

  browserFocus(panelId: string, target: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-focus', { panelId, ...target });
  }

  browserEvaluate(panelId: string, expression: string) {
    return this.adapter.browserAction('browser-evaluate', { panelId, expression });
  }

  browserWait(panelId: string, condition: Record<string, unknown> = {}) {
    return this.adapter.browserAction('browser-wait', { panelId, ...condition });
  }

  browserNavigate(panelId: string, url: string) {
    return this.adapter.browserAction('browser-navigate', { panelId, url });
  }

  browserGetUrl(panelId: string) {
    return this.adapter.browserAction('browser-get-url', { panelId });
  }

  browserGetTitle(panelId: string) {
    return this.adapter.browserAction('browser-get-title', { panelId });
  }

  browserReload(panelId: string) {
    return this.adapter.browserAction('browser-reload', { panelId });
  }

  browserBack(panelId: string) {
    return this.adapter.browserAction('browser-back', { panelId });
  }

  browserForward(panelId: string) {
    return this.adapter.browserAction('browser-forward', { panelId });
  }

  browserScreenshot(panelId: string) {
    return this.adapter.browserAction('browser-screenshot', { panelId });
  }

  browserGetConsole(panelId: string, limit?: number) {
    return this.adapter.browserAction('browser-get-console', { panelId, limit });
  }

  listMissions(projectPath: string, status?: string) {
    return this.adapter.listMissions(projectPath, status);
  }

  getMission(projectPath: string, missionId: string) {
    return this.adapter.getMission(projectPath, missionId);
  }

  createMission(projectPath: string, input: Record<string, unknown>) {
    return this.adapter.createMission(projectPath, input);
  }

  updateMission(projectPath: string, missionId: string, expectedRevision: number, patch: Record<string, unknown>) {
    return this.adapter.updateMission(projectPath, missionId, expectedRevision, patch);
  }

  transitionMission(projectPath: string, missionId: string, expectedRevision: number, status: string) {
    return this.adapter.transitionMission(projectPath, missionId, expectedRevision, status);
  }

  getActiveMission(projectPath: string) {
    return this.adapter.getActiveMission(projectPath);
  }

  setActiveMission(projectPath: string, missionId: string | null) {
    return this.adapter.setActiveMission(projectPath, missionId);
  }

  createMissionTask(projectPath: string, missionId: string, expectedRevision: number, input: Record<string, unknown>) {
    return this.adapter.createMissionTask(projectPath, missionId, expectedRevision, input);
  }

  updateMissionTask(
    projectPath: string,
    missionId: string,
    taskId: string,
    expectedRevision: number,
    patch: Record<string, unknown>
  ) {
    return this.adapter.updateMissionTask(projectPath, missionId, taskId, expectedRevision, patch);
  }

  submitMissionReport(projectPath: string, missionId: string, expectedRevision: number, input: Record<string, unknown>) {
    return this.adapter.submitMissionReport(projectPath, missionId, expectedRevision, input);
  }
}

function createDefaultRuntimeAdapter(): RuntimeAdapter {
  const baseUrl = process.env.TERMINUS_RUNTIME_BRIDGE_URL?.trim();
  const token = process.env.TERMINUS_RUNTIME_BRIDGE_TOKEN?.trim();

  if (baseUrl && token) {
    return new HttpRuntimeAdapter(baseUrl, token);
  }

  const discoveredProjectPath = process.env.TERMINUS_PROJECT_PATH?.trim() || discoverProjectPath();
  if (discoveredProjectPath) {
    const bridgeState = readRuntimeBridgeState(discoveredProjectPath);
    if (bridgeState?.runtimeBridgeUrl && bridgeState?.runtimeBridgeToken) {
      return new HttpRuntimeAdapter(bridgeState.runtimeBridgeUrl, bridgeState.runtimeBridgeToken);
    }
  }

  return new UnsupportedRuntimeAdapter();
}
