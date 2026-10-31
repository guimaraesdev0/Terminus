import { z } from 'zod';
import type { LayoutItem } from 'react-grid-layout';
import { BrowserSettingsSchema } from './browser';
import { AgentProfileSnapshotSchema } from './agentProfiles';

export const AgentRuntimeRoleSchema = z.enum(['shell', 'worker', 'orchestrator']);
export type AgentRuntimeRole = z.infer<typeof AgentRuntimeRoleSchema>;

export const AgentProviderSchema = z.enum(['codex', 'claude', 'gemini', 'antigravity', 'opencode', 'kimi', 'cursor', 'grok', 'copilot', 'custom']);
export type AgentProvider = z.infer<typeof AgentProviderSchema>;
export const AGENT_PROVIDER_OPTIONS: Array<{ value: AgentProvider; label: string; command: string }> = [
  { value: 'codex', label: 'Codex', command: 'codex' },
  { value: 'claude', label: 'Claude Code', command: 'claude' },
  { value: 'gemini', label: 'Gemini CLI', command: 'gemini' },
  { value: 'antigravity', label: 'Antigravity (agy)', command: 'agy' },
  { value: 'opencode', label: 'OpenCode', command: 'opencode' },
  { value: 'kimi', label: 'Kimi Code', command: 'kimi' },
  { value: 'cursor', label: 'Cursor Agent', command: 'cursor-agent' },
  { value: 'grok', label: 'Grok Build', command: 'grok' },
  { value: 'copilot', label: 'Copilot CLI', command: 'copilot' },
  { value: 'custom', label: 'Custom', command: '' }
];

export const RuntimePanelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(['run', 'wait', 'on', 'idle']),
  logs: z.string(),
  type: z.enum(['shell', 'chromium', 'android', 'notepad']),
  metadata: z.object({
    initial_command: z.string().optional(),
    initial_target: z.string().optional(),
    browser_settings: BrowserSettingsSchema.optional(),
    os: z.string().optional(),
    runtime_role: AgentRuntimeRoleSchema.optional(),
    agent_provider: AgentProviderSchema.optional(),
    agent_command: z.string().optional(),
    agent_profile_id: z.string().uuid().optional(),
    agent_profile_snapshot: AgentProfileSnapshotSchema.optional(),
    // Harness conversation id, used to resume the agent after a restart.
    agent_session_id: z.string().optional(),
    // Android device nodes: adb serial and model of the device.
    android_serial: z.string().optional(),
    android_model: z.string().optional(),
    // Notepad node text content
    notepad_content: z.string().optional(),
    notepad_title: z.string().optional()
  }),
  span: z.enum(['normal', 'wide', 'tall', 'full']).optional(),
  colSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
  width: z.number().positive().finite().optional(),
  height: z.number().positive().finite().optional(),
  customized: z.boolean().optional()
});
export type RuntimePanel = z.infer<typeof RuntimePanelSchema>;

export const RuntimeCanvasItemSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['comment', 'text', 'link']),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().positive().finite(),
  h: z.number().positive().finite(),
  text: z.string(),
  url: z.string().optional(),
  zIndex: z.number().finite().optional(),
  fontSize: z.number().positive().finite().optional(),
  fontFamily: z.string().optional(),
  color: z.string().optional()
});
export type RuntimeCanvasItem = z.infer<typeof RuntimeCanvasItemSchema>;

export const RuntimeConnectionSideSchema = z.enum(['top', 'bottom', 'left', 'right']);
export type RuntimeConnectionSide = z.infer<typeof RuntimeConnectionSideSchema>;

export const RuntimeConnectionSchema = z.object({
  id: z.string().min(1),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  fromSide: RuntimeConnectionSideSchema.optional(),
  toSide: RuntimeConnectionSideSchema.optional(),
  fromRatio: z.number().finite().optional(),
  toRatio: z.number().finite().optional()
}).refine((connection) => connection.fromId !== connection.toId, {
  message: 'A runtime connection cannot target its own source node.'
});
export type RuntimeConnection = z.infer<typeof RuntimeConnectionSchema>;

export const RuntimeLayoutItemSchema = z.object({
  i: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().positive().finite(),
  h: z.number().positive().finite(),
  minW: z.number().positive().finite().optional(),
  minH: z.number().positive().finite().optional(),
  maxW: z.number().positive().finite().optional(),
  maxH: z.number().positive().finite().optional(),
  static: z.boolean().optional(),
  isDraggable: z.boolean().optional(),
  isResizable: z.boolean().optional()
}).passthrough();

export const RuntimeSessionSchema = z.object({
  panels: z.array(RuntimePanelSchema),
  layout: z.array(RuntimeLayoutItemSchema),
  layoutMode: z.enum(['auto', 'manual']),
  selectedPanelId: z.string().nullable(),
  canvasItems: z.array(RuntimeCanvasItemSchema).optional(),
  connections: z.array(RuntimeConnectionSchema).optional(),
  nodeLayers: z.record(z.number().finite()).optional()
});
export interface RuntimeSession {
  panels: RuntimePanel[];
  layout: LayoutItem[];
  layoutMode: 'auto' | 'manual';
  selectedPanelId: string | null;
  canvasItems?: RuntimeCanvasItem[];
  connections?: RuntimeConnection[];
  nodeLayers?: Record<string, number>;
}

export const PersistedRuntimeSessionSchema = z.object({
  schemaVersion: z.literal(1),
  projectPath: z.string().min(1),
  updatedAt: z.string().datetime(),
  session: RuntimeSessionSchema
});
export interface PersistedRuntimeSession {
  schemaVersion: 1;
  projectPath: string;
  updatedAt: string;
  session: RuntimeSession;
}
