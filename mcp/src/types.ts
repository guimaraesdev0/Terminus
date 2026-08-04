export interface TerminusProjectConfig {
  projectName: string;
  projectDescription: string;
  theme: string;
  language: string;
  parallelExecution: boolean;
}

export interface TerminusProjectSummary {
  projectPath: string;
  terminusPath: string;
  exists: boolean;
  healthy: boolean;
  config: TerminusProjectConfig | null;
  errors: string[];
}

export interface AgentDefinitionRecord {
  fileName: string;
  relativePath: string;
  parsed: boolean;
  data: unknown;
  error?: string;
}

export interface RuntimeCapabilities {
  adapterId: string;
  available: boolean;
  features: {
    createBrowserPanel: boolean;
    createTerminalPanel: boolean;
    readTerminal: boolean;
    writeTerminal: boolean;
    closePanel: boolean;
    listPanels: boolean;
    browserSnapshot: boolean;
    browserEvaluate: boolean;
    browserInteract: boolean;
    browserScreenshot: boolean;
  };
  notes: string[];
}

export interface RuntimePanelSummary {
  id: string;
  name: string;
  type: 'shell' | 'chromium';
  status: 'run' | 'wait' | 'on' | 'idle';
  projectPath: string;
  metadata: {
    initial_command?: string;
    initial_target?: string;
    os?: string;
    runtime_role?: 'shell' | 'worker' | 'orchestrator';
    agent_provider?: 'codex' | 'claude' | 'opencode' | 'kimi' | 'custom';
    agent_command?: string;
  };
  running?: boolean;
}
