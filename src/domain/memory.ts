export type MemoryType =
  | 'architecture'
  | 'decision'
  | 'bug'
  | 'pattern'
  | 'handoff'
  | 'note';

export const MEMORY_TYPES: MemoryType[] = [
  'architecture',
  'decision',
  'bug',
  'pattern',
  'handoff',
  'note',
];

export interface MemoryTypeMeta {
  type: MemoryType;
  label: string;
  color: string;
  badgeClass: string;
}

export const MEMORY_TYPE_META: Record<MemoryType, MemoryTypeMeta> = {
  architecture: {
    type: 'architecture',
    label: 'Architecture',
    color: '#a78bfa',
    badgeClass: 'text-[#a78bfa] border-[#a78bfa]/35 bg-[#a78bfa]/10',
  },
  decision: {
    type: 'decision',
    label: 'Decision',
    color: '#38bdf8',
    badgeClass: 'text-[#38bdf8] border-[#38bdf8]/35 bg-[#38bdf8]/10',
  },
  bug: {
    type: 'bug',
    label: 'Bug',
    color: '#f87171',
    badgeClass: 'text-[#f87171] border-[#f87171]/35 bg-[#f87171]/10',
  },
  pattern: {
    type: 'pattern',
    label: 'Pattern',
    color: '#34d399',
    badgeClass: 'text-[#34d399] border-[#34d399]/35 bg-[#34d399]/10',
  },
  handoff: {
    type: 'handoff',
    label: 'Handoff',
    color: '#fbbf24',
    badgeClass: 'text-[#fbbf24] border-[#fbbf24]/35 bg-[#fbbf24]/10',
  },
  note: {
    type: 'note',
    label: 'Note',
    color: '#a1a1aa',
    badgeClass: 'text-fg-mid border-line-2 bg-line-soft/30',
  },
};

export function getMemoryTypeMeta(type?: string): MemoryTypeMeta {
  const key = (type || 'note').toLowerCase() as MemoryType;
  return MEMORY_TYPE_META[key] || MEMORY_TYPE_META.note;
}

export interface MemoryNote {
  slug: string;
  title: string;
  memoryType: MemoryType;
  tags: string[];
  author: string;
  createdAt: string;
  updatedAt: string;
  content: string;
  links: string[];
  backlinks: string[];
  wordCount: number;
  filePath: string;
}

export interface MemorySummary {
  slug: string;
  title: string;
  memoryType: MemoryType;
  tags: string[];
  author: string;
  createdAt: string;
  updatedAt: string;
  links: string[];
  backlinks: string[];
  wordCount: number;
  excerpt: string;
}

export interface MemorySearchHit {
  slug: string;
  title: string;
  memoryType: MemoryType;
  tags: string[];
  author: string;
  updatedAt: string;
  score: number;
  snippet: string;
  links: string[];
  backlinks: string[];
}

export interface GraphNode {
  id: string;
  title: string;
  memoryType: MemoryType | 'ghost';
  tags: string[];
  degree: number;
  wordCount: number;
  updatedAt: string;
  ghost: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphStats {
  totalNotes: number;
  totalLinks: number;
  orphanCount: number;
  ghostCount: number;
  byType: Record<string, number>;
}

export interface MemoryGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: GraphStats;
}

export interface WriteMemoryPayload {
  slug: string;
  title?: string;
  memoryType?: MemoryType;
  tags?: string[];
  links?: string[];
  content: string;
  author?: string;
}
