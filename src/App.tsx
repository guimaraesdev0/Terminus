import { useState, useEffect, useRef } from 'react';
import { StartupScreen } from './screens/StartupScreen';
import { ProjectsScreen } from './screens/ProjectsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { WorkspaceScreen } from './screens/WorkspaceScreen';
import type { ProjectRuntimeSession } from './screens/WorkspaceScreen';
import { MissionsScreen } from './screens/MissionsScreen';
import { Agent, INITIAL_AGENTS } from './mock/agents';
import type { AgentPanel, AgentProvider, AgentRuntimeRole } from './components/workspace/TerminalPanel';
import { buildAutoLayout, getBalancedSpans, normalizeLayout } from './utils/runtimeLayout';
import {
  browserClick,
  browserEvaluate,
  browserFocus,
  browserGetElement,
  browserHover,
  browserScreenshot,
  browserSelect,
  browserSnapshot,
  browserType,
  browserWaitFor
} from './utils/browserAutomation';
import type { ElementTarget } from './utils/browserAutomation';
import {
  getBrowserPanel,
  getConsoleBuffer,
  listBrowserPanels
} from './utils/browserRegistry';
import { 
  Project, 
  getRecentProjects, 
  saveRecentProject, 
  selectDirectory, 
  checkTerminusProject, 
  createTerminusProject,
  openProjectFolder
} from './utils/projectService';

export type ScreenState = 'startup' | 'projects' | 'settings' | 'workspace' | 'missions' | 'runtime' | 'agents';

const createEmptyRuntimeSession = (): ProjectRuntimeSession => ({
  panels: [],
  layout: [],
  layoutMode: 'auto',
  selectedPanelId: null,
  canvasItems: [],
  connections: [],
  nodeLayers: {}
});

