import { z } from 'zod';

export const AgentProfileInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  instructions: z.string().trim().min(1).max(16000)
});
export const AgentProfileSchema = AgentProfileInputSchema.extend({
  id: z.string().uuid(),
  revision: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export const AgentProfileSnapshotSchema = AgentProfileSchema.pick({ id: true, revision: true, name: true, description: true, instructions: true });
export type AgentProfile = z.infer<typeof AgentProfileSchema>;
export type AgentProfileInput = z.infer<typeof AgentProfileInputSchema>;
export type AgentProfileSnapshot = z.infer<typeof AgentProfileSnapshotSchema>;
