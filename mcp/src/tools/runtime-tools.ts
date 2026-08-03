import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { textResult } from './helpers.js';

export function registerRuntimeTools(server: McpServer, context: TerminusMcpContext) {
  const projectPath = () => context.services.project.resolveProjectPath();

  server.registerTool(
    'terminus_runtime_capabilities',
    {
      title: 'Runtime Capabilities',
      description: 'Describe which runtime and panel operations are already connected to MCP.'
    },
    async () => textResult('terminus_runtime_capabilities', context.services.runtime.getCapabilities())
  );

  server.registerTool(
    'terminus_graph_list_connected',
    {
      title: 'List Connected Runtime Graph',
      description: 'List the nodes this orchestrator can directly control and their directed edges. Access is derived from the scoped MCP session.'
    },
    async () => {
      const panels = await context.services.runtime.listPanels(projectPath());
      return textResult('terminus_graph_list_connected', {
        projectPath: projectPath(),
        orchestratorNodeId: context.config.orchestratorNodeId,
        count: panels.length,
        nodes: panels,
        edges: panels.map((panel) => ({
          fromId: context.config.orchestratorNodeId,
          toId: panel.id
        }))
      });
    }
  );

  server.registerTool(
    'terminus_runtime_list_panels',
    {
      title: 'List Runtime Panels',
      description: 'List current runtime panels for one project or for all mirrored projects.',
      inputSchema: {
        projectPath: z.string().min(1).optional()
      }
    },
    async ({ projectPath }) => {
      const panels = await context.services.runtime.listPanels(projectPath);
      return textResult('terminus_runtime_list_panels', {
        count: panels.length,
        panels
      });
    }
  );

  server.registerTool(
    'terminus_terminal_open',
    {
      title: 'Open Terminal Panel',
      description: 'Create a terminal panel in the runtime and optionally run an initial command.',
      inputSchema: {
        projectPath: z.string().min(1).optional(),
        initialCommand: z.string().optional(),
        name: z.string().optional()
      }
    },
    async ({ projectPath, initialCommand, name }) => {
      const result = await context.services.runtime.createTerminal(
        context.services.project.resolveProjectPath(projectPath),
        initialCommand,
        name
      );
      return textResult('terminus_terminal_open', result);
    }
  );

  server.registerTool(
    'terminus_terminal_read',
    {
      title: 'Read Terminal Buffer',
      description: 'Read the current buffer from a terminal panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.readTerminal(panelId);
      return textResult('terminus_terminal_read', result);
    }
  );

  server.registerTool(
    'terminus_terminal_write',
    {
      title: 'Write Terminal Input',
      description: 'Send input to a terminal panel buffer, optionally appending Enter.',
      inputSchema: {
        panelId: z.string().min(1),
        input: z.string(),
        appendNewline: z.boolean().default(true)
      }
    },
    async ({ panelId, input, appendNewline }) => {
      const result = await context.services.runtime.writeTerminal(panelId, input, appendNewline);
      return textResult('terminus_terminal_write', result);
    }
  );

  server.registerTool(
    'terminus_panel_close',
    {
      title: 'Close Runtime Panel',
      description: 'Close a terminal or browser panel by id.',
      inputSchema: {
        panelId: z.string().min(1),
        projectPath: z.string().min(1).optional()
      }
    },
    async ({ panelId, projectPath }) => {
      const result = await context.services.runtime.closePanel(panelId, projectPath);
      return textResult('terminus_panel_close', result);
    }
  );

  server.registerTool(
    'terminus_browser_open',
    {
      title: 'Open Browser Panel',
      description: 'Create a browser panel with an initial target URL.',
      inputSchema: {
        projectPath: z.string().min(1).optional(),
        target: z.string().optional(),
        name: z.string().optional()
      }
    },
    async ({ projectPath, target, name }) => {
      const result = await context.services.runtime.createBrowser(
        context.services.project.resolveProjectPath(projectPath),
        target,
        name
      );
      return textResult('terminus_browser_open', result);
    }
  );

  server.registerTool(
    'terminus_browser_update',
    {
      title: 'Update Browser Panel',
      description: 'Update the target URL or name of an existing browser panel.',
      inputSchema: {
        panelId: z.string().min(1),
        target: z.string().optional(),
        name: z.string().optional(),
        projectPath: z.string().min(1).optional()
      }
    },
    async ({ panelId, target, name, projectPath }) => {
      const result = await context.services.runtime.updateBrowser(panelId, target, name, projectPath);
      return textResult('terminus_browser_update', result);
    }
  );
}
