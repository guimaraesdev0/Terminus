import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import type { Mission, MissionPriority, MissionReport, MissionStatus } from '../domain/missions';
import type { Project } from '../utils/projectService';
import type { ScreenState } from '../App';
import {
  createMission,
  deleteMission,
  getActiveMission,
  listMissions,
  setActiveMission,
  transitionMission,
  updateMission
} from '../utils/missionService';

interface MissionsScreenProps {
  project: Project;
  onNavigate: (screen: ScreenState, project?: Project) => void;
  totalPanelsCount?: number;
  onCloseProject?: () => void;
}

type MissionModalMode = 'create' | 'edit';

const statusTone: Record<MissionStatus, string> = {
  draft: 'text-fg-dim border-line',
  ready: 'text-fg-mid border-line-2',
  running: 'text-accent border-accent/30 bg-accent/5',
  paused: 'text-warn border-warn/30 bg-warn/5',
  blocked: 'text-warn border-warn/30 bg-warn/5',
  completed: 'text-ok border-ok/30 bg-ok/5',
  failed: 'text-danger border-danger/30 bg-danger/5',
  cancelled: 'text-fg-dim border-line'
};

const reportOutcomeTone: Record<MissionReport['outcome'], string> = {
  completed: 'text-ok border-ok/30 bg-ok/5',
  failed: 'text-danger border-danger/30 bg-danger/5',
  blocked: 'text-warn border-warn/30 bg-warn/5'
};

const getErrorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export const MissionsScreen: React.FC<MissionsScreenProps> = ({
  project,
  onNavigate,
  totalPanelsCount = 0,
  onCloseProject
}) => {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [activeMissionId, setActiveMissionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<MissionModalMode | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; missionId: string } | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formObjective, setFormObjective] = useState('');
  const [formCriteria, setFormCriteria] = useState('');
  const [formPriority, setFormPriority] = useState<MissionPriority>('normal');
  const [formSetActive, setFormSetActive] = useState(true);

  const selectedMission = useMemo(
    () => missions.find((mission) => mission.id === selectedMissionId) || missions[0] || null,
    [missions, selectedMissionId]
  );

  const loadData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [nextMissions, activeMission] = await Promise.all([
        listMissions(project.pt),
        getActiveMission(project.pt)
      ]);
      setMissions(nextMissions);
      setActiveMissionId(activeMission?.id || null);
      setSelectedMissionId((current) => (
        current && nextMissions.some((mission) => mission.id === current)
          ? current
          : activeMission?.id || nextMissions[0]?.id || null
      ));
      setError(null);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [project.pt]);

  useEffect(() => {
    void loadData();
    const handleMissionsChanged = (_event: unknown, payload: { projectPath?: string }) => {
      if (payload?.projectPath === project.pt) void loadData(true);
    };
    window.ipcRenderer.on('missions-changed', handleMissionsChanged);
    return () => {
      window.ipcRenderer.off('missions-changed', handleMissionsChanged);
    };
  }, [loadData, project.pt]);

  const runMutation = async (operation: () => Promise<void>) => {
    setBusy(true);
    try {
      await operation();
      setError(null);
      await loadData(true);
    } catch (mutationError) {
      setError(getErrorMessage(mutationError));
    } finally {
      setBusy(false);
    }
  };

  const openCreate = () => {
    setFormTitle('');
    setFormObjective('');
    setFormCriteria('');
    setFormPriority('normal');
    setFormSetActive(true);
    setModalMode('create');
  };

  const openEdit = () => {
    if (!selectedMission) return;
    setFormTitle(selectedMission.title);
    setFormObjective(selectedMission.objective);
    setFormCriteria(selectedMission.acceptanceCriteria.join('\n'));
    setFormPriority(selectedMission.priority);
    setFormSetActive(activeMissionId === selectedMission.id);
    setModalMode('edit');
  };

  const saveMission = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!formTitle.trim() || !formObjective.trim()) return;
    const acceptanceCriteria = formCriteria
      .split('\n')
      .map((criterion) => criterion.trim())
      .filter(Boolean);

    await runMutation(async () => {
      if (modalMode === 'edit' && selectedMission) {
        const updated = await updateMission(project.pt, selectedMission.id, selectedMission.revision, {
          title: formTitle,
          objective: formObjective,
          acceptanceCriteria,
          priority: formPriority
        });
        if (formSetActive && activeMissionId !== updated.id) {
          await setActiveMission(project.pt, updated.id);
        } else if (!formSetActive && activeMissionId === updated.id) {
          await setActiveMission(project.pt, null);
        }
      } else {
        const created = await createMission(project.pt, {
          title: formTitle,
          objective: formObjective,
          acceptanceCriteria,
          priority: formPriority
        });
        setSelectedMissionId(created.id);
        if (formSetActive) await setActiveMission(project.pt, created.id);
      }
      setModalMode(null);
    });
  };

  const selectAsActive = () => {
    if (!selectedMission) return;
    void runMutation(async () => {
      await setActiveMission(project.pt, selectedMission.id);
    });
  };

  const transition = (status: MissionStatus) => {
    if (!selectedMission) return;
    void runMutation(async () => {
      await transitionMission(project.pt, selectedMission.id, selectedMission.revision, status);
    });
  };

  const removeMission = (missionId: string) => {
    const mission = missions.find((item) => item.id === missionId);
    if (!mission) return;
    void runMutation(async () => {
      await deleteMission(project.pt, mission.id, mission.revision);
      if (selectedMissionId === mission.id) setSelectedMissionId(null);
    });
  };

  const primaryTransition = selectedMission?.status === 'ready'
    ? { label: 'START', status: 'running' as const }
    : selectedMission?.status === 'running'
      ? { label: 'PAUSE', status: 'paused' as const }
      : selectedMission && ['paused', 'blocked', 'failed'].includes(selectedMission.status)
        ? { label: 'RESUME', status: 'running' as const }
        : null;

  return (
    <div className="flex flex-col h-full overflow-hidden relative bg-bg">
      <Titlebar />
      <Topbar
        activeTab="missions"
        onTabChange={onNavigate as any}
        mode="workspace"
        totalPanelsCount={totalPanelsCount}
        activeProject={project}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex px-[32px] pt-[32px] gap-[48px] overflow-hidden">
        <aside className="w-[300px] shrink-0 flex flex-col overflow-hidden pb-[32px]">
          <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] uppercase">
            <span className="text-fg-dim font-medium">Missions</span>
            <span className="text-fg-mid font-mono">{missions.length.toString().padStart(2, '0')}</span>
          </div>

          <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-2">
            {loading ? (
              <div className="text-[10px] text-fg-dim font-mono p-4 text-center border border-line">Loading missions...</div>
            ) : missions.length === 0 ? (
              <div className="text-[10px] text-fg-dim font-mono p-4 text-center border border-dashed border-line">
                No missions created.
              </div>
            ) : missions.map((mission) => (
              <button
                key={mission.id}
                type="button"
                onClick={() => setSelectedMissionId(mission.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setContextMenu({ x: event.clientX, y: event.clientY, missionId: mission.id });
                }}
                className={`border p-3 flex flex-col gap-2 rounded-[2px] cursor-pointer text-left transition-colors ${
                  selectedMission?.id === mission.id
                    ? 'border-accent bg-accent/5'
                    : 'border-line hover:border-line-2 bg-panel/45'
                }`}
              >
                <div className="flex items-center justify-between gap-3 text-[10px] font-mono">
                  <span className={selectedMission?.id === mission.id ? 'text-accent' : 'text-fg'}>{mission.id}</span>
                  {activeMissionId === mission.id && <span className="text-accent">ACTIVE</span>}
                </div>
                <span className="text-[12px] font-medium text-fg truncate w-full">{mission.title}</span>
                <div className="flex items-center justify-between gap-2 text-[9px] uppercase">
                  <span className="text-fg-dim">{mission.priority}</span>
                  <span className={`border px-1.5 py-0.5 ${statusTone[mission.status]}`}>{mission.status}</span>
                </div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="mt-4 w-full bg-panel hover:bg-accent/10 border border-line hover:border-accent text-fg text-[10px] py-2 px-4 transition-colors uppercase"
          >
            + New Mission
          </button>
        </aside>

        <section className="flex-1 overflow-y-auto pr-[32px] pb-[64px]">
          {error && (
            <div className="mb-4 border border-danger/40 bg-danger/5 p-3 text-[10px] text-danger font-mono whitespace-pre-wrap">
              {error}
            </div>
          )}

          {!selectedMission ? (
            <div className="h-full flex flex-col items-center justify-center pb-[64px] text-center gap-5">
              <div className="text-fg-dim font-mono text-[9px] tracking-[0.25em] uppercase animate-pulse">// empty log</div>
              <div className="text-accent text-[22px] font-medium tracking-[0.1em] uppercase font-mono">NO_MISSIONS_CONFIGURED</div>
              <p className="text-fg-mid font-mono text-[11px] max-w-[400px] leading-relaxed">
                No missions are currently running on this project. Launch a mission to let the agent dispatcher write code, execute tasks and verify pipelines!
              </p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-2 bg-accent text-panel hover:bg-accent/95 font-medium tracking-[0.1em] text-[10px] py-2 px-6 uppercase transition-all shadow-md cursor-pointer border-none"
              >
                + Launch First Mission
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              <header className="border-b border-line pb-4 flex items-start justify-between gap-6">
                <div className="min-w-0">
                  <div className="flex items-center gap-3 text-[10px] font-mono text-fg-dim mb-2">
                    <span>{selectedMission.id}</span>
                    <span>REV {selectedMission.revision}</span>
                    <span>{selectedMission.priority.toUpperCase()}</span>
                  </div>
                  <h1 className="text-[20px] font-medium text-fg m-0 break-words">{selectedMission.title}</h1>
                  <div className="mt-2 flex items-center gap-2 text-[9px] uppercase">
                    <span className={`border px-2 py-1 ${statusTone[selectedMission.status]}`}>{selectedMission.status}</span>
                    {activeMissionId === selectedMission.id && <span className="text-accent">Current orchestrator objective</span>}
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2 shrink-0">
                  {activeMissionId !== selectedMission.id && (
                    <button type="button" disabled={busy} onClick={selectAsActive} className="border border-accent text-accent px-3 py-2 text-[9px] uppercase disabled:opacity-50">
                      Set Active
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={openEdit} className="border border-line text-fg px-3 py-2 text-[9px] uppercase disabled:opacity-50">
                    Edit
                  </button>
                  {primaryTransition && (
                    <button type="button" disabled={busy} onClick={() => transition(primaryTransition.status)} className="bg-accent text-panel px-3 py-2 text-[9px] uppercase disabled:opacity-50">
                      {primaryTransition.label}
                    </button>
                  )}
                  {selectedMission.status === 'running' && (
                    <button type="button" disabled={busy} onClick={() => transition('completed')} className="border border-ok text-ok px-3 py-2 text-[9px] uppercase disabled:opacity-50">
                      Complete
                    </button>
                  )}
                  {!['completed', 'cancelled'].includes(selectedMission.status) && (
                    <button type="button" disabled={busy} onClick={() => transition('cancelled')} className="border border-line text-fg-dim px-3 py-2 text-[9px] uppercase disabled:opacity-50">
                      Cancel
                    </button>
                  )}
                </div>
              </header>

              <div className="border-b border-line pb-5">
                <div className="text-[9px] uppercase text-fg-dim mb-2">Objective</div>
                <div className="text-[12px] leading-relaxed text-fg-mid whitespace-pre-wrap">{selectedMission.objective}</div>
              </div>

              <div className="border-b border-line pb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-[9px] uppercase text-fg-dim">Acceptance Criteria</div>
                  <span className="text-[9px] text-fg-dim font-mono">{selectedMission.acceptanceCriteria.length}</span>
                </div>
                {selectedMission.acceptanceCriteria.length === 0 ? (
                  <div className="text-[10px] text-fg-dim">No acceptance criteria defined.</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedMission.acceptanceCriteria.map((criterion, index) => (
                      <div key={`${criterion}-${index}`} className="flex gap-3 text-[11px] text-fg-mid">
                        <span className="text-accent font-mono">{String(index + 1).padStart(2, '0')}</span>
                        <span>{criterion}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-b border-line pb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-[9px] uppercase text-fg-dim">Orchestrator Tasks</div>
                  <span className="text-[9px] text-fg-dim font-mono">{selectedMission.tasks.length}</span>
                </div>
                {selectedMission.tasks.length === 0 ? (
                  <div className="text-[10px] text-fg-dim">The orchestrator has not decomposed this mission yet.</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedMission.tasks.map((task) => (
                      <div key={task.id} className="border border-line px-3 py-2 bg-panel/35">
                        <div className="flex items-center justify-between gap-4 text-[10px] font-mono">
                          <span className="text-fg">{task.title}</span>
                          <span className="text-fg-dim uppercase">{task.status}</span>
                        </div>
                        <div className="mt-1 text-[10px] text-fg-dim line-clamp-2">{task.instructions}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-b border-line pb-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-[9px] uppercase text-fg-dim">Orchestrator Reports</div>
                  <span className="text-[9px] text-fg-dim font-mono">{selectedMission.reports.length}</span>
                </div>
                {selectedMission.reports.length === 0 ? (
                  <div className="text-[10px] text-fg-dim">No reports have been submitted for this mission yet.</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedMission.reports.map((report) => (
                      <div key={report.id} className="border border-line px-3 py-2 bg-panel/35">
                        <div className="flex items-center justify-between gap-4 text-[10px] font-mono">
                          <span className="text-fg">{report.submittedBy}</span>
                          <span className={`px-1.5 py-0.5 border text-[9px] uppercase ${reportOutcomeTone[report.outcome]}`}>
                            {report.outcome}
                          </span>
                        </div>
                        <div className="mt-1 text-[10px] text-fg leading-relaxed whitespace-pre-wrap">{report.summary}</div>
                        {report.evidence.length > 0 && (
                          <ul className="mt-2 flex flex-col gap-1">
                            {report.evidence.map((evidence) => (
                              <li key={evidence} className="flex gap-2 text-[10px] font-mono text-fg-dim">
                                <span className="text-fg-dim/60">▸</span>
                                <span className="break-all">{evidence}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="mt-2 text-[9px] text-fg-dim font-mono">
                          {report.id} · {new Date(report.createdAt).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="text-[9px] text-fg-dim font-mono flex items-center gap-6">
                <span>CREATED {new Date(selectedMission.createdAt).toLocaleString()}</span>
                <span>UPDATED {new Date(selectedMission.updatedAt).toLocaleString()}</span>
                <span>REPORTS {selectedMission.reports.length}</span>
              </div>
            </div>
          )}
        </section>
      </div>

      {modalMode && (
        <div className="absolute inset-0 bg-bg/85 flex items-center justify-center z-50 p-4">
          <form onSubmit={saveMission} className="w-full max-w-[560px] bg-panel border border-line flex flex-col overflow-hidden">
            <div className="h-[38px] border-b border-line flex items-center px-4 justify-between">
              <span className="text-[10px] uppercase text-fg-dim">{modalMode === 'create' ? 'New Mission' : 'Edit Mission'}</span>
              <button type="button" onClick={() => setModalMode(null)} className="text-fg-dim hover:text-fg text-[14px]">x</button>
            </div>
            <div className="p-5 flex flex-col gap-4 max-h-[72vh] overflow-y-auto">
              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                Title
                <input autoFocus required value={formTitle} onChange={(event) => setFormTitle(event.target.value)} className="h-[34px] bg-bg border border-line px-3 text-[11px] text-fg normal-case outline-none focus:border-accent" />
              </label>
              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                Objective
                <textarea required rows={7} value={formObjective} onChange={(event) => setFormObjective(event.target.value)} className="bg-bg border border-line p-3 text-[11px] text-fg normal-case resize-y outline-none focus:border-accent" />
              </label>
              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                Acceptance Criteria - one per line
                <textarea rows={5} value={formCriteria} onChange={(event) => setFormCriteria(event.target.value)} className="bg-bg border border-line p-3 text-[11px] text-fg normal-case resize-y outline-none focus:border-accent" />
              </label>
              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                Priority
                <select value={formPriority} onChange={(event) => setFormPriority(event.target.value as MissionPriority)} className="h-[34px] bg-bg border border-line px-3 text-[11px] text-fg outline-none focus:border-accent">
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-[10px] text-fg-mid normal-case cursor-pointer">
                <input type="checkbox" checked={formSetActive} onChange={(event) => setFormSetActive(event.target.checked)} className="accent-[var(--theme-accent)]" />
                Set as the orchestrator's active mission
              </label>
            </div>
            <div className="h-[50px] border-t border-line flex items-center justify-end px-4 gap-2">
              <button type="button" onClick={() => setModalMode(null)} className="border border-line px-4 py-2 text-[9px] text-fg uppercase">Cancel</button>
              <button type="submit" disabled={busy || !formTitle.trim() || !formObjective.trim()} className="bg-accent text-panel px-4 py-2 text-[9px] uppercase disabled:opacity-50">
                {modalMode === 'create' ? 'Create Mission' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {contextMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setContextMenu(null)} onContextMenu={(event) => { event.preventDefault(); setContextMenu(null); }} />
          <div className="fixed z-50 min-w-[150px] border border-line bg-panel p-1" style={{ top: contextMenu.y, left: contextMenu.x }}>
            <button
              type="button"
              onClick={() => {
                removeMission(contextMenu.missionId);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 text-[9px] uppercase text-danger hover:bg-danger/5"
            >
              Delete Mission
            </button>
          </div>
        </>
      )}

      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[9px] uppercase">
        <span className="text-fg-dim">{project.nm}</span>
        <div className="flex-1" />
        <span className={activeMissionId ? 'text-accent' : 'text-fg-dim'}>
          {activeMissionId ? `Active ${activeMissionId}` : 'No active mission'}
        </span>
      </div>
    </div>
  );
};
