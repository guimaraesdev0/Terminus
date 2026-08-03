import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  PersistedRuntimeSessionSchema,
  RuntimeSessionSchema,
  type PersistedRuntimeSession,
  type RuntimeSession
} from '../../src/domain/runtime';
import { migrateLayoutToPixels } from '../../src/utils/runtimeLayout';

const RUNTIME_SESSION_FILE = 'runtime-session.json';

interface StrippableRuntimeSession {
  panels?: Array<{ id: string; type?: string }>;
  layout?: Array<{ i?: string }>;
  selectedPanelId?: string | null;
  canvasItems?: unknown[];
  connections?: Array<{ fromId: string; toId: string }>;
  nodeLayers?: Record<string, number>;
  layoutMode?: 'auto' | 'manual';
}

export class RuntimeSessionStore {
  private readonly pending = new Map<string, RuntimeSession>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  async load(projectPath: string): Promise<RuntimeSession | null> {
    const filePath = this.resolveFile(projectPath);
    try {
      const document = PersistedRuntimeSessionSchema.parse(
        JSON.parse(await fs.promises.readFile(filePath, 'utf-8'))
      );
      const session = document.session as RuntimeSession;
      return Array.isArray(session.layout)
        ? { ...session, layout: migrateLayoutToPixels(session.layout) }
        : session;
    } catch (error) {
      if (isNodeError(error, 'ENOENT')) return null;
      throw new Error(`Failed to load runtime session: ${getErrorMessage(error)}`);
    }
  }

  scheduleSave(projectPath: string, session: unknown, delayMs = 250): void {
    const normalized = this.normalizeSession(session);
    this.pending.set(projectPath, normalized);
    const currentTimer = this.timers.get(projectPath);
    if (currentTimer) clearTimeout(currentTimer);
    this.timers.set(projectPath, setTimeout(() => {
      this.timers.delete(projectPath);
      try {
        this.flushProjectSync(projectPath);
      } catch (error) {
        console.error(`Failed to persist runtime session for ${projectPath}:`, error);
      }
    }, delayMs));
  }

  flushAllSync(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const projectPath of Array.from(this.pending.keys())) this.flushProjectSync(projectPath);
  }

  private flushProjectSync(projectPath: string): void {
    const session = this.pending.get(projectPath);
    if (!session) return;
    this.pending.delete(projectPath);
    this.writeDocumentSync(projectPath, session);
  }

  private normalizeSession(session: unknown): RuntimeSession {
    const jsonSafe = JSON.parse(JSON.stringify(session, (_key, value) => (
      typeof value === 'number' && !Number.isFinite(value) ? 0 : value
    ))) as StrippableRuntimeSession;
    return RuntimeSessionSchema.parse(this.stripTerminalPanels(jsonSafe)) as RuntimeSession;
  }

  private stripTerminalPanels(session: StrippableRuntimeSession): StrippableRuntimeSession {
    const panels = Array.isArray(session.panels) ? session.panels : [];
    const terminalIds = new Set(panels.filter((panel) => panel.type === 'shell').map((panel) => panel.id));
    if (terminalIds.size === 0) return session;

    return {
      ...session,
      panels: panels.filter((panel) => !terminalIds.has(panel.id)),
      layout: Array.isArray(session.layout)
        ? session.layout.filter((item) => item.i && !terminalIds.has(item.i))
        : session.layout,
      selectedPanelId: session.selectedPanelId && terminalIds.has(session.selectedPanelId)
        ? null
        : session.selectedPanelId,
      connections: Array.isArray(session.connections)
        ? session.connections.filter((connection) =>
            !terminalIds.has(connection.fromId) && !terminalIds.has(connection.toId))
        : session.connections,
      nodeLayers: session.nodeLayers
        ? Object.fromEntries(Object.entries(session.nodeLayers).filter(([id]) => !terminalIds.has(id)))
        : undefined
    };
  }

  private writeDocumentSync(projectPath: string, session: RuntimeSession): void {
    const filePath = this.resolveFile(projectPath);
    const document = this.createDocument(projectPath, session);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, 'utf-8');
    fs.renameSync(temporaryPath, filePath);
  }

  private createDocument(projectPath: string, session: RuntimeSession): PersistedRuntimeSession {
    return PersistedRuntimeSessionSchema.parse({
      schemaVersion: 1,
      projectPath: path.resolve(projectPath),
      updatedAt: new Date().toISOString(),
      session
    }) as PersistedRuntimeSession;
  }

  private resolveFile(projectPath: string): string {
    if (!projectPath?.trim()) throw new Error('projectPath is required.');
    return path.join(path.resolve(projectPath), '.terminus', 'state', RUNTIME_SESSION_FILE);
  }
}

function isNodeError(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && error.code === code;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}