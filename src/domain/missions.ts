import { z } from 'zod';

export const MissionStatusSchema = z.enum([
  'draft',
  'ready',
  'running',
  'paused',
  'blocked',
  'completed',
  'failed',
  'cancelled'
]);

export const MissionPrioritySchema = z.enum(['low', 'normal', 'high', 'critical']);

export const MissionTaskStatusSchema = z.enum([
  'queued',
  'dispatched',
  'running',
  'waiting',
  'blocked',
  'completed',
  'failed',
  'cancelled'
]);

export const MissionTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  instructions: z.string().min(1),
  assignedNodeId: z.string().min(1).optional(),
  dependsOn: z.array(z.string().min(1)).default([]),
  status: MissionTaskStatusSchema,
  evidence: z.array(z.string()).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export const MissionReportSchema = z.object({
  id: z.string().min(1),
  summary: z.string().min(1),
  outcome: z.enum(['completed', 'failed', 'blocked']),
  evidence: z.array(z.string()).default([]),
  submittedBy: z.string().min(1),
  createdAt: z.string().datetime()
});

export const MissionSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  objective: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)),
  priority: MissionPrioritySchema,
  status: MissionStatusSchema,
  workflowId: z.string().min(1).optional(),
  orchestratorNodeId: z.string().min(1).optional(),
  tasks: z.array(MissionTaskSchema),
  reports: z.array(MissionReportSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  createdBy: z.string().min(1),
  updatedBy: z.string().min(1),
  revision: z.number().int().positive()
});

export const CreateMissionInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  objective: z.string().trim().min(1).max(20_000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(2_000)).max(100).default([]),
  priority: MissionPrioritySchema.default('normal')
});

export const UpdateMissionInputSchema = CreateMissionInputSchema.partial();

export const CreateMissionTaskInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  instructions: z.string().trim().min(1).max(20_000),
  assignedNodeId: z.string().trim().min(1).optional(),
  dependsOn: z.array(z.string().trim().min(1)).max(100).default([])
});

export const UpdateMissionTaskInputSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  instructions: z.string().trim().min(1).max(20_000).optional(),
  assignedNodeId: z.string().trim().min(1).nullable().optional(),
  dependsOn: z.array(z.string().trim().min(1)).max(100).optional(),
  status: MissionTaskStatusSchema.optional(),
  evidence: z.array(z.string().max(4_000)).max(100).optional()
});

export const SubmitMissionReportInputSchema = z.object({
  summary: z.string().trim().min(1).max(40_000),
  outcome: z.enum(['completed', 'failed', 'blocked']),
  evidence: z.array(z.string().max(4_000)).max(200).default([])
});

export type MissionStatus = z.infer<typeof MissionStatusSchema>;
export type MissionPriority = z.infer<typeof MissionPrioritySchema>;
export type MissionTaskStatus = z.infer<typeof MissionTaskStatusSchema>;
export type MissionTask = z.infer<typeof MissionTaskSchema>;
export type MissionReport = z.infer<typeof MissionReportSchema>;
export type Mission = z.infer<typeof MissionSchema>;
export type CreateMissionInput = z.infer<typeof CreateMissionInputSchema>;
export type UpdateMissionInput = z.infer<typeof UpdateMissionInputSchema>;
export type CreateMissionTaskInput = z.infer<typeof CreateMissionTaskInputSchema>;
export type UpdateMissionTaskInput = z.infer<typeof UpdateMissionTaskInputSchema>;
export type SubmitMissionReportInput = z.infer<typeof SubmitMissionReportInputSchema>;

export interface ActiveMissionState {
  schemaVersion: 1;
  missionId: string | null;
  selectedAt: string;
  selectedBy: string;
}

export const MISSION_STATUS_TRANSITIONS: Record<MissionStatus, MissionStatus[]> = {
  draft: ['ready', 'cancelled'],
  ready: ['running', 'cancelled'],
  running: ['paused', 'blocked', 'completed', 'failed', 'cancelled'],
  paused: ['running', 'cancelled'],
  blocked: ['running', 'failed', 'cancelled'],
  completed: [],
  failed: ['ready', 'running', 'cancelled'],
  cancelled: []
};
