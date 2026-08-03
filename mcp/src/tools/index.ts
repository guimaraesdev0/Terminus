import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { registerFilesystemTools } from './filesystem-tools.js';
import { registerProjectTools } from './project-tools.js';
import { registerRuntimeTools } from './runtime-tools.js';
import { registerServerTools } from './server-tools.js';
import { registerMissionTools } from './mission-tools.js';

export function registerTools(server: McpServer, context: TerminusMcpContext) {
  registerServerTools(server, context);
  registerProjectTools(server, context);
  registerFilesystemTools(server, context);
  registerRuntimeTools(server, context);
  registerMissionTools(server, context);
}
