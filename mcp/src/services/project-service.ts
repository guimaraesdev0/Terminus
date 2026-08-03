import fs from 'node:fs/promises';
import path from 'node:path';
import { TerminusMcpConfig } from '../config.js';
import { TerminusMcpError } from '../errors.js';
import { AgentDefinitionRecord, TerminusProjectConfig, TerminusProjectSummary } from '../types.js';
import { ensureInsideRoot, normalizeRelativePath } from '../utils/paths.js';

const REQUIRED_TERMINUS_DIRS = [
  'agents',
  'contracts',
  'missions',
  'reports',
  'workflows',
  'sessions',
  'state',
  'cache'
] as const;

export class TerminusProjectService {
  constructor(private readonly config: TerminusMcpConfig) {}

  resolveProjectPath(projectPath?: string): string {
    const basePath = projectPath?.trim() || this.config.defaultProjectPath;

    if (!basePath) {
      throw new TerminusMcpError('No project path provided. Pass projectPath or set TERMINUS_PROJECT_PATH.');
    }

    return path.resolve(basePath);
  }

  resolveProjectFile(projectPath: string, relativePath: string): string {
    const normalizedProjectPath = this.resolveProjectPath(projectPath);
    const cleanedRelativePath = normalizeRelativePath(relativePath);
    const absolutePath = path.resolve(normalizedProjectPath, cleanedRelativePath);
    return ensureInsideRoot(normalizedProjectPath, absolutePath);
  }

  async inspectProject(projectPath?: string): Promise<TerminusProjectSummary> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const terminusPath = path.join(resolvedProjectPath, '.terminus');
    const configPath = path.join(terminusPath, 'config.json');
    const errors: string[] = [];

    try {
      await fs.access(terminusPath);
    } catch {
      return {
        projectPath: resolvedProjectPath,
        terminusPath,
        exists: false,
        healthy: false,
        config: null,
        errors: ['Missing .terminus directory.']
      };
    }

    let config: TerminusProjectConfig | null = null;

    try {
      const rawConfig = await fs.readFile(configPath, 'utf-8');
      config = JSON.parse(rawConfig) as TerminusProjectConfig;
    } catch (error) {
      errors.push(`Failed to read .terminus/config.json: ${getErrorMessage(error)}`);
    }

    for (const dirName of REQUIRED_TERMINUS_DIRS) {
      try {
        await fs.access(path.join(terminusPath, dirName));
      } catch {
        errors.push(`Missing .terminus/${dirName} directory.`);
      }
    }

    try {
      await fs.access(path.join(resolvedProjectPath, this.config.memoryRelativePath));
    } catch {
      errors.push(`Missing ${this.config.memoryRelativePath}.`);
    }

    return {
      projectPath: resolvedProjectPath,
      terminusPath,
      exists: true,
      healthy: errors.length === 0,
      config,
      errors
    };
  }

  async scaffoldProject(projectPath: string, name: string, description: string): Promise<TerminusProjectSummary> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const terminusPath = path.join(resolvedProjectPath, '.terminus');

    await fs.mkdir(terminusPath, { recursive: true });

    const config: TerminusProjectConfig = {
      projectName: name,
      projectDescription: description,
      theme: 'violet',
      language: 'en-US',
      parallelExecution: true
    };

    await fs.writeFile(
      path.join(terminusPath, 'config.json'),
      `${JSON.stringify(config, null, 2)}\n`,
      'utf-8'
    );

    await fs.writeFile(
      path.join(resolvedProjectPath, this.config.memoryRelativePath),
      `# Project Memory: ${name}\n\nSpace for persistent notes and shared context among autonomous agents.\n`,
      'utf-8'
    );

    await Promise.all(
      REQUIRED_TERMINUS_DIRS.map((dirName) => fs.mkdir(path.join(terminusPath, dirName), { recursive: true }))
    );

    return this.inspectProject(resolvedProjectPath);
  }

  async readMemory(projectPath?: string): Promise<string> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    return this.readTextFile(resolvedProjectPath, this.config.memoryRelativePath);
  }

  async writeMemory(projectPath: string | undefined, content: string, mode: 'replace' | 'append'): Promise<string> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const memoryPath = this.resolveProjectFile(resolvedProjectPath, this.config.memoryRelativePath);

    if (mode === 'append') {
      await fs.appendFile(memoryPath, content, 'utf-8');
    } else {
      await fs.writeFile(memoryPath, content, 'utf-8');
    }

    return fs.readFile(memoryPath, 'utf-8');
  }

  async listAgentDefinitions(projectPath?: string): Promise<AgentDefinitionRecord[]> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const agentsDir = this.resolveProjectFile(resolvedProjectPath, this.config.agentsDirectoryRelativePath);

    try {
      const entries = await fs.readdir(agentsDir, { withFileTypes: true, encoding: 'utf-8' });
      const files = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
        .sort((a, b) => a.name.localeCompare(b.name));

      const agents = await Promise.all(files.map(async (entry) => {
        const absolutePath = path.join(agentsDir, entry.name);
        const relativePath = path.relative(resolvedProjectPath, absolutePath).replace(/\\/g, '/');

        try {
          const raw = await fs.readFile(absolutePath, 'utf-8');
          return {
            fileName: entry.name,
            relativePath,
            parsed: true,
            data: JSON.parse(raw)
          } satisfies AgentDefinitionRecord;
        } catch (error) {
          return {
            fileName: entry.name,
            relativePath,
            parsed: false,
            data: null,
            error: getErrorMessage(error)
          } satisfies AgentDefinitionRecord;
        }
      }));

      return agents;
    } catch (error) {
      throw new TerminusMcpError(`Failed to read agents directory: ${getErrorMessage(error)}`);
    }
  }

  async listDirectory(projectPath: string | undefined, relativePath = '.'): Promise<string[]> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const absolutePath = this.resolveProjectFile(resolvedProjectPath, relativePath);
    const entries = await fs.readdir(absolutePath, { withFileTypes: true, encoding: 'utf-8' });

    return entries
      .map((entry) => `${entry.isDirectory() ? 'dir' : 'file'}:${entry.name}`)
      .sort((a, b) => a.localeCompare(b));
  }

  async readTextFile(projectPath: string | undefined, relativePath: string): Promise<string> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const absolutePath = this.resolveProjectFile(resolvedProjectPath, relativePath);
    const stats = await fs.stat(absolutePath);

    if (stats.size > this.config.maxReadBytes) {
      throw new TerminusMcpError(`File exceeds maxReadBytes (${this.config.maxReadBytes}).`);
    }

    return fs.readFile(absolutePath, 'utf-8');
  }

  async writeTextFile(
    projectPath: string | undefined,
    relativePath: string,
    content: string,
    mode: 'replace' | 'append'
  ): Promise<void> {
    const resolvedProjectPath = this.resolveProjectPath(projectPath);
    const absolutePath = this.resolveProjectFile(resolvedProjectPath, relativePath);

    await fs.mkdir(path.dirname(absolutePath), { recursive: true });

    if (mode === 'append') {
      await fs.appendFile(absolutePath, content, 'utf-8');
      return;
    }

    await fs.writeFile(absolutePath, content, 'utf-8');
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
