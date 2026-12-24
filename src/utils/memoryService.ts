import type {
  MemoryGraph,
  MemoryNote,
  MemorySearchHit,
  MemorySummary,
  WriteMemoryPayload,
} from '../domain/memory';

function getIpc() {
  return (window as any).ipcRenderer;
}

export async function listMemories(
  projectPath: string,
  filterType?: string,
  filterTag?: string
): Promise<MemorySummary[]> {
  const ipc = getIpc();
  if (!ipc) return [];
  return ipc.invoke('memory-list', projectPath, filterType || null, filterTag || null);
}

export async function searchMemories(
  projectPath: string,
  query: string,
  filterType?: string,
  filterTag?: string,
  limit = 25
): Promise<MemorySearchHit[]> {
  const ipc = getIpc();
  if (!ipc) return [];
  return ipc.invoke(
    'memory-search',
    projectPath,
    query,
    filterType || null,
    filterTag || null,
    limit
  );
}

export async function readMemory(projectPath: string, slug: string): Promise<MemoryNote> {
  const ipc = getIpc();
  if (!ipc) throw new Error('IPC unavailable');
  return ipc.invoke('memory-read', projectPath, slug);
}

export async function writeMemory(
  projectPath: string,
  payload: WriteMemoryPayload
): Promise<MemoryNote> {
  const ipc = getIpc();
  if (!ipc) throw new Error('IPC unavailable');
  return ipc.invoke('memory-write', projectPath, payload);
}

export async function linkMemory(
  projectPath: string,
  fromSlug: string,
  toSlug: string
): Promise<MemoryNote> {
  const ipc = getIpc();
  if (!ipc) throw new Error('IPC unavailable');
  return ipc.invoke('memory-link', projectPath, fromSlug, toSlug);
}

export async function deleteMemory(
  projectPath: string,
  slug: string
): Promise<{ deleted: boolean; slug: string; affectedBacklinks: string[] }> {
  const ipc = getIpc();
  if (!ipc) throw new Error('IPC unavailable');
  return ipc.invoke('memory-delete', projectPath, slug);
}

export async function getMemoryGraph(projectPath: string): Promise<MemoryGraph> {
  const ipc = getIpc();
  if (!ipc) {
    return {
      nodes: [],
      edges: [],
      stats: { totalNotes: 0, totalLinks: 0, orphanCount: 0, ghostCount: 0, byType: {} },
    };
  }
  return ipc.invoke('memory-graph', projectPath);
}

export async function createMemoryHandoff(
  projectPath: string,
  payload: { summary: string; nextSteps?: string; files?: string[]; links?: string[] }
): Promise<MemoryNote> {
  const ipc = getIpc();
  if (!ipc) throw new Error('IPC unavailable');
  return ipc.invoke('memory-handoff', projectPath, payload);
}

export async function openMemoryFolder(
  projectPath: string
): Promise<{ success: boolean; path: string }> {
  const ipc = getIpc();
  if (!ipc) return { success: false, path: '' };
  return ipc.invoke('memory-open-folder', projectPath);
}

export function onMemoryUpdated(
  handler: (event: { projectPath?: string; slug?: string }) => void
): () => void {
  const ipc = getIpc();
  if (!ipc?.on) return () => {};
  const wrapped = (_evt: any, payload: { projectPath?: string; slug?: string }) => {
    handler(payload || {});
  };
  ipc.on('memory-updated', wrapped);
  return () => {
    ipc.off?.('memory-updated', wrapped);
  };
}
