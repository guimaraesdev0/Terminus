import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import { z } from 'zod';
import { AgentProfileInputSchema, AgentProfileSchema, type AgentProfile } from '../../src/domain/agentProfiles';
import { resolveProjectStorageDir } from './project-storage';

const DocumentSchema = z.object({ schemaVersion: z.literal(1), profiles: z.array(AgentProfileSchema) });

export class AgentProfileStore {
  private queue: Promise<unknown> = Promise.resolve();

  async list(projectPath?: string | null): Promise<AgentProfile[]> {
    await this.queue;
    return this.read(projectPath);
  }

  async get(id: string, projectPath?: string | null): Promise<AgentProfile> {
    const profile = (await this.list(projectPath)).find((item) => item.id === id);
    if (!profile) {
      if (projectPath?.trim()) {
        const globalProfile = (await this.list(null)).find((item) => item.id === id);
        if (globalProfile) return globalProfile;
      }
      throw new Error('Agent profile no longer exists. Choose another profile.');
    }
    return profile;
  }

  save(input: unknown, id?: string, expectedRevision?: number, projectPath?: string | null): Promise<AgentProfile[]> {
    const operation = this.queue.then(async () => {
      const fields = AgentProfileInputSchema.parse(input);
      const profiles = await this.read(projectPath);
      const current = id ? profiles.find((item) => item.id === id) : undefined;
      if (id && (!current || current.revision !== expectedRevision)) {
        throw new Error('This profile changed. Reload it before saving.');
      }
      const now = new Date().toISOString();
      const profile = AgentProfileSchema.parse({
        ...fields,
        id: id || randomUUID(),
        revision: (current?.revision || 0) + 1,
        createdAt: current?.createdAt || now,
        updatedAt: now
      });
      const next = current ? profiles.map((item) => (item.id === id ? profile : item)) : [...profiles, profile];
      await this.write(next, projectPath);
      return next;
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  remove(id: string, expectedRevision: number, projectPath?: string | null): Promise<AgentProfile[]> {
    const operation = this.queue.then(async () => {
      const profiles = await this.read(projectPath);
      const current = profiles.find((item) => item.id === id);
      if (!current || current.revision !== expectedRevision) {
        throw new Error('This profile changed. Reload it before deleting.');
      }
      const next = profiles.filter((item) => item.id !== id);
      await this.write(next, projectPath);
      return next;
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  private filePath(projectPath?: string | null): string {
    if (projectPath && projectPath.trim()) {
      return path.join(resolveProjectStorageDir(projectPath), 'agents.json');
    }
    return path.join(app.getPath('userData'), 'agents.json');
  }

  private async read(projectPath?: string | null): Promise<AgentProfile[]> {
    try {
      const targetPath = this.filePath(projectPath);
      return DocumentSchema.parse(JSON.parse(await fs.readFile(targetPath, 'utf-8'))).profiles;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  private async write(profiles: AgentProfile[], projectPath?: string | null): Promise<void> {
    const file = this.filePath(projectPath);
    const temporary = `${file}.${randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await fs.writeFile(temporary, JSON.stringify({ schemaVersion: 1, profiles }, null, 2) + '\n', 'utf-8');
      await fs.rename(temporary, file);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
