import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  CreateMissionInputSchema,
  CreateMissionTaskInputSchema,
  MISSION_STATUS_TRANSITIONS,
  MissionSchema,
  MissionStatusSchema,
  SubmitMissionReportInputSchema,
  UpdateMissionInputSchema,
  UpdateMissionTaskInputSchema,
  type ActiveMissionState,
  type CreateMissionInput,
  type CreateMissionTaskInput,
  type Mission,
  type MissionStatus,
  type SubmitMissionReportInput,
  type UpdateMissionInput,
  type UpdateMissionTaskInput
} from '../../src/domain/missions';
import { resolveProjectStorageDir } from './project-storage';

const ACTIVE_MISSION_SCHEMA_VERSION = 1 as const;

export class MissionStoreError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_input' | 'not_found' | 'conflict' | 'invalid_transition' | 'io_error'
  ) {
    super(message);
    this.name = 'MissionStoreError';
  }
}

export class MissionStore {
  private readonly writeQueues = new Map<string, Promise<void>>();

  async list(projectPath: string, status?: MissionStatus): Promise<Mission[]> {
    const missionsPath = await this.ensureProjectDirectories(projectPath);
    const entries = await fs.readdir(missionsPath, { withFileTypes: true });
    const missions = await Promise.all(entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => this.readMissionFile(path.join(missionsPath, entry.name))));

    return missions
      .filter((mission) => !status || mission.status === status)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async get(projectPath: string, missionId: string): Promise<Mission> {
    const filePath = await this.resolveMissionFile(projectPath, missionId);
    return this.readMissionFile(filePath);
  }

  create(projectPath: string, input: CreateMissionInput, actor = 'user'): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const parsed = this.parseOrThrow(CreateMissionInputSchema, input);
      const now = new Date().toISOString();
      const mission: Mission = {
        schemaVersion: 1,
        id: this.createId('MIS'),
        title: parsed.title,
        objective: parsed.objective,
        acceptanceCriteria: parsed.acceptanceCriteria,
        priority: parsed.priority,
        status: 'ready',
        tasks: [],
        reports: [],
        createdAt: now,
        updatedAt: now,
        createdBy: actor,
        updatedBy: actor,
        revision: 1
      };

