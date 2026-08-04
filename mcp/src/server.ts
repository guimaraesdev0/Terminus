import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createContext } from './context.js';
import { loadConfig } from './config.js';
import { registerTools } from './tools/index.js';

async function main() {
  const config = loadConfig();
  const context = createContext(config);

  const instructions = config.mcpRole === 'worker'
    ? [
        'You are a Terminus worker agent for the current project.',
        'Use terminus_graph_list_connected to discover the runtime panels you are authorized to control.',
        'Control only nodes returned by terminus_graph_list_connected; permissions are direct and not transitive.',
        'Mission and delegation orchestration is handled by the orchestrator, not by you.'
      ].join(' ')
    : config.mcpRole === 'orchestrator'
      ? [
          'You are the Terminus orchestrator for the current project.',
          'Start by reading the active mission and the connected runtime graph.',
          'Only nodes returned by terminus_graph_list_connected are authorized control targets.',
          'Use terminal tools to delegate work and read results, then persist task status and evidence in the active mission.',
          'Connections are directed and permissions are not transitive.'
        ].join(' ')
      : [
          'You are the Terminus MCP server for the current project.',
          'Start by reading the connected runtime graph.',
          'Connections are directed and permissions are not transitive.'
        ].join(' ');

  const server = new McpServer({
    name: 'terminus-agent-mcp',
    version: '0.1.0'
  }, {
    instructions
  });

  registerTools(server, context);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`[terminus-mcp] ${message}\n`);
  process.exit(1);
});
