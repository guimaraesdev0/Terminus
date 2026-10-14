import type { Layout, LayoutItem } from 'react-grid-layout';
import type { AgentPanel } from '../components/workspace/TerminalPanel';

export const GRID_COLUMNS = 6;
export const GRID_X = 260;
export const GRID_Y = 360;
export const NODE_START_X = 160;
export const NODE_START_Y = 140;

export const STATUS_PRIORITY: Record<AgentPanel['status'], number> = {
  run: 0,
  on: 1,
  wait: 2,
  idle: 3
};

export const getBalancedSpans = (count: number) => {
  if (count <= 1) return { colSpan: 6, rowSpan: 2 };
  return { colSpan: 3, rowSpan: 1 };
};

export const collides = (candidate: Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'>, placed: LayoutItem[]) => {
  return placed.some((item) => {
    const overlapsX = candidate.x < item.x + item.w && candidate.x + candidate.w > item.x;
    const overlapsY = candidate.y < item.y + item.h && candidate.y + candidate.h > item.y;
    return overlapsX && overlapsY;
  });
};

export const findFirstOpenSlot = (placed: LayoutItem[], w: number, h: number) => {
  for (let y = 0; y < 1000; y += 1) {
    for (let x = 0; x <= GRID_COLUMNS - w; x += 1) {
      const candidate = { x, y, w, h };
      if (!collides(candidate, placed)) {
        return { x, y };
      }
    }
  }

  return { x: 0, y: placed.length };
};

export const buildAutoLayout = (items: AgentPanel[]): LayoutItem[] => {
  const placedGrid: LayoutItem[] = [];
  const layout: LayoutItem[] = [];

  for (const panel of items) {
    const w = Math.min(GRID_COLUMNS, Math.max(1, panel.colSpan || 3));
    const h = Math.max(1, panel.rowSpan || 1);
    const { x, y } = findFirstOpenSlot(placedGrid, w, h);
    const pixel = gridToPixel({ x, y });

    placedGrid.push({
      i: panel.id,
      x,
      y,
      w,
      h,
      minW: 1,
      minH: 1
    });

    layout.push({
      i: panel.id,
      x: pixel.x,
      y: pixel.y,
      w,
      h,
      minW: 1,
      minH: 1
    });
  }

  return layout;
};

export const MIN_CANVAS_COORD = -2000;
export const MAX_CANVAS_COORD = 50000;

export const isSaneCoord = (x?: number, y?: number): boolean => (
  typeof x === 'number' && Number.isFinite(x) && x >= MIN_CANVAS_COORD && x <= MAX_CANVAS_COORD &&
  typeof y === 'number' && Number.isFinite(y) && y >= MIN_CANVAS_COORD && y <= MAX_CANVAS_COORD
);

export const clampCanvasCoord = (
  val: number,
  fallback = 0,
  min = MIN_CANVAS_COORD,
  max = MAX_CANVAS_COORD
): number => {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
};

export const gridToPixel = ({ x, y }: { x: number; y: number }) => ({
  x: NODE_START_X + x * GRID_X,
  y: NODE_START_Y + y * GRID_Y
});

export const isGridLayoutItem = (item: Pick<LayoutItem, 'x' | 'y'>) => (
  Number.isFinite(item.x) && Number.isFinite(item.y) &&
  item.x >= 0 && item.x <= GRID_COLUMNS &&
  item.y >= 0 && item.y < 100
);

export const migrateLayoutToPixels = (layout: Layout): LayoutItem[] =>
  Array.from(layout).map((item, index) => {
    const raw = isGridLayoutItem(item) ? { ...item, ...gridToPixel(item) } : item;
    const fallbackX = NODE_START_X + (index % 3) * 690;
    const fallbackY = NODE_START_Y + Math.floor(index / 3) * 430;
    return {
      ...raw,
      x: isSaneCoord(raw.x, raw.y) ? raw.x : fallbackX,
      y: isSaneCoord(raw.x, raw.y) ? raw.y : fallbackY
    };
  });

export const normalizeLayout = (nextLayout: Layout): LayoutItem[] => {
  return Array.from(nextLayout).map((item, index) => {
    const fallbackX = NODE_START_X + (index % 3) * 690;
    const fallbackY = NODE_START_Y + Math.floor(index / 3) * 430;
    return {
      ...item,
      x: isSaneCoord(item.x, item.y) ? clampCanvasCoord(item.x, fallbackX) : fallbackX,
      y: isSaneCoord(item.x, item.y) ? clampCanvasCoord(item.y, fallbackY) : fallbackY,
      w: Math.min(GRID_COLUMNS, Math.max(1, item.w)),
      h: Math.max(1, item.h),
      minW: 1,
      minH: 1
    };
  });
};
