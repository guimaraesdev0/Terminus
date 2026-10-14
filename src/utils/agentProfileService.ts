import type { AgentProfile, AgentProfileInput } from '../domain/agentProfiles';

export const listAgentProfiles = (projectPath?: string | null): Promise<AgentProfile[]> =>
  window.ipcRenderer.invoke('agents:list', { projectPath });

export const saveAgentProfile = (
  input: AgentProfileInput,
  id?: string,
  revision?: number,
  projectPath?: string | null
): Promise<AgentProfile[]> =>
  window.ipcRenderer.invoke('agents:save', { input, id, revision, projectPath });

export const deleteAgentProfile = (
  id: string,
  revision: number,
  projectPath?: string | null
): Promise<AgentProfile[]> =>
  window.ipcRenderer.invoke('agents:delete', { id, revision, projectPath });
