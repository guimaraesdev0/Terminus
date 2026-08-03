import type {
  CreateMissionInput,
  Mission,
  MissionStatus,
  UpdateMissionInput
} from '../domain/missions';

export async function listMissions(projectPath: string): Promise<Mission[]> {
  return window.ipcRenderer.invoke('missions:list', projectPath);
}

export async function getActiveMission(projectPath: string): Promise<Mission | null> {
  return window.ipcRenderer.invoke('missions:get-active', projectPath);
}

export async function createMission(projectPath: string, input: CreateMissionInput): Promise<Mission> {
  return window.ipcRenderer.invoke('missions:create', { projectPath, input });
}

export async function updateMission(
  projectPath: string,
  missionId: string,
  expectedRevision: number,
  patch: UpdateMissionInput
): Promise<Mission> {
  return window.ipcRenderer.invoke('missions:update', {
    projectPath,
    missionId,
    expectedRevision,
    patch
  });
}

export async function transitionMission(
  projectPath: string,
  missionId: string,
  expectedRevision: number,
  status: MissionStatus
): Promise<Mission> {
  return window.ipcRenderer.invoke('missions:transition', {
    projectPath,
    missionId,
    expectedRevision,
    status
  });
}

export async function deleteMission(
  projectPath: string,
  missionId: string,
  expectedRevision: number
): Promise<{ success: true }> {
  return window.ipcRenderer.invoke('missions:delete', {
    projectPath,
    missionId,
    expectedRevision
  });
}

export async function setActiveMission(projectPath: string, missionId: string | null): Promise<Mission | null> {
  return window.ipcRenderer.invoke('missions:set-active', { projectPath, missionId });
}