function App() {
  const [currentScreen, setCurrentScreen] = useState<ScreenState>('startup');
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [agents] = useState<Agent[]>(INITIAL_AGENTS);
  const [runtimeSessions, setRuntimeSessions] = useState<Record<string, ProjectRuntimeSession>>({});
  const runtimeSessionsRef = useRef<Record<string, ProjectRuntimeSession>>({});

  // Real project states loaded from AppData
  const [recentProject, setRecentProject] = useState<Project | null>(null);
  const [projectHistory, setProjectHistory] = useState<Project[]>([]);

  // States for the Project Creation / Bootstrap Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createProjectName, setCreateProjectName] = useState('');
  const [createProjectPath, setCreateProjectPath] = useState('');
  const [createProjectDescription, setCreateProjectDescription] = useState('');

  // State for Reusable Error/Alert Modal Overlay
  const [errorModal, setErrorModal] = useState<{
    title: string;
    message: string;
    path: string;
    missing: boolean;
    project: Project;
  } | null>(null);

  // Load projects from AppData when the component mounts
  useEffect(() => {
    getRecentProjects().then(data => {
      setRecentProject(data.recent);
      setProjectHistory(data.history || []);
    });
  }, []);

  useEffect(() => {
    runtimeSessionsRef.current = runtimeSessions;
  }, [runtimeSessions]);

  useEffect(() => {
    window.ipcRenderer.invoke('sync-runtime-sessions', runtimeSessions).catch((error) => {
      console.error('Failed to sync runtime sessions:', error);
    });
  }, [runtimeSessions]);

  useEffect(() => {
    window.ipcRenderer.invoke('sync-active-project', activeProject?.pt || null).catch((error) => {
      console.error('Failed to sync active project:', error);
    });
  }, [activeProject]);

  useEffect(() => {
    const handleShellExit = (_event: any, data: { id: string }) => {
      setRuntimeSessions((prev) => {
        let didUpdate = false;
        const nextEntries = Object.entries(prev).map(([projectPath, session]) => {
          const nextPanels = session.panels.map((panel) => {
            if (panel.id !== data.id) return panel;
            didUpdate = true;
            return {
              ...panel,
              logs: panel.logs + "\n\n[Process completed]\n",
              status: 'idle' as const
            };
          });

          return [projectPath, didUpdate ? { ...session, panels: nextPanels } : session] as const;
        });

        return didUpdate ? Object.fromEntries(nextEntries) : prev;
      });
    };

    window.ipcRenderer.on('shell-exit', handleShellExit);

    return () => {
      window.ipcRenderer.off('shell-exit', handleShellExit);

      Object.values(runtimeSessionsRef.current).forEach((session) => {
        session.panels.forEach((panel: AgentPanel) => {
          if (panel.type === 'shell') {
            window.ipcRenderer.invoke('kill-shell-session', panel.id);
          }
        });
      });
    };
  }, []);

  useEffect(() => {
    const handleRuntimeCommand = async (
      _event: unknown,
      payload: {
        requestId: string;
        command: string;
        payload: Record<string, unknown>;
      }
    ) => {
      const { requestId, command, payload: commandPayload } = payload;

      try {
        const result = await runRuntimeCommand(command, commandPayload);
        window.ipcRenderer.send('runtime-command-response', {
          requestId,
          success: true,
          result
        });
      } catch (error) {
        window.ipcRenderer.send('runtime-command-response', {
          requestId,
          success: false,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    };

    window.ipcRenderer.on('runtime-command', handleRuntimeCommand);

    return () => {
      window.ipcRenderer.off('runtime-command', handleRuntimeCommand);
    };
  }, []);

  const runRuntimeCommand = async (command: string, payload: Record<string, unknown>) => {
    if (command.startsWith('browser-')) {
      return runBrowserCommand(command, payload);
    }

    if (command === 'create-terminal-panel') {
      const projectPath = asRequiredString(payload.projectPath, 'projectPath');
      const panelId = asRequiredString(payload.panelId, 'panelId');
      const initialCommand = asOptionalString(payload.initialCommand) || '';
      const requestedName = asOptionalString(payload.name);
      const requestedOrchestratorNodeId = asOptionalString(payload.orchestratorNodeId);

      let createdPanel: AgentPanel | null = null;

      setRuntimeSessions((prev) => {
        const current = prev[projectPath] || createEmptyRuntimeSession();
        const terminalCount = current.panels.filter((panel) => panel.type === 'shell').length;
        const newCount = current.panels.length + 1;
        const autoSize = getBalancedSpans(newCount);
        const nextPanel: AgentPanel = {
          id: panelId,
          name: requestedName || `Terminal #${terminalCount + 1}`,
          status: 'run',
          logs: '',
          type: 'shell',
          metadata: { initial_command: initialCommand },
          colSpan: autoSize.colSpan,
          rowSpan: autoSize.rowSpan
        };
        createdPanel = nextPanel;

        const nextPanels = current.layoutMode === 'auto'
          ? [...current.panels.map((panel) => ({ ...panel, ...getBalancedSpans(newCount) })), nextPanel]
          : [...current.panels, nextPanel];

        return {
          ...prev,
          [projectPath]: {
            ...current,
            panels: nextPanels,
            layoutMode: current.layoutMode,
            selectedPanelId: nextPanel.id,
            connections: requestedOrchestratorNodeId && current.panels.some((panel) => panel.id === requestedOrchestratorNodeId)
              ? [
                ...(current.connections || []),
                {
                  id: `edge-${Math.random().toString(36).slice(2, 8)}`,
                  fromId: requestedOrchestratorNodeId,
                  toId: nextPanel.id
                }
              ]
              : current.connections || [],
            nodeLayers: {
              ...(current.nodeLayers || {}),
              [nextPanel.id]: Math.max(
                1,
                ...Object.values(current.nodeLayers || {}),
                ...(current.canvasItems || []).map((item) => item.zIndex || 1)
              ) + 1
            },
            layout: current.layoutMode === 'auto'
              ? buildAutoLayout(nextPanels)
              : normalizeLayout([
                ...current.layout.filter((item) => current.panels.some((panel) => panel.id === item.i)),
                {
                  i: nextPanel.id,
                  x: 0,
                  y: Infinity,
                  w: nextPanel.colSpan || 3,
                  h: nextPanel.rowSpan || 1,
                  minW: 1,
                  minH: 1
                }
              ])
          }
        };
      });

      return { panel: createdPanel };
    }

    if (command === 'create-browser-panel') {
      const projectPath = asRequiredString(payload.projectPath, 'projectPath');
      const panelId = asRequiredString(payload.panelId, 'panelId');
      const target = asOptionalString(payload.target) || 'https://www.google.com';
      const requestedName = asOptionalString(payload.name);
      const requestedOrchestratorNodeId = asOptionalString(payload.orchestratorNodeId);

      let createdPanel: AgentPanel | null = null;

      setRuntimeSessions((prev) => {
        const current = prev[projectPath] || createEmptyRuntimeSession();
        const browserCount = current.panels.filter((panel) => panel.type === 'chromium').length;
        const newCount = current.panels.length + 1;
        const autoSize = getBalancedSpans(newCount);
        const nextPanel: AgentPanel = {
          id: panelId,
          name: requestedName || `Browser #${browserCount + 1}`,
          status: 'on',
          logs: '',
          type: 'chromium',
          metadata: { initial_target: target },
          colSpan: autoSize.colSpan,
          rowSpan: autoSize.rowSpan
        };
        createdPanel = nextPanel;

        const nextPanels = current.layoutMode === 'auto'
          ? [...current.panels.map((panel) => ({ ...panel, ...getBalancedSpans(newCount) })), nextPanel]
          : [...current.panels, nextPanel];

        return {
          ...prev,
          [projectPath]: {
            ...current,
            panels: nextPanels,
            layoutMode: current.layoutMode,
            selectedPanelId: current.selectedPanelId,
            connections: requestedOrchestratorNodeId && current.panels.some((panel) => panel.id === requestedOrchestratorNodeId)
              ? [
                ...(current.connections || []),
                {
                  id: `edge-${Math.random().toString(36).slice(2, 8)}`,
                  fromId: requestedOrchestratorNodeId,
                  toId: nextPanel.id
                }
              ]
              : current.connections || [],
            nodeLayers: {
              ...(current.nodeLayers || {}),
              [nextPanel.id]: Math.max(
                1,
                ...Object.values(current.nodeLayers || {}),
                ...(current.canvasItems || []).map((item) => item.zIndex || 1)
              ) + 1
            },
            layout: current.layoutMode === 'auto'
              ? buildAutoLayout(nextPanels)
              : normalizeLayout([
                ...current.layout.filter((item) => current.panels.some((panel) => panel.id === item.i)),
                {
                  i: nextPanel.id,
                  x: 0,
                  y: Infinity,
                  w: nextPanel.colSpan || 3,
                  h: nextPanel.rowSpan || 1,
                  minW: 1,
                  minH: 1
                }
              ])
          }
        };
      });

      return { panel: createdPanel };
    }

    if (command === 'update-browser-panel') {
      const projectPath = asRequiredString(payload.projectPath, 'projectPath');
      const panelId = asRequiredString(payload.panelId, 'panelId');
      const target = asOptionalString(payload.target);
      const requestedName = asOptionalString(payload.name);

      setRuntimeSessions((prev) => {
        const current = prev[projectPath] || createEmptyRuntimeSession();
        return {
          ...prev,
          [projectPath]: {
            ...current,
            panels: current.panels.map((panel) => (
              panel.id === panelId
                ? {
                  ...panel,
                  name: requestedName || panel.name,
                  metadata: {
                    ...panel.metadata,
                    initial_target: target || panel.metadata.initial_target
                  }
                }
                : panel
            ))
          }
        };
      });

      return { success: true };
    }

    if (command === 'remove-panel') {
      const projectPath = asRequiredString(payload.projectPath, 'projectPath');
      const panelId = asRequiredString(payload.panelId, 'panelId');

      setRuntimeSessions((prev) => {
        const current = prev[projectPath] || createEmptyRuntimeSession();
        const remaining = current.panels.filter((panel) => panel.id !== panelId);
        const selectedPanelId = current.selectedPanelId === panelId ? null : current.selectedPanelId;

        if (current.layoutMode === 'auto') {
          const nextCount = remaining.length;
          const normalizedPanels = remaining.map((panel) => (
            nextCount > 0 ? { ...panel, ...getBalancedSpans(nextCount) } : panel
          ));

          return {
            ...prev,
            [projectPath]: {
              ...current,
              panels: normalizedPanels,
              layout: buildAutoLayout(normalizedPanels),
              layoutMode: 'auto',
              selectedPanelId,
              connections: (current.connections || []).filter((connection) => (
                connection.fromId !== panelId && connection.toId !== panelId
              ))
            }
          };
        }

        return {
          ...prev,
          [projectPath]: {
            ...current,
            panels: remaining,
            selectedPanelId,
            layout: current.layout.filter((item) => item.i !== panelId),
            connections: (current.connections || []).filter((connection) => (
              connection.fromId !== panelId && connection.toId !== panelId
            ))
          }
        };
      });

      return { success: true };
    }

    throw new Error(`Unsupported runtime command: ${command}`);
  };

  const targetFromPayload = (payload: Record<string, unknown>): ElementTarget => ({
    selector: asOptionalString(payload.selector) || undefined,
    index: payload.index !== undefined && payload.index !== null ? Number(payload.index) : undefined
  });

  const updateBrowserPanelTarget = (projectPath: string, panelId: string, target: string) => {
    setRuntimeSessions((prev) => {
      const current = prev[projectPath];
      if (!current) return prev;
      return {
        ...prev,
        [projectPath]: {
          ...current,
          panels: current.panels.map((panel) => (
            panel.id === panelId
              ? { ...panel, metadata: { ...panel.metadata, initial_target: target } }
              : panel
          ))
        }
      };
    });
  };

  const runBrowserCommand = async (command: string, payload: Record<string, unknown>) => {
    if (command === 'browser-list') {
      const panelIds = Array.isArray(payload.panelIds) ? payload.panelIds.map(String) : listBrowserPanels();
      const panels = panelIds.map((panelId) => {
        const webview = getBrowserPanel(panelId);
        return webview
          ? { panelId, url: webview.getURL(), title: webview.getTitle() }
          : { panelId, mounted: false };
      });
      return { ok: true, panels };
    }

    const panelId = asRequiredString(payload.panelId, 'panelId');
    const webview = getBrowserPanel(panelId);
    if (!webview) {
      throw new Error(`Browser panel is not mounted: ${panelId}`);
    }

    switch (command) {
      case 'browser-snapshot':
        return {
          panelId,
          url: webview.getURL(),
          title: webview.getTitle(),
          ...(await browserSnapshot(webview, {
            maxText: payload.maxText !== undefined ? Number(payload.maxText) : undefined,
            maxElements: payload.maxElements !== undefined ? Number(payload.maxElements) : undefined
          }))
        };
      case 'browser-get-url':
        return { ok: true, panelId, url: webview.getURL() };
      case 'browser-get-title':
        return { ok: true, panelId, title: webview.getTitle() };
      case 'browser-navigate': {
        const url = asRequiredString(payload.url, 'url');
        await webview.loadURL(url);
        if (typeof payload.projectPath === 'string') {
          updateBrowserPanelTarget(payload.projectPath, panelId, url);
        }
        return { ok: true, panelId, url };
      }
      case 'browser-reload':
        webview.reload();
        return { ok: true, panelId };
      case 'browser-back':
        return { ok: true, panelId, went: webview.canGoBack() ? webview.goBack() : false };
      case 'browser-forward':
        return { ok: true, panelId, went: webview.canGoForward() ? webview.goForward() : false };
      case 'browser-click':
        return { panelId, ...(await browserClick(webview, targetFromPayload(payload))) };
      case 'browser-type':
        return {
          panelId,
          ...(await browserType(webview, targetFromPayload(payload), asRequiredString(payload.text, 'text'), Boolean(payload.clear)))
        };
      case 'browser-select':
        return {
          panelId,
          ...(await browserSelect(webview, targetFromPayload(payload), asRequiredString(payload.value, 'value')))
        };
      case 'browser-hover':
        return { panelId, ...(await browserHover(webview, targetFromPayload(payload))) };
      case 'browser-focus':
        return { panelId, ...(await browserFocus(webview, targetFromPayload(payload))) };
      case 'browser-get-element':
        return { panelId, ...(await browserGetElement(webview, targetFromPayload(payload))) };
      case 'browser-evaluate':
        return { panelId, ...(await browserEvaluate(webview, asRequiredString(payload.expression, 'expression'))) };
      case 'browser-wait':
        return {
          panelId,
          ...(await browserWaitFor(webview, {
            ...targetFromPayload(payload),
            url: asOptionalString(payload.url) || undefined,
            expression: asOptionalString(payload.expression) || undefined,
            timeoutMs: payload.timeoutMs !== undefined ? Number(payload.timeoutMs) : undefined,
            pollMs: payload.pollMs !== undefined ? Number(payload.pollMs) : undefined
          }))
        };
      case 'browser-screenshot':
        return { panelId, ...(await browserScreenshot(webview)) };
      case 'browser-get-console':
        return {
          ok: true,
          panelId,
          lines: getConsoleBuffer(panelId, payload.limit !== undefined ? Number(payload.limit) : 200)
        };
      default:
        throw new Error(`Unsupported browser command: ${command}`);
    }
  };

  const updateRuntimeSession = (projectPath: string, updater: (session: ProjectRuntimeSession) => ProjectRuntimeSession) => {
    setRuntimeSessions((prev) => ({
      ...prev,
      [projectPath]: updater(prev[projectPath] || createEmptyRuntimeSession())
    }));
  };

  const totalPanelsCount = Object.values(runtimeSessions).reduce((sum, session) => sum + session.panels.length, 0);
  const runningProjectPaths = Object.entries(runtimeSessions)
    .filter(([, session]) => session.panels.length > 0)
    .map(([projectPath]) => projectPath);
  const activeRuntimeSession = activeProject ? (runtimeSessions[activeProject.pt] || createEmptyRuntimeSession()) : createEmptyRuntimeSession();

  const handleNavigate = (screen: ScreenState, project?: Project) => {
    setCurrentScreen(screen);
    if (project) {
      setActiveProject(project);
    }
  };

  const hydrateRuntimeSession = async (projectPath: string) => {
    if (runtimeSessionsRef.current[projectPath]) return;

    const result = await window.ipcRenderer.invoke('load-runtime-session', projectPath);
    if (!result?.success) {
      console.error('Failed to load persisted runtime session:', result?.error || 'Unknown error');
      return;
    }

    const persisted = result.session as ProjectRuntimeSession | null;
    if (!persisted) {
      await attachActiveShellSessions(projectPath);
      return;
    }

    const session: ProjectRuntimeSession = {
      ...persisted,
      canvasItems: persisted.canvasItems || [],
      connections: persisted.connections || [],
      nodeLayers: persisted.nodeLayers || {},
      panels: persisted.panels.map((panel) => ({
        ...panel,
        status: panel.type === 'shell'
          ? panel.metadata.runtime_role && panel.metadata.runtime_role !== 'shell' ? 'idle' : 'run'
          : panel.status
      }))
    };

    setRuntimeSessions((current) => ({ ...current, [projectPath]: session }));

    await Promise.all(session.panels
      .filter((panel) => panel.type === 'shell' && (!panel.metadata.runtime_role || panel.metadata.runtime_role === 'shell'))
      .map(async (panel) => {
        const shellResult = await window.ipcRenderer.invoke('create-shell-session', {
          id: panel.id,
          cwd: projectPath,
          initialCommand: panel.metadata.initial_command || ''
        });
        if (!shellResult?.success) {
          console.error(`Failed to restore shell session ${panel.id}:`, shellResult?.error || 'Unknown error');
        }
      }));

    await attachActiveShellSessions(projectPath);
  };

  interface ActiveShellSessionInfo {
    id: string;
    projectPath: string | null;
    role: string | null;
    provider: string | null;
    command?: string | null;
  }

  const normalizeProjectPathKey = (value: string) => value.replace(/\\/g, '/').toLowerCase();

  // After a renderer reload the main process keeps orphaned PTY sessions (a
  // "ghost orchestrator"): they are alive in activeShells but invisible in the
  // UI, so missions get dispatched to a terminal the user cannot see. Re-attach
  // any active session for this project as a panel.
  const attachActiveShellSessions = async (projectPath: string) => {
    const result = await window.ipcRenderer.invoke('get-active-shell-sessions');
    if (!result?.success) return;

    const sessions = (Array.isArray(result.sessions) ? result.sessions : []) as ActiveShellSessionInfo[];
    const projectPathKey = normalizeProjectPathKey(projectPath);
    const matches = sessions.filter((session) =>
      session.projectPath && normalizeProjectPathKey(session.projectPath) === projectPathKey
    );
    if (!matches.length) return;

    setRuntimeSessions((prev) => {
      const current = prev[projectPath] || createEmptyRuntimeSession();
      const existingIds = new Set(current.panels.map((panel) => panel.id));
      const missing = matches.filter((session) => !existingIds.has(session.id));
      if (!missing.length) return prev;

      const terminalCount = current.panels.filter((panel) => panel.type === 'shell').length;
      const newPanels: AgentPanel[] = missing.map((session, index) => {
        const role = session.role === 'shell' ? undefined : (session.role || undefined);
        return {
          id: session.id,
          name: `Terminal #${terminalCount + index + 1}`,
          status: 'run',
          logs: '',
          type: 'shell',
          metadata: {
            initial_command: '',
            runtime_role: role as AgentRuntimeRole | undefined,
            agent_provider: role ? (session.provider || 'codex') as AgentProvider : undefined,
            agent_command: role ? (session.command || '') : undefined
          },
          colSpan: 3,
          rowSpan: 1
        };
      });

      const nextPanels = [...current.panels, ...newPanels];

      return {
        ...prev,
        [projectPath]: {
          ...current,
          panels: nextPanels,
          selectedPanelId: current.selectedPanelId,
          layout: current.layoutMode === 'auto'
            ? buildAutoLayout(nextPanels)
            : normalizeLayout([
              ...current.layout.filter((item) => current.panels.some((panel) => panel.id === item.i)),
              ...newPanels.map((panel) => ({
                i: panel.id,
                x: 0,
                y: Infinity,
                w: panel.colSpan || 3,
                h: panel.rowSpan || 1,
                minW: 1,
                minH: 1
              }))
            ])
        }
      };
    });
  };

  // Open a project directly with absolute .terminus folder validation
  const handleOpenProject = async (proj: Project) => {
    const check = await checkTerminusProject(proj.pt);
    if (!check.exists) {
      setErrorModal({
        title: 'Project Folder Not Found or Missing Configuration',
        message: `The required '.terminus' configuration folder was not found at the specified path. Would you like to scaffold a new '.terminus' environment here, or select a different folder?`,
        path: proj.pt,
        missing: true,
        project: proj
      });
      return;
    }

    if (check.error) {
      setErrorModal({
        title: 'Corrupted Terminus Configuration',
        message: `The '.terminus' configuration folder exists but is corrupted or invalid:\n${check.error}\n\nWould you like to open the folder to fix it manually, or scaffold a new one from scratch?`,
        path: proj.pt,
        missing: false,
        project: proj
      });
      return;
    }

    const name = check.config?.projectName || proj.nm;
    const desc = check.config?.projectDescription || proj.ds;
    const updatedProj: Project = {
      ...proj,
      nm: name,
      ds: desc,
      st: 'ACTIVE',
      lastRun: 'just now'
    };

    await saveRecentProject(updatedProj);
    
    // Update local history
    const data = await getRecentProjects();
    setRecentProject(data.recent);
    setProjectHistory(data.history || []);

    await hydrateRuntimeSession(updatedProj.pt);
    handleNavigate('workspace', updatedProj);
  };

  // Select a local directory and determine whether to open it or configure a new Terminus project
  const handleSelectAndOpenDirectory = async () => {
    const folderPath = await selectDirectory();
    if (!folderPath) return;

    const check = await checkTerminusProject(folderPath);
    const folderName = folderPath.split(/[\\/]/).pop() || 'project';
    const mockProj: Project = {
      id: String(Date.now()),
      nm: folderName,
      ds: 'No description',
      pt: folderPath,
      st: 'ACTIVE'
    };

    if (check.exists) {
      if (check.error) {
        setErrorModal({
          title: 'Corrupted Terminus Configuration',
          message: `The '.terminus' configuration folder exists in this directory but is corrupted or invalid:\n${check.error}\n\nWould you like to open the folder to fix it manually, or scaffold a new one from scratch?`,
          path: folderPath,
          missing: false,
          project: mockProj
        });
        return;
      }

      // The folder is a valid Terminus project! Load data and enter the workspace
      const name = check.config?.projectName || folderName;
      const desc = check.config?.projectDescription || 'No description';
      const proj: Project = {
        ...mockProj,
        nm: name,
        ds: desc,
        lastRun: 'just now'
      };

      await saveRecentProject(proj);

      const data = await getRecentProjects();
      setRecentProject(data.recent);
      setProjectHistory(data.history || []);

      await hydrateRuntimeSession(proj.pt);
      handleNavigate('workspace', proj);
    } else {
      // Folder has no .terminus! Trigger warning modal to scaffold
      setErrorModal({
        title: 'Project Folder Not Found or Missing Configuration',
        message: `The required '.terminus' configuration folder was not found at the specified path. Would you like to scaffold a new '.terminus' environment here, or select a different folder?`,
        path: folderPath,
        missing: true,
        project: mockProj
      });
    }
  };

  // Physically create the .terminus folder structure and open the project
  const handleCreateProjectConfirm = async () => {
    if (!createProjectPath.trim() || !createProjectName.trim()) return;

    // Intelligent fallback: if healthy .terminus already exists, open it directly
    const check = await checkTerminusProject(createProjectPath);
    if (check.exists && !check.error) {
      const folderName = createProjectPath.split(/[\\/]/).pop() || 'project';
      const name = check.config?.projectName || createProjectName || folderName;
      const desc = check.config?.projectDescription || createProjectDescription || 'No description';
      const proj: Project = {
        id: String(Date.now()),
        nm: name,
        ds: desc,
        pt: createProjectPath,
        st: 'ACTIVE',
        lastRun: 'just now'
      };

      await saveRecentProject(proj);
      const data = await getRecentProjects();
      setRecentProject(data.recent);
      setProjectHistory(data.history || []);

      setCreateModalOpen(false);
      setCreateProjectName('');
      setCreateProjectPath('');
      setCreateProjectDescription('');

      await hydrateRuntimeSession(proj.pt);
      handleNavigate('workspace', proj);
      return;
    }

    const res = await createTerminusProject(createProjectPath, createProjectName, createProjectDescription);
    if (res.success) {
      const proj: Project = {
        id: String(Date.now()),
        nm: createProjectName,
        ds: createProjectDescription,
        pt: createProjectPath,
        st: 'ACTIVE',
        lastRun: 'just now'
      };

      await saveRecentProject(proj);

      const data = await getRecentProjects();
      setRecentProject(data.recent);
      setProjectHistory(data.history || []);

      setCreateModalOpen(false);
      setCreateProjectName('');
      setCreateProjectPath('');
      setCreateProjectDescription('');

      await hydrateRuntimeSession(proj.pt);
      handleNavigate('workspace', proj);
    }
  };

  const handleBrowseCreatePath = async () => {
    const folderPath = await selectDirectory();
    if (!folderPath) return;
    setCreateProjectPath(folderPath);
    if (!createProjectName.trim()) {
      const folderName = folderPath.split(/[\\/]/).pop() || '';
      setCreateProjectName(folderName);
    }
  };

  const handleNewProjectTrigger = () => {
    setCreateProjectName('');
    setCreateProjectPath('');
    setCreateProjectDescription('');
    setCreateModalOpen(true);
  };

  const handleCloseProject = () => {
    setActiveProject(null);
    setCurrentScreen('startup');
  };

  return (
    <>
      {currentScreen === 'startup' && (
        <StartupScreen 
          onNavigate={handleNavigate as any} 
          recentProject={recentProject}
          historyCount={projectHistory.length}
          totalPanelsCount={totalPanelsCount}
          onOpenProject={handleOpenProject}
          onSelectDirectory={handleSelectAndOpenDirectory}
          activeProject={activeProject}
          onCloseProject={handleCloseProject}
          onNewProject={handleNewProjectTrigger}
        />
      )}
      {currentScreen === 'projects' && (
        <ProjectsScreen 
          onNavigate={handleNavigate as any} 
          projectsHistory={projectHistory}
          onOpenProject={handleOpenProject}
          onSelectDirectory={handleSelectAndOpenDirectory}
          totalPanelsCount={totalPanelsCount}
          runningProjectPaths={runningProjectPaths}
          activeProject={activeProject}
          onCloseProject={handleCloseProject}
          onNewProject={handleNewProjectTrigger}
        />
      )}
      {currentScreen === 'settings' && (
        <SettingsScreen 
          onNavigate={handleNavigate as any} 
          mode={activeProject ? 'workspace' : 'global'} 
          activeProject={activeProject}
          onCloseProject={handleCloseProject}
          totalPanelsCount={totalPanelsCount}
        />
      )}
      {currentScreen === 'missions' && activeProject && (
        <MissionsScreen 
          project={activeProject as any} 
          onNavigate={handleNavigate as any} 
          totalPanelsCount={totalPanelsCount}
          onCloseProject={handleCloseProject}
        />
      )}
      {(currentScreen === 'workspace' || currentScreen === 'runtime') && activeProject && (
        <WorkspaceScreen 
          project={activeProject as any} 
          onNavigate={handleNavigate as any} 
          agents={agents} 
          session={activeRuntimeSession}
          totalPanelsCount={totalPanelsCount}
          onSessionChange={updateRuntimeSession}
          onCloseProject={handleCloseProject}
        />
      )}

      {/* Premium Custom Modal for Project Creation / Bootstrap */}
      {createModalOpen && (
        <div className="fixed inset-0 bg-bg/85 backdrop-blur-sm z-[100] flex items-center justify-center text-fg font-mono">
          <div className="w-[500px] bg-panel border border-line shadow-2xl flex flex-col">
            <div className="h-[36px] border-b border-line flex items-center px-4 justify-between bg-panel/50">
              <div className="flex gap-3 text-[10px] tracking-[0.15em] uppercase">
                <span className="text-accent">// configure new project</span>
                <span className="text-fg-mid">bootstrap</span>
              </div>
              <button 
                onClick={() => setCreateModalOpen(false)} 
                className="text-fg-dim hover:text-fg text-[14px] cursor-pointer"
              >
                ×
              </button>
            </div>
            
            <div className="p-6 flex flex-col gap-5">
              <div className="text-[11px] text-fg-dim leading-relaxed">
                Configure a new Terminus workspace. All orchestrated autonomous agents will read these metadata specifications during execution.
              </div>

              {/* Project Name Input */}
              <label className="flex flex-col gap-2 text-[10px] tracking-[0.1em] uppercase text-fg-mid">
                Project Name
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={createProjectName}
                    onChange={(e) => setCreateProjectName(e.target.value)}
                    placeholder="ex. quantum-ledger"
                    className="w-full h-[32px] border border-line bg-panel/20 px-3 text-fg normal-case tracking-normal text-[12px] focus:outline-none focus:border-accent focus:bg-accent/5 focus:shadow-[0_0_8px_rgba(167,139,250,0.15)] transition-all duration-200 placeholder:text-fg-dim font-mono"
                    autoFocus
                  />
                  {createProjectName === '' && (
                    <span className="absolute left-3 w-[6px] h-[12px] bg-accent animate-pulse pointer-events-none" />
                  )}
                </div>
              </label>

              {/* Project Location / Path Input */}
              <label className="flex flex-col gap-2 text-[10px] tracking-[0.1em] uppercase text-fg-mid">
                Project Location (Path)
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={createProjectPath}
                    onChange={(e) => setCreateProjectPath(e.target.value)}
                    placeholder="Select absolute path to workspace..."
                    className="flex-1 h-[32px] border border-line bg-panel/20 px-3 text-fg normal-case tracking-normal text-[12px] focus:outline-none focus:border-accent focus:bg-accent/5 focus:shadow-[0_0_8px_rgba(167,139,250,0.15)] transition-all duration-200 placeholder:text-fg-dim font-mono text-ellipsis overflow-hidden"
                  />
                  <button 
                    onClick={handleBrowseCreatePath}
                    className="h-[32px] px-3 bg-line-soft hover:bg-line border border-line text-fg-mid hover:text-fg text-[11px] tracking-[0.1em] uppercase transition-colors font-mono font-medium cursor-pointer"
                  >
                    Browse...
                  </button>
                </div>
              </label>

              {/* Project Description Input */}
              <label className="flex flex-col gap-2 text-[10px] tracking-[0.1em] uppercase text-fg-mid">
                <div>Description <span className="text-fg-dim ml-2">// background for agent swarm</span></div>
                <textarea
                  value={createProjectDescription}
                  onChange={(e) => setCreateProjectDescription(e.target.value)}
                  placeholder="Describe the goals and operational scope of this project..."
                  className="w-full h-[70px] border border-line bg-panel/20 p-3 text-fg normal-case tracking-normal text-[12px] leading-relaxed resize-none focus:outline-none focus:border-accent focus:bg-accent/5 focus:shadow-[0_0_8px_rgba(167,139,250,0.15)] transition-all duration-200 placeholder:text-fg-dim font-mono"
                />
              </label>
            </div>

            <div className="h-[48px] border-t border-line flex items-center px-4 justify-between bg-panel/50 text-[10px] tracking-[0.1em] uppercase">
              <button 
                onClick={() => setCreateModalOpen(false)} 
                className="text-fg-mid hover:text-fg flex items-center gap-2 cursor-pointer bg-transparent border-none p-0"
              >
                <span className="border border-line-2 px-1 py-[1px]">esc</span> cancel
              </button>
              <div className="flex gap-2">
                <button 
                  onClick={() => setCreateModalOpen(false)} 
                  className="h-[28px] px-3 text-fg-mid hover:text-fg border border-line-2 hover:border-line cursor-pointer bg-transparent"
                >
                  CANCEL
                </button>
                <button 
                  onClick={handleCreateProjectConfirm}
                  disabled={!createProjectName.trim() || !createProjectPath.trim()}
                  className={`h-[28px] px-3 flex items-center gap-2 border transition-all ${
                    (!createProjectName.trim() || !createProjectPath.trim())
                      ? "opacity-50 border-line bg-transparent text-fg-dim cursor-not-allowed"
                      : "bg-accent/10 border-accent/20 text-accent hover:bg-accent/20 hover:border-accent/30 cursor-pointer"
                  }`}
                >
                  <span className="border border-accent/20 px-1 py-[1px]">↵</span> CONFIRM
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reusable Warning & Load Error Modal Overlay */}
      {errorModal && (
        <div className="fixed inset-0 bg-bg/85 backdrop-blur-sm z-[101] flex items-center justify-center text-fg font-mono">
          <div className="w-[500px] bg-panel border border-line shadow-2xl flex flex-col">
            <div className="h-[36px] border-b border-line flex items-center px-4 justify-between bg-panel/50">
              <div className="flex gap-3 text-[10px] tracking-[0.1em] uppercase">
                <span className="text-accent">// load failure</span>
                <span className="text-fg-mid">bootstrap error</span>
              </div>
              <button onClick={() => setErrorModal(null)} className="text-fg-dim hover:text-fg text-[14px]">×</button>
            </div>
            <div className="p-6 flex flex-col gap-5">
              <div className="text-[14px] text-accent font-medium tracking-[0.05em] flex items-center gap-2">
                ⚡ {errorModal.title}
              </div>
              <div className="text-[11.5px] text-fg-mid leading-relaxed whitespace-pre-wrap font-sans">
                {errorModal.message}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] tracking-[0.1em] uppercase text-fg-dim">Target Path</span>
                <span className="font-mono text-fg text-[10px] bg-panel/40 px-2 py-1.5 border border-line-2 inline-block w-full break-all whitespace-pre-wrap select-text">{errorModal.path}</span>
              </div>
            </div>
            <div className="h-[48px] border-t border-line flex items-center px-4 justify-between bg-panel/50 text-[10px] tracking-[0.1em] uppercase">
              <button onClick={() => setErrorModal(null)} className="text-fg-mid hover:text-fg flex items-center gap-2">
                <span className="border border-line-2 px-1 py-[1px]">esc</span> cancel
              </button>
              <div className="flex gap-2">
                <button onClick={() => setErrorModal(null)} className="h-[28px] px-3 text-fg-mid hover:text-fg border border-line-2 hover:border-line">
                  CANCEL
                </button>
                
                {errorModal.missing ? (
                  <button 
                    onClick={() => {
                      setErrorModal(null);
                      setCreateProjectName(errorModal.project.nm || errorModal.path.split(/[\\/]/).pop() || 'new-project');
                      setCreateProjectDescription('');
                      setCreateProjectPath(errorModal.path);
                      setCreateModalOpen(true);
                    }}
                    className="h-[28px] px-3 bg-accent/10 border border-accent/20 text-accent hover:bg-accent/20 hover:border-accent/30 flex items-center gap-2 cursor-pointer"
                  >
                    SCAFFOLD ENVIRONMENT
                  </button>
                ) : (
                  <button 
                    onClick={async () => {
                      await openProjectFolder(errorModal.path);
                    }}
                    className="h-[28px] px-3 bg-accent/10 border border-accent/20 text-accent hover:bg-accent/20 hover:border-accent/30 flex items-center gap-2 cursor-pointer"
                  >
                    OPEN FOLDER LOCATION
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default App;

function asRequiredString(value: unknown, field: string): string {
  if (typeof value === 'string' && value.trim()) return value;
  throw new Error(`Missing required field: ${field}`);
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
