import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import { Project } from '../utils/projectService';
import { speechController } from '../utils/speechService';
import { getSpeechSettings } from '../utils/speechSettingsService';
import { CenterAlert } from '../components/ui/CenterAlert';
import { TextToolbar } from '../components/workspace/TextToolbar';
import { BrowserSettingsPanel } from '../components/workspace/BrowserSettingsPanel';
import { BROWSER_START_URL, DEFAULT_BROWSER_SETTINGS, type BrowserSettings } from '../domain/browser';
import { formatTokenCount } from '../domain/usage';
import type { ScreenState } from '../App';
import {
  TerminalPanel,
  type AgentPanel,
  type AgentProvider,
  type AgentRuntimeRole
} from '../components/workspace/TerminalPanel';
import { NotepadPanel } from '../components/workspace/NotepadPanel';
import { Agent } from '../mock/agents';
import type { AgentProfile } from '../domain/agentProfiles';
import { AGENT_PROVIDER_OPTIONS } from '../domain/runtime';
import { Select } from '../components/ui/Select';
import type {
  RuntimeCanvasItem,
  RuntimeConnection,
  RuntimeConnectionSide,
  RuntimeSession
} from '../domain/runtime';
import {
  GRID_COLUMNS,
  NODE_START_X,
  NODE_START_Y,
  normalizeLayout,
  clampCanvasCoord,
  isSaneCoord
} from '../utils/runtimeLayout';
import { useHotkeys } from '../utils/hotkeyService';

export type CanvasItemType = RuntimeCanvasItem['type'];
type AddNodeType = 'agent' | 'terminal' | 'browser' | 'notepad' | CanvasItemType;

interface AndroidDeviceInfo {
  serial: string;
  state: string;
  model: string | null;
}

export type { RuntimeCanvasItem, RuntimeConnection };

interface ConnectionDraft {
  fromId: string;
  fromSide?: RuntimeConnectionSide;
  fromRatio?: number;
  x: number;
  y: number;
}

interface SelectionRect {
  startX: number;
  startY: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ProjectRuntimeSession = RuntimeSession;

interface WorkspaceScreenProps {
  project: Project;
  onNavigate: (screen: ScreenState, project?: Project) => void;
  agents: Agent[];
  agentProfiles: AgentProfile[];
  session: ProjectRuntimeSession;
  totalPanelsCount?: number;
  totalTokens?: number;
  onSessionChange: (projectPath: string, updater: (session: ProjectRuntimeSession) => ProjectRuntimeSession) => void;
  onCloseProject?: () => void;
}

const CANVAS_WIDTH = 24000;
const CANVAS_HEIGHT = 24000;
const PANEL_NODE_WIDTH = 620;
const PANEL_NODE_HEIGHT = 360;
const PANEL_COLUMN_WIDTH = PANEL_NODE_WIDTH / 3;
const CANVAS_NOTE_WIDTH = 320;
const CANVAS_NOTE_HEIGHT = 150;
const TEXT_RESIZE_DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
type TextResizeDirection = typeof TEXT_RESIZE_DIRECTIONS[number];
const MOCK_LOGS: Record<string, string> = {
  'claude.backend.eng': [
    '[04:20:01] $ git checkout -b mis-014/retry-policy',
    "[04:20:01] Switched to a new branch 'mis-014/retry-policy'",
    '[04:20:09] reading payment_service.go',
    '[04:20:11] indexed 412 symbols - 6 call sites for charge()',
    '[04:20:18] plan: extract retry layer - backoff jitter - idempotency key',
    '[04:20:24] $ edit payment_service.go +84 -12',
    '[04:20:25] wrote 1 file - 4 hunks',
    '[04:20:33] $ go build ./...',
    '[04:20:41] build ok - 8.2s',
    '[04:20:42] $ go test ./payment/...',
    '[04:20:58] PASS  ./payment  (12 tests - 1.94s)',
    '[04:21:08] composing patch for review'
  ].join('\n'),
  'codex.frontend.eng': [
    '[04:18:42] $ pnpm typecheck',
    '[04:18:55] 0 errors - 14.3s',
    '[04:19:02] scaffolding RetryBadge.tsx',
    '[04:19:11] waiting on backend.eng',
    '-- -- idle 02:07'
  ].join('\n'),
  'runtime.log': [
    '[04:20:41] OK build ok - 8.2s',
    '[04:20:58] OK tests - 12 pass',
    '[04:21:08] -> reviewer queued'
  ].join('\n')
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const isCanvasPrimitive = (type: AddNodeType): type is CanvasItemType => (
  type === 'comment' || type === 'text' || type === 'link'
);

const getPanelWidth = (colSpan = 3) => Math.max(320, Math.round(PANEL_COLUMN_WIDTH * colSpan));
const getPanelHeight = (rowSpan = 1) => Math.max(220, Math.round(PANEL_NODE_HEIGHT * rowSpan));

type DragPreview = {
  panels: Record<string, { x: number; y: number }>;
  items: Record<string, { x: number; y: number }>;
};

type PanelFrame = {
  x: number;
  y: number;
  w: number;
  h: number;
  spanW: number;
  spanH: number;
};

interface CanvasPanelNodeProps {
  panel: AgentPanel;
  frame: PanelFrame;
  zIndex: number;
  isSelected: boolean;
  isMultiSelected: boolean;
  draftSide: RuntimeConnectionSide | null;
  onPanelPointerDown: (event: React.PointerEvent, panel: AgentPanel) => void;
  onPanelContextMenu: (event: React.MouseEvent, panelId: string) => void;
  onStartConnection: (
    event: React.PointerEvent,
    panelId: string,
    frame: PanelFrame,
    side: RuntimeConnectionSide
  ) => void;
  onClose: (panelId: string) => void;
  onToggleSize: (panelId: string) => void;
  onUpdateSpans: (panelId: string, colSpan: number, rowSpan: number) => void;
  onManualResize: (panelId: string, colSpan: number, rowSpan: number) => void;
  onPanelResize: (panelId: string, width: number, height: number, deltaX: number, deltaY: number) => void;
  onSelectPanel: (panelId: string) => void;
  onBrowserNavigate: (panelId: string, url: string) => void;
  onBrowserContextMenu: (panelId: string, x: number, y: number) => void;
  onNotepadContentChange: (panelId: string, content: string) => void;
  onNotepadTitleChange: (panelId: string, title: string) => void;
}

const canvasPanelNodePropsEqual = (prev: CanvasPanelNodeProps, next: CanvasPanelNodeProps) => (
  prev.panel === next.panel &&
  prev.zIndex === next.zIndex &&
  prev.isSelected === next.isSelected &&
  prev.isMultiSelected === next.isMultiSelected &&
  prev.draftSide === next.draftSide &&
  prev.frame.x === next.frame.x &&
  prev.frame.y === next.frame.y &&
  prev.frame.w === next.frame.w &&
  prev.frame.h === next.frame.h &&
  prev.onPanelPointerDown === next.onPanelPointerDown &&
  prev.onPanelContextMenu === next.onPanelContextMenu &&
  prev.onStartConnection === next.onStartConnection &&
  prev.onClose === next.onClose &&
  prev.onToggleSize === next.onToggleSize &&
  prev.onUpdateSpans === next.onUpdateSpans &&
  prev.onManualResize === next.onManualResize &&
  prev.onPanelResize === next.onPanelResize &&
  prev.onSelectPanel === next.onSelectPanel &&
  prev.onBrowserNavigate === next.onBrowserNavigate &&
  prev.onBrowserContextMenu === next.onBrowserContextMenu &&
  prev.onNotepadContentChange === next.onNotepadContentChange &&
  prev.onNotepadTitleChange === next.onNotepadTitleChange
);

const CanvasPanelNode = React.memo(({
  panel,
  frame,
  zIndex,
  isSelected,
  isMultiSelected,
  draftSide,
  onPanelPointerDown,
  onPanelContextMenu,
  onStartConnection,
  onClose,
  onToggleSize,
  onUpdateSpans,
  onManualResize,
  onPanelResize,
  onSelectPanel,
  onBrowserNavigate,
  onBrowserContextMenu,
  onNotepadContentChange,
  onNotepadTitleChange
}: CanvasPanelNodeProps) => {
  const handleResize = useCallback((id: string, width: number, height: number, deltaX: number, deltaY: number) => {
    onPanelResize(id, width, height, deltaX, deltaY);
  }, [onPanelResize]);
  const handleContextMenu = useCallback((event: React.MouseEvent) => {
    onPanelContextMenu(event, panel.id);
  }, [onPanelContextMenu, panel.id]);

  return (
    <div
      className={`runtime-canvas-node absolute ${isMultiSelected ? 'is-multi-selected' : ''}`}
      data-panel-id={panel.id}
      draggable={false}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h, zIndex }}
      onPointerDownCapture={(event) => onPanelPointerDown(event, panel)}
      onContextMenu={handleContextMenu}
    >
      {(['top', 'right', 'bottom', 'left'] as const).map((side) => {
        const isDraftSource = draftSide === side;
        const positionClass =
          side === 'top'
            ? 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2'
            : side === 'bottom'
              ? 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2'
              : side === 'left'
                ? 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2'
                : 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2';

        return (
          <button
            key={side}
            type="button"
            title={`Drag to connect from ${panel.name} (${side})`}
            data-panel-id={panel.id}
            data-side={side}
            className={`runtime-connect-handle absolute ${positionClass} z-[230] h-[20px] w-[20px] border bg-panel text-[12px] leading-none flex items-center justify-center cursor-crosshair transition-transform ${
              isDraftSource
                ? 'border-accent text-accent bg-accent/20 scale-110'
                : 'border-line-2 text-fg-mid hover:border-accent hover:text-accent hover:scale-110'
            }`}
            onPointerDown={(event) => {
              onStartConnection(event, panel.id, frame, side);
            }}
          />
        );
      })}
      {panel.type === 'notepad' ? (
        <NotepadPanel
          panel={panel}
          isSelected={isSelected}
          onClose={onClose}
          onToggleSize={onToggleSize}
          onResize={handleResize}
          onSelectPanel={onSelectPanel}
          onContextMenu={handleContextMenu}
          onContentChange={onNotepadContentChange}
          onTitleChange={onNotepadTitleChange}
        />
      ) : (
        <TerminalPanel
          panel={panel}
          isSelected={isSelected}
          onClose={onClose}
          onToggleSize={onToggleSize}
          onUpdateSpans={onUpdateSpans}
          onManualResize={onManualResize}
          onBrowserResize={handleResize}
          onResize={handleResize}
          onSelectPanel={onSelectPanel}
          onContextMenu={handleContextMenu}
          onBrowserNavigate={onBrowserNavigate}
          onBrowserContextMenu={onBrowserContextMenu}
        />
      )}
    </div>
  );
}, canvasPanelNodePropsEqual);

CanvasPanelNode.displayName = 'CanvasPanelNode';

const getTextLineCount = (text: string) => Math.max(1, text.split('\n').length);

const getTextDisplayHeight = (item: RuntimeCanvasItem) => {
  const fontSize = item.fontSize || 28;
  const autoHeight = Math.ceil(getTextLineCount(item.text) * fontSize * 1.16) + 10;

  return Math.max(item.h, autoHeight);
};

const intersectsRect = (
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
) => (
  a.x < b.x + b.w &&
  a.x + a.w > b.x &&
  a.y < b.y + b.h &&
  a.y + a.h > b.y
);

