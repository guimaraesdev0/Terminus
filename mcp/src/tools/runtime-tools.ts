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
      description: 'List the nodes this scoped session can directly control and their directed edges. Access is derived from the scoped MCP session.'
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

  const browserTarget = {
    panelId: z.string().min(1),
    selector: z.string().optional(),
    index: z.number().int().nonnegative().optional()
  };

  server.registerTool(
    'terminus_browser_list',
    {
      title: 'List Browser Panels',
      description: 'List browser panels connected to this session with their live URL, title and mount status.',
      inputSchema: {
        projectPath: z.string().min(1).optional()
      }
    },
    async ({ projectPath }) => {
      const result = await context.services.runtime.browserList(projectPath);
      return textResult('terminus_browser_list', result);
    }
  );

  server.registerTool(
    'terminus_browser_snapshot',
    {
      title: 'Snapshot Browser Page',
      description: 'Read the current page state: URL, title, visible text and interactive elements with stable selectors, values and bounding boxes.',
      inputSchema: {
        panelId: z.string().min(1),
        maxText: z.number().int().positive().max(10000).optional(),
        maxElements: z.number().int().positive().max(500).optional()
      }
    },
    async ({ panelId, maxText, maxElements }) => {
      const result = await context.services.runtime.browserSnapshot(panelId, { maxText, maxElements });
      return textResult('terminus_browser_snapshot', result);
    }
  );

  server.registerTool(
    'terminus_browser_get_element',
    {
      title: 'Get Browser Element',
      description: 'Read a single interactive element (tag, label, selector, value, attributes, box) by selector or snapshot index.',
      inputSchema: browserTarget
    },
    async (input) => {
      const result = await context.services.runtime.browserGetElement(input.panelId, input);
      return textResult('terminus_browser_get_element', result);
    }
  );

  server.registerTool(
    'terminus_browser_click',
    {
      title: 'Click Browser Element',
      description: 'Click an interactive element (button, link, checkbox, etc.) by selector or snapshot index.',
      inputSchema: browserTarget
    },
    async (input) => {
      const result = await context.services.runtime.browserClick(input.panelId, input);
      return textResult('terminus_browser_click', result);
    }
  );

  server.registerTool(
    'terminus_browser_type',
    {
      title: 'Type into Browser Field',
      description: 'Set the value of an input or textarea (optionally clearing first). Dispatches input/change events for framework-controlled inputs.',
      inputSchema: {
        ...browserTarget,
        text: z.string(),
        clear: z.boolean().default(false)
      }
    },
    async ({ panelId, text, clear, ...target }) => {
      const result = await context.services.runtime.browserType(panelId, target, text, clear);
      return textResult('terminus_browser_type', result);
    }
  );

  server.registerTool(
    'terminus_browser_select',
    {
      title: 'Select Browser Option',
      description: 'Choose an option in a select element by value or label.',
      inputSchema: {
        ...browserTarget,
        value: z.string()
      }
    },
    async ({ panelId, value, ...target }) => {
      const result = await context.services.runtime.browserSelect(panelId, target, value);
      return textResult('terminus_browser_select', result);
    }
  );

  server.registerTool(
    'terminus_browser_hover',
    {
      title: 'Hover Browser Element',
      description: 'Move the mouse over an interactive element by selector or snapshot index.',
      inputSchema: browserTarget
    },
    async (input) => {
      const result = await context.services.runtime.browserHover(input.panelId, input);
      return textResult('terminus_browser_hover', result);
    }
  );

  server.registerTool(
    'terminus_browser_focus',
    {
      title: 'Focus Browser Element',
      description: 'Focus an interactive element by selector or snapshot index.',
      inputSchema: browserTarget
    },
    async (input) => {
      const result = await context.services.runtime.browserFocus(input.panelId, input);
      return textResult('terminus_browser_focus', result);
    }
  );

  server.registerTool(
    'terminus_browser_evaluate',
    {
      title: 'Evaluate JavaScript in Browser',
      description: 'Execute a JavaScript expression in the page context and return its value (debugging, extracting state, reading the DOM).',
      inputSchema: {
        panelId: z.string().min(1),
        expression: z.string()
      }
    },
    async ({ panelId, expression }) => {
      const result = await context.services.runtime.browserEvaluate(panelId, expression);
      return textResult('terminus_browser_evaluate', result);
    }
  );

  server.registerTool(
    'terminus_browser_wait',
    {
      title: 'Wait for Browser Condition',
      description: 'Wait until a selector exists, the URL matches, or a JS expression is truthy. Polls until the timeout.',
      inputSchema: {
        panelId: z.string().min(1),
        selector: z.string().optional(),
        url: z.string().optional(),
        expression: z.string().optional(),
        timeoutMs: z.number().int().positive().max(60000).optional(),
        pollMs: z.number().int().positive().optional()
      }
    },
    async ({ panelId, ...condition }) => {
      const result = await context.services.runtime.browserWait(panelId, condition);
      return textResult('terminus_browser_wait', result);
    }
  );

  server.registerTool(
    'terminus_browser_navigate',
    {
      title: 'Navigate Browser Panel',
      description: 'Load a URL in a browser panel.',
      inputSchema: {
        panelId: z.string().min(1),
        url: z.string().min(1)
      }
    },
    async ({ panelId, url }) => {
      const result = await context.services.runtime.browserNavigate(panelId, url);
      return textResult('terminus_browser_navigate', result);
    }
  );

  server.registerTool(
    'terminus_browser_get_url',
    {
      title: 'Get Browser URL',
      description: 'Return the current URL of a browser panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserGetUrl(panelId);
      return textResult('terminus_browser_get_url', result);
    }
  );

  server.registerTool(
    'terminus_browser_get_title',
    {
      title: 'Get Browser Title',
      description: 'Return the current page title of a browser panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserGetTitle(panelId);
      return textResult('terminus_browser_get_title', result);
    }
  );

  server.registerTool(
    'terminus_browser_reload',
    {
      title: 'Reload Browser Panel',
      description: 'Reload the current page of a browser panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserReload(panelId);
      return textResult('terminus_browser_reload', result);
    }
  );

  server.registerTool(
    'terminus_browser_back',
    {
      title: 'Browser Go Back',
      description: 'Navigate back in the browser history of a panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserBack(panelId);
      return textResult('terminus_browser_back', result);
    }
  );

  server.registerTool(
    'terminus_browser_forward',
    {
      title: 'Browser Go Forward',
      description: 'Navigate forward in the browser history of a panel.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserForward(panelId);
      return textResult('terminus_browser_forward', result);
    }
  );

  server.registerTool(
    'terminus_browser_screenshot',
    {
      title: 'Capture Browser Screenshot',
      description: 'Capture a PNG screenshot of a browser panel, save it under .terminus/screenshots/ and return the file path for evidence.',
      inputSchema: {
        panelId: z.string().min(1)
      }
    },
    async ({ panelId }) => {
      const result = await context.services.runtime.browserScreenshot(panelId);
      return textResult('terminus_browser_screenshot', result);
    }
  );

  server.registerTool(
    'terminus_browser_get_console',
    {
      title: 'Read Browser Console',
      description: 'Return the most recent console messages captured from a browser panel.',
      inputSchema: {
        panelId: z.string().min(1),
        limit: z.number().int().positive().max(500).optional()
      }
    },
    async ({ panelId, limit }) => {
      const result = await context.services.runtime.browserGetConsole(panelId, limit);
      return textResult('terminus_browser_get_console', result);
    }
  );
}
