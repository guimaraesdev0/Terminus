import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { AgentPanel } from './TerminalPanel';

const MIN_NOTEPAD_WIDTH = 260;
const MIN_NOTEPAD_HEIGHT = 160;
const MAX_NOTEPAD_SIZE = 4000;

interface NotepadPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  panel: AgentPanel;
  isSelected?: boolean;
  onClose: (id: string) => void;
  onToggleSize?: (panelId: string) => void;
  onResize?: (panelId: string, width: number, height: number, deltaX: number, deltaY: number) => void;
  onSelectPanel?: (panelId: string) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onContentChange?: (panelId: string, content: string) => void;
  onTitleChange?: (panelId: string, title: string) => void;
}

export const NotepadPanel = React.memo(React.forwardRef<HTMLDivElement, NotepadPanelProps>(({
  panel,
  isSelected = false,
  onClose,
  onToggleSize: _onToggleSize,
  onResize,
  onSelectPanel,
  onContextMenu,
  onContentChange,
  onTitleChange,
  className = '',
  style,
  ...rest
}, ref) => {
  const [content, setContent] = useState(panel.metadata.notepad_content || '');
  const [title, setTitle] = useState(panel.metadata.notepad_title || panel.name || 'Notepad');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isPointerResizing, setIsPointerResizing] = useState(false);

  const panelRootRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Synchronize incoming metadata updates (e.g. from CLI or other terminals)
  useEffect(() => {
    if (panel.metadata.notepad_content !== undefined && panel.metadata.notepad_content !== content) {
      setContent(panel.metadata.notepad_content);
    }
  }, [panel.metadata.notepad_content]);

  useEffect(() => {
    const nextTitle = panel.metadata.notepad_title || panel.name || 'Notepad';
    if (nextTitle !== title && !isEditingTitle) {
      setTitle(nextTitle);
    }
  }, [panel.metadata.notepad_title, panel.name, isEditingTitle]);

  useEffect(() => {
    return () => resizeCleanupRef.current?.();
  }, []);

  const assignRootRef = (node: HTMLDivElement | null) => {
    panelRootRef.current = node;
    if (typeof ref === 'function') {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  };

  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextValue = e.target.value;
    setContent(nextValue);
    onContentChange?.(panel.id, nextValue);
  };

  const handleTitleSubmit = () => {
    setIsEditingTitle(false);
    const trimmed = title.trim() || 'Notepad';
    setTitle(trimmed);
    onTitleChange?.(panel.id, trimmed);
  };

  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleTitleSubmit();
    } else if (e.key === 'Escape') {
      setIsEditingTitle(false);
      setTitle(panel.metadata.notepad_title || panel.name || 'Notepad');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab key inserts 2 spaces
    if (e.key === 'Tab') {
      e.preventDefault();
      const textarea = textareaRef.current;
      if (!textarea) return;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const nextValue = content.substring(0, start) + '  ' + content.substring(end);
      setContent(nextValue);
      onContentChange?.(panel.id, nextValue);
      // Move cursor after the 2 spaces
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  };

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }, [content]);

  const startFreeResize = (event: React.PointerEvent, direction: string) => {
    if (event.button !== 0 || !panelRootRef.current || !onResize) return;
    if (event.ctrlKey || event.metaKey || event.isPrimary === false) return;
    event.preventDefault();
    event.stopPropagation();
    resizeCleanupRef.current?.();

    const node = panelRootRef.current;
    const bounds = node.getBoundingClientRect();
    const startWidth = Math.max(MIN_NOTEPAD_WIDTH, node.offsetWidth || bounds.width || 440);
    const startHeight = Math.max(MIN_NOTEPAD_HEIGHT, node.offsetHeight || bounds.height || 320);
    const rawScale = bounds.width && startWidth ? bounds.width / startWidth : 1;
    const scale = (rawScale && Number.isFinite(rawScale) && rawScale > 0.05) ? rawScale : 1;
    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;

    const horizontal = direction.includes('e') ? 1 : direction.includes('w') ? -1 : 0;
    const vertical = direction.includes('s') ? 1 : direction.includes('n') ? -1 : 0;

    setIsPointerResizing(true);
    try {
      node.setPointerCapture(pointerId);
    } catch {
      // Pointer capture might fail if pointer is released immediately
    }

    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const width = Math.round(Math.min(MAX_NOTEPAD_SIZE, Math.max(MIN_NOTEPAD_WIDTH, startWidth + horizontal * (next.clientX - startX) / scale)));
      const height = Math.round(Math.min(MAX_NOTEPAD_SIZE, Math.max(MIN_NOTEPAD_HEIGHT, startHeight + vertical * (next.clientY - startY) / scale)));
      onResize(panel.id, width, height, horizontal < 0 ? startWidth - width : 0, vertical < 0 ? startHeight - height : 0);
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', cancel);
      if (node.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId);
      resizeCleanupRef.current = null;
    };

    const finish = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      move(next);
      cleanup();
      setIsPointerResizing(false);
    };

    const cancel = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      cleanup();
      setIsPointerResizing(false);
    };

    resizeCleanupRef.current = cleanup;
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', cancel);
  };

  const lineCount = content ? content.split('\n').length : 0;
  const charCount = content.length;

  return (
    <div
      ref={assignRootRef}
      style={style}
      className={`flex h-full w-full flex-col overflow-hidden rounded-[2px] border bg-panel terminal-panel-container ${
        isSelected ? 'border-accent shadow-[0_0_0_1px_color-mix(in_srgb,var(--theme-accent)_30%,transparent)]' : 'border-line'
      } ${className}`}
      {...rest}
    >
      <header
        className="terminal-panel-drag-handle h-[28px] shrink-0 border-b border-line flex items-center px-3 gap-2 bg-panel cursor-grab active:cursor-grabbing group select-none"
        onContextMenu={onContextMenu}
        onClick={() => onSelectPanel?.(panel.id)}
      >
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent shadow-[0_0_6px_var(--theme-accent)] select-none mr-0.5" />
        {isEditingTitle ? (
          <input
            ref={titleInputRef}
            type="text"
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onBlur={handleTitleSubmit}
            onKeyDown={handleTitleKeyDown}
            className="text-[11px] text-fg font-medium bg-bg border border-accent px-1.5 py-0.5 rounded-[2px] outline-none max-w-[180px]"
          />
        ) : (
          <span
            className="text-[11px] text-fg font-medium tracking-[0.05em] cursor-pointer hover:text-accent transition-colors truncate max-w-[200px]"
            title="Double-click to rename"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setIsEditingTitle(true);
            }}
          >
            {title}
          </span>
        )}

        <span className="text-[8px] text-accent/80 border border-accent/30 px-1 py-0.5 font-mono uppercase">
          NOTEPAD
        </span>
        <span className="text-[9px] text-accent/50 font-mono tracking-normal ml-0.5 lowercase">
          [{panel.id}]
        </span>

        <div className="flex-1" />

        <div className="flex items-center gap-2 text-fg-dim">
          <button
            type="button"
            onClick={handleCopy}
            className="text-[10px] hover:text-fg font-mono transition-colors cursor-pointer px-1 py-0.5"
            title="Copy content"
          >
            {copied ? '✓' : '⧉'}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onClose(panel.id);
            }}
            className="hover:text-fg text-[14px] leading-none"
            title="Close notepad"
          >
            ×
          </button>
        </div>
      </header>

      {/* Editor Body */}
      <div className="flex-1 flex flex-col min-h-0 bg-panel relative overflow-hidden">
        <textarea
          ref={textareaRef}
          value={content}
          onChange={handleContentChange}
          onKeyDown={handleKeyDown}
          onFocus={() => onSelectPanel?.(panel.id)}
          placeholder="To-do list, notes, user prompt, or plans...&#10;Connected terminals and agents can read and edit this notepad."
          spellCheck={false}
          className="flex-1 w-full h-full p-3 bg-transparent text-fg font-mono text-[11px] leading-relaxed resize-none outline-none border-none selection:bg-accent/30 placeholder:text-fg-dim/40 placeholder:font-mono"
        />

        {/* Footer info bar */}
        <div className="h-[20px] shrink-0 border-t border-line/50 flex items-center px-3 bg-panel/60 text-[9px] font-mono text-fg-dim select-none justify-between">
          <span>{lineCount} {lineCount === 1 ? 'line' : 'lines'} • {charCount} chars</span>
          <span className="text-accent/60 tracking-wider uppercase">shared text node</span>
        </div>
      </div>

      {/* Invisible overlay while pointer-resizing */}
      {isPointerResizing && (
        <div className="absolute inset-0 z-[200] bg-transparent cursor-grabbing pointer-events-auto" />
      )}

      {/* Free resizing handles in 8 directions */}
      {['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].map((direction) => (
        <button
          key={direction}
          type="button"
          aria-label={`Resize panel ${direction}`}
          title="Resize window"
          className={`panel-edge-resize browser-edge-resize browser-edge-resize-${direction}`}
          onPointerDown={(event) => startFreeResize(event, direction)}
        />
      ))}
    </div>
  );
}));

NotepadPanel.displayName = 'NotepadPanel';
