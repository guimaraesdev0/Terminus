import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  getMemoryTypeMeta,
  MEMORY_TYPES,
  type MemoryNote,
  type MemorySummary,
  type MemoryType,
  type WriteMemoryPayload,
} from '../../domain/memory';

interface MemoryEditorProps {
  note: MemoryNote | null;
  allNotes: MemorySummary[];
  initialMode?: 'preview' | 'edit';
  saving?: boolean;
  onSave: (payload: WriteMemoryPayload) => Promise<void>;
  onDelete: (slug: string) => Promise<void>;
  onNavigateSlug: (slug: string) => void;
  onQuickLink: (fromSlug: string, toSlug: string) => Promise<void>;
}

/** Converts `[[slug]]` and `[[slug|Alias]]` outside fenced code blocks into `memory://slug` links. */
function preprocessWikilinks(markdown: string): string {
  const lines = markdown.split('\n');
  let inFence = false;
  return lines
    .map((line) => {
      if (line.trimStart().startsWith('```')) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, rawTarget, alias) => {
        const slug = String(rawTarget)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '');
        const label = (alias || rawTarget).trim();
        return `[${label}](memory://${slug})`;
      });
    })
    .join('\n');
}

export const MemoryEditor: React.FC<MemoryEditorProps> = ({
  note,
  allNotes,
  initialMode = 'preview',
  saving = false,
  onSave,
  onDelete,
  onNavigateSlug,
  onQuickLink,
}) => {
  const [mode, setMode] = useState<'preview' | 'edit'>(initialMode);
  const [title, setTitle] = useState('');
  const [memoryType, setMemoryType] = useState<MemoryType>('note');
  const [tagsInput, setTagsInput] = useState('');
  const [content, setContent] = useState('');
  const [dirty, setDirty] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [wikiSuggest, setWikiSuggest] = useState<{ query: string; startPos: number } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!note) {
      setTitle('');
      setMemoryType('note');
      setTagsInput('');
      setContent('');
      setDirty(false);
      return;
    }
    setTitle(note.title);
    setMemoryType(note.memoryType);
    setTagsInput(note.tags.join(', '));
    setContent(note.content);
    setDirty(false);
    setWikiSuggest(null);
    setLinkPickerOpen(false);
    setMode(note.content.trim().length === 0 ? 'edit' : initialMode);
  }, [note?.slug, note?.updatedAt, initialMode]);

  const renderedMarkdown = useMemo(() => preprocessWikilinks(content), [content]);

  const linkableNotes = useMemo(() => {
    if (!note) return [];
    const existing = new Set([note.slug, ...note.links]);
    return allNotes.filter((item) => !existing.has(item.slug));
  }, [allNotes, note]);

  const wikiSuggestions = useMemo(() => {
    if (!wikiSuggest || !note) return [];
    const q = wikiSuggest.query.toLowerCase();
    return allNotes
      .filter((item) => item.slug !== note.slug)
      .filter((item) => !q || item.slug.includes(q) || item.title.toLowerCase().includes(q))
      .slice(0, 6);
  }, [wikiSuggest, allNotes, note]);

  const handleSave = async () => {
    if (!note) return;
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await onSave({
      slug: note.slug,
      title: title.trim() || note.title,
      memoryType,
      tags,
      content,
      author: 'human',
    });
    setDirty(false);
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setContent(val);
    setDirty(true);

    const cursor = e.target.selectionStart ?? val.length;
    const before = val.slice(0, cursor);
    const openIdx = before.lastIndexOf('[[');
    const closeIdx = before.lastIndexOf(']]');
    if (openIdx > closeIdx && cursor - openIdx <= 40) {
      const q = before.slice(openIdx + 2);
      if (!q.includes('\n')) {
        setWikiSuggest({ query: q, startPos: openIdx });
        return;
      }
    }
    setWikiSuggest(null);
  };

  const insertWikilinkSuggestion = (targetSlug: string) => {
    if (!wikiSuggest || !textareaRef.current) return;
    const el = textareaRef.current;
    const cursor = el.selectionStart ?? content.length;
    const next = `${content.slice(0, wikiSuggest.startPos)}[[${targetSlug}]]${content.slice(cursor)}`;
    setContent(next);
    setDirty(true);
    setWikiSuggest(null);
    const nextCursor = wikiSuggest.startPos + targetSlug.length + 4;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void handleSave();
      return;
    }
    if (e.key === 'Escape' && wikiSuggest) {
      setWikiSuggest(null);
    }
  };

  if (!note) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-8 bg-panel/40">
        <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-fg-dim">
          // no memory selected
        </div>
        <div className="mt-2 text-[11px] text-fg-mid max-w-[260px] leading-relaxed">
          Select a node in the graph or a memory from the list to inspect its notes and links.
        </div>
      </div>
    );
  }

  const meta = getMemoryTypeMeta(memoryType);

  return (
    <div className="h-full flex flex-col bg-panel/50 overflow-hidden">
      {/* Header bar */}
      <div className="h-[40px] shrink-0 border-b border-line px-3.5 flex items-center gap-2 bg-panel">
        <span
          className={`text-[9px] font-mono uppercase tracking-[0.14em] px-1.5 py-0.5 border ${meta.badgeClass}`}
        >
          {meta.label}
        </span>
        <span className="text-[10px] font-mono text-fg-dim truncate" title={note.filePath}>
          [[{note.slug}]]
        </span>

        <div className="flex-1" />

        <div className="flex items-center border border-line-2 overflow-hidden">
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`h-[24px] px-2 text-[9px] font-mono uppercase tracking-[0.12em] cursor-pointer transition-colors ${
              mode === 'preview' ? 'bg-accent/15 text-accent' : 'text-fg-dim hover:text-fg'
            }`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`h-[24px] px-2 text-[9px] font-mono uppercase tracking-[0.12em] cursor-pointer transition-colors ${
              mode === 'edit' ? 'bg-accent/15 text-accent' : 'text-fg-dim hover:text-fg'
            }`}
          >
            Edit
          </button>
        </div>

        {(mode === 'edit' || dirty) && (
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="h-[24px] px-2.5 text-[9.5px] font-mono uppercase tracking-[0.12em] border border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'SAVING…' : dirty ? 'SAVE*' : 'SAVE'}
          </button>
        )}

        <button
          type="button"
          onClick={() => void onDelete(note.slug)}
          className="h-[24px] px-2 text-[9.5px] font-mono uppercase tracking-[0.12em] border border-line-2 text-fg-dim hover:text-err hover:border-err/40 cursor-pointer"
          title="Delete memory note"
        >
          DEL
        </button>
      </div>

      {/* Metadata strip */}
      {mode === 'edit' ? (
        <div className="shrink-0 border-b border-line px-4 py-3 flex flex-col gap-2 bg-panel/70">
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
            placeholder="Memory title"
            className="w-full bg-bg border border-line-2 px-2.5 py-1.5 text-[13px] font-medium text-fg outline-none focus:border-accent"
          />
          <div className="flex gap-2 items-center">
            <select
              value={memoryType}
              onChange={(e) => {
                setMemoryType(e.target.value as MemoryType);
                setDirty(true);
              }}
              className="bg-bg border border-line-2 px-2 py-1 text-[10px] font-mono uppercase text-fg outline-none focus:border-accent"
            >
              {MEMORY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              value={tagsInput}
              onChange={(e) => {
                setTagsInput(e.target.value);
                setDirty(true);
              }}
              placeholder="tags separated by comma (e.g. rust, auth, api)"
              className="flex-1 min-w-0 bg-bg border border-line-2 px-2.5 py-1 text-[10.5px] font-mono text-fg-mid outline-none focus:border-accent"
            />
          </div>
        </div>
      ) : (
        <div className="shrink-0 border-b border-line/70 px-4 py-3 bg-panel/40">
          <h2 className="text-[15px] font-semibold text-fg m-0 leading-snug">{note.title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[9.5px] font-mono text-fg-dim">
            <span>by {note.author}</span>
            <span>·</span>
            <span>{note.wordCount} words</span>
            <span>·</span>
            <span>{new Date(note.updatedAt).toLocaleString()}</span>
          </div>
          {note.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {note.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-1.5 py-0.5 text-[9px] font-mono bg-line-soft/40 border border-line text-fg-mid"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body area */}
      <div className="flex-1 min-h-0 relative overflow-y-auto">
        {mode === 'edit' ? (
          <div className="relative h-full flex flex-col">
            <textarea
              ref={textareaRef}
              value={content}
              onChange={handleContentChange}
              onKeyDown={handleEditorKeyDown}
              spellCheck={false}
              placeholder="Write distilled knowledge in Markdown. Type [[ to link another memory..."
              className="flex-1 w-full h-full p-4 bg-transparent text-fg font-mono text-[12px] leading-relaxed resize-none outline-none border-none"
            />
            {wikiSuggestions.length > 0 && (
              <div className="absolute left-4 bottom-3 z-30 w-[280px] bg-panel border border-accent/40 shadow-2xl py-1">
                <div className="px-2.5 py-1 text-[9px] font-mono uppercase tracking-[0.14em] text-fg-dim border-b border-line">
                  Link memory [[...]]
                </div>
                {wikiSuggestions.map((item) => (
                  <button
                    key={item.slug}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertWikilinkSuggestion(item.slug);
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-[10.5px] font-mono hover:bg-accent/15 hover:text-accent flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">{item.title}</span>
                    <span className="text-[9px] text-fg-dim shrink-0">{item.slug}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 text-[12.5px] leading-relaxed text-fg/90 space-y-3 memory-markdown">
            {content.trim() ? (
              <ReactMarkdown
                components={{
                  a: ({ href, children }) => {
                    if (href?.startsWith('memory://')) {
                      const targetSlug = href.replace('memory://', '');
                      return (
                        <button
                          type="button"
                          onClick={() => onNavigateSlug(targetSlug)}
                          className="inline px-1 py-0.5 mx-0.5 text-[11px] font-mono text-accent bg-accent/10 border border-accent/25 hover:bg-accent/20 cursor-pointer"
                        >
                          [[{children}]]
                        </button>
                      );
                    }
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent underline"
                      >
                        {children}
                      </a>
                    );
                  },
                  h1: ({ children }) => (
                    <h1 className="text-[16px] font-semibold text-fg border-b border-line pb-1 mt-4 mb-2">
                      {children}
                    </h1>
                  ),
                  h2: ({ children }) => (
                    <h2 className="text-[13.5px] font-semibold text-fg mt-4 mb-1.5">{children}</h2>
                  ),
                  h3: ({ children }) => (
                    <h3 className="text-[12.5px] font-medium text-fg mt-3 mb-1">{children}</h3>
                  ),
                  code: ({ children, className }) => {
                    const isBlock = Boolean(className);
                    if (isBlock) {
                      return (
                        <code className="block bg-bg border border-line p-3 text-[11px] font-mono overflow-x-auto text-fg">
                          {children}
                        </code>
                      );
                    }
                    return (
                      <code className="bg-bg/80 border border-line/70 px-1 py-0.5 text-[11px] font-mono text-accent">
                        {children}
                      </code>
                    );
                  },
                  ul: ({ children }) => <ul className="list-disc pl-5 space-y-1">{children}</ul>,
                  ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1">{children}</ol>,
                  blockquote: ({ children }) => (
                    <blockquote className="border-l-2 border-accent pl-3 text-fg-mid italic">
                      {children}
                    </blockquote>
                  ),
                }}
              >
                {renderedMarkdown}
              </ReactMarkdown>
            ) : (
              <div className="text-fg-dim text-[11px] font-mono italic">
                Empty note. Switch to Edit to start writing.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer connections (Outlinks & Backlinks) */}
      <div className="shrink-0 border-t border-line bg-panel px-3.5 py-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-[9px] font-mono uppercase tracking-[0.16em] text-fg-dim">
            Connections ({note.links.length} out · {note.backlinks.length} in)
          </span>
          <div className="relative">
            <button
              type="button"
              onClick={() => setLinkPickerOpen((v) => !v)}
              disabled={linkableNotes.length === 0}
              className="text-[9px] font-mono uppercase tracking-[0.12em] px-2 py-0.5 border border-line-2 text-fg-mid hover:text-accent hover:border-accent/40 disabled:opacity-40 cursor-pointer"
            >
              + Link Note
            </button>
            {linkPickerOpen && (
              <div className="absolute right-0 bottom-full mb-1 z-30 w-[230px] max-h-[180px] overflow-y-auto bg-panel border border-line shadow-2xl py-1">
                {linkableNotes.map((target) => (
                  <button
                    key={target.slug}
                    type="button"
                    onClick={() => {
                      setLinkPickerOpen(false);
                      void onQuickLink(note.slug, target.slug);
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-[10px] font-mono text-fg-mid hover:bg-accent/15 hover:text-accent truncate cursor-pointer"
                  >
                    [[{target.slug}]] · {target.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {(note.links.length > 0 || note.backlinks.length > 0) && (
          <div className="flex flex-wrap gap-1.5 max-h-[64px] overflow-y-auto">
            {note.links.map((slug) => (
              <button
                key={`out-${slug}`}
                type="button"
                onClick={() => onNavigateSlug(slug)}
                className="px-1.5 py-0.5 text-[9.5px] font-mono border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 cursor-pointer"
                title={`Outgoing link to ${slug}`}
              >
                -&gt; {slug}
              </button>
            ))}
            {note.backlinks.map((slug) => (
              <button
                key={`in-${slug}`}
                type="button"
                onClick={() => onNavigateSlug(slug)}
                className="px-1.5 py-0.5 text-[9.5px] font-mono border border-line-2 bg-line-soft/30 text-fg-mid hover:text-fg hover:border-fg-dim cursor-pointer"
                title={`Incoming backlink from ${slug}`}
              >
                &lt;- {slug}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
