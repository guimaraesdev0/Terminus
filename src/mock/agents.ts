export interface Agent {
  id: string;
  nm: string;
  role: string;
  prov: string;
  state: 'ACTIVE' | 'IDLE' | 'OFFLINE';
  on: boolean;
  workingDir: string;
  instructions: string;
  permissions: {
    read: boolean;
    write: boolean;
    shell: boolean;
    network: boolean;
  };
}

export const INITIAL_AGENTS: Agent[] = [
  { 
    id: "01", 
    nm: "backend.eng", 
    role: "BACKEND", 
    prov: "claude-sonnet-4.5", 
    state: "ACTIVE", 
    on: true,
    workingDir: "./services/api",
    instructions: "Implement backend tasks inside ./services/api.\nKeep changes scoped. Write tests for new code.",
    permissions: { read: true, write: true, shell: true, network: false }
  },
  { 
    id: "02", 
    nm: "frontend.eng", 
    role: "FRONTEND", 
    prov: "gpt-5-codex", 
    state: "ACTIVE", 
    on: false,
    workingDir: "./web",
    instructions: "Implement responsive interfaces in React/Tailwind.\nEnsure clean modular structure.",
    permissions: { read: true, write: true, shell: false, network: true }
  },
  { 
    id: "03", 
    nm: "reviewer", 
    role: "REVIEWER", 
    prov: "claude-opus-4", 
    state: "IDLE", 
    on: false,
    workingDir: ".",
    instructions: "Review code changes, ensure styles are followed, check for security patterns.",
    permissions: { read: true, write: false, shell: false, network: false }
  },
  { 
    id: "04", 
    nm: "tester", 
    role: "TESTER", 
    prov: "gpt-5-mini", 
    state: "IDLE", 
    on: false,
    workingDir: ".",
    instructions: "Generate robust unit and integration tests for modified components.",
    permissions: { read: true, write: true, shell: true, network: false }
  },
  { 
    id: "05", 
    nm: "security.audit", 
    role: "SECURITY", 
    prov: "claude-sonnet-4.5", 
    state: "OFFLINE", 
    on: false,
    workingDir: ".",
    instructions: "Scan imports, inspect dependencies, verify local execution safety.",
    permissions: { read: true, write: false, shell: false, network: false }
  },
];