      return this.writeMission(projectPath, mission);
    });
  }

  update(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    patch: UpdateMissionInput,
    actor = 'user'
  ): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      const parsed = this.parseOrThrow(UpdateMissionInputSchema, patch);
      const next = MissionSchema.parse({
        ...current,
        ...parsed,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
        revision: current.revision + 1
      });
      return this.writeMission(projectPath, next);
    });
  }

  transition(
    projectPath: string,
    missionId: string,
    nextStatus: MissionStatus,
    expectedRevision: number,
    actor = 'user'
  ): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      const parsedStatus = this.parseOrThrow(MissionStatusSchema, nextStatus);

      if (current.status === parsedStatus) return current;
      if (!MISSION_STATUS_TRANSITIONS[current.status].includes(parsedStatus)) {
        throw new MissionStoreError(
          `Mission cannot transition from ${current.status} to ${parsedStatus}.`,
          'invalid_transition'
        );
      }

      return this.writeMission(projectPath, {
        ...current,
        status: parsedStatus,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
        revision: current.revision + 1
      });
    });
  }

  delete(projectPath: string, missionId: string, expectedRevision: number): Promise<{ success: true }> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      if (current.status === 'running') {
        throw new MissionStoreError('A running mission must be stopped before it can be deleted.', 'invalid_transition');
      }

      const filePath = await this.resolveMissionFile(projectPath, missionId);
      await fs.unlink(filePath);
      const active = await this.getActive(projectPath);
      if (active?.id === missionId) {
        await this.writeActiveState(projectPath, null, 'user');
      }
      return { success: true };
    });
  }

  async getActive(projectPath: string): Promise<Mission | null> {
    const statePath = await this.resolveActiveStateFile(projectPath);
    try {
      const state = JSON.parse(await fs.readFile(statePath, 'utf-8')) as Partial<ActiveMissionState>;
      if (state.schemaVersion !== ACTIVE_MISSION_SCHEMA_VERSION || typeof state.missionId !== 'string') return null;
      return await this.get(projectPath, state.missionId);
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) return null;
      if (error instanceof MissionStoreError && error.code === 'not_found') return null;
      throw error;
    }
  }

  setActive(projectPath: string, missionId: string | null, actor = 'user'): Promise<Mission | null> {
    return this.withProjectWrite(projectPath, async () => {
      const mission = missionId ? await this.get(projectPath, missionId) : null;
      await this.writeActiveState(projectPath, mission?.id || null, actor);
      return mission;
    });
  }

  createTask(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    input: CreateMissionTaskInput,
    actor = 'orchestrator'
  ): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      const parsed = this.parseOrThrow(CreateMissionTaskInputSchema, input);
      const now = new Date().toISOString();
      const next = MissionSchema.parse({
        ...current,
        tasks: [
          ...current.tasks,
          {
            id: this.createId('TASK'),
            ...parsed,
            status: 'queued',
            evidence: [],
            createdAt: now,
            updatedAt: now
          }
        ],
        updatedAt: now,
        updatedBy: actor,
        revision: current.revision + 1
      });
      return this.writeMission(projectPath, next);
    });
  }

  updateTask(
    projectPath: string,
    missionId: string,
    taskId: string,
    expectedRevision: number,
    patch: UpdateMissionTaskInput,
    actor = 'orchestrator'
  ): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      const taskIndex = current.tasks.findIndex((task) => task.id === taskId);
      if (taskIndex < 0) throw new MissionStoreError(`Task not found: ${taskId}`, 'not_found');
      const parsed = this.parseOrThrow(UpdateMissionTaskInputSchema, patch);
      const tasks = [...current.tasks];
      tasks[taskIndex] = {
        ...tasks[taskIndex],
        ...parsed,
        assignedNodeId: parsed.assignedNodeId === null ? undefined : parsed.assignedNodeId ?? tasks[taskIndex].assignedNodeId,
        updatedAt: new Date().toISOString()
      };
      const next = MissionSchema.parse({
        ...current,
        tasks,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
        revision: current.revision + 1
      });
      return this.writeMission(projectPath, next);
    });
  }

  submitReport(
    projectPath: string,
    missionId: string,
    expectedRevision: number,
    input: SubmitMissionReportInput,
    actor = 'orchestrator'
  ): Promise<Mission> {
    return this.withProjectWrite(projectPath, async () => {
      const current = await this.get(projectPath, missionId);
      this.assertRevision(current, expectedRevision);
      const parsed = this.parseOrThrow(SubmitMissionReportInputSchema, input);
      const now = new Date().toISOString();
      const next = MissionSchema.parse({
        ...current,
        reports: [
          ...current.reports,
          {
            id: this.createId('REPORT'),
            ...parsed,
            submittedBy: actor,
            createdAt: now
          }
        ],
        updatedAt: now,
        updatedBy: actor,
        revision: current.revision + 1
      });
      return this.writeMission(projectPath, next);
    });
  }

  private async writeMission(projectPath: string, mission: Mission): Promise<Mission> {
    const parsed = MissionSchema.parse(mission);
    const filePath = await this.resolveMissionFile(projectPath, parsed.id, false);
    await this.atomicWrite(filePath, parsed);
    return parsed;
  }

  private async readMissionFile(filePath: string): Promise<Mission> {
    try {
      return MissionSchema.parse(JSON.parse(await fs.readFile(filePath, 'utf-8')));
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) {
        throw new MissionStoreError(`Mission not found: ${path.basename(filePath, '.json')}`, 'not_found');
      }
      if (error instanceof MissionStoreError) throw error;
      throw new MissionStoreError(`Failed to read mission ${path.basename(filePath)}: ${getErrorMessage(error)}`, 'io_error');
    }
  }

  private async resolveMissionFile(projectPath: string, missionId: string, requireExisting = true): Promise<string> {
    if (!/^[A-Za-z0-9_-]+$/.test(missionId)) {
      throw new MissionStoreError('Mission id contains unsupported characters.', 'invalid_input');
    }
    const missionsPath = await this.ensureProjectDirectories(projectPath);
    const filePath = path.join(missionsPath, `${missionId}.json`);
    if (requireExisting) {
      try {
        await fs.access(filePath);
      } catch {
        throw new MissionStoreError(`Mission not found: ${missionId}`, 'not_found');
      }
    }
    return filePath;
  }

  private async resolveActiveStateFile(projectPath: string): Promise<string> {
    await this.ensureProjectDirectories(projectPath);
    return path.join(resolveProjectStorageDir(projectPath), 'state', 'active-mission.json');
  }

  private async ensureProjectDirectories(projectPath: string): Promise<string> {
    let storageDir: string;
    try {
      storageDir = resolveProjectStorageDir(projectPath);
    } catch (error) {
      throw new MissionStoreError(`Invalid project: ${getErrorMessage(error)}`, 'io_error');
    }

    const missionsPath = path.join(storageDir, 'missions');
    await fs.mkdir(missionsPath, { recursive: true });
    await fs.mkdir(path.join(storageDir, 'state'), { recursive: true });
    return missionsPath;
  }

  private async writeActiveState(projectPath: string, missionId: string | null, actor: string): Promise<void> {
    const state: ActiveMissionState = {
      schemaVersion: ACTIVE_MISSION_SCHEMA_VERSION,
      missionId,
      selectedAt: new Date().toISOString(),
      selectedBy: actor
    };
    await this.atomicWrite(await this.resolveActiveStateFile(projectPath), state);
  }

  private async atomicWrite(filePath: string, payload: unknown): Promise<void> {
    const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
      await fs.rename(temporaryPath, filePath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
      throw new MissionStoreError(`Failed to write ${path.basename(filePath)}: ${getErrorMessage(error)}`, 'io_error');
    }
  }

  private assertRevision(mission: Mission, expectedRevision: number): void {
    if (mission.revision !== expectedRevision) {
      throw new MissionStoreError(
        `Mission revision conflict. Expected ${expectedRevision}, current ${mission.revision}.`,
        'conflict'
      );
    }
  }

  private parseOrThrow<TSchema extends z.ZodTypeAny>(schema: TSchema, input: unknown): z.output<TSchema> {
    const result = schema.safeParse(input);
    if (!result.success) {
      throw new MissionStoreError(result.error.issues.map((issue) => issue.message).join('; '), 'invalid_input');
    }
    return result.data;
  }

  private createId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`;
  }

  private withProjectWrite<T>(projectPath: string, operation: () => Promise<T>): Promise<T> {
    const resolved = path.resolve(projectPath);
    const key = process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
    const previous = this.writeQueues.get(key) || Promise.resolve();
    const next = previous.then(operation, operation);
    this.writeQueues.set(key, next.then(() => undefined, () => undefined));
    return next;
  }
}

function isNodeError(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
