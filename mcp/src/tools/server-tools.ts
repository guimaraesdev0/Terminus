import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { textResult } from './helpers.js';

export function registerServerTools(server: McpServer, context: TerminusMcpContext) {
  server.registerTool(
    'terminus_server_capabilities',
    {
      title: 'Terminus Server Capabilities',
      description: 'Describe the current MCP server configuration and default project context.'
    },
    async () => textResult('terminus_server_capabilities', {
      defaultProjectPath: context.config.defaultProjectPath,
      orchestratorNodeId: context.config.orchestratorNodeId,
      mcpRole: context.config.mcpRole,
      memoryRelativePath: context.config.memoryRelativePath,
      agentsDirectoryRelativePath: context.config.agentsDirectoryRelativePath,
      maxReadBytes: context.config.maxReadBytes
    })
  );
}
