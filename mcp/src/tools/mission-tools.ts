import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TerminusMcpContext } from '../context.js';
import { textResult } from './helpers.js';

const missionStatus = z.enum([
  'draft',
  'ready',
  'running',
  'paused',
  'blocked',
  'completed',
  'failed',
  'cancelled'
]);

const taskStatus = z.enum([
  'queued',
  'dispatched',
  'running',
  'waiting',
  'blocked',
  'completed',
  'failed',
  'cancelled'
]);

const priority = z.enum(['low', 'normal', 'high', 'critical']);

export function registerMissionTools(server: McpServer, context: TerminusMcpContext) {
  const projectPath = () => context.services.project.resolveProjectPath();

  server.registerTool(
    'terminus_missions_list',
    {
      title: 'List Terminus Missions',
      description: 'List missions in the orchestrator project. The project scope is derived from this MCP session.',
      inputSchema: {
        status: missionStatus.optional()
      }
    },
    async ({ status }) => textResult(
      'terminus_missions_list',
      await context.services.runtime.listMissions(projectPath(), status)
    )
  );

  server.registerTool(
    'terminus_mission_get',
    {
      title: 'Get Terminus Mission',
      description: 'Read one mission, its acceptance criteria, tasks, reports, status, and revision.',
      inputSchema: {
        missionId: z.string().min(1)
      }
    },
    async ({ missionId }) => textResult(
      'terminus_mission_get',
      await context.services.runtime.getMission(projectPath(), missionId)
    )
  );

  server.registerTool(
    'terminus_mission_create',
    {
      title: 'Create Terminus Mission',
      description: 'Create a persisted mission in the current project.',
      inputSchema: {
        title: z.string().min(1).max(160),
        objective: z.string().min(1).max(20_000),
        acceptanceCriteria: z.array(z.string().min(1).max(2_000)).max(100).default([]),
        priority: priority.default('normal')
      }
    },
    async ({ title, objective, acceptanceCriteria, priority: missionPriority }) => textResult(
      'terminus_mission_create',
      await context.services.runtime.createMission(projectPath(), {
        title,
        objective,
        acceptanceCriteria,
        priority: missionPriority
      })
    )
  );

  server.registerTool(
    'terminus_mission_update',
    {
      title: 'Update Terminus Mission',
      description: 'Update mission content using optimistic revision control.',
      inputSchema: {
        missionId: z.string().min(1),
        expectedRevision: z.number().int().positive(),
        title: z.string().min(1).max(160).optional(),
        objective: z.string().min(1).max(20_000).optional(),
        acceptanceCriteria: z.array(z.string().min(1).max(2_000)).max(100).optional(),
        priority: priority.optional()
      }
    },
    async ({ missionId, expectedRevision, ...patch }) => textResult(
      'terminus_mission_update',
      await context.services.runtime.updateMission(projectPath(), missionId, expectedRevision, patch)
    )
  );

  server.registerTool(
    'terminus_mission_get_active',
    {
      title: 'Get Active Terminus Mission',
      description: 'Read the mission currently selected for this orchestrator project.'
    },
    async () => textResult(
      'terminus_mission_get_active',
      await context.services.runtime.getActiveMission(projectPath())
    )
  );

  server.registerTool(
    'terminus_mission_set_active',
    {
      title: 'Set Active Terminus Mission',
      description: 'Select or clear the mission that should guide the orchestrator.',
      inputSchema: {
        missionId: z.string().min(1).nullable()
      }
    },
    async ({ missionId }) => textResult(
      'terminus_mission_set_active',
      await context.services.runtime.setActiveMission(projectPath(), missionId)
    )
  );

  server.registerTool(
    'terminus_mission_transition',
    {
      title: 'Transition Terminus Mission',
      description: 'Move a mission through its validated lifecycle using optimistic revision control.',
      inputSchema: {
        missionId: z.string().min(1),
        expectedRevision: z.number().int().positive(),
        status: missionStatus
      }
    },
    async ({ missionId, expectedRevision, status }) => textResult(
      'terminus_mission_transition',
      await context.services.runtime.transitionMission(projectPath(), missionId, expectedRevision, status)
    )
  );

  server.registerTool(
    'terminus_mission_task_create',
    {
      title: 'Create Mission Task',
      description: 'Create a structured task inside a mission for later dispatch to a connected worker node.',
      inputSchema: {
        missionId: z.string().min(1),
        expectedRevision: z.number().int().positive(),
        title: z.string().min(1).max(160),
        instructions: z.string().min(1).max(20_000),
        assignedNodeId: z.string().min(1).optional(),
        dependsOn: z.array(z.string().min(1)).max(100).default([])
      }
    },
    async ({ missionId, expectedRevision, title, instructions, assignedNodeId, dependsOn }) => textResult(
      'terminus_mission_task_create',
      await context.services.runtime.createMissionTask(projectPath(), missionId, expectedRevision, {
        title,
        instructions,
        assignedNodeId,
        dependsOn
      })
    )
  );

  server.registerTool(
    'terminus_mission_task_update',
    {
      title: 'Update Mission Task',
      description: 'Update assignment, state, instructions, dependencies, or evidence for one mission task.',
      inputSchema: {
        missionId: z.string().min(1),
        taskId: z.string().min(1),
        expectedRevision: z.number().int().positive(),
        title: z.string().min(1).max(160).optional(),
        instructions: z.string().min(1).max(20_000).optional(),
        assignedNodeId: z.string().min(1).nullable().optional(),
        dependsOn: z.array(z.string().min(1)).max(100).optional(),
        status: taskStatus.optional(),
        evidence: z.array(z.string().max(4_000)).max(100).optional()
      }
    },
    async ({ missionId, taskId, expectedRevision, ...patch }) => textResult(
      'terminus_mission_task_update',
      await context.services.runtime.updateMissionTask(projectPath(), missionId, taskId, expectedRevision, patch)
    )
  );

  server.registerTool(
    'terminus_mission_submit_report',
    {
      title: 'Submit Mission Report',
      description: 'Attach an orchestrator report and evidence to a mission without silently changing mission status.',
      inputSchema: {
        missionId: z.string().min(1),
        expectedRevision: z.number().int().positive(),
        summary: z.string().min(1).max(40_000),
        outcome: z.enum(['completed', 'failed', 'blocked']),
        evidence: z.array(z.string().max(4_000)).max(200).default([])
      }
    },
    async ({ missionId, expectedRevision, summary, outcome, evidence }) => textResult(
      'terminus_mission_submit_report',
      await context.services.runtime.submitMissionReport(projectPath(), missionId, expectedRevision, {
        summary,
        outcome,
        evidence
      })
    )
  );
}
