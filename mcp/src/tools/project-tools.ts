import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { textResult } from './helpers.js';

const optionalProjectPath = z.string().min(1).optional();

export function registerProjectTools(server: McpServer, context: TerminusMcpContext) {
  server.registerTool(
    'terminus_project_inspect',
    {
      title: 'Inspect Terminus Project',
      description: 'Validate the .terminus structure and read the project config.',
      inputSchema: {
        projectPath: optionalProjectPath
      }
    },
    async ({ projectPath }) => {
      const summary = await context.services.project.inspectProject(projectPath);
      return textResult('terminus_project_inspect', summary);
    }
  );

  server.registerTool(
    'terminus_project_scaffold',
    {
      title: 'Scaffold Terminus Project',
      description: 'Create the base .terminus structure in a project directory.',
      inputSchema: {
        projectPath: z.string().min(1),
        name: z.string().min(1),
        description: z.string().default('')
      }
    },
    async ({ projectPath, name, description }) => {
      const summary = await context.services.project.scaffoldProject(projectPath, name, description);
      return textResult('terminus_project_scaffold', summary);
    }
  );

  server.registerTool(
    'terminus_memory_read',
    {
      title: 'Read Terminus Memory',
      description: 'Read .terminus/memory.md for the selected project.',
      inputSchema: {
        projectPath: optionalProjectPath
      }
    },
    async ({ projectPath }) => {
      const content = await context.services.project.readMemory(projectPath);
      return textResult('terminus_memory_read', { content });
    }
  );

  server.registerTool(
    'terminus_memory_write',
    {
      title: 'Write Terminus Memory',
      description: 'Replace or append content in .terminus/memory.md.',
      inputSchema: {
        projectPath: optionalProjectPath,
        mode: z.enum(['replace', 'append']).default('append'),
        content: z.string()
      }
    },
    async ({ projectPath, mode, content }) => {
      const nextContent = await context.services.project.writeMemory(projectPath, content, mode);
      return textResult('terminus_memory_write', {
        mode,
        content: nextContent
      });
    }
  );

  server.registerTool(
    'terminus_agents_list',
    {
      title: 'List Terminus Agents',
      description: 'Read JSON agent definitions from .terminus/agents.',
      inputSchema: {
        projectPath: optionalProjectPath
      }
    },
    async ({ projectPath }) => {
      const agents = await context.services.project.listAgentDefinitions(projectPath);
      return textResult('terminus_agents_list', {
        count: agents.length,
        agents
      });
    }
  );
}
