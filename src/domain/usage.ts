import { z } from 'zod';

export const NodeTokenUsageSchema = z.object({
  nodeId: z.string().min(1),
  nodeName: z.string().min(1),
  role: z.enum(['shell', 'worker', 'orchestrator']),
  provider: z.string(),
  model: z.string(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
  cachedTokens: z.number().nonnegative().optional(),
  cachedReadTokens: z.number().nonnegative().optional(),
  cachedWriteTokens: z.number().nonnegative().optional(),
  reasoningTokens: z.number().nonnegative().optional(),
  lastContextTokens: z.number().nonnegative().optional(),
  totalTokens: z.number().nonnegative(),
  status: z.enum(['running', 'idle', 'stopped']).optional(),
  lastUpdated: z.number()
});
export type NodeTokenUsage = z.infer<typeof NodeTokenUsageSchema>;

export const ProviderTokenUsageSchema = z.object({
  provider: z.string(),
  model: z.string().optional(),
  nodeCount: z.number().nonnegative(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
  cachedTokens: z.number().nonnegative().optional(),
  cachedReadTokens: z.number().nonnegative().optional(),
  cachedWriteTokens: z.number().nonnegative().optional(),
  reasoningTokens: z.number().nonnegative().optional(),
  totalTokens: z.number().nonnegative()
});
export type ProviderTokenUsage = z.infer<typeof ProviderTokenUsageSchema>;

export const ProjectTokenUsageSchema = z.object({
  projectPath: z.string().min(1),
  totalTokens: z.number().nonnegative(),
  inputTokens: z.number().nonnegative(),
  outputTokens: z.number().nonnegative(),
  cachedTokens: z.number().nonnegative().optional(),
  cachedReadTokens: z.number().nonnegative().optional(),
  cachedWriteTokens: z.number().nonnegative().optional(),
  reasoningTokens: z.number().nonnegative().optional(),
  nodes: z.record(z.string(), NodeTokenUsageSchema),
  byProvider: z.record(z.string(), ProviderTokenUsageSchema),
  lastUpdated: z.number()
});
export type ProjectTokenUsage = z.infer<typeof ProjectTokenUsageSchema>;

export const createEmptyProjectUsage = (projectPath: string): ProjectTokenUsage => ({
  projectPath,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  reasoningTokens: 0,
  nodes: {},
  byProvider: {},
  lastUpdated: Date.now()
});

export function formatTokenCount(tokens: number): string {
  if (tokens <= 0) return '0';
  if (tokens >= 1_000_000) {
    const val = (tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 1 : 2);
    return `${val.replace(/\.0$/, '')}M`;
  }
  if (tokens >= 1_000) {
    const val = (tokens / 1_000).toFixed(tokens >= 10_000 ? 1 : 2);
    return `${val.replace(/\.0$/, '')}K`;
  }
  return String(tokens);
}