export const WorkspaceScreen: React.FC<WorkspaceScreenProps> = ({
  project,
  onNavigate,
  agents,
  agentProfiles,
  session,
  totalPanelsCount = 0,
  totalTokens = 0,
  onSessionChange,
  onCloseProject
}) => {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId: string; kind: 'panel' | 'item' | 'selection' } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 18 });
  const [connectionDraft, setConnectionDraft] = useState<ConnectionDraft | null>(null);
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]);
  const [selectedCanvasItemIds, setSelectedCanvasItemIds] = useState<string[]>([]);
  const [editingTextItemId, setEditingTextItemId] = useState<string | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [addNodeMenu, setAddNodeMenu] = useState<{ x: number; y: number; canvasX: number; canvasY: number } | null>(null);
  const [agentConfigPanelId, setAgentConfigPanelId] = useState<string | null>(null);
  const [browserConfigPanelId, setBrowserConfigPanelId] = useState<string | null>(null);
  const [agentConfigRole, setAgentConfigRole] = useState<AgentRuntimeRole>('shell');
  const [agentConfigProvider, setAgentConfigProvider] = useState<AgentProvider>('codex');
  const [agentConfigCommand, setAgentConfigCommand] = useState('codex');
  const [agentConfigName, setAgentConfigName] = useState('');
  const [agentConfigProfileId, setAgentConfigProfileId] = useState('');
  const [agentConfigBusy, setAgentConfigBusy] = useState(false);
  const [agentConfigError, setAgentConfigError] = useState<string | null>(null);
  const [activeFlowNodeIds, setActiveFlowNodeIds] = useState<string[]>([]);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const flowTimersRef = useRef<Map<string, number>>(new Map());
  const connectionsRef = useRef<RuntimeConnection[]>(session.connections || []);

  useEffect(() => {
    connectionsRef.current = session.connections || [];
  }, [session.connections]);

  useEffect(() => {
    const timers = flowTimersRef.current;
    const handleShellActivity = (_event: unknown, payload: { id?: string }) => {
      const panelId = payload?.id;
      if (!panelId) return;
      const hasConnection = connectionsRef.current.some(
        (c) => c.fromId === panelId || c.toId === panelId
      );
      if (!hasConnection) return;

      const prevTimer = timers.get(panelId);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
      } else if (!canvasGestureRef.current) {
        setActiveFlowNodeIds((prev) => (prev.includes(panelId) ? prev : [...prev, panelId]));
      }

      const nextTimer = window.setTimeout(() => {
        timers.delete(panelId);
        setActiveFlowNodeIds((prev) => prev.filter((id) => id !== panelId));
      }, 1800);
      timers.set(panelId, nextTimer);
    };

    window.ipcRenderer.on('shell-data', handleShellActivity);
    return () => {
      window.ipcRenderer.off('shell-data', handleShellActivity);
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (cameraRafRef.current != null) window.cancelAnimationFrame(cameraRafRef.current);
      if (dragPreviewRafRef.current != null) window.cancelAnimationFrame(dragPreviewRafRef.current);
      if (cameraCommitTimerRef.current != null) window.clearTimeout(cameraCommitTimerRef.current);
    };
  }, []);

  const panelsRef = useRef<AgentPanel[]>(session.panels);
  const canvasViewportRef = useRef<HTMLDivElement>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement>(null);
  const dragShieldRef = useRef<HTMLDivElement>(null);
  const selectionRectElRef = useRef<HTMLDivElement>(null);
  const selectionGestureRef = useRef<SelectionRect | null>(null);
  const selectedPanelIdsRef = useRef<string[]>([]);
  const selectedCanvasItemIdsRef = useRef<string[]>([]);
  const canvasItemFrameByIdRef = useRef<Map<string, { x: number; y: number; w: number; h: number }>>(new Map());
  const dragDomCacheRef = useRef<{
    panels: Map<string, HTMLElement>;
    items: Map<string, HTMLElement>;
    origins: DragPreview;
    connections: Array<{ connection: RuntimeConnection; index: number; group: Element }>;
    captureTarget: HTMLElement | null;
    pointerId: number;
  } | null>(null);
  const pendingCanvasSelectionRef = useRef<{
    panelIds: string[];
    itemIds: string[];
    focusPanelId: string | null;
  } | null>(null);
  const panRef = useRef({ x: 24, y: 18 });
  const zoomRef = useRef(1);
  const cameraRafRef = useRef<number | null>(null);
  const cameraCommitTimerRef = useRef<number | null>(null);
  const zoomPercentButtonRef = useRef<HTMLButtonElement>(null);
  const statusZoomLabelRef = useRef<HTMLSpanElement>(null);
  const dragPreviewRef = useRef<DragPreview | null>(null);
  const dragPreviewRafRef = useRef<number | null>(null);
  const canvasGestureRef = useRef(false);
  const applyDragPreviewDomRef = useRef<(preview: DragPreview) => void>(() => undefined);
  const applyCanvasZoomRef = useRef<(clientX: number, clientY: number, deltaY: number) => void>(() => undefined);
  const discardDragPreviewRef = useRef(false);
  const activeCanvasPointersRef = useRef<Set<number>>(new Set());
  const panelFrameByIdRef = useRef<Map<string, PanelFrame>>(new Map());
  const textResizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setViewportSize({ width: viewport.clientWidth, height: viewport.clientHeight }));
    observer.observe(viewport);
    return () => { observer.disconnect(); textResizeCleanupRef.current?.(); };
  }, []);
  const [androidPicker, setAndroidPicker] = useState<{
    canvasX: number;
    canvasY: number;
    devices: AndroidDeviceInfo[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null);
  const connectionDragRef = useRef<{ startClientX: number; startClientY: number; moved: boolean } | null>(null);

  const applyCameraTransform = useCallback(() => {
    const surface = canvasSurfaceRef.current;
    if (surface) {
      surface.style.transform = `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`;
    }
    const label = `${Math.round(zoomRef.current * 100)}%`;
    if (zoomPercentButtonRef.current) zoomPercentButtonRef.current.textContent = label;
    if (statusZoomLabelRef.current) statusZoomLabelRef.current.textContent = `ZOOM ${label}`;
  }, []);

  const scheduleCameraFrame = useCallback(() => {
    if (cameraRafRef.current != null) return;
    cameraRafRef.current = window.requestAnimationFrame(() => {
      cameraRafRef.current = null;
      applyCameraTransform();
    });
  }, [applyCameraTransform]);

  const commitCameraState = useCallback(() => {
    setPan({ x: panRef.current.x, y: panRef.current.y });
    setZoom(zoomRef.current);
  }, []);

  const scheduleCameraCommit = useCallback(() => {
    if (cameraCommitTimerRef.current != null) {
      window.clearTimeout(cameraCommitTimerRef.current);
    }
    cameraCommitTimerRef.current = window.setTimeout(() => {
      cameraCommitTimerRef.current = null;
      commitCameraState();
    }, 80);
  }, [commitCameraState]);

  const setCameraImmediate = useCallback((nextPan: { x: number; y: number }, nextZoom: number) => {
    panRef.current = nextPan;
    zoomRef.current = nextZoom;
    applyCameraTransform();
    setPan(nextPan);
    setZoom(nextZoom);
  }, [applyCameraTransform]);

  const syncCanvasGestureClasses = (panning: boolean, dragging: boolean) => {
    canvasViewportRef.current?.classList.toggle('is-panning', panning);
    canvasSurfaceRef.current?.classList.toggle('is-interacting', panning || dragging);
    dragShieldRef.current?.classList.toggle('is-active', dragging);
  };

  const readNodeCoord = (node: HTMLElement | null, axis: 'left' | 'top', fallback: number) => {
    if (!node) return fallback;
    const parsed = Number.parseFloat(node.style[axis]);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const captureCanvasPointer = (target: EventTarget | null, pointerId: number) => {
    if (!(target instanceof HTMLElement)) return;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Pointer capture is optional; the drag shield still keeps the gesture alive.
    }
  };

  const releaseCanvasPointer = () => {
    const cache = dragDomCacheRef.current;
    if (!cache?.captureTarget) return;
    try {
      if (cache.captureTarget.hasPointerCapture(cache.pointerId)) {
        cache.captureTarget.releasePointerCapture(cache.pointerId);
      }
    } catch {
      // Ignore if the pointer was already released.
    }
  };

  const cacheDragDom = (panelIds: string[], itemIds: string[], origins: DragPreview, captureTarget: HTMLElement | null, pointerId: number) => {
    const surface = canvasSurfaceRef.current;
    const panels = new Map<string, HTMLElement>();
    const items = new Map<string, HTMLElement>();
    const connections: Array<{ connection: RuntimeConnection; index: number; group: Element }> = [];
    if (surface) {
      panelIds.forEach((panelId) => {
        const node = surface.querySelector(`.runtime-canvas-node[data-panel-id="${CSS.escape(panelId)}"]`) as HTMLElement | null;
        if (!node) return;
        node.classList.add('is-dragging');
        panels.set(panelId, node);
      });
      itemIds.forEach((itemId) => {
        const node = surface.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`) as HTMLElement | null;
        if (!node) return;
        node.classList.add('is-dragging');
        items.set(itemId, node);
      });
      const dragged = new Set([...panelIds, ...itemIds]);
      (session.connections || []).forEach((connection, index) => {
        if (!dragged.has(connection.fromId) && !dragged.has(connection.toId)) return;
        const group = surface.querySelector(`[data-connection-id="${CSS.escape(connection.id)}"]`);
        if (group) connections.push({ connection, index, group });
      });
    }
    dragDomCacheRef.current = { panels, items, origins, connections, captureTarget, pointerId };
  };

  const clearDragDom = () => {
    const cache = dragDomCacheRef.current;
    if (!cache) return;
    cache.panels.forEach((node) => {
      node.classList.remove('is-dragging');
      node.style.transform = '';
    });
    cache.items.forEach((node) => {
      node.classList.remove('is-dragging');
      node.style.transform = '';
    });
    releaseCanvasPointer();
    dragDomCacheRef.current = null;
  };

  const paintCanvasSelection = (panelIds: string[], itemIds: string[]) => {
    const surface = canvasSurfaceRef.current;
    if (!surface) return;
    const multi = panelIds.length + itemIds.length > 1;
    surface.querySelectorAll('.runtime-canvas-node').forEach((node) => {
      const id = (node as HTMLElement).dataset.panelId || '';
      node.classList.toggle('is-multi-selected', multi && panelIds.includes(id));
    });
    surface.querySelectorAll('.runtime-canvas-item').forEach((node) => {
      const id = (node as HTMLElement).dataset.itemId || '';
      node.classList.toggle('is-selected', itemIds.includes(id));
    });
  };

  const hideSelectionRectDom = () => {
    const rectEl = selectionRectElRef.current;
    if (!rectEl) return;
    rectEl.style.display = 'none';
    rectEl.style.width = '0px';
    rectEl.style.height = '0px';
  };

  const paintSelectionRectDom = (rect: SelectionRect) => {
    const rectEl = selectionRectElRef.current;
    if (!rectEl) return;
    rectEl.style.display = 'block';
    rectEl.style.left = `${rect.x}px`;
    rectEl.style.top = `${rect.y}px`;
    rectEl.style.width = `${rect.w}px`;
    rectEl.style.height = `${rect.h}px`;
  };

  const collectMarqueeSelection = (rect: SelectionRect) => {
    const panelIds = Array.from(panelFrameByIdRef.current.entries())
      .filter(([, frame]) => intersectsRect(frame, rect))
      .map(([panelId]) => panelId);
    const itemIds = Array.from(canvasItemFrameByIdRef.current.entries())
      .filter(([, frame]) => intersectsRect(frame, rect))
      .map(([itemId]) => itemId);
    return { panelIds, itemIds };
  };

  const applyPendingCanvasSelection = () => {
    const pending = pendingCanvasSelectionRef.current;
    pendingCanvasSelectionRef.current = null;
    if (!pending) return;
    setSelectedPanelIds(pending.panelIds);
    setSelectedCanvasItemIds(pending.itemIds);
    if (pending.focusPanelId) {
      patchSession((current) => (
        current.selectedPanelId === pending.focusPanelId
          ? current
          : { ...current, selectedPanelId: pending.focusPanelId }
      ));
    } else if (pending.panelIds.length === 0) {
      patchSession((current) => (
        current.selectedPanelId == null ? current : { ...current, selectedPanelId: null }
      ));
    }
  };

  const publishDragPreview = (preview: DragPreview) => {
    dragPreviewRef.current = preview;
    applyDragPreviewDomRef.current(preview);
  };

  const commitDragPreview = () => {
    if (dragPreviewRafRef.current != null) {
      window.cancelAnimationFrame(dragPreviewRafRef.current);
      dragPreviewRafRef.current = null;
    }
    const preview = dragPreviewRef.current;
    const cache = dragDomCacheRef.current;
    dragPreviewRef.current = null;
    canvasGestureRef.current = Boolean(panDragRef.current);
    syncCanvasGestureClasses(Boolean(panDragRef.current), false);
    if (discardDragPreviewRef.current) {
      discardDragPreviewRef.current = false;
      if (cache) {
        cache.panels.forEach((node, panelId) => {
          const origin = cache.origins.panels[panelId];
          if (!origin) return;
          node.style.left = `${origin.x}px`;
          node.style.top = `${origin.y}px`;
          node.style.transform = '';
        });
        cache.items.forEach((node, itemId) => {
          const origin = cache.origins.items[itemId];
          if (!origin) return;
          node.style.left = `${origin.x}px`;
          node.style.top = `${origin.y}px`;
          node.style.transform = '';
        });
      }
      clearDragDom();
      return;
    }
    if (preview && cache) {
      cache.panels.forEach((node, panelId) => {
        const position = preview.panels[panelId];
        if (!position) return;
        node.style.left = `${position.x}px`;
        node.style.top = `${position.y}px`;
        node.style.transform = '';
      });
      cache.items.forEach((node, itemId) => {
        const position = preview.items[itemId];
        if (!position) return;
        node.style.left = `${position.x}px`;
        node.style.top = `${position.y}px`;
        node.style.transform = '';
      });
    }
    clearDragDom();
    if (!preview) return;

    const panelIds = Object.keys(preview.panels);
    const itemIds = Object.keys(preview.items);
    if (!panelIds.length && !itemIds.length) return;

    patchSession((current) => ({
      ...current,
      layoutMode: panelIds.length ? 'manual' : current.layoutMode,
      layout: panelIds.length
        ? [
            ...current.layout.filter((item) => !preview.panels[item.i]),
            ...panelIds.map((id) => {
              const panel = current.panels.find((entry) => entry.id === id);
              const existing = current.layout.find((item) => item.i === id);
              const position = preview.panels[id];
              return {
                i: id,
                x: position.x,
                y: position.y,
                w: existing?.w || panel?.colSpan || 3,
                h: existing?.h || panel?.rowSpan || 1,
                minW: 1,
                minH: 1
              };
            })
          ]
        : current.layout,
      canvasItems: (current.canvasItems || []).map((item) => {
        const position = preview.items[item.id];
        return position ? { ...item, x: position.x, y: position.y } : item;
      })
    }));
  };

  useEffect(() => {
    panelsRef.current = session.panels;
  }, [session.panels]);

  const [speechListening, setSpeechListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [speechOverlay, setSpeechOverlay] = useState<{ message: string; variant: 'loading' | 'error' } | null>(null);
  const speechErrorTimerRef = useRef<number | null>(null);
  const selectedShellIdRef = useRef<string | null>(null);

  const showSpeechOverlay = (variant: 'loading' | 'error', message: string) => {
    if (speechErrorTimerRef.current !== null) {
      window.clearTimeout(speechErrorTimerRef.current);
      speechErrorTimerRef.current = null;
    }
    setSpeechOverlay({ variant, message });
    if (variant === 'error') {
      speechErrorTimerRef.current = window.setTimeout(() => {
        setSpeechOverlay(null);
        speechErrorTimerRef.current = null;
      }, 4000);
    }
  };

  const selectedPanelRef = useRef<any | null>(null);

  useEffect(() => {
    const selectedPanel = session.panels.find((panel) => panel.id === session.selectedPanelId);
    selectedPanelRef.current = selectedPanel || null;
    selectedShellIdRef.current = selectedPanel?.type === 'shell' ? selectedPanel.id : null;
  }, [session.selectedPanelId, session.panels]);

  useEffect(() => {
    let mounted = true;

    getSpeechSettings().then((settings) => {
      if (!mounted) return;
      setSpeechSupported(speechController.isSupported());
      setSpeechEnabled(settings.speech?.enabled ?? false);
    }).catch(() => {
      if (!mounted) return;
      setSpeechSupported(speechController.isSupported());
    });

    speechController.setHandlers({
      onResult: async (text) => {
        const shellId = selectedShellIdRef.current;
        const currentPanel = selectedPanelRef.current;

        if (shellId) {
          const result = await window.ipcRenderer.invoke('write-to-shell', { id: shellId, command: text }) as {
            success?: boolean;
            error?: string;
          };
          if (!result?.success) {
            showSpeechOverlay('error', result?.error || 'Failed to write voice input to the terminal.');
          }
        } else if (currentPanel && currentPanel.type === 'notepad') {
          patchSession((current) => ({
            ...current,
            panels: current.panels.map((p) => {
              if (p.id !== currentPanel.id) return p;
              const prev = String(p.metadata?.notepad_content || '');
              const nextContent = prev ? `${prev} ${text}` : text;
              return {
                ...p,
                metadata: {
                  ...p.metadata,
                  notepad_content: nextContent
                }
              };
            })
          }));
        }
      },
      onListeningChange: (listening) => {
        if (!mounted) return;
        setSpeechListening(listening);
        if (!listening) setSpeechOverlay(null);
      },
      onStatus: (status) => {
        if (!mounted) return;
        if (status.state === 'loading') {
          showSpeechOverlay('loading', status.message || 'Loading voice model...');
        } else if (status.state === 'ready') {
          setSpeechOverlay(null);
        }
      },
      onError: (message) => {
        if (!mounted) return;
        showSpeechOverlay('error', message);
      }
    });

    return () => {
      mounted = false;
      if (speechErrorTimerRef.current !== null) {
        window.clearTimeout(speechErrorTimerRef.current);
        speechErrorTimerRef.current = null;
      }
      speechController.setHandlers(null);
      speechController.stop();
    };
  }, []);

  const handleToggleSpeech = async () => {
    setSpeechOverlay(null);

    if (speechController.isListening) {
      speechController.stop();
      return;
    }

    if (!speechController.isSupported()) {
      showSpeechOverlay('error', 'Speech recognition is not supported by this build.');
      return;
    }

    const currentPanel = selectedPanelRef.current;
    if (!selectedShellIdRef.current && (!currentPanel || currentPanel.type !== 'notepad')) {
      showSpeechOverlay('error', 'Select a Terminal or Notepad node to use voice input.');
      return;
    }

    try {
      const settings = await getSpeechSettings();
      if (!settings.speech?.enabled) {
        showSpeechOverlay('error', 'Enable speech-to-text in Settings.');
        return;
      }
      const result = await speechController.start(
        settings.speech.deviceId || '',
        settings.speech.language || 'pt-BR'
      );
      if (!result.success) {
        showSpeechOverlay('error', result.error || 'Failed to start voice input.');
      }
    } catch (error) {
      showSpeechOverlay('error', error instanceof Error ? error.message : String(error));
    }
  };


  const canvasItems = session.canvasItems || [];
  const connections = session.connections || [];
  const nodeLayers = session.nodeLayers || {};
  selectedPanelIdsRef.current = selectedPanelIds;
  selectedCanvasItemIdsRef.current = selectedCanvasItemIds;
  const selectedNodeCount = selectedPanelIds.length + selectedCanvasItemIds.length;
  const selectedTextItem = selectedNodeCount === 1
    ? canvasItems.find((item) => item.id === selectedCanvasItemIds[0] && item.type === 'text')
    : undefined;
  const textToolbarPosition = selectedTextItem ? {
    left: clamp(pan.x + selectedTextItem.x * zoom, 8, Math.max(8, viewportSize.width - 352)),
    top: clamp(
      pan.y + selectedTextItem.y * zoom >= 94
        ? pan.y + selectedTextItem.y * zoom - 86
        : pan.y + (selectedTextItem.y + getTextDisplayHeight(selectedTextItem)) * zoom + 12,
      8, Math.max(8, viewportSize.height - 86)
    )
  } : null;
  const agentConfigPanel = session.panels.find((panel) => panel.id === agentConfigPanelId && panel.type === 'shell');
  const contextMenuPanel = contextMenu?.kind === 'panel'
    ? session.panels.find((panel) => panel.id === contextMenu.nodeId)
    : undefined;
  const browserConfigPanel = session.panels.find((panel) => panel.id === browserConfigPanelId && panel.type === 'chromium');
  const openBrowserConfiguration = (panelId: string) => {
    selectSinglePanel(panelId);
    bringNodeToFront(panelId, 'panel');
    setBrowserConfigPanelId(panelId); setContextMenu(null);
  };
  const handleBrowserContextMenu = useCallback((panelId: string, x: number, y: number) => {
    setAddNodeMenu(null);
    setContextMenu({ nodeId: panelId, x: Math.min(x, window.innerWidth - 170), y: Math.min(y, window.innerHeight - 250), kind: 'panel' });
  }, []);
  const saveBrowserConfiguration = async (name: string, settings: BrowserSettings) => {
    if (!browserConfigPanel) return;
    await window.ipcRenderer.invoke('browser:prepare', { panelId: browserConfigPanel.id, settings });
    patchSession((current) => ({ ...current, layoutMode: 'manual', panels: current.panels.map((panel) => panel.id === browserConfigPanel.id
      ? { ...panel, name, customized: true, metadata: { ...panel.metadata, browser_settings: settings } } : panel) }));
  };

  const patchSession = useCallback((updater: (current: ProjectRuntimeSession) => ProjectRuntimeSession) => {
    onSessionChange(project.pt, (current) => {
      const next = updater({
        ...current,
        canvasItems: current.canvasItems || [],
        connections: current.connections || [],
        nodeLayers: current.nodeLayers || {}
      });
      return {
        ...next,
        canvasItems: next.canvasItems || [],
        connections: next.connections || [],
        nodeLayers: next.nodeLayers || {}
      };
    });
  }, [onSessionChange, project.pt]);

  const getTopLayer = (current?: ProjectRuntimeSession) => {
    const sourceItems = current?.canvasItems || canvasItems;
    const sourceLayers = current?.nodeLayers || nodeLayers;
    const itemLayers = sourceItems.map((item) => item.zIndex || 1);
    const panelLayers = Object.values(sourceLayers);
    return Math.max(1, ...itemLayers, ...panelLayers);
  };

  const getNodeLayer = (nodeId: string) => nodeLayers[nodeId] || 1;

  const getPanelFrame = (panel: AgentPanel, index: number) => {
    const item = session.layout.find((layoutItem) => layoutItem.i === panel.id);
    const spanW = Math.max(1, item?.w || panel.colSpan || 3);
    const spanH = Math.max(1, item?.h || panel.rowSpan || 1);
    const fallbackX = NODE_START_X + (index % 3) * 690;
    const fallbackY = NODE_START_Y + Math.floor(index / 3) * 430;

    const saneX = item && isSaneCoord(item.x, item.y) ? item.x : fallbackX;
    const saneY = item && isSaneCoord(item.x, item.y) ? item.y : fallbackY;

    return {
      x: saneX,
      y: saneY,
      w: panel.width ?? (panel.type === 'chromium' ? panel.metadata.browser_settings?.width : undefined) ?? (panel.type === 'notepad' ? 440 : getPanelWidth(spanW)),
      h: panel.height ?? (panel.type === 'chromium' ? panel.metadata.browser_settings?.height : undefined) ?? (panel.type === 'notepad' ? 320 : getPanelHeight(spanH)),
      spanW,
      spanH
    };
  };

  const handleNotepadContentChange = useCallback((panelId: string, content: string) => {
    patchSession((current) => ({
      ...current,
      panels: current.panels.map((p) => (
        p.id === panelId
          ? { ...p, metadata: { ...p.metadata, notepad_content: content } }
          : p
      ))
    }));
  }, [patchSession]);

  const handleNotepadTitleChange = useCallback((panelId: string, title: string) => {
    patchSession((current) => ({
      ...current,
      panels: current.panels.map((p) => (
        p.id === panelId
          ? { ...p, name: title, metadata: { ...p.metadata, notepad_title: title } }
          : p
      ))
    }));
  }, [patchSession]);

  const panelFrames = session.panels.map((panel, index) => ({ panel, frame: getPanelFrame(panel, index) }));
  const canvasItemFrames = canvasItems.map((item, index) => {
    const fallbackX = NODE_START_X + (index % 3) * 320;
    const fallbackY = NODE_START_Y + 500 + Math.floor(index / 3) * 260;
    const saneX = isSaneCoord(item.x, item.y) ? item.x : fallbackX;
    const saneY = isSaneCoord(item.x, item.y) ? item.y : fallbackY;
    return {
      item,
      frame: {
        x: saneX,
        y: saneY,
        w: item.w,
        h: item.type === 'text' ? getTextDisplayHeight(item) : item.h
      }
    };
  });
  canvasItemFrameByIdRef.current = new Map(canvasItemFrames.map(({ item, frame }) => [item.id, frame]));

  // Auto-heal any corrupted or runaway coordinates in session layout or canvas items
  useEffect(() => {
    let hasCorruptedLayout = false;
    const sanitizedLayout = session.layout.map((item, idx) => {
      if (!isSaneCoord(item.x, item.y)) {
        hasCorruptedLayout = true;
        return {
          ...item,
          x: clampCanvasCoord(item.x, NODE_START_X + (idx % 3) * 690),
          y: clampCanvasCoord(item.y, NODE_START_Y + Math.floor(idx / 3) * 430)
        };
      }
      return item;
    });

    let hasCorruptedItems = false;
    const sanitizedItems = (session.canvasItems || []).map((item, idx) => {
      if (!isSaneCoord(item.x, item.y)) {
        hasCorruptedItems = true;
        return {
          ...item,
          x: clampCanvasCoord(item.x, NODE_START_X + (idx % 3) * 320),
          y: clampCanvasCoord(item.y, NODE_START_Y + 500 + Math.floor(idx / 3) * 260)
        };
      }
      return item;
    });

    let hasDuplicateConnections = false;
    const seenPairs = new Set<string>();
    const sanitizedConnections = (session.connections || []).filter((conn) => {
      if (!conn.fromId || !conn.toId || conn.fromId === conn.toId) {
        hasDuplicateConnections = true;
        return false;
      }
      const pairKey = [conn.fromId, conn.toId].sort().join('::');
      if (seenPairs.has(pairKey)) {
        hasDuplicateConnections = true;
        return false;
      }
      seenPairs.add(pairKey);
      return true;
    });

    if (hasCorruptedLayout || hasCorruptedItems || hasDuplicateConnections) {
      patchSession((current) => ({
        ...current,
        layout: hasCorruptedLayout ? sanitizedLayout : current.layout,
        canvasItems: hasCorruptedItems ? sanitizedItems : current.canvasItems,
        connections: hasDuplicateConnections ? sanitizedConnections : current.connections
      }));
    }
  }, [session.layout, session.canvasItems, session.connections, patchSession]);

  const centerInViewport = () => {
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      return { x: NODE_START_X + session.panels.length * 40, y: NODE_START_Y + session.panels.length * 40 };
    }

    const rect = viewport.getBoundingClientRect();
    const safeZoom = Number.isFinite(zoomRef.current) && zoomRef.current > 0.05 ? zoomRef.current : 1;
    const safePanX = Number.isFinite(panRef.current.x) ? panRef.current.x : 0;
    const safePanY = Number.isFinite(panRef.current.y) ? panRef.current.y : 0;
    return {
      x: clampCanvasCoord((rect.width / 2 - safePanX) / safeZoom),
      y: clampCanvasCoord((rect.height / 2 - safePanY) / safeZoom)
    };
  };

  const handleContextMenu = (e: React.MouseEvent, nodeId: string, kind: 'panel' | 'item' = 'panel') => {
    e.preventDefault();
    e.stopPropagation();
    setAddNodeMenu(null);
    if (
      selectedNodeCount > 1 &&
      ((kind === 'panel' && selectedPanelIds.includes(nodeId)) ||
        (kind === 'item' && selectedCanvasItemIds.includes(nodeId)))
    ) {
      setContextMenu({ x: e.clientX, y: e.clientY, nodeId, kind: 'selection' });
      return;
    }
    setContextMenu({ x: e.clientX, y: e.clientY, nodeId, kind });
  };

  const handleSelectPanel = (panelId: string) => {
    patchSession((current) => ({ ...current, selectedPanelId: panelId }));
  };

  const selectSinglePanel = (panelId: string) => {
    setEditingTextItemId(null);
    setSelectedPanelIds([panelId]);
    setSelectedCanvasItemIds([]);
    handleSelectPanel(panelId);
  };

  const selectSingleCanvasItem = (itemId: string) => {
    if (editingTextItemId !== itemId) setEditingTextItemId(null);
    setSelectedPanelIds([]);
    setSelectedCanvasItemIds([itemId]);
    patchSession((current) => ({ ...current, selectedPanelId: null }));
  };

  const openAgentConfiguration = (panelId: string) => {
    const panel = panelsRef.current.find((item) => item.id === panelId && item.type === 'shell');
    if (!panel) return;
    const role = panel.metadata.runtime_role || 'shell';
    const provider = panel.metadata.agent_provider || 'codex';
    const providerDefault = AGENT_PROVIDER_OPTIONS.find((option) => option.value === provider)?.command || '';
    setAgentConfigPanelId(panel.id);
    setAgentConfigRole(role);
    setAgentConfigProvider(provider);
    setAgentConfigCommand(panel.metadata.agent_command ?? providerDefault);
    setAgentConfigName(panel.name);
    setAgentConfigProfileId(panel.metadata.agent_profile_id || '');
    setAgentConfigError(null);
    setContextMenu(null);
  };

  const changeAgentProvider = (provider: AgentProvider) => {
    setAgentConfigProvider(provider);
    setAgentConfigCommand(AGENT_PROVIDER_OPTIONS.find((option) => option.value === provider)?.command || '');
    setAgentConfigError(null);
  };

  const changeAgentRole = (role: AgentRuntimeRole) => {
    setAgentConfigRole(role);
    setAgentConfigError(null);
  };

  const saveAgentConfiguration = async () => {
    if (!agentConfigPanel) return;
    if (agentConfigRole !== 'shell' && !agentConfigCommand.trim()) {
      setAgentConfigError('Agent command is required.');
      return;
    }

    setAgentConfigBusy(true);
    setAgentConfigError(null);
    try {
      const result = await window.ipcRenderer.invoke('configure-shell-agent', {
        id: agentConfigPanel.id,
        projectPath: project.pt,
        role: agentConfigRole,
        provider: agentConfigProvider,
        command: agentConfigCommand.trim(),
        profileId: agentConfigRole === 'shell' ? undefined : agentConfigProfileId || undefined,
        profileSnapshot: agentConfigRole !== 'shell' && !agentProfiles.some((profile) => profile.id === agentConfigProfileId)
          && agentConfigPanel.metadata.agent_profile_snapshot?.id === agentConfigProfileId ? agentConfigPanel.metadata.agent_profile_snapshot : undefined
      });
      if (!result?.success) throw new Error(result?.error || 'Failed to configure terminal agent.');

      patchSession((current) => ({
        ...current,
        panels: current.panels.map((panel) => panel.id === agentConfigPanel.id
          ? {
            ...panel,
            name: agentConfigName.trim() || panel.name,
            status: 'run',
            metadata: {
              ...panel.metadata,
              runtime_role: agentConfigRole,
              agent_provider: agentConfigRole === 'shell' ? undefined : agentConfigProvider,
              agent_command: agentConfigRole === 'shell' ? undefined : agentConfigCommand.trim(),
              agent_session_id: result.agentSessionId || undefined,
              agent_profile_id: result.agentProfile?.id,
              agent_profile_snapshot: result.agentProfile
            }
          }
          : panel)
      }));
      setAgentConfigPanelId(null);
    } catch (error) {
      setAgentConfigError(error instanceof Error ? error.message : String(error));
    } finally {
      setAgentConfigBusy(false);
    }
  };

  const updatePanelSize = (panelId: string, colSpan: number, rowSpan: number, forceManual = true) => {
    const nextColSpan = Math.min(GRID_COLUMNS, Math.max(1, colSpan));
    const nextRowSpan = Math.max(1, rowSpan);

    patchSession((current) => ({
      ...current,
      layoutMode: forceManual ? 'manual' : current.layoutMode,
      panels: current.panels.map((panel) => (
        panel.id === panelId
          ? { ...panel, colSpan: nextColSpan, rowSpan: nextRowSpan, customized: true }
          : panel
      )),
      layout: normalizeLayout(current.layout.map((item) => (
        item.i === panelId
          ? { ...item, w: nextColSpan, h: nextRowSpan }
          : item
      )))
    }));
  };

  const handleToggleSize = (panelId: string) => {
    const panel = panelsRef.current.find((item) => item.id === panelId);
    if (!panel) return;

    const nextSpan =
      panel.span === 'wide' ? 'tall' :
        panel.span === 'tall' ? 'full' :
          panel.span === 'full' ? 'normal' : 'wide';

    const colSpan = nextSpan === 'wide' ? 4 : nextSpan === 'full' ? 6 : 3;
    const rowSpan = nextSpan === 'tall' || nextSpan === 'full' ? 2 : 1;
    const width = getPanelWidth(colSpan);
    const height = getPanelHeight(rowSpan);

    patchSession((current) => ({
      ...current,
      layoutMode: 'manual',
      panels: current.panels.map((item) => (
        item.id === panelId
          ? { ...item, span: nextSpan, colSpan, rowSpan, customized: true,
              width, height,
              ...(item.type === 'chromium' ? { metadata: { ...item.metadata, browser_settings: { ...DEFAULT_BROWSER_SETTINGS, ...item.metadata.browser_settings, width, height } } } : {}) }
          : item
      )),
      layout: normalizeLayout(current.layout.map((item) => (
        item.i === panelId
          ? { ...item, w: colSpan, h: rowSpan }
          : item
      )))
    }));
  };

  const createCanvasItem = (type: CanvasItemType, position?: { x: number; y: number }): RuntimeCanvasItem => {
    const center = position || centerInViewport();
    const shortId = Math.random().toString(36).substring(2, 8);
    const defaults = {
      comment: {
        w: CANVAS_NOTE_WIDTH,
        h: CANVAS_NOTE_HEIGHT,
        text: 'Review retry policy before merge'
      },
      text: {
        w: 240,
        h: 43,
        text: 'Example text',
        fontSize: 28,
        fontFamily: 'Virgil, "Comic Sans MS", "Segoe Print", cursive',
        color: 'var(--theme-fg)'
      },
      link: {
        w: 360,
        h: CANVAS_NOTE_HEIGHT,
        text: 'Design reference',
        url: 'https://excalidraw.com'
      }
    };

    return {
      id: `${type}-${shortId}`,
      type,
      x: center.x,
      y: center.y,
      zIndex: getTopLayer() + 1,
      ...defaults[type]
    };
  };

  const addPanel = (type: AddNodeType, agentId?: string, position?: { x: number; y: number }) => {
    if (isCanvasPrimitive(type)) {
      const item = createCanvasItem(type, position);
      patchSession((current) => ({
        ...current,
        canvasItems: [
          ...(current.canvasItems || []),
          { ...item, zIndex: getTopLayer(current) + 1 }
        ]
      }));
      selectSingleCanvasItem(item.id);
      return;
    }

    const shortId = Math.random().toString(36).substring(2, 8);
    const panelType = type === 'browser' ? 'chromium' : type === 'notepad' ? 'notepad' : 'shell';
    const instanceId = `${panelType}-${shortId}`;

    let displayName = '';
    let status: 'run' | 'wait' | 'on' | 'idle' = 'idle';
    let logs = '';
    let metadata: AgentPanel['metadata'] = {};

    if (type === 'agent' && agentId) {
      const agentDef = agents.find((a) => a.id === agentId);
      if (!agentDef) return;

      const baseName = agentDef.nm;
      const sameAgentPanels = panelsRef.current.filter((p) => p.name.startsWith(baseName));
      const instanceIndex = sameAgentPanels.length;
      displayName = instanceIndex > 0 ? `${baseName} #${instanceIndex + 1}` : baseName;
      status = agentDef.state === 'ACTIVE' ? 'run' : agentDef.state === 'IDLE' ? 'wait' : 'idle';
      logs = MOCK_LOGS[agentDef.nm] || 'Agent initialized. Waiting for input...\n';
      metadata = { initial_command: '' };
    } else if (type === 'terminal') {
      const sameTerminalPanels = panelsRef.current.filter((p) => p.type === 'shell');
      displayName = `Terminal #${sameTerminalPanels.length + 1}`;
      status = 'run';
      metadata = { initial_command: '' };
    } else if (type === 'browser') {
      const sameBrowserPanels = panelsRef.current.filter((p) => p.type === 'chromium');
      displayName = `Browser #${sameBrowserPanels.length + 1}`;
      status = 'on';
      metadata = { initial_target: BROWSER_START_URL };
    } else if (type === 'notepad') {
      const sameNotepadPanels = panelsRef.current.filter((p) => p.type === 'notepad');
      displayName = `Notepad #${sameNotepadPanels.length + 1}`;
      status = 'on';
      metadata = { notepad_title: displayName, notepad_content: '' };
    }

    if (panelType === 'shell') {
      window.ipcRenderer.invoke('create-shell-session', {
        id: instanceId,
        cwd: project.pt,
        initialCommand: metadata.initial_command || ''
      }).then((res) => {
        if (!res || !res.success) {
          console.error('Failed to spawn backend native shell session:', instanceId);
        }
      });
    }

    patchSession((current) => {
      const center = position || centerInViewport();
      const newPanel: AgentPanel = {
        id: instanceId,
        name: displayName,
        status,
        logs,
        type: panelType,
        metadata,
        width: panelType === 'notepad' ? 440 : PANEL_NODE_WIDTH,
        height: panelType === 'notepad' ? 320 : PANEL_NODE_HEIGHT,
        colSpan: 3,
        rowSpan: 1
      };

      const nextPanels = [...current.panels, newPanel];

      return {
        ...current,
        panels: nextPanels,
        layoutMode: 'manual',
        selectedPanelId: newPanel.type === 'shell' ? newPanel.id : current.selectedPanelId,
        layout: [
          ...current.layout.filter((item) => current.panels.some((panel) => panel.id === item.i)),
          {
            i: newPanel.id,
            x: center.x,
            y: center.y,
            w: newPanel.colSpan || 3,
            h: newPanel.rowSpan || 1,
            minW: 1,
            minH: 1
          }
        ],
        nodeLayers: {
          ...(current.nodeLayers || {}),
          [newPanel.id]: getTopLayer(current) + 1
        }
      };
    });

    if (type === 'terminal') {
      setContextMenu(null);
      setAddNodeMenu(null);
      setAgentConfigPanelId(instanceId);
      setAgentConfigRole('shell');
      setAgentConfigProvider('codex');
      setAgentConfigCommand('codex');
      setAgentConfigName(displayName);
      setAgentConfigProfileId('');
      setAgentConfigError(null);
    }
  };

  const removePanel = (panelId: string) => {
    const panel = panelsRef.current.find((item) => item.id === panelId);

    if (panel?.type === 'shell') {
      window.ipcRenderer.invoke('kill-shell-session', panelId);
    }
    if (panel?.type === 'chromium') {
      window.ipcRenderer.invoke('browser:detach-cdp', panelId);
    }
    if (panel?.type === 'android' && panel.metadata.android_serial) {
      window.ipcRenderer.invoke('android:route-stop', panel.metadata.android_serial);
    }

    patchSession((current) => ({
      ...current,
      panels: current.panels.filter((panel) => panel.id !== panelId),
      selectedPanelId: current.selectedPanelId === panelId ? null : current.selectedPanelId,
      layout: current.layout.filter((item) => item.i !== panelId),
      nodeLayers: Object.fromEntries(
        Object.entries(current.nodeLayers || {}).filter(([nodeId]) => nodeId !== panelId)
      ),
      connections: (current.connections || []).filter((connection) => (
        connection.fromId !== panelId && connection.toId !== panelId
      ))
    }));

    if (connectionDraft?.fromId === panelId) {
      setConnectionDraft(null);
    }
    setSelectedPanelIds((current) => current.filter((id) => id !== panelId));
  };

  const removeSelectedNodes = () => {
    const panelIds = new Set(selectedPanelIds);
    const itemIds = new Set(selectedCanvasItemIds);
    if (!panelIds.size && !itemIds.size) return;

    panelsRef.current.forEach((panel) => {
      if (panelIds.has(panel.id) && panel.type === 'shell') {
        window.ipcRenderer.invoke('kill-shell-session', panel.id);
      }
    });

    patchSession((current) => ({
      ...current,
      panels: current.panels.filter((panel) => !panelIds.has(panel.id)),
      selectedPanelId: current.selectedPanelId && panelIds.has(current.selectedPanelId) ? null : current.selectedPanelId,
      layout: current.layout.filter((item) => !panelIds.has(item.i)),
      nodeLayers: Object.fromEntries(
        Object.entries(current.nodeLayers || {}).filter(([nodeId]) => !panelIds.has(nodeId))
      ),
      canvasItems: (current.canvasItems || []).filter((item) => !itemIds.has(item.id)),
      connections: (current.connections || []).filter((connection) => (
        !panelIds.has(connection.fromId) && !panelIds.has(connection.toId)
      ))
    }));
    setSelectedPanelIds([]);
    setSelectedCanvasItemIds([]);
  };

  const handleManualResize = (panelId: string, colSpan: number, rowSpan: number) => {
    updatePanelSize(panelId, colSpan, rowSpan);
  };
  const resizePanel = (panelId: string, width: number, height: number, x: number, y: number) => {
    const safeX = clampCanvasCoord(x);
    const safeY = clampCanvasCoord(y);
    patchSession((current) => ({
      ...current,
      layoutMode: 'manual',
      panels: current.panels.map((panel) => panel.id === panelId ? {
        ...panel,
        customized: true,
        width,
        height,
        metadata: {
          ...panel.metadata,
          ...(panel.type === 'chromium' ? {
            browser_settings: { ...DEFAULT_BROWSER_SETTINGS, ...panel.metadata.browser_settings, width, height }
          } : {})
        }
      } : panel),
      layout: current.layout.map((item) => item.i === panelId ? { ...item, x: safeX, y: safeY } : item)
    }));
  };
  const resizeBrowserPanel = resizePanel;

  const updateCanvasItem = (itemId: string, patch: Partial<RuntimeCanvasItem>) => {
    const source = canvasItems.find((item) => item.id === itemId);
    if (source?.type === 'text' && patch.w === undefined && patch.h === undefined &&
      (patch.text !== undefined || patch.fontFamily !== undefined || patch.fontSize !== undefined)) {
      const next = { ...source, ...patch };
      const measure = document.createElement('span');
      Object.assign(measure.style, {
        position: 'fixed', visibility: 'hidden', whiteSpace: 'pre',
        fontFamily: next.fontFamily || 'Virgil, "Comic Sans MS", "Segoe Print", cursive',
        fontSize: `${next.fontSize || 28}px`, lineHeight: '1.16', letterSpacing: 'normal'
      });
      measure.textContent = next.text || ' ';
      document.body.appendChild(measure);
      const bounds = measure.getBoundingClientRect();
      measure.remove();
      patch = { ...patch, w: Math.max(48, Math.ceil(bounds.width) + 12), h: Math.ceil(bounds.height) + 12 };
    }
    patchSession((current) => ({
      ...current,
      canvasItems: (current.canvasItems || []).map((item) => (
        item.id === itemId ? { ...item, ...patch } : item
      ))
    }));
  };

  const removeCanvasItem = (itemId: string) => {
    patchSession((current) => ({
      ...current,
      canvasItems: (current.canvasItems || []).filter((item) => item.id !== itemId)
    }));
    if (editingTextItemId === itemId) {
      setEditingTextItemId(null);
    }
    setSelectedCanvasItemIds((current) => current.filter((id) => id !== itemId));
  };

  const bringNodeToFront = (nodeId: string, kind: 'panel' | 'item') => {
    patchSession((current) => {
      const nextLayer = getTopLayer(current) + 1;
      if (kind === 'item') {
        return {
          ...current,
          canvasItems: (current.canvasItems || []).map((item) => (
            item.id === nodeId ? { ...item, zIndex: nextLayer } : item
          ))
        };
      }

      return {
        ...current,
        nodeLayers: {
          ...(current.nodeLayers || {}),
          [nodeId]: nextLayer
        }
      };
    });
  };

  const sendNodeToBack = (nodeId: string, kind: 'panel' | 'item') => {
    patchSession((current) => {
      if (kind === 'item') {
        return {
          ...current,
          canvasItems: (current.canvasItems || []).map((item) => (
            item.id === nodeId ? { ...item, zIndex: 1 } : item
          ))
        };
      }

      return {
        ...current,
        nodeLayers: {
          ...(current.nodeLayers || {}),
          [nodeId]: 1
        }
      };
    });
  };

  const createConnection = (
    fromId: string,
    toId: string,
    fromSide?: RuntimeConnectionSide,
    toSide?: RuntimeConnectionSide,
    fromRatio?: number,
    toRatio?: number
  ) => {
    if (!fromId || !toId || fromId === toId) return;
    const shortId = Math.random().toString(36).substring(2, 8);
    patchSession((current) => {
      const existingConnections = current.connections || [];
      const alreadyConnected = existingConnections.some(
        (c) => (c.fromId === fromId && c.toId === toId) || (c.fromId === toId && c.toId === fromId)
      );
      if (alreadyConnected) return current;

      return {
        ...current,
        connections: [
          ...existingConnections,
          {
            id: `edge-${shortId}`,
            fromId,
            toId,
            fromSide,
            toSide,
            fromRatio,
            toRatio
          }
        ]
      };
    });
  };

  const removeConnection = (connectionId: string) => {
    patchSession((current) => ({
      ...current,
      connections: (current.connections || []).filter((connection) => connection.id !== connectionId)
    }));
  };

  const clientToCanvasPoint = (clientX: number, clientY: number) => {
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: NODE_START_X, y: NODE_START_Y };

    const safeZoom = Number.isFinite(zoomRef.current) && zoomRef.current > 0.05 ? zoomRef.current : 1;
    const safePanX = Number.isFinite(panRef.current.x) ? panRef.current.x : 0;
    const safePanY = Number.isFinite(panRef.current.y) ? panRef.current.y : 0;
    return {
      x: clampCanvasCoord((clientX - rect.left - safePanX) / safeZoom),
      y: clampCanvasCoord((clientY - rect.top - safePanY) / safeZoom)
    };
  };

  const getSideAnchorPoint = (
    frame: { x: number; y: number; w: number; h: number },
    side: RuntimeConnectionSide,
    ratio = 0.5,
    offset = 0
  ) => {
    const r = clamp(ratio, 0.05, 0.95);
    switch (side) {
      case 'top':
        return { x: frame.x + frame.w * r + offset, y: frame.y };
      case 'bottom':
        return { x: frame.x + frame.w * r + offset, y: frame.y + frame.h };
      case 'left':
        return { x: frame.x, y: frame.y + frame.h * r + offset };
      case 'right':
        return { x: frame.x + frame.w, y: frame.y + frame.h * r + offset };
    }
  };

  const startConnectionDrag = (
    e: React.PointerEvent,
    fromId: string,
    frame: { x: number; y: number; w: number; h: number },
    fromSide: RuntimeConnectionSide = 'right',
    fromRatio = 0.5
  ) => {
    if (e.ctrlKey || e.metaKey || e.isPrimary === false) return;
    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const handleElement = e.currentTarget as HTMLElement | null;
    const pointerId = e.pointerId;
    try {
      handleElement?.setPointerCapture(pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }

    const startPoint = getSideAnchorPoint(frame, fromSide, fromRatio);
    connectionDragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false
    };
    setConnectionDraft({
      fromId,
      fromSide,
      fromRatio,
      x: startPoint.x,
      y: startPoint.y
    });

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const nextPoint = clientToCanvasPoint(moveEvent.clientX, moveEvent.clientY);
      const drag = connectionDragRef.current;
      if (drag && Math.hypot(moveEvent.clientX - drag.startClientX, moveEvent.clientY - drag.startClientY) > 6) {
        drag.moved = true;
      }

      setConnectionDraft({
        fromId,
        fromSide,
        fromRatio,
        x: nextPoint.x,
        y: nextPoint.y
      });
    };

    const cleanup = () => {
      try {
        if (handleElement?.hasPointerCapture(pointerId)) {
          handleElement.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if pointer capture was already released
      }
      setConnectionDraft(null);
      connectionDragRef.current = null;
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      dragCleanupRef.current = null;
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      const elAtPoint = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
      const handleTarget = elAtPoint?.closest('.runtime-connect-handle') as HTMLElement | null;
      const nodeTarget = elAtPoint?.closest('.runtime-canvas-node') as HTMLElement | null;
      const dropCanvas = clientToCanvasPoint(upEvent.clientX, upEvent.clientY);
      let toId = handleTarget?.dataset.panelId || nodeTarget?.dataset.panelId;

      if (!toId) {
        const hitPanel = [...panelFrames]
          .sort((a, b) => getNodeLayer(b.panel.id) - getNodeLayer(a.panel.id))
          .find(({ panel: p, frame: f }) => (
            p.id !== fromId &&
            dropCanvas.x >= f.x &&
            dropCanvas.x <= f.x + f.w &&
            dropCanvas.y >= f.y &&
            dropCanvas.y <= f.y + f.h
          ));
        if (hitPanel) {
          toId = hitPanel.panel.id;
        }
      }

      const didMove = connectionDragRef.current?.moved ?? false;

      if (didMove && toId && toId !== fromId) {
        const toFrame = panelFrameById.get(toId);
        let toSide: RuntimeConnectionSide = 'left';
        let toRatio = 0.5;

        if (handleTarget?.dataset.side && handleTarget?.dataset.panelId === toId) {
          toSide = handleTarget.dataset.side as RuntimeConnectionSide;
          toRatio = 0.5;
        } else if (toFrame) {
          const distTop = Math.abs(dropCanvas.y - toFrame.y);
          const distBottom = Math.abs(dropCanvas.y - (toFrame.y + toFrame.h));
          const distLeft = Math.abs(dropCanvas.x - toFrame.x);
          const distRight = Math.abs(dropCanvas.x - (toFrame.x + toFrame.w));

          const minDist = Math.min(distTop, distBottom, distLeft, distRight);
          if (minDist === distTop) {
            toSide = 'top';
            toRatio = clamp((dropCanvas.x - toFrame.x) / toFrame.w, 0.05, 0.95);
          } else if (minDist === distBottom) {
            toSide = 'bottom';
            toRatio = clamp((dropCanvas.x - toFrame.x) / toFrame.w, 0.05, 0.95);
          } else if (minDist === distLeft) {
            toSide = 'left';
            toRatio = clamp((dropCanvas.y - toFrame.y) / toFrame.h, 0.05, 0.95);
          } else {
            toSide = 'right';
            toRatio = clamp((dropCanvas.y - toFrame.y) / toFrame.h, 0.05, 0.95);
          }
        }

        createConnection(fromId, toId, fromSide, toSide, fromRatio, toRatio);
      }

      cleanup();
    };

    dragCleanupRef.current = cleanup;
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const startPanelDrag = (e: React.PointerEvent, panel: AgentPanel) => {
    const target = e.target as HTMLElement | null;
    if (e.button !== 0) return;
    if (e.ctrlKey || e.metaKey || e.isPrimary === false) return;
    if (activeCanvasPointersRef.current.size > 1) return;
    if (!target?.closest('.terminal-panel-drag-handle') || target.closest('button, input, form, webview')) return;

    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const currentSelectedPanelIds = selectedPanelIdsRef.current;
    const currentSelectedItemIds = selectedCanvasItemIdsRef.current;
    const currentSelectedCount = currentSelectedPanelIds.length + currentSelectedItemIds.length;
    const isGroupDrag = currentSelectedCount > 1 && currentSelectedPanelIds.includes(panel.id);
    const dragPanelIds = isGroupDrag ? [...currentSelectedPanelIds] : [panel.id];
    const dragItemIds = isGroupDrag ? [...currentSelectedItemIds] : [];
    pendingCanvasSelectionRef.current = {
      panelIds: dragPanelIds,
      itemIds: dragItemIds,
      focusPanelId: panel.id
    };
    setSelectedPanelIds(dragPanelIds);
    setSelectedCanvasItemIds(dragItemIds);
    selectedPanelIdsRef.current = dragPanelIds;
    selectedCanvasItemIdsRef.current = dragItemIds;
    paintCanvasSelection(dragPanelIds, dragItemIds);

    const surface = canvasSurfaceRef.current;
    const startPanelFrames = dragPanelIds.map((panelId) => {
      const frame = panelFrameByIdRef.current.get(panelId);
      const node = surface?.querySelector(`.runtime-canvas-node[data-panel-id="${CSS.escape(panelId)}"]`) as HTMLElement | null;
      return {
        id: panelId,
        x: readNodeCoord(node, 'left', frame?.x ?? 0),
        y: readNodeCoord(node, 'top', frame?.y ?? 0)
      };
    });
    const startItemFrames = dragItemIds.map((itemId) => {
      const frame = canvasItemFrameByIdRef.current.get(itemId);
      const node = surface?.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`) as HTMLElement | null;
      return {
        id: itemId,
        x: readNodeCoord(node, 'left', frame?.x ?? 0),
        y: readNodeCoord(node, 'top', frame?.y ?? 0)
      };
    });
    const origins: DragPreview = {
      panels: Object.fromEntries(startPanelFrames.map((entry) => [entry.id, { x: entry.x, y: entry.y }])),
      items: Object.fromEntries(startItemFrames.map((entry) => [entry.id, { x: entry.x, y: entry.y }]))
    };
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    const captureTarget = e.currentTarget as HTMLElement;

    canvasGestureRef.current = true;
    syncCanvasGestureClasses(false, true);
    captureCanvasPointer(captureTarget, pointerId);
    cacheDragDom(dragPanelIds, dragItemIds, origins, captureTarget, pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const currentZoom = Number.isFinite(zoomRef.current) && zoomRef.current > 0.05 ? zoomRef.current : 1;
      const deltaX = (moveEvent.clientX - startX) / currentZoom;
      const deltaY = (moveEvent.clientY - startY) / currentZoom;
      const preview: DragPreview = { panels: {}, items: {} };
      startPanelFrames.forEach((startFrame) => {
        preview.panels[startFrame.id] = {
          x: clampCanvasCoord(startFrame.x + deltaX),
          y: clampCanvasCoord(startFrame.y + deltaY)
        };
      });
      startItemFrames.forEach((startItem) => {
        preview.items[startItem.id] = {
          x: clampCanvasCoord(startItem.x + deltaX),
          y: clampCanvasCoord(startItem.y + deltaY)
        };
      });
      publishDragPreview(preview);
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      commitDragPreview();
      applyPendingCanvasSelection();
      dragCleanupRef.current = null;
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanup();
    };

    dragCleanupRef.current = cleanup;
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const startCanvasItemDrag = (e: React.PointerEvent, item: RuntimeCanvasItem) => {
    const target = e.target as HTMLElement | null;
    if (e.button !== 0) return;
    if (e.ctrlKey || e.metaKey || e.isPrimary === false) return;
    if (activeCanvasPointersRef.current.size > 1) return;
    if (target?.closest('button, input, textarea, select, a')) return;

    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const currentSelectedPanelIds = selectedPanelIdsRef.current;
    const currentSelectedItemIds = selectedCanvasItemIdsRef.current;
    const currentSelectedCount = currentSelectedPanelIds.length + currentSelectedItemIds.length;
    const isGroupDrag = currentSelectedCount > 1 && currentSelectedItemIds.includes(item.id);
    const dragPanelIds = isGroupDrag ? [...currentSelectedPanelIds] : [];
    const dragItemIds = isGroupDrag ? [...currentSelectedItemIds] : [item.id];
    pendingCanvasSelectionRef.current = {
      panelIds: dragPanelIds,
      itemIds: dragItemIds,
      focusPanelId: null
    };
    setSelectedPanelIds(dragPanelIds);
    setSelectedCanvasItemIds(dragItemIds);
    selectedPanelIdsRef.current = dragPanelIds;
    selectedCanvasItemIdsRef.current = dragItemIds;
    paintCanvasSelection(dragPanelIds, dragItemIds);

    const surface = canvasSurfaceRef.current;
    const startItemFrames = dragItemIds.map((itemId) => {
      const frame = canvasItemFrameByIdRef.current.get(itemId);
      const node = surface?.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`) as HTMLElement | null;
      return {
        id: itemId,
        x: readNodeCoord(node, 'left', frame?.x ?? 0),
        y: readNodeCoord(node, 'top', frame?.y ?? 0)
      };
    });
    const startPanelFrames = dragPanelIds.map((panelId) => {
      const frame = panelFrameByIdRef.current.get(panelId);
      const node = surface?.querySelector(`.runtime-canvas-node[data-panel-id="${CSS.escape(panelId)}"]`) as HTMLElement | null;
      return {
        id: panelId,
        x: readNodeCoord(node, 'left', frame?.x ?? 0),
        y: readNodeCoord(node, 'top', frame?.y ?? 0)
      };
    });
    const origins: DragPreview = {
      panels: Object.fromEntries(startPanelFrames.map((entry) => [entry.id, { x: entry.x, y: entry.y }])),
      items: Object.fromEntries(startItemFrames.map((entry) => [entry.id, { x: entry.x, y: entry.y }]))
    };
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    const captureTarget = e.currentTarget as HTMLElement;

    canvasGestureRef.current = true;
    syncCanvasGestureClasses(false, true);
    captureCanvasPointer(captureTarget, pointerId);
    cacheDragDom(dragPanelIds, dragItemIds, origins, captureTarget, pointerId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const currentZoom = Number.isFinite(zoomRef.current) && zoomRef.current > 0.05 ? zoomRef.current : 1;
      const deltaX = (moveEvent.clientX - startX) / currentZoom;
      const deltaY = (moveEvent.clientY - startY) / currentZoom;
      const preview: DragPreview = { panels: {}, items: {} };
      startPanelFrames.forEach((startFrame) => {
        preview.panels[startFrame.id] = {
          x: clampCanvasCoord(startFrame.x + deltaX),
          y: clampCanvasCoord(startFrame.y + deltaY)
        };
      });
      startItemFrames.forEach((startItem) => {
        preview.items[startItem.id] = {
          x: clampCanvasCoord(startItem.x + deltaX),
          y: clampCanvasCoord(startItem.y + deltaY)
        };
      });
      publishDragPreview(preview);
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      commitDragPreview();
      applyPendingCanvasSelection();
      dragCleanupRef.current = null;
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanup();
    };

    dragCleanupRef.current = cleanup;
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const startCanvasItemResize = (e: React.PointerEvent, item: RuntimeCanvasItem, direction: TextResizeDirection) => {
    if (e.button !== 0 || item.type !== 'text') return;
    if (e.ctrlKey || e.metaKey || e.isPrimary === false) return;

    e.preventDefault();
    e.stopPropagation();
    selectSingleCanvasItem(item.id);
    setEditingTextItemId(null);
    textResizeCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const startW = item.w;
    const startH = getTextDisplayHeight(item);
    const startFontSize = item.fontSize || 28;
    const horizontal = direction.includes('e') ? 1 : direction.includes('w') ? -1 : 0;
    const vertical = direction.includes('s') ? 1 : direction.includes('n') ? -1 : 0;
    const pointerId = e.pointerId;

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const currentZoom = Number.isFinite(zoomRef.current) && zoomRef.current > 0.05 ? zoomRef.current : 1;
      const dx = (moveEvent.clientX - startX) / currentZoom;
      const dy = (moveEvent.clientY - startY) / currentZoom;
      const scale = clamp(
        1 + (horizontal * startW * dx + vertical * startH * dy) /
          (horizontal * horizontal * startW * startW + vertical * vertical * startH * startH),
        Math.max(10 / startFontSize, 48 / startW), 512 / startFontSize
      );
      const nextW = startW * scale;
      const nextH = startH * scale;
      updateCanvasItem(item.id, {
        x: item.x + (horizontal < 0 ? startW - nextW : horizontal === 0 ? (startW - nextW) / 2 : 0),
        y: item.y + (vertical < 0 ? startH - nextH : vertical === 0 ? (startH - nextH) / 2 : 0),
        w: nextW,
        h: nextH,
        fontSize: startFontSize * scale
      });
    };

    const handlePointerUp = () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerUp);
      textResizeCleanupRef.current = null;
    };

    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerUp);
    textResizeCleanupRef.current = handlePointerUp;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setAddNodeMenu(null);

    const isMac = (window as any).sysInfo?.platform === 'darwin';
    if (isMac ? e.metaKey : (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const start = clientToCanvasPoint(e.clientX, e.clientY);
      const nextRect = { startX: start.x, startY: start.y, x: start.x, y: start.y, w: 0, h: 0 };
      selectionGestureRef.current = nextRect;
      setSelectionRect(nextRect);
      paintSelectionRectDom(nextRect);
      setContextMenu(null);
      captureCanvasPointer(e.currentTarget, e.pointerId);
      return;
    }

    const target = e.target as HTMLElement | null;
    if (target?.closest('.runtime-canvas-node, .runtime-canvas-item, .runtime-text-toolbar, button, input, textarea, select, webview, iframe')) return;

    panDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
      moved: false
    };
    canvasGestureRef.current = true;
    syncCanvasGestureClasses(true, false);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is optional; pan still works without it.
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const activeSelection = selectionGestureRef.current;
    if (activeSelection) {
      e.preventDefault();
      const next = clientToCanvasPoint(e.clientX, e.clientY);
      const x = Math.min(activeSelection.startX, next.x);
      const y = Math.min(activeSelection.startY, next.y);
      const w = Math.abs(next.x - activeSelection.startX);
      const h = Math.abs(next.y - activeSelection.startY);
      const rect = { ...activeSelection, x, y, w, h };
      selectionGestureRef.current = rect;
      paintSelectionRectDom(rect);
      const hit = collectMarqueeSelection(rect);
      selectedPanelIdsRef.current = hit.panelIds;
      selectedCanvasItemIdsRef.current = hit.itemIds;
      paintCanvasSelection(hit.panelIds, hit.itemIds);
      return;
    }

    if (panDragRef.current) {
      e.preventDefault();
      const drag = panDragRef.current;
      const nextX = drag.panX + e.clientX - drag.startX;
      const nextY = drag.panY + e.clientY - drag.startY;
      if (Math.abs(e.clientX - drag.startX) > 2 || Math.abs(e.clientY - drag.startY) > 2) {
        drag.moved = true;
      }
      panRef.current = { x: nextX, y: nextY };
      scheduleCameraFrame();
    }
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('.runtime-canvas-node, .runtime-canvas-item, button, input, textarea, webview')) return;

    e.preventDefault();
    const point = clientToCanvasPoint(e.clientX, e.clientY);
    setEditingTextItemId(null);
    setContextMenu(null);
    setAddNodeMenu({ x: e.clientX, y: e.clientY, canvasX: point.x, canvasY: point.y });
  };

  const addNodeFromContextMenu = (type: AddNodeType) => {
    if (!addNodeMenu) return;
    addPanel(type, undefined, { x: addNodeMenu.canvasX, y: addNodeMenu.canvasY });
    setAddNodeMenu(null);
  };

  const loadAndroidDevices = async () => {
    setAndroidPicker((current) => current && { ...current, loading: true, error: null });
    const result = await window.ipcRenderer.invoke('android:devices');
    setAndroidPicker((current) => current && {
      ...current,
      loading: false,
      devices: Array.isArray(result?.devices) ? result.devices : [],
      error: result?.success ? null : (result?.error || 'Failed to list adb devices.')
    });
  };

  const openAndroidPicker = () => {
    if (!addNodeMenu) return;
    setAndroidPicker({ canvasX: addNodeMenu.canvasX, canvasY: addNodeMenu.canvasY, devices: [], loading: true, error: null });
    setAddNodeMenu(null);
    void loadAndroidDevices();
  };

  // Android nodes mirror one adb device; the serial identifies it for the CLI.
  const addAndroidPanel = (device: AndroidDeviceInfo, position: { x: number; y: number }) => {
    const existing = panelsRef.current.find((panel) => panel.type === 'android' && panel.metadata.android_serial === device.serial);
    if (existing) {
      patchSession((current) => ({ ...current, selectedPanelId: existing.id }));
      setAndroidPicker(null);
      return;
    }

    const panelId = `android-${Math.random().toString(36).substring(2, 8)}`;
    patchSession((current) => {
      const newPanel: AgentPanel = {
        id: panelId,
        name: device.model || device.serial,
        status: 'on',
        logs: '',
        type: 'android',
        metadata: { android_serial: device.serial, android_model: device.model || undefined },
        width: getPanelWidth(1),
        height: getPanelHeight(2),
        colSpan: 1,
        rowSpan: 2
      };
      return {
        ...current,
        panels: [...current.panels, newPanel],
        layoutMode: 'manual',
        selectedPanelId: newPanel.id,
        layout: [
          ...current.layout.filter((item) => current.panels.some((panel) => panel.id === item.i)),
          { i: newPanel.id, x: position.x, y: position.y, w: 1, h: 2, minW: 1, minH: 1 }
        ],
        nodeLayers: { ...(current.nodeLayers || {}), [newPanel.id]: getTopLayer(current) + 1 }
      };
    });
    setAndroidPicker(null);
  };

  const stopPan = () => {
    if (selectionGestureRef.current) {
      const rect = selectionGestureRef.current;
      const hit = collectMarqueeSelection(rect);
      selectionGestureRef.current = null;
      hideSelectionRectDom();
      setSelectionRect(null);
      setSelectedPanelIds(hit.panelIds);
      setSelectedCanvasItemIds(hit.itemIds);
      selectedPanelIdsRef.current = hit.panelIds;
      selectedCanvasItemIdsRef.current = hit.itemIds;
      if (hit.panelIds.length === 1 && hit.itemIds.length === 0) {
        handleSelectPanel(hit.panelIds[0]);
      } else if (hit.panelIds.length === 0) {
        patchSession((current) => (
          current.selectedPanelId == null ? current : { ...current, selectedPanelId: null }
        ));
      }
    }
    if (panDragRef.current) {
      panDragRef.current = null;
      canvasGestureRef.current = Boolean(dragPreviewRef.current);
      syncCanvasGestureClasses(false, Boolean(dragPreviewRef.current));
      applyCameraTransform();
      commitCameraState();
      patchSession((current) => ({ ...current, selectedPanelId: null }));
      setSelectedPanelIds([]);
      setSelectedCanvasItemIds([]);
      setEditingTextItemId(null);
    }
    hideSelectionRectDom();
    setSelectionRect(null);
  };

  // Persist the page a browser panel is on, so it reopens there after a restart.
  const handleBrowserNavigate = useCallback((panelId: string, url: string) => {
    if (url !== BROWSER_START_URL && !/^(https?|file):/i.test(url)) return;
    patchSession((current) => {
      const target = current.panels.find((panel) => panel.id === panelId);
      if (!target || target.metadata.initial_target === url) return current;
      return {
        ...current,
        panels: current.panels.map((panel) => panel.id === panelId
          ? { ...panel, metadata: { ...panel.metadata, initial_target: url } }
          : panel)
      };
    });
  }, [patchSession]);

  // Ctrl + wheel zooms around the cursor: the canvas point under the mouse
  // stays fixed, so the pan is adjusted together with the scale. The listener
  // is native and non-passive because React registers wheel handlers as
  // passive, which makes preventDefault a no-op.
  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) return;

    const applyCanvasZoom = (clientX: number, clientY: number, deltaY: number) => {
      const currentZoom = zoomRef.current;
      const currentPan = panRef.current;
      const nextZoom = clamp(currentZoom * Math.exp(-deltaY * 0.001), 0.35, 1.75);
      if (nextZoom === currentZoom) return;

      const rect = viewport.getBoundingClientRect();
      const pointerX = clientX - rect.left;
      const pointerY = clientY - rect.top;
      const ratio = nextZoom / currentZoom;
      panRef.current = {
        x: pointerX - (pointerX - currentPan.x) * ratio,
        y: pointerY - (pointerY - currentPan.y) * ratio
      };
      zoomRef.current = nextZoom;
      scheduleCameraFrame();
      scheduleCameraCommit();
    };
    applyCanvasZoomRef.current = applyCanvasZoom;

    const interruptGesturesForZoom = () => {
      if (dragCleanupRef.current) {
        discardDragPreviewRef.current = true;
        dragCleanupRef.current();
      }
      if (panDragRef.current) {
        panDragRef.current = null;
        canvasGestureRef.current = false;
        syncCanvasGestureClasses(false, false);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      interruptGesturesForZoom();
      applyCanvasZoom(event.clientX, event.clientY, event.deltaY);
    };

    const handleForwardedZoom = (event: Event) => {
      const detail = (event as CustomEvent<{ clientX: number; clientY: number; deltaY: number }>).detail;
      if (!detail) return;
      interruptGesturesForZoom();
      applyCanvasZoom(detail.clientX, detail.clientY, detail.deltaY);
    };

    const handlePointerDownCapture = (event: PointerEvent) => {
      activeCanvasPointersRef.current.add(event.pointerId);
      if (activeCanvasPointersRef.current.size > 1) {
        interruptGesturesForZoom();
      }
    };
    const handlePointerUpCapture = (event: PointerEvent) => {
      activeCanvasPointersRef.current.delete(event.pointerId);
    };

    const handleNativePanMove = (event: PointerEvent) => {
      const drag = panDragRef.current;
      if (!drag) return;
      event.preventDefault();
      if (Math.abs(event.clientX - drag.startX) > 2 || Math.abs(event.clientY - drag.startY) > 2) {
        drag.moved = true;
      }
      panRef.current = {
        x: drag.panX + event.clientX - drag.startX,
        y: drag.panY + event.clientY - drag.startY
      };
      scheduleCameraFrame();
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false, capture: true });
    viewport.addEventListener('terminus-canvas-zoom', handleForwardedZoom as EventListener);
    viewport.addEventListener('pointerdown', handlePointerDownCapture, true);
    viewport.addEventListener('pointerup', handlePointerUpCapture, true);
    viewport.addEventListener('pointercancel', handlePointerUpCapture, true);
    viewport.addEventListener('pointermove', handleNativePanMove, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', handleWheel, true);
      viewport.removeEventListener('terminus-canvas-zoom', handleForwardedZoom as EventListener);
      viewport.removeEventListener('pointerdown', handlePointerDownCapture, true);
      viewport.removeEventListener('pointerup', handlePointerUpCapture, true);
      viewport.removeEventListener('pointercancel', handlePointerUpCapture, true);
      viewport.removeEventListener('pointermove', handleNativePanMove);
    };
  }, [scheduleCameraCommit, scheduleCameraFrame]);

  const fitAllNodesToView = useCallback(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) return;

    const allFrames = [
      ...panelFrames.map(({ frame }) => frame),
      ...canvasItemFrames.map(({ frame }) => frame)
    ];

    if (allFrames.length === 0) {
      setCameraImmediate({ x: 24, y: 18 }, 1);
      return;
    }

    const minX = Math.min(...allFrames.map((f) => f.x));
    const minY = Math.min(...allFrames.map((f) => f.y));
    const maxX = Math.max(...allFrames.map((f) => f.x + f.w));
    const maxY = Math.max(...allFrames.map((f) => f.y + f.h));

    const contentWidth = Math.max(100, maxX - minX);
    const contentHeight = Math.max(100, maxY - minY);

    const vpWidth = viewport.clientWidth || 1200;
    const vpHeight = viewport.clientHeight || 800;

    const padding = 80;
    const scaleX = (vpWidth - padding * 2) / contentWidth;
    const scaleY = (vpHeight - padding * 2) / contentHeight;
    const targetZoom = clamp(Math.min(scaleX, scaleY, 1.0), 0.35, 1.25);

    const targetPanX = (vpWidth - contentWidth * targetZoom) / 2 - minX * targetZoom;
    const targetPanY = (vpHeight - contentHeight * targetZoom) / 2 - minY * targetZoom;

    setCameraImmediate(
      { x: Math.round(targetPanX), y: Math.round(targetPanY) },
      targetZoom
    );
  }, [panelFrames, canvasItemFrames, setCameraImmediate]);

  const reorganizeNodesToGrid = useCallback(() => {
    patchSession((current) => {
      const colWidth = 720;
      const rowHeight = 460;
      const cols = 3;

      const newLayout = current.panels.map((panel, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        return {
          i: panel.id,
          x: NODE_START_X + col * colWidth,
          y: NODE_START_Y + row * rowHeight,
          w: panel.colSpan || 3,
          h: panel.rowSpan || 1,
          minW: 1,
          minH: 1
        };
      });

      return {
        ...current,
        layoutMode: 'manual',
        layout: newLayout
      };
    });
    setCameraImmediate({ x: 24, y: 18 }, 1);
  }, [patchSession, setCameraImmediate]);

  const bringNodeToView = useCallback((nodeId: string, kind: 'panel' | 'item' = 'panel') => {
    const frame = kind === 'panel'
      ? panelFrames.find((p) => p.panel.id === nodeId)?.frame
      : canvasItemFrames.find((c) => c.item.id === nodeId)?.frame;
    if (!frame) return;
    const viewport = canvasViewportRef.current;
    const vpWidth = viewport?.clientWidth || 1200;
    const vpHeight = viewport?.clientHeight || 800;
    setCameraImmediate({
      x: Math.round(vpWidth / 2 - (frame.x + frame.w / 2)),
      y: Math.round(vpHeight / 2 - (frame.y + frame.h / 2))
    }, 1);
  }, [panelFrames, canvasItemFrames, setCameraImmediate]);

  const hasAutoCenteredRef = useRef(false);
  useEffect(() => {
    if (hasAutoCenteredRef.current) return;
    const viewport = canvasViewportRef.current;
    if (!viewport || panelFrames.length === 0) return;

    const vpWidth = viewport.clientWidth || 1200;
    const vpHeight = viewport.clientHeight || 800;
    const visibleRect = {
      x: -pan.x / zoom,
      y: -pan.y / zoom,
      w: vpWidth / zoom,
      h: vpHeight / zoom
    };

    const hasVisibleNode = panelFrames.some(({ frame }) => intersectsRect(frame, visibleRect));
    if (!hasVisibleNode) {
      fitAllNodesToView();
      hasAutoCenteredRef.current = true;
    }
  }, [panelFrames, pan, zoom, fitAllNodesToView]);

  useHotkeys({
    'workspace:selectAll': () => {
      setSelectedPanelIds(session.panels.map((p) => p.id));
      setSelectedCanvasItemIds((session.canvasItems || []).map((item) => item.id));
    },
    'workspace:deleteSelected': () => {
      removeSelectedNodes();
    },
    'workspace:deselectAll': () => {
      setSelectedPanelIds([]);
      setSelectedCanvasItemIds([]);
      patchSession((current) => ({ ...current, selectedPanelId: null }));
      setAddNodeMenu(null);
      setContextMenu(null);
      setAndroidPicker(null);
    },
    'workspace:fitView': () => {
      fitAllNodesToView();
    },
    'workspace:resetZoom': () => {
      setCameraImmediate({ x: 24, y: 18 }, 1);
    },
    'workspace:reorganizeGrid': () => {
      reorganizeNodesToGrid();
    },
    'workspace:newTerminal': () => {
      addPanel('terminal');
    },
    'workspace:newBrowser': () => {
      addPanel('browser');
    },
    'workspace:newNotepad': () => {
      addPanel('notepad');
    },
    'workspace:newNote': () => {
      addPanel('comment');
    },
    'workspace:newText': () => {
      addPanel('text');
    },
    'workspace:toggleVoice': () => {
      void handleToggleSpeech();
    }
  });

  const panelFrameById = new Map(panelFrames.map(({ panel, frame }) => [panel.id, frame]));
  panelFrameByIdRef.current = panelFrameById;

  const getBestAnchor = (
    frame: { x: number; y: number; w: number; h: number },
    target: { x: number; y: number },
    offset = 0
  ) => {
    const anchors = [
      { side: 'left', x: frame.x, y: frame.y + frame.h / 2 + offset },
      { side: 'right', x: frame.x + frame.w, y: frame.y + frame.h / 2 + offset },
      { side: 'top', x: frame.x + frame.w / 2 + offset, y: frame.y },
      { side: 'bottom', x: frame.x + frame.w / 2 + offset, y: frame.y + frame.h }
    ];

    return anchors
      .map((anchor) => ({
        ...anchor,
        distance: Math.hypot(anchor.x - target.x, anchor.y - target.y)
      }))
      .sort((a, b) => a.distance - b.distance)[0];
  };

  const getLivePanelFrame = (panelId: string) => {
    const frame = panelFrameByIdRef.current.get(panelId) || panelFrameById.get(panelId);
    if (!frame) return undefined;
    const preview = dragPreviewRef.current?.panels[panelId];
    return preview ? { ...frame, x: preview.x, y: preview.y } : frame;
  };

  const getConnectionAnchors = (connection: RuntimeConnection, connectionIndex: number) => {
    const from = getLivePanelFrame(connection.fromId);
    const to = getLivePanelFrame(connection.toId);
    if (!from || !to) return null;

    if (connection.fromId === connection.toId) {
      const offset = 18 + (connectionIndex % 4) * 16;
      return {
        loop: true,
        x1: from.x + from.w,
        y1: from.y + 62 + offset,
        x2: from.x + from.w,
        y2: from.y + 118 + offset,
        width: 130 + (connectionIndex % 3) * 34,
        fromSide: connection.fromSide || ('right' as RuntimeConnectionSide),
        toSide: connection.toSide || ('right' as RuntimeConnectionSide)
      };
    }

    const offset = ((connectionIndex % 5) - 2) * 8;

    let x1: number;
    let y1: number;
    let fromSide: RuntimeConnectionSide;

    if (connection.fromSide) {
      fromSide = connection.fromSide;
      const pt = getSideAnchorPoint(from, fromSide, connection.fromRatio ?? 0.5, fromSide === 'top' || fromSide === 'bottom' ? offset : 0);
      x1 = pt.x;
      y1 = pt.y;
    } else {
      const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
      const best = getBestAnchor(from, toCenter, offset);
      x1 = best.x;
      y1 = best.y;
      fromSide = best.side as RuntimeConnectionSide;
    }

    let x2: number;
    let y2: number;
    let toSide: RuntimeConnectionSide;

    if (connection.toSide) {
      toSide = connection.toSide;
      const pt = getSideAnchorPoint(to, toSide, connection.toRatio ?? 0.5, toSide === 'top' || toSide === 'bottom' ? -offset : 0);
      x2 = pt.x;
      y2 = pt.y;
    } else {
      const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
      const best = getBestAnchor(to, fromCenter, -offset);
      x2 = best.x;
      y2 = best.y;
      toSide = best.side as RuntimeConnectionSide;
    }

    return {
      loop: false,
      x1,
      y1,
      x2,
      y2,
      fromSide,
      toSide
    };
  };

  const getRopePathBetweenPoints = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    fromSide: RuntimeConnectionSide = 'right',
    toSide: RuntimeConnectionSide = 'left'
  ) => {
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);

    const getControlPoint = (
      px: number,
      py: number,
      side: RuntimeConnectionSide,
      distX: number,
      distY: number
    ) => {
      const offsetH = Math.max(32, Math.min(distX * 0.5, 180));
      const offsetV = Math.max(32, Math.min(distY * 0.5, 180));
      switch (side) {
        case 'right':
          return { x: px + offsetH, y: py };
        case 'left':
          return { x: px - offsetH, y: py };
        case 'bottom':
          return { x: px, y: py + offsetV };
        case 'top':
          return { x: px, y: py - offsetV };
      }
    };

    const cp1 = getControlPoint(x1, y1, fromSide, dx, dy);
    const cp2 = getControlPoint(x2, y2, toSide, dx, dy);

    return `M ${x1} ${y1} C ${cp1.x} ${cp1.y}, ${cp2.x} ${cp2.y}, ${x2} ${y2}`;
  };

  const getRopePath = (connection: RuntimeConnection, connectionIndex: number) => {
    const anchors = getConnectionAnchors(connection, connectionIndex);
    if (!anchors) return null;

    if (anchors.loop) {
      const loopWidth = anchors.width ?? 130;
      return `M ${anchors.x1} ${anchors.y1} C ${anchors.x1 + loopWidth} ${anchors.y1 - 26}, ${anchors.x2 + loopWidth} ${anchors.y2 + 74}, ${anchors.x2} ${anchors.y2}`;
    }

    return getRopePathBetweenPoints(
      anchors.x1,
      anchors.y1,
      anchors.x2,
      anchors.y2,
      anchors.fromSide,
      anchors.toSide
    );
  };

  applyDragPreviewDomRef.current = (preview: DragPreview) => {
    const cache = dragDomCacheRef.current;
    const surface = canvasSurfaceRef.current;
    if (!surface) return;

    Object.entries(preview.panels).forEach(([panelId, position]) => {
      const node = cache?.panels.get(panelId)
        || surface.querySelector(`.runtime-canvas-node[data-panel-id="${CSS.escape(panelId)}"]`) as HTMLElement | null;
      if (!node) return;
      const origin = cache?.origins.panels[panelId];
      if (origin) {
        node.style.transform = `translate(${position.x - origin.x}px, ${position.y - origin.y}px)`;
      } else {
        node.style.left = `${position.x}px`;
        node.style.top = `${position.y}px`;
      }
    });

    Object.entries(preview.items).forEach(([itemId, position]) => {
      const node = cache?.items.get(itemId)
        || surface.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`) as HTMLElement | null;
      if (!node) return;
      const origin = cache?.origins.items[itemId];
      if (origin) {
        node.style.transform = `translate(${position.x - origin.x}px, ${position.y - origin.y}px)`;
      } else {
        node.style.left = `${position.x}px`;
        node.style.top = `${position.y}px`;
      }
    });

    const connectionsToUpdate = cache?.connections.length
      ? cache.connections
      : (session.connections || []).map((connection, index) => ({
          connection,
          index,
          group: surface.querySelector(`[data-connection-id="${CSS.escape(connection.id)}"]`)
        })).filter((entry): entry is { connection: RuntimeConnection; index: number; group: Element } => Boolean(entry.group));

    connectionsToUpdate.forEach(({ connection, index, group }) => {
      const path = getRopePath(connection, index);
      const anchors = getConnectionAnchors(connection, index);
      if (!path || !anchors) return;
      group.querySelectorAll('path').forEach((entry) => entry.setAttribute('d', path));
      const circles = group.querySelectorAll('circle');
      if (circles[0]) {
        circles[0].setAttribute('cx', String(anchors.x1));
        circles[0].setAttribute('cy', String(anchors.y1));
      }
      if (circles[1]) {
        circles[1].setAttribute('cx', String(anchors.x2));
        circles[1].setAttribute('cy', String(anchors.y2));
      }
    });
  };

  useLayoutEffect(() => {
    applyCameraTransform();
    syncCanvasGestureClasses(Boolean(panDragRef.current), Boolean(dragPreviewRef.current) || Boolean(dragCleanupRef.current));
    if (dragPreviewRef.current) applyDragPreviewDomRef.current(dragPreviewRef.current);
    if (selectionGestureRef.current) paintSelectionRectDom(selectionGestureRef.current);
  });

  const getDraftPath = () => {
    if (!connectionDraft) return null;

    const frame = getLivePanelFrame(connectionDraft.fromId);
    if (!frame) return null;

    const fromSide = connectionDraft.fromSide || 'right';
    const fromRatio = connectionDraft.fromRatio ?? 0.5;
    const origin = getSideAnchorPoint(frame, fromSide, fromRatio);

    const dx = connectionDraft.x - origin.x;
    const dy = connectionDraft.y - origin.y;
    let draftToSide: RuntimeConnectionSide;
    if (fromSide === 'top' || fromSide === 'bottom') {
      draftToSide = dy < 0 ? 'bottom' : 'top';
    } else {
      draftToSide = dx >= 0 ? 'left' : 'right';
    }

    return getRopePathBetweenPoints(
      origin.x,
      origin.y,
      connectionDraft.x,
      connectionDraft.y,
      fromSide,
      draftToSide
    );
  };

  const panelHandlersRef = useRef({
    startPanelDrag,
    handleContextMenu,
    startConnectionDrag,
    removePanel,
    handleToggleSize,
    updatePanelSize,
    handleManualResize,
    handleSelectPanel,
    resizeBrowserPanel,
    panelFrameById
  });
  panelHandlersRef.current = {
    startPanelDrag,
    handleContextMenu,
    startConnectionDrag,
    removePanel,
    handleToggleSize,
    updatePanelSize,
    handleManualResize,
    handleSelectPanel,
    resizeBrowserPanel,
    panelFrameById
  };

  const stablePanelPointerDown = useCallback((event: React.PointerEvent, panel: AgentPanel) => {
    panelHandlersRef.current.startPanelDrag(event, panel);
  }, []);
  const stablePanelContextMenu = useCallback((event: React.MouseEvent, panelId: string) => {
    panelHandlersRef.current.handleContextMenu(event, panelId, 'panel');
  }, []);
  const stableStartConnection = useCallback((
    event: React.PointerEvent,
    panelId: string,
    frame: PanelFrame,
    side: RuntimeConnectionSide
  ) => {
    panelHandlersRef.current.startConnectionDrag(event, panelId, frame, side, 0.5);
  }, []);
  const stableClosePanel = useCallback((panelId: string) => {
    panelHandlersRef.current.removePanel(panelId);
  }, []);
  const stableToggleSize = useCallback((panelId: string) => {
    panelHandlersRef.current.handleToggleSize(panelId);
  }, []);
  const stableUpdateSpans = useCallback((panelId: string, colSpan: number, rowSpan: number) => {
    panelHandlersRef.current.updatePanelSize(panelId, colSpan, rowSpan);
  }, []);
  const stableManualResize = useCallback((panelId: string, colSpan: number, rowSpan: number) => {
    panelHandlersRef.current.handleManualResize(panelId, colSpan, rowSpan);
  }, []);
  const stableSelectPanel = useCallback((panelId: string) => {
    panelHandlersRef.current.handleSelectPanel(panelId);
  }, []);
  const stablePanelResize = useCallback((panelId: string, width: number, height: number, deltaX: number, deltaY: number) => {
    const frame = panelHandlersRef.current.panelFrameById.get(panelId);
    if (!frame) return;
    panelHandlersRef.current.resizeBrowserPanel(panelId, width, height, frame.x + deltaX, frame.y + deltaY);
  }, []);

  return (
    <div className="flex flex-col h-full overflow-hidden relative bg-[var(--theme-bg)]">
      <Titlebar />
      <Topbar
        activeTab="runtime"
        onTabChange={onNavigate}
        mode="workspace"
        agents={agents}
        activePanelsCount={session.panels.length}
        totalPanelsCount={totalPanelsCount}
        onAddPanel={addPanel}
        activeProject={project}
        onCloseProject={onCloseProject}
        speechActive={speechListening}
        speechSupported={speechSupported}
        speechEnabled={speechEnabled}
        onToggleSpeech={handleToggleSpeech}
      />
      <CenterAlert message={speechOverlay?.message} variant={speechOverlay?.variant} />

      <div className="h-[42px] shrink-0 border-b border-line flex items-center px-6 text-[10px] tracking-[0.1em] uppercase bg-panel/40 overflow-x-auto no-scrollbar">
        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Project</span>
          <span className="text-accent font-medium tracking-[0.05em]">{project.nm}</span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Directory</span>
          <span className="text-fg font-mono tracking-normal normal-case">{project.pt}</span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Canvas</span>
          <span className="text-fg tracking-[0.05em]">{session.panels.length + canvasItems.length} nodes</span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Status</span>
          <span className="text-fg flex items-center tracking-[0.05em]">
            <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${session.panels.length > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
            {session.panels.length > 0 ? 'active runtime' : 'idle'}
          </span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div
          className="flex flex-col gap-0.5 min-w-fit cursor-pointer hover:opacity-80 transition-opacity"
          onClick={() => onNavigate('usage')}
          title="Click to view detailed token usage"
        >
          <span className="text-fg-dim">Tokens Usage</span>
          <span className="text-accent font-mono tracking-normal normal-case">{formatTokenCount(totalTokens)}</span>
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-1.5 shrink-0 no-drag">
          <button
            className="h-[24px] px-2 border border-line-2 text-fg-mid hover:text-fg hover:border-line bg-panel/30 text-[10px] font-mono flex items-center gap-1 transition-colors"
            onClick={fitAllNodesToView}
            title="Enquadrar todos os nós na tela (Fit)"
          >
            <span className="text-accent">⤢</span> Fit
          </button>
          <button
            className="h-[24px] px-2 border border-line-2 text-fg-mid hover:text-fg hover:border-line bg-panel/30 text-[10px] font-mono flex items-center gap-1 transition-colors"
            onClick={reorganizeNodesToGrid}
            title="Reorganizar todos os nós em grade"
          >
            <span>⊞</span> Grid
          </button>
          <button className="h-[24px] w-[26px] border border-line-2 text-fg-mid hover:text-fg hover:border-line bg-panel/30" onClick={() => setCameraImmediate(panRef.current, clamp(zoomRef.current - 0.08, 0.35, 1.75))}>-</button>
          <button ref={zoomPercentButtonRef} className="h-[24px] min-w-[52px] border border-line-2 text-accent bg-accent/5 font-mono text-[11px]" onClick={() => setCameraImmediate({ x: 24, y: 18 }, 1)} title="Resetar zoom para 100% e posição">{Math.round(zoom * 100)}%</button>
          <button className="h-[24px] w-[26px] border border-line-2 text-fg-mid hover:text-fg hover:border-line bg-panel/30" onClick={() => setCameraImmediate(panRef.current, clamp(zoomRef.current + 0.08, 0.35, 1.75))}>+</button>
        </div>
      </div>

      <div ref={dragShieldRef} className="runtime-canvas-drag-shield" />

      <div
        ref={canvasViewportRef}
        className="flex-1 min-h-0 relative overflow-hidden cursor-grab active:cursor-grabbing runtime-canvas-viewport"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={stopPan}
        onPointerCancel={stopPan}
        onContextMenu={handleCanvasContextMenu}
      >
        <div
          ref={canvasSurfaceRef}
          className={`absolute left-0 top-0 runtime-canvas-surface ${connectionDraft ? 'is-connecting' : ''}`}
          style={{
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            transform: `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`,
            transformOrigin: '0 0'
          }}
        >
          <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible">
            {connections.map((connection, index) => {
              const path = getRopePath(connection, index);
              const anchors = getConnectionAnchors(connection, index);
              if (!path) return null;

              const isFlowing =
                activeFlowNodeIds.includes(connection.fromId) ||
                activeFlowNodeIds.includes(connection.toId);

              return (
                <g key={connection.id} data-connection-id={connection.id}>
                  <path
                    d={path}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="18"
                    strokeLinecap="round"
                    className="runtime-rope-hit pointer-events-auto"
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      removeConnection(connection.id);
                    }}
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="rgba(0,0,0,0.62)"
                    strokeWidth="4.8"
                    strokeLinecap="round"
                  />
                  <path
                    className={`runtime-rope ${isFlowing ? 'is-flowing' : ''}`}
                    d={path}
                    fill="none"
                    stroke={
                      isFlowing
                        ? 'color-mix(in srgb, var(--theme-accent) 42%, var(--theme-panel) 58%)'
                        : 'color-mix(in srgb, var(--theme-accent) 58%, var(--theme-fg-mid) 42%)'
                    }
                    strokeOpacity={isFlowing ? '0.88' : '0.92'}
                    strokeWidth={isFlowing ? '2.4' : '2.15'}
                    strokeLinecap="round"
                  />
                  {isFlowing ? (
                    <path
                      className="runtime-rope-stripe"
                      d={path}
                      fill="none"
                      stroke="color-mix(in srgb, var(--theme-accent) 70%, white 30%)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  ) : (
                    <path
                      d={path}
                      fill="none"
                      stroke="rgba(255,255,255,0.28)"
                      strokeWidth="0.7"
                      strokeLinecap="round"
                    />
                  )}
                  {anchors && (
                    <>
                      <circle
                        cx={anchors.x1}
                        cy={anchors.y1}
                        r={isFlowing ? '4.6' : '4'}
                        fill={isFlowing ? 'var(--theme-accent)' : 'var(--theme-panel)'}
                        stroke="var(--theme-accent)"
                        strokeWidth="1.2"
                        className={isFlowing ? 'runtime-rope-anchor-active' : undefined}
                      />
                      <circle
                        cx={anchors.x2}
                        cy={anchors.y2}
                        r={isFlowing ? '4.6' : '4'}
                        fill={isFlowing ? 'var(--theme-accent)' : 'var(--theme-panel)'}
                        stroke="var(--theme-accent)"
                        strokeWidth="1.2"
                        className={isFlowing ? 'runtime-rope-anchor-active' : undefined}
                      />
                    </>
                  )}
                </g>
              );
            })}
            {(() => {
              const draftPath = getDraftPath();
              if (!draftPath) return null;

              return (
                <g className="runtime-rope-draft">
                  <path
                    d={draftPath}
                    fill="none"
                    stroke="rgba(0,0,0,0.48)"
                    strokeWidth="4.8"
                    strokeLinecap="round"
                  />
                  <path
                    className="runtime-rope"
                    d={draftPath}
                    fill="none"
                    stroke="color-mix(in srgb, var(--theme-accent) 58%, var(--theme-fg-mid) 42%)"
                    strokeOpacity="0.92"
                    strokeWidth="2.15"
                    strokeLinecap="round"
                  />
                  <path
                    d={draftPath}
                    fill="none"
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="0.7"
                    strokeLinecap="round"
                  />
                </g>
              );
            })()}
          </svg>

          <div
            ref={selectionRectElRef}
            className="runtime-selection-rect absolute"
            style={{
              display: selectionRect ? 'block' : 'none',
              left: selectionRect?.x ?? 0,
              top: selectionRect?.y ?? 0,
              width: selectionRect?.w ?? 0,
              height: selectionRect?.h ?? 0,
              zIndex: 9999
            }}
          />

          {canvasItemFrames.map(({ item, frame }) => {
            const itemHeight = item.type === 'text' ? getTextDisplayHeight(item) : item.h;
            const isSelectedItem = selectedCanvasItemIds.includes(item.id);

            return (
              <div
                key={item.id}
                data-item-id={item.id}
                className={`runtime-canvas-item absolute ${
                  item.type === 'comment'
                    ? 'border bg-warn/10 border-warn/30'
                    : item.type === 'link'
                      ? 'border bg-accent/8 border-accent/35'
                      : 'runtime-text-node'
                } ${isSelectedItem ? 'is-selected' : ''}`}
                draggable={false}
                style={{ left: frame.x, top: frame.y, width: item.w, height: itemHeight, zIndex: item.zIndex || 1 }}
                onPointerDown={(e) => startCanvasItemDrag(e, item)}
                tabIndex={item.type === 'text' ? 0 : undefined}
                aria-label={item.type === 'text' ? `Text: ${item.text}` : undefined}
                onFocus={() => { if (item.type === 'text' && !isSelectedItem) selectSingleCanvasItem(item.id); }}
                onDoubleClick={() => {
                  if (item.type === 'text') { selectSingleCanvasItem(item.id); setEditingTextItemId(item.id); }
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget || item.type !== 'text') return;
                  if (event.key === 'Enter') { event.preventDefault(); selectSingleCanvasItem(item.id); setEditingTextItemId(item.id); }
                  if (event.key === 'Escape') { setEditingTextItemId(null); setSelectedCanvasItemIds([]); }
                }}
                onContextMenu={(e) => {
                  if (item.type === 'text' && !(selectedNodeCount > 1 && selectedCanvasItemIds.includes(item.id))) {
                    selectSingleCanvasItem(item.id);
                  }
                  handleContextMenu(e, item.id, 'item');
                }}
              >
              {item.type === 'text' ? (
                <>
                  {editingTextItemId === item.id && isSelectedItem ? (
                    <textarea
                      autoFocus
                      aria-label="Edit text content"
                      value={item.text}
                      className="runtime-text-editor runtime-text-display p-1 normal-case tracking-normal"
                      style={{ color: item.color || 'var(--theme-fg)', fontSize: item.fontSize || 28, fontFamily: item.fontFamily || 'Virgil, "Comic Sans MS", "Segoe Print", cursive', lineHeight: 1.16 }}
                      onChange={(event) => updateCanvasItem(item.id, { text: event.target.value })}
                      onBlur={() => setEditingTextItemId(null)}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
                          event.preventDefault(); setEditingTextItemId(null); event.currentTarget.parentElement?.focus();
                        }
                      }}
                    />
                  ) : <div
                    className="runtime-text-display p-1 select-none normal-case tracking-normal"
                    style={{
                      height: '100%',
                      color: item.color || 'var(--theme-fg)',
                      fontSize: item.fontSize || 28,
                      fontFamily: item.fontFamily || 'Virgil, "Comic Sans MS", "Segoe Print", cursive',
                      lineHeight: 1.16
                    }}
                  >
                    {item.text}
                  </div>}
                  {isSelectedItem && editingTextItemId !== item.id && TEXT_RESIZE_DIRECTIONS.map((direction) => (
                    <button
                      key={direction}
                      type="button"
                      tabIndex={-1}
                      className={`runtime-text-resize runtime-text-resize-${direction}`}
                      onPointerDown={(event) => startCanvasItemResize(event, item, direction)}
                      aria-label={`Scale text ${direction}`}
                      title="Drag to scale text"
                    />
                  ))}
                </>
              ) : (
                <>
                  <div className="h-[24px] border-b border-line/70 px-2.5 flex items-center gap-2 text-[9px] tracking-[0.16em] uppercase text-fg-dim select-none">
                    <span className={item.type === 'comment' ? 'text-warn' : 'text-accent'}>
                      {item.type}
                    </span>
                    <span className="text-fg-faint font-mono tracking-normal">[{item.id}]</span>
                    <div className="flex-1" />
                    <button className="text-fg-dim hover:text-err" onClick={() => removeCanvasItem(item.id)}>x</button>
                  </div>
                  <div className="p-3">
                    <textarea
                      value={item.text}
                      onChange={(event) => updateCanvasItem(item.id, { text: event.target.value })}
                      className="w-full min-h-[66px] resize-none bg-transparent border-none outline-none text-fg text-[12px] leading-relaxed font-mono normal-case tracking-normal"
                    />
                    {item.type === 'link' && (
                      <div className="mt-2 flex gap-2">
                        <input
                          value={item.url || ''}
                          onChange={(event) => updateCanvasItem(item.id, { url: event.target.value })}
                          className="flex-1 bg-panel/40 border border-line-2 px-2 py-1 text-[10px] text-accent outline-none font-mono normal-case tracking-normal"
                        />
                        <button
                          className="px-2 border border-accent/30 text-accent bg-accent/10 text-[9px] uppercase"
                          onClick={() => item.url && window.open(item.url, '_blank')}
                        >
                          open
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            );
          })}

          {panelFrames.map(({ panel, frame }) => (
            <CanvasPanelNode
              key={panel.id}
              panel={panel}
              frame={frame}
              zIndex={getNodeLayer(panel.id)}
              isSelected={session.selectedPanelId === panel.id || selectedPanelIds.includes(panel.id)}
              isMultiSelected={selectedPanelIds.includes(panel.id)}
              draftSide={connectionDraft?.fromId === panel.id ? (connectionDraft.fromSide || null) : null}
              onPanelPointerDown={stablePanelPointerDown}
              onPanelContextMenu={stablePanelContextMenu}
              onStartConnection={stableStartConnection}
              onClose={stableClosePanel}
              onToggleSize={stableToggleSize}
              onUpdateSpans={stableUpdateSpans}
              onManualResize={stableManualResize}
              onPanelResize={stablePanelResize}
              onSelectPanel={stableSelectPanel}
              onBrowserNavigate={handleBrowserNavigate}
              onBrowserContextMenu={handleBrowserContextMenu}
              onNotepadContentChange={handleNotepadContentChange}
              onNotepadTitleChange={handleNotepadTitleChange}
            />
          ))}
        </div>
        {selectedTextItem && textToolbarPosition && !selectionRect && (
          <TextToolbar
            item={selectedTextItem}
            {...textToolbarPosition}
            onChange={(patch) => updateCanvasItem(selectedTextItem.id, patch)}
            onEdit={() => setEditingTextItemId(selectedTextItem.id)}
            onDelete={() => removeCanvasItem(selectedTextItem.id)}
          />
        )}
      </div>

      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[10px] tracking-[0.18em] uppercase">
        <span className="text-fg-dim flex items-center select-none">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1.5 shadow-[0_0_8px_var(--theme-accent)]" />
          {project.nm}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onCloseProject && onCloseProject();
            }}
            title="Close project"
            className="text-[9.5px] text-accent hover:text-err ml-2 cursor-pointer bg-transparent border-none p-0 flex items-center justify-center font-mono leading-none tracking-normal normal-case hover:underline"
          >
            [CLOSE]
          </button>
        </span>
        <span className="text-fg-dim ml-6">
          NODES <b className="text-fg font-normal ml-1.5">{session.panels.length + canvasItems.length}</b>
        </span>

        <div className="w-[1px] h-[14px] bg-line mx-5 shrink-0" />

        <span
          onClick={() => onNavigate('usage')}
          className="text-fg-dim cursor-pointer hover:text-fg transition-colors select-none"
          title="Total project tokens (click to view Usage)"
        >
          TOKENS <b className="text-accent font-mono ml-1.5 font-normal">{formatTokenCount(totalTokens)}</b>
        </span>

        <div className="flex-1" />
        <span className="text-fg-dim mr-6">DRAG CANVAS PAN</span>
        <span ref={statusZoomLabelRef} className="text-accent">ZOOM {Math.round(zoom * 100)}%</span>
      </div>

      {agentConfigPanel && (
        <div
          className="fixed inset-0 z-[60] bg-panel/35 flex items-center justify-center"
          onMouseDown={() => !agentConfigBusy && setAgentConfigPanelId(null)}
        >
          <div
            className="w-[420px] max-w-[calc(100vw-32px)] bg-panel border border-line p-4 shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line pb-3 mb-4">
              <div className="min-w-0">
                <div className="text-[10px] tracking-[0.18em] uppercase text-fg-mid">Configure terminal</div>
                <div className="text-[9px] text-fg-dim font-mono mt-1 truncate">{agentConfigPanel.id}</div>
              </div>
              <button
                className="text-[11px] text-fg-dim hover:text-accent font-mono disabled:opacity-40"
                onClick={() => setAgentConfigPanelId(null)}
                disabled={agentConfigBusy}
              >
                CLOSE
              </button>
            </div>

            <label className="block text-[9px] tracking-[0.16em] uppercase text-fg-dim mb-1.5">Name</label>
            <input
              value={agentConfigName}
              onChange={(event) => setAgentConfigName(event.target.value)}
              className="w-full bg-panel/40 border border-line-2 px-2.5 py-2 text-[12px] text-fg outline-none focus:border-accent mb-4"
            />

            <label className="block text-[9px] tracking-[0.16em] uppercase text-fg-dim mb-1.5">Role</label>
            <div className="grid grid-cols-3 border border-line-2 mb-4">
              {(['shell', 'worker', 'orchestrator'] as AgentRuntimeRole[]).map((role) => (
                <button
                  key={role}
                  onClick={() => changeAgentRole(role)}
                  className={`h-9 text-[9px] font-mono tracking-[0.12em] uppercase border-r border-line-2 last:border-r-0 transition-colors ${
                    agentConfigRole === role ? 'bg-accent/15 text-accent' : 'text-fg-dim hover:text-fg hover:bg-panel-2'
                  }`}
                >
                  {role}
                </button>
              ))}
            </div>

            {agentConfigRole !== 'shell' && (
              <>
                <label htmlFor="terminal-agent-profile" className="block text-[9px] tracking-[0.16em] uppercase text-fg-dim mb-1.5">Agent profile</label>
                <div className="mb-4">
                  <Select id="terminal-agent-profile" value={agentConfigProfileId} disabled={agentConfigBusy} options={[
                    { value: '', label: 'None · Terminus instructions only' },
                    ...agentProfiles.map((profile) => ({ value: profile.id, label: profile.name })),
                    ...(!agentProfiles.some((profile) => profile.id === agentConfigProfileId) && agentConfigPanel.metadata.agent_profile_snapshot && agentConfigProfileId ? [{ value: agentConfigProfileId, label: agentConfigPanel.metadata.agent_profile_snapshot.name + ' · Saved snapshot' }] : [])
                  ]} onChange={setAgentConfigProfileId} />
                  <p className="mt-2 text-[10px] leading-relaxed text-fg-mid">The Terminus role and CLI guide are added to the selected profile.</p>
                </div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="terminal-provider" className="text-[9px] tracking-[0.16em] uppercase text-fg-dim">Provider</label>
                  <span className="text-[8px] text-accent border border-accent/30 px-1.5 py-0.5 font-mono uppercase">terminus cli</span>
                </div>
                <div className="mb-4"><Select id="terminal-provider" value={agentConfigProvider} disabled={agentConfigBusy} onChange={changeAgentProvider} options={AGENT_PROVIDER_OPTIONS.map((provider) => ({ value: provider.value, label: provider.label }))} /></div>

                <label className="block text-[9px] tracking-[0.16em] uppercase text-fg-dim mb-1.5">Command</label>
                <input
                  value={agentConfigCommand}
                  onChange={(event) => setAgentConfigCommand(event.target.value)}
                  placeholder={agentConfigProvider === 'custom' ? 'agent command' : undefined}
                  className="w-full bg-panel/40 border border-line-2 px-2.5 py-2 text-[12px] text-fg outline-none focus:border-accent font-mono"
                />
                {agentConfigProvider === 'custom' && <p className="mt-2 text-[10px] text-fg-mid">Use {'{promptFile}'} for an instructions file, or {'{prompt}'} for an initial prompt.</p>}
              </>
            )}

            {agentConfigError && (
              <div className="mt-3 border-l-2 border-err pl-2 text-[10px] text-err font-mono normal-case">
                {agentConfigError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-line">
              <button
                className="px-3 py-1.5 text-[10px] text-fg-dim hover:text-fg border border-line-2 disabled:opacity-40"
                onClick={() => setAgentConfigPanelId(null)}
                disabled={agentConfigBusy}
              >
                CANCEL
              </button>
              <button
                className="min-w-[88px] px-3 py-1.5 text-[10px] text-accent hover:bg-accent/10 border border-accent/35 disabled:opacity-40"
                onClick={saveAgentConfiguration}
                disabled={agentConfigBusy}
              >
                {agentConfigBusy ? 'STARTING...' : 'APPLY'}
              </button>
            </div>
          </div>
        </div>
      )}

      {browserConfigPanel && (
        <BrowserSettingsPanel key={browserConfigPanel.id} panel={browserConfigPanel} onClose={() => setBrowserConfigPanelId(null)} onSave={saveBrowserConfiguration} />
      )}

      {androidPicker && (
        <div className="fixed inset-0 bg-bg/85 backdrop-blur-sm z-[100] flex items-center justify-center text-fg font-mono" onClick={() => setAndroidPicker(null)}>
          <div className="w-[440px] bg-panel border border-line shadow-2xl flex flex-col" onClick={(event) => event.stopPropagation()}>
            <div className="h-[36px] border-b border-line flex items-center px-4 justify-between">
              <div className="flex gap-3 text-[10px] tracking-[0.15em] uppercase">
                <span className="text-accent">// android</span>
                <span className="text-fg-mid">adb devices</span>
              </div>
              <div className="flex items-center gap-3">
                <button onClick={() => void loadAndroidDevices()} className="text-fg-dim hover:text-fg text-[11px] cursor-pointer" title="Refresh">↻</button>
                <button onClick={() => setAndroidPicker(null)} className="text-fg-dim hover:text-fg text-[14px] cursor-pointer">×</button>
              </div>
            </div>
            <div className="p-3 flex flex-col gap-1.5 max-h-[360px] overflow-y-auto">
              {androidPicker.loading && <div className="text-[10px] text-fg-dim px-1 py-2">listing devices…</div>}
              {!androidPicker.loading && androidPicker.error && (
                <div className="border-l-2 border-err pl-2 text-[10px] text-err normal-case">{androidPicker.error}</div>
              )}
              {!androidPicker.loading && !androidPicker.error && androidPicker.devices.length === 0 && (
                <div className="text-[10px] text-fg-dim px-1 py-2 leading-relaxed">
                  No devices found. Start an emulator or connect a phone with USB debugging enabled, then refresh.
                </div>
              )}
              {androidPicker.devices.map((device) => {
                const ready = device.state === 'device';
                return (
                  <button
                    key={device.serial}
                    disabled={!ready}
                    onClick={() => addAndroidPanel(device, { x: androidPicker.canvasX, y: androidPicker.canvasY })}
                    className={`w-full text-left border px-3 py-2 flex items-center gap-3 transition-colors ${ready
                      ? 'border-line-2 hover:border-accent hover:bg-accent/5 cursor-pointer'
                      : 'border-line opacity-50 cursor-not-allowed'}`}
                  >
                    <span className={`inline-block w-1.5 h-1.5 rounded-full ${ready ? 'bg-ok' : 'bg-warn'}`} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[11px] text-fg truncate">{device.model || device.serial}</span>
                      <span className="block text-[9px] text-fg-dim truncate">{device.serial}</span>
                    </span>
                    <span className="text-[9px] uppercase tracking-[0.1em] text-fg-dim">{device.state}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {addNodeMenu && (
        <>
          <div
            className="fixed inset-0 z-50 bg-transparent"
            onClick={() => setAddNodeMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setAddNodeMenu(null);
            }}
          />
          <div
            className="fixed z-50 min-w-[180px] bg-panel border border-line py-1.5 rounded-[2px] shadow-2xl text-left"
            style={{ top: addNodeMenu.y, left: addNodeMenu.x }}
          >
            <button
              onClick={() => addNodeFromContextMenu('terminal')}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              $ New Terminal
            </button>
            <button
              onClick={() => addNodeFromContextMenu('browser')}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              @ New Browser
            </button>
            <button
              onClick={openAndroidPicker}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              ▣ New Android
            </button>
            <button
              onClick={() => addNodeFromContextMenu('notepad')}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              # New Notepad
            </button>
            <button
              onClick={() => addNodeFromContextMenu('text')}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              T Text
            </button>
            <div className="my-1 border-t border-line/40" />
            <button
              onClick={() => { fitAllNodesToView(); setAddNodeMenu(null); }}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              ⤢ Fit View to Nodes
            </button>
            <button
              onClick={() => { reorganizeNodesToGrid(); setAddNodeMenu(null); }}
              className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
            >
              ⊞ Reset Nodes to Grid
            </button>
          </div>
        </>
      )}

      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-50 bg-transparent"
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            className="fixed z-50 min-w-[140px] bg-panel border border-line p-1 shadow-2xl flex flex-col gap-0.5"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            {contextMenu.kind === 'selection' ? (
              <button
                onClick={() => {
                  removeSelectedNodes();
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 text-[10px] text-err hover:bg-err/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
              >
                CLOSE SELECTED ({selectedNodeCount})
              </button>
            ) : (
              <>
                {contextMenu.kind === 'panel' && contextMenuPanel?.type === 'shell' && (
                  <>
                    <button
                      onClick={() => openAgentConfiguration(contextMenu.nodeId)}
                      className="w-full text-left px-3 py-1.5 text-[10px] text-accent hover:bg-accent/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
                    >
                      CONFIGURE AGENT
                    </button>
                    <div className="h-[1px] bg-line my-1" />
                  </>
                )}
                {contextMenuPanel?.type === 'chromium' && (
                  <>
                    <button onClick={() => openBrowserConfiguration(contextMenuPanel.id)} className="w-full text-left px-3 py-1.5 text-[10px] text-accent hover:bg-accent/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer">CONFIGURE BROWSER</button>
                    <div className="h-[1px] bg-line my-1" />
                  </>
                )}
                <button
                  onClick={() => {
                    if (contextMenu.kind === 'selection') return;
                    bringNodeToFront(contextMenu.nodeId, contextMenu.kind);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
                >
                  BRING TO FRONT
                </button>
                <button
                  onClick={() => {
                    if (contextMenu.kind === 'selection') return;
                    sendNodeToBack(contextMenu.nodeId, contextMenu.kind);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
                >
                  SEND TO BACK
                </button>
                <button
                  onClick={() => {
                    if (contextMenu.kind === 'selection') return;
                    bringNodeToView(contextMenu.nodeId, contextMenu.kind);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-fg-mid hover:text-accent hover:bg-accent/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
                >
                  CENTER ON NODE
                </button>
                <div className="h-[1px] bg-line my-1" />
                <button
                  onClick={() => {
                    if (contextMenu.kind === 'panel') {
                      removePanel(contextMenu.nodeId);
                    } else {
                      removeCanvasItem(contextMenu.nodeId);
                    }
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10px] text-err hover:bg-err/10 rounded-[1px] font-mono tracking-wider transition-colors cursor-pointer"
                >
                  DELETE NODE
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};
