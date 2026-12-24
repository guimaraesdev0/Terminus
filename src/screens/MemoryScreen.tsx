import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar, type AppTab } from '../components/layout/Topbar';
import { Statusbar } from '../components/layout/Statusbar';
import { MemoryGraph } from '../components/memory/MemoryGraph';
import { MemoryEditor } from '../components/memory/MemoryEditor';
import type { Project } from '../utils/projectService';
import {
  getMemoryTypeMeta,
  MEMORY_TYPES,
  type GraphNode,
  type MemoryGraph as MemoryGraphData,
  type MemoryNote,
  type MemorySummary,
  type MemoryType,
  type WriteMemoryPayload,
} from '../domain/memory';
import {
  deleteMemory,
  getMemoryGraph,
  linkMemory,
  listMemories,
  onMemoryUpdated,
  openMemoryFolder,
  readMemory,
  searchMemories,
  writeMemory,
} from '../utils/memoryService';

interface MemoryScreenProps {
  project: Project;
  onNavigate: (screen: AppTab) => void;
  totalPanelsCount?: number;
  totalTokens?: number;
  onCloseProject?: () => void;
  onOpenUsage?: () => void;
}

type LayoutMode = 'split' | 'graph' | 'editor';

function slugifyTitle(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export const MemoryScreen: React.FC<MemoryScreenProps> = ({
  project,
  onNavigate,
  totalPanelsCount = 0,
  totalTokens = 0,
  onCloseProject,
  onOpenUsage,
}) => {
  const [memories, setMemories] = useState<MemorySummary[]>([]);
  const [graph, setGraph] = useState<MemoryGraphData>({
    nodes: [],
    edges: [],
    stats: { totalNotes: 0, totalLinks: 0, orphanCount: 0, ghostCount: 0, byType: {} },
  });
  const [selectedNote, setSelectedNote] = useState<MemoryNote | null>(null);
  const [editorInitialMode, setEditorInitialMode] = useState<'preview' | 'edit'>('preview');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHitSlugs, setSearchHitSlugs] = useState<Set<string> | null>(null);
  const [searchSnippets, setSearchSnippets] = useState<Record<string, string>>({});
  const [typeFilter, setTypeFilter] = useState<'all' | MemoryType>('all');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('split');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newSlugEdited, setNewSlugEdited] = useState(false);
  const [newType, setNewType] = useState<MemoryType>('note');
  const [newTags, setNewTags] = useState('');

  // Custom context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    slug?: string;
    ghost?: boolean;
    fitGraph?: () => void;
  } | null>(null);

  const loadAll = useCallback(
    async (preserveSelection = true) => {
      try {
        setError(null);
        const [items, graphData] = await Promise.all([
          listMemories(project.pt),
          getMemoryGraph(project.pt),
        ]);
        setMemories(items);
        setGraph(graphData);

        if (preserveSelection) {
          setSelectedNote((current) => {
            if (!current) return null;
            if (!items.some((i) => i.slug === current.slug)) return null;
            void readMemory(project.pt, current.slug)
              .then((fresh) => setSelectedNote(fresh))
              .catch(() => undefined);
            return current;
          });
        }
      } catch (err: any) {
        setError(err?.message || String(err));
      } finally {
        setLoading(false);
      }
    },
    [project.pt]
  );

  useEffect(() => {
    setLoading(true);
    setSelectedNote(null);
    void loadAll(false);
  }, [project.pt, loadAll]);

  // Live refresh when an agent or another action updates project memory
  useEffect(() => {
    return onMemoryUpdated(() => {
      void loadAll(true);
    });
  }, [loadAll]);

  // Ranked search via Rust backend
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q && typeFilter === 'all') {
      setSearchHitSlugs(null);
      setSearchSnippets({});
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void searchMemories(
        project.pt,
        q,
        typeFilter === 'all' ? undefined : typeFilter,
        undefined,
        50
      )
        .then((hits) => {
          if (cancelled) return;
          setSearchHitSlugs(new Set(hits.map((h) => h.slug)));
          const map: Record<string, string> = {};
          for (const h of hits) map[h.slug] = h.snippet;
          setSearchSnippets(map);
        })
        .catch(() => {
          if (!cancelled) setSearchHitSlugs(null);
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [project.pt, searchQuery, typeFilter]);

  const visibleMemories = useMemo(() => {
    return memories.filter((item) => {
      if (typeFilter !== 'all' && item.memoryType !== typeFilter) return false;
      if (searchHitSlugs && !searchHitSlugs.has(item.slug)) return false;
      return true;
    });
  }, [memories, typeFilter, searchHitSlugs]);

  const openCreateModal = (prefillSlug = '') => {
    const clean = slugifyTitle(prefillSlug);
    const titleGuess = clean
      ? clean
          .split('-')
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
          .join(' ')
      : '';
    setNewTitle(titleGuess);
    setNewSlug(clean);
    setNewSlugEdited(Boolean(clean));
    setNewType('note');
    setNewTags('');
    setCreateOpen(true);
  };

  const handleOpenSlug = async (slug: string, initialMode: 'preview' | 'edit' = 'preview') => {
    try {
      const note = await readMemory(project.pt, slug);
      setEditorInitialMode(initialMode);
      setSelectedNote(note);
      if (layoutMode === 'graph') {
        setLayoutMode('split');
      }
    } catch {
      openCreateModal(slug);
    }
  };

  const handleSelectGraphNode = (node: GraphNode) => {
    if (node.ghost) {
      openCreateModal(node.id);
      return;
    }
    void handleOpenSlug(node.id, 'preview');
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSlug = slugifyTitle(newSlug || newTitle);
    if (!resolvedSlug) return;
    setSaving(true);
    try {
      const tags = newTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await writeMemory(project.pt, {
        slug: resolvedSlug,
        title: newTitle.trim() || resolvedSlug,
        memoryType: newType,
        tags,
        content: `# ${newTitle.trim() || resolvedSlug}\n\n`,
        author: 'human',
      });
      setCreateOpen(false);
      setEditorInitialMode('edit');
      setSelectedNote(created);
      if (layoutMode === 'graph') setLayoutMode('split');
      await loadAll(false);
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNote = async (payload: WriteMemoryPayload) => {
    setSaving(true);
    try {
      const updated = await writeMemory(project.pt, payload);
      setSelectedNote(updated);
      await loadAll(false);
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleQuickLink = async (fromSlug: string, toSlug: string) => {
    setSaving(true);
    try {
      const updated = await linkMemory(project.pt, fromSlug, toSlug);
      setSelectedNote(updated);
      await loadAll(false);
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNote = async (slug: string) => {
    try {
      await deleteMemory(project.pt, slug);
      if (selectedNote?.slug === slug) {
        setSelectedNote(null);
      }
      await loadAll(false);
    } catch (err: any) {
      setError(err?.message || String(err));
    }
  };

  return (
    <div
      className="flex flex-col h-full overflow-hidden relative bg-bg text-fg"
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input, textarea')) return;
        e.preventDefault();
        setContextMenu(null);
      }}
    >
      <Titlebar />
      <Topbar
        activeTab="memory"
        onTabChange={onNavigate}
        mode="workspace"
        totalPanelsCount={totalPanelsCount}
        activeProject={project}
        onCloseProject={onCloseProject}
      />

      {/* Screen toolbar */}
      <div className="h-[38px] shrink-0 border-b border-line px-4 flex items-center gap-3 bg-panel/60">
        <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-fg-dim">
          // PROJECT MEMORY
        </span>
        <span className="text-[10px] font-mono text-fg-mid">
          <b className="text-fg font-normal">{graph.stats.totalNotes}</b> notes ·{' '}
          <b className="text-accent font-normal">{graph.stats.totalLinks}</b> links
        </span>

        {error && (
          <span className="text-[10px] font-mono text-err truncate max-w-[320px]">{error}</span>
        )}

        <div className="flex-1" />

        <div className="flex items-center border border-line-2 overflow-hidden">
          {(['split', 'graph', 'editor'] as LayoutMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setLayoutMode(mode)}
              className={`h-[24px] px-2.5 text-[9px] font-mono uppercase tracking-[0.14em] cursor-pointer transition-colors ${
                layoutMode === mode
                  ? 'bg-accent/15 text-accent'
                  : 'text-fg-dim hover:text-fg'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void openMemoryFolder(project.pt)}
          className="h-[24px] px-2.5 text-[9.5px] font-mono uppercase tracking-[0.12em] border border-line-2 text-fg-mid hover:text-fg hover:border-line cursor-pointer"
          title="Open Markdown folder (compatible with Obsidian)"
        >
          OPEN FOLDER
        </button>

        <button
          type="button"
          onClick={() => openCreateModal('')}
          className="h-[24px] px-3 text-[9.5px] font-mono uppercase tracking-[0.14em] border border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 cursor-pointer"
        >
          + NEW MEMORY
        </button>
      </div>

      {/* Main 3-pane body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left sidebar: search, filters & memory list */}
        <aside className="w-[270px] shrink-0 border-r border-line flex flex-col bg-panel/45 overflow-hidden">
          <div className="p-2.5 border-b border-line flex flex-col gap-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search memory, tags, links..."
              className="w-full h-[28px] bg-bg border border-line-2 px-2.5 text-[11px] font-mono text-fg outline-none focus:border-accent placeholder:text-fg-dim"
            />
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setTypeFilter('all')}
                className={`px-1.5 py-0.5 text-[8.5px] font-mono uppercase tracking-[0.1em] border cursor-pointer ${
                  typeFilter === 'all'
                    ? 'border-accent/50 bg-accent/15 text-accent'
                    : 'border-line text-fg-dim hover:text-fg'
                }`}
              >
                All
              </button>
              {MEMORY_TYPES.map((t) => {
                const meta = getMemoryTypeMeta(t);
                const active = typeFilter === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-1.5 py-0.5 text-[8.5px] font-mono uppercase tracking-[0.1em] border cursor-pointer flex items-center gap-1 ${
                      active
                        ? 'border-accent/50 bg-accent/15 text-fg'
                        : 'border-line text-fg-dim hover:text-fg'
                    }`}
                  >
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    {t.slice(0, 4)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-line/60">
            {loading ? (
              <div className="p-4 text-[10px] font-mono text-fg-dim">Loading memory…</div>
            ) : visibleMemories.length === 0 ? (
              <div className="p-4 text-[10.5px] font-mono text-fg-dim leading-relaxed">
                {memories.length === 0
                  ? 'No memories recorded yet. Click + NEW MEMORY or ask an agent to run terminus memory write.'
                  : 'No memories match the current filter.'}
              </div>
            ) : (
              visibleMemories.map((item) => {
                const meta = getMemoryTypeMeta(item.memoryType);
                const isSelected = selectedNote?.slug === item.slug;
                const totalLinks = item.links.length + item.backlinks.length;
                const snippet = searchSnippets[item.slug] || item.excerpt;

                return (
                  <button
                    key={item.slug}
                    type="button"
                    onClick={() => void handleOpenSlug(item.slug, 'preview')}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ x: e.clientX, y: e.clientY, slug: item.slug, ghost: false });
                    }}
                    className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-accent/12 border-l-2 border-accent'
                        : 'hover:bg-line-soft/30 border-l-2 border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span className="text-[11.5px] font-medium text-fg truncate">
                          {item.title}
                        </span>
                      </div>
                      <span className="text-[9px] font-mono text-fg-dim shrink-0">
                        {totalLinks}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[9.5px] font-mono text-fg-dim truncate">
                      [[{item.slug}]]
                    </div>
                    {snippet && (
                      <div className="mt-1 text-[10px] text-fg-mid line-clamp-2 leading-snug">
                        {snippet}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Center: Obsidian-style knowledge graph */}
        {layoutMode !== 'editor' && (
          <div
            className={`min-w-0 h-full ${
              layoutMode === 'split' ? 'flex-1 border-r border-line' : 'flex-1'
            }`}
          >
            <MemoryGraph
              graph={graph}
              selectedSlug={selectedNote?.slug || null}
              highlightedSlugs={searchHitSlugs}
              onSelectNode={handleSelectGraphNode}
              onContextMenuGraph={(e, node, fit) => {
                setContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  slug: node?.id,
                  ghost: node?.ghost,
                  fitGraph: fit,
                });
              }}
            />
          </div>
        )}

        {/* Right: Markdown preview & editor */}
        {layoutMode !== 'graph' && (
          <div
            className={`min-w-0 h-full ${
              layoutMode === 'split' ? 'w-[44%] min-w-[360px] max-w-[640px]' : 'flex-1'
            }`}
          >
            <MemoryEditor
              note={selectedNote}
              allNotes={memories}
              initialMode={editorInitialMode}
              saving={saving}
              onSave={handleSaveNote}
              onDelete={handleDeleteNote}
              onNavigateSlug={(slug) => void handleOpenSlug(slug, 'preview')}
              onQuickLink={handleQuickLink}
            />
          </div>
        )}
      </div>

      <Statusbar
        activeProject={project}
        onCloseProject={onCloseProject}
        totalTokens={totalTokens}
        onOpenUsage={onOpenUsage}
      />

      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-[70] bg-transparent"
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            className="fixed z-[75] min-w-[170px] bg-panel border border-line p-1 shadow-2xl flex flex-col gap-0.5"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            {contextMenu.slug ? (
              contextMenu.ghost ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenu.slug!;
                    setContextMenu(null);
                    openCreateModal(target);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                >
                  + CREATE [[{contextMenu.slug}]]
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = contextMenu.slug!;
                      setContextMenu(null);
                      void handleOpenSlug(target, 'preview');
                    }}
                    className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                  >
                    OPEN MEMORY
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = contextMenu.slug!;
                      setContextMenu(null);
                      void handleOpenSlug(target, 'edit');
                    }}
                    className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                  >
                    EDIT MEMORY
                  </button>
                  <div className="h-[1px] bg-line my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      const target = contextMenu.slug!;
                      setContextMenu(null);
                      void handleDeleteNote(target);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[10px] text-err hover:bg-err/10 font-mono tracking-wider uppercase cursor-pointer"
                  >
                    DELETE MEMORY
                  </button>
                </>
              )
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    openCreateModal('');
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                >
                  + NEW MEMORY
                </button>
                {contextMenu.fitGraph && (
                  <button
                    type="button"
                    onClick={() => {
                      const fit = contextMenu.fitGraph;
                      setContextMenu(null);
                      fit?.();
                    }}
                    className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                  >
                    FIT GRAPH TO VIEW
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    void openMemoryFolder(project.pt);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 font-mono tracking-wider uppercase cursor-pointer"
                >
                  OPEN FOLDER
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Create Memory Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-[80] bg-bg/80 backdrop-blur-sm flex items-center justify-center p-4"
          onMouseDown={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateSubmit}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-[440px] max-w-full bg-panel border border-line shadow-2xl p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between border-b border-line pb-2.5">
              <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-accent">
                // NEW MEMORY NOTE
              </span>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-fg-dim hover:text-fg text-[12px] font-mono cursor-pointer"
              >
                ×
              </button>
            </div>

            <div>
              <label className="block text-[9px] font-mono uppercase tracking-[0.15em] text-fg-dim mb-1">
                Title
              </label>
              <input
                autoFocus
                required
                value={newTitle}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                  if (!newSlugEdited) {
                    setNewSlug(slugifyTitle(e.target.value));
                  }
                }}
                placeholder="e.g. Rust HTTP Bridge Architecture"
                className="w-full bg-bg border border-line-2 px-2.5 py-2 text-[12px] text-fg outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[9px] font-mono uppercase tracking-[0.15em] text-fg-dim mb-1">
                  Slug ([[wikilink]])
                </label>
                <input
                  required
                  value={newSlug}
                  onChange={(e) => {
                    setNewSlugEdited(true);
                    setNewSlug(e.target.value);
                  }}
                  placeholder="rust-bridge-architecture"
                  className="w-full bg-bg border border-line-2 px-2.5 py-1.5 text-[11px] font-mono text-fg outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-[9px] font-mono uppercase tracking-[0.15em] text-fg-dim mb-1">
                  Type
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as MemoryType)}
                  className="w-full bg-bg border border-line-2 px-2 py-1.5 text-[11px] font-mono uppercase text-fg outline-none focus:border-accent"
                >
                  {MEMORY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[9px] font-mono uppercase tracking-[0.15em] text-fg-dim mb-1">
                Tags (comma separated)
              </label>
              <input
                value={newTags}
                onChange={(e) => setNewTags(e.target.value)}
                placeholder="rust, architecture, ipc"
                className="w-full bg-bg border border-line-2 px-2.5 py-1.5 text-[11px] font-mono text-fg outline-none focus:border-accent"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3 py-1.5 text-[10px] font-mono uppercase border border-line-2 text-fg-dim hover:text-fg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 text-[10px] font-mono uppercase border border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Creating…' : 'Create Note'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
