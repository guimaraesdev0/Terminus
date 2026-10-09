import type { AgentProfile, AgentProfileInput } from '../domain/agentProfiles';

export const listAgentProfiles = (): Promise<AgentProfile[]> => window.ipcRenderer.invoke('agents:list');
export const saveAgentProfile = (input: AgentProfileInput, id?: string, revision?: number): Promise<AgentProfile[]> => window.ipcRenderer.invoke('agents:save', { input, id, revision });
export const deleteAgentProfile = (id: string, revision: number): Promise<AgentProfile[]> => window.ipcRenderer.invoke('agents:delete', { id, revision });
