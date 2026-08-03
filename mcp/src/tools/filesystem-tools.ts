import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { textResult } from './helpers.js';

const optionalProjectPath = z.string().min(1).optional();

export function registerFilesystemTools(server: McpServer, context: TerminusMcpContext) {
  server.registerTool(
    'terminus_files_list',
    {
      title: 'List Project Files',
      description: 'List files or directories inside the project root.',
      inputSchema: {
        projectPath: optionalProjectPath,
        relativePath: z.string().default('.')
      }
    },
    async ({ projectPath, relativePath }) => {
      const entries = await context.services.project.listDirectory(projectPath, relativePath);
      return textResult('terminus_files_list', {
        relativePath,
        entries
      });
    }
  );

  server.registerTool(
    'terminus_file_read_text',
    {
      title: 'Read Text File',
      description: 'Read a UTF-8 text file inside the project root.',
      inputSchema: {
        projectPath: optionalProjectPath,
        relativePath: z.string().min(1)
      }
    },
    async ({ projectPath, relativePath }) => {
      const content = await context.services.project.readTextFile(projectPath, relativePath);
      return textResult('terminus_file_read_text', {
        relativePath,
        content
      });
    }
  );

  server.registerTool(
    'terminus_file_write_text',
    {
      title: 'Write Text File',
      description: 'Replace or append a UTF-8 text file inside the project root.',
      inputSchema: {
        projectPath: optionalProjectPath,
        relativePath: z.string().min(1),
        mode: z.enum(['replace', 'append']).default('replace'),
        content: z.string()
      }
    },
    async ({ projectPath, relativePath, mode, content }) => {
      await context.services.project.writeTextFile(projectPath, relativePath, content, mode);
      return textResult('terminus_file_write_text', {
        relativePath,
        mode,
        success: true
      });
    }
  );
}
