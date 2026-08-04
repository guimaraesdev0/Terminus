import path from 'node:path';
import { discoverProjectPath } from './discovery.js';

export interface TerminusMcpConfig {
  defaultProjectPath: string | null;
  orchestratorNodeId: string | null;
  mcpRole: 'orchestrator' | 'worker' | 'legacy';
  memoryRelativePath: string;
  agentsDirectoryRelativePath: string;
  maxReadBytes: number;
}

export function loadConfig(): TerminusMcpConfig {
  const discoveredProjectPath = discoverProjectPath();
  const defaultProjectPath = process.env.TERMINUS_PROJECT_PATH?.trim() || discoveredProjectPath || null;
  const mcpRoleEnv = process.env.TERMINUS_MCP_ROLE?.trim();

  return {
    defaultProjectPath: defaultProjectPath ? path.resolve(defaultProjectPath) : null,
    orchestratorNodeId: process.env.TERMINUS_ORCHESTRATOR_NODE_ID?.trim() || null,
    mcpRole: mcpRoleEnv === 'orchestrator' ? 'orchestrator' : mcpRoleEnv === 'worker' ? 'worker' : 'legacy',
    memoryRelativePath: '.terminus/memory.md',
    agentsDirectoryRelativePath: '.terminus/agents',
    maxReadBytes: 1024 * 1024
  };
}
