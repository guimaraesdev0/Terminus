import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  getMemoryTypeMeta,
  MEMORY_TYPES,
  type GraphNode,
  type MemoryGraph as MemoryGraphData,
} from '../../domain/memory';

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

interface MemoryGraphProps {
  graph: MemoryGraphData;
  selectedSlug: string | null;
  highlightedSlugs?: Set<string> | null;
  onSelectNode: (node: GraphNode) => void;
  onContextMenuGraph?: (e: React.MouseEvent, node: GraphNode | null, fit: () => void) => void;
}

function getCssColor(varName: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return val || fallback;
}

export const MemoryGraph: React.FC<MemoryGraphProps> = ({
  graph,
  selectedSlug,
  highlightedSlugs,
  onSelectNode,
  onContextMenuGraph,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const simNodesRef = useRef<SimNode[]>([]);
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const hoveredIdRef = useRef<string | null>(null);
  const draggingNodeRef = useRef<SimNode | null>(null);
  const isPanningRef = useRef(false);
  const pointerDownPosRef = useRef({ x: 0, y: 0 });
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const didMoveRef = useRef(false);
  const alphaRef = useRef(1);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);

  // Sync graph data into simulation nodes while preserving existing coordinates
  useEffect(() => {
    const prevMap = new Map(simNodesRef.current.map((n) => [n.id, n]));
    const count = Math.max(graph.nodes.length, 1);
    const ringRadius = Math.min(240, 70 + count * 11);

    simNodesRef.current = graph.nodes.map((node, index) => {
      const existing = prevMap.get(node.id);
      const radius = node.ghost ? 6 : Math.min(18, 7 + Math.sqrt(node.degree + 1) * 2.8);
      if (existing) {
        return { ...existing, ...node, radius };
      }
      const angle = (index / count) * Math.PI * 2;
      const jitter = ((index % 3) - 1) * 18;
      return {
        ...node,
        x: Math.cos(angle) * (ringRadius + jitter),
        y: Math.sin(angle) * (ringRadius + jitter),
        vx: 0,
        vy: 0,
        radius,
      };
    });

    alphaRef.current = 1;
  }, [graph]);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const cx = clientX - rect.left - rect.width / 2;
    const cy = clientY - rect.top - rect.height / 2;
    const cam = cameraRef.current;
    return {
      x: (cx - cam.x) / cam.zoom,
      y: (cy - cam.y) / cam.zoom,
    };
  }, []);

  const hitTestNode = useCallback(
    (clientX: number, clientY: number): SimNode | null => {
      const world = screenToWorld(clientX, clientY);
      const nodes = simNodesRef.current;
      const padding = 6 / Math.max(cameraRef.current.zoom, 0.4);
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const dx = world.x - n.x;
        const dy = world.y - n.y;
        const r = n.radius + padding;
        if (dx * dx + dy * dy <= r * r) {
          return n;
        }
      }
      return null;
    },
    [screenToWorld]
  );

  const fitGraph = useCallback(() => {
    const canvas = canvasRef.current;
    const nodes = simNodesRef.current;
    if (!canvas || nodes.length === 0) {
      cameraRef.current = { x: 0, y: 0, zoom: 1 };
      setZoomPercent(100);
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - 40);
      maxX = Math.max(maxX, n.x + 40);
      minY = Math.min(minY, n.y - 40);
      maxY = Math.max(maxY, n.y + 40);
    }

    const rect = canvas.getBoundingClientRect();
    const spanX = Math.max(180, maxX - minX);
    const spanY = Math.max(180, maxY - minY);
    const zoom = Math.min(1.6, Math.max(0.35, Math.min((rect.width * 0.78) / spanX, (rect.height * 0.78) / spanY)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    cameraRef.current = {
      x: -centerX * zoom,
      y: -centerY * zoom,
      zoom,
    };
    setZoomPercent(Math.round(zoom * 100));
  }, []);

  const zoomBy = useCallback((factor: number) => {
    const next = Math.min(3, Math.max(0.25, cameraRef.current.zoom * factor));
    cameraRef.current.zoom = next;
    setZoomPercent(Math.round(next * 100));
  }, []);

  // Main physics + render loop
  useEffect(() => {
    let frameId = 0;

    const tick = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width > 0 && height > 0) {
          if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
          }

          const nodes = simNodesRef.current;
          const nodeIndex = new Map<string, SimNode>();
          for (const n of nodes) nodeIndex.set(n.id, n);

          // Force-directed physics step
          if (alphaRef.current > 0.004 && nodes.length > 0) {
            const alpha = alphaRef.current;
            const repulsion = 2800;
            const springLen = 115;
            const springK = 0.045;
            const centerGravity = 0.014;

            for (let i = 0; i < nodes.length; i++) {
              const a = nodes[i];
              for (let j = i + 1; j < nodes.length; j++) {
                const b = nodes[j];
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let distSq = dx * dx + dy * dy;
                if (distSq < 1) {
                  dx = (i % 2 === 0 ? 1 : -1) * 1.5;
                  dy = (j % 2 === 0 ? 1 : -1) * 1.5;
                  distSq = dx * dx + dy * dy;
                }
                const dist = Math.sqrt(distSq);
                const force = (repulsion / distSq) * alpha;
                const fx = (dx / dist) * force;
                const fy = (dy / dist) * force;
                a.vx -= fx;
                a.vy -= fy;
                b.vx += fx;
                b.vy += fy;
              }
            }

            for (const edge of graph.edges) {
              const src = nodeIndex.get(edge.source);
              const dst = nodeIndex.get(edge.target);
              if (!src || !dst) continue;
              const dx = dst.x - src.x;
              const dy = dst.y - src.y;
              const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
              const force = (dist - springLen) * springK * alpha;
              const fx = (dx / dist) * force;
              const fy = (dy / dist) * force;
              src.vx += fx;
              src.vy += fy;
              dst.vx -= fx;
              dst.vy -= fy;
            }

            for (const n of nodes) {
              if (draggingNodeRef.current === n) {
                n.vx = 0;
                n.vy = 0;
                continue;
              }
              n.vx -= n.x * centerGravity * alpha;
              n.vy -= n.y * centerGravity * alpha;
              n.vx *= 0.84;
              n.vy *= 0.84;
              n.x += Math.max(-18, Math.min(18, n.vx));
              n.y += Math.max(-18, Math.min(18, n.vy));
            }

            if (!draggingNodeRef.current) {
              alphaRef.current *= 0.985;
            }
          }

          // Render frame
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, width, height);

            const fgColor = getCssColor('--theme-fg', '#e4e4e7');
            const fgDim = getCssColor('--theme-fg-dim', '#71717a');
            const accent = getCssColor('--theme-accent', '#a78bfa');
            const lineColor = getCssColor('--theme-line-2', '#27272a');

            // Subtle dot grid background
            const cam = cameraRef.current;
            const gridStep = Math.max(18, 28 * cam.zoom);
            const offsetX = ((width / 2 + cam.x) % gridStep + gridStep) % gridStep;
            const offsetY = ((height / 2 + cam.y) % gridStep + gridStep) % gridStep;
            ctx.fillStyle = lineColor;
            ctx.globalAlpha = 0.32;
            for (let gx = offsetX; gx < width; gx += gridStep) {
              for (let gy = offsetY; gy < height; gy += gridStep) {
                ctx.fillRect(gx, gy, 1.2, 1.2);
              }
            }
            ctx.globalAlpha = 1;

            ctx.translate(width / 2 + cam.x, height / 2 + cam.y);
            ctx.scale(cam.zoom, cam.zoom);

            // Compute focus neighborhood when hovering or selecting
            const focusId = hoveredIdRef.current || selectedSlug;
            const neighbors = new Set<string>();
            if (focusId) {
              neighbors.add(focusId);
              for (const edge of graph.edges) {
                if (edge.source === focusId) neighbors.add(edge.target);
                if (edge.target === focusId) neighbors.add(edge.source);
              }
            }

            // Draw edges
            for (const edge of graph.edges) {
              const src = nodeIndex.get(edge.source);
              const dst = nodeIndex.get(edge.target);
              if (!src || !dst) continue;

              const isFocusedEdge =
                !focusId || edge.source === focusId || edge.target === focusId;
              const matchesSearch =
                !highlightedSlugs ||
                (highlightedSlugs.has(edge.source) && highlightedSlugs.has(edge.target));

              ctx.beginPath();
              ctx.moveTo(src.x, src.y);
              ctx.lineTo(dst.x, dst.y);
              ctx.lineWidth = isFocusedEdge && focusId ? 1.6 / cam.zoom : 1 / cam.zoom;
              ctx.strokeStyle = isFocusedEdge && focusId ? accent : fgDim;
              ctx.globalAlpha = !matchesSearch
                ? 0.08
                : focusId
                  ? isFocusedEdge
                    ? 0.75
                    : 0.12
                  : 0.34;
              ctx.stroke();

              // Directional arrow near target edge
              if (cam.zoom >= 0.55) {
                const dx = dst.x - src.x;
                const dy = dst.y - src.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist > dst.radius + 14) {
                  const ux = dx / dist;
                  const uy = dy / dist;
                  const tipX = dst.x - ux * (dst.radius + 4);
                  const tipY = dst.y - uy * (dst.radius + 4);
                  const arrowLen = 6;
                  ctx.beginPath();
                  ctx.moveTo(tipX, tipY);
                  ctx.lineTo(
                    tipX - ux * arrowLen - uy * (arrowLen * 0.45),
                    tipY - uy * arrowLen + ux * (arrowLen * 0.45)
                  );
                  ctx.lineTo(
                    tipX - ux * arrowLen + uy * (arrowLen * 0.45),
                    tipY - uy * arrowLen - ux * (arrowLen * 0.45)
                  );
                  ctx.closePath();
                  ctx.fillStyle = isFocusedEdge && focusId ? accent : fgDim;
                  ctx.fill();
                }
              }
            }

            // Draw nodes
            for (const node of nodes) {
              const isSelected = node.id === selectedSlug;
              const isHovered = node.id === hoveredIdRef.current;
              const isNeighbor = !focusId || neighbors.has(node.id);
              const isSearchHit = !highlightedSlugs || highlightedSlugs.has(node.id);

              const color = node.ghost ? fgDim : getMemoryTypeMeta(node.memoryType).color;
              const alpha = !isSearchHit ? 0.16 : isNeighbor ? 1 : 0.22;

              ctx.globalAlpha = alpha;

              // Outer halo on selected / hovered node
              if (isSelected || isHovered) {
                ctx.beginPath();
                ctx.arc(node.x, node.y, node.radius + 5, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.22;
                ctx.fill();
                ctx.globalAlpha = alpha;
              }

              ctx.beginPath();
              ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
              if (node.ghost) {
                ctx.setLineDash([3, 3]);
                ctx.strokeStyle = fgDim;
                ctx.lineWidth = 1.4;
                ctx.stroke();
                ctx.setLineDash([]);
              } else {
                ctx.fillStyle = color;
                ctx.fill();
                if (isSelected || isHovered) {
                  ctx.strokeStyle = fgColor;
                  ctx.lineWidth = 1.8 / cam.zoom;
                  ctx.stroke();
                }
              }

              // Labels (show when zoomed enough, selected, hovered, or high-degree hub)
              const showLabel =
                isSelected ||
                isHovered ||
                (isNeighbor && focusId !== null) ||
                cam.zoom >= 0.72 ||
                node.degree >= 3;

              if (showLabel) {
                const fontSize = Math.max(9.5, 11 / Math.sqrt(Math.max(cam.zoom, 0.5)));
                ctx.font = `${isSelected || isHovered ? '600 ' : ''}${fontSize}px "JetBrains Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
                ctx.fillStyle = isSelected || isHovered ? fgColor : fgDim;
                ctx.globalAlpha = !isSearchHit ? 0.14 : isSelected || isHovered ? 0.98 : isNeighbor ? 0.85 : 0.2;
                const label =
                  node.title.length > 26 ? `${node.title.slice(0, 25)}…` : node.title;
                ctx.fillText(label, node.x, node.y + node.radius + 5);
              }
            }

            ctx.restore();
          }
        }
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [graph, selectedSlug, highlightedSlugs]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    didMoveRef.current = false;

    const hit = hitTestNode(e.clientX, e.clientY);
    if (hit) {
      draggingNodeRef.current = hit;
      alphaRef.current = Math.max(alphaRef.current, 0.35);
    } else {
      isPanningRef.current = true;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const dx = e.clientX - lastPointerRef.current.x;
    const dy = e.clientY - lastPointerRef.current.y;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };

    if (
      Math.abs(e.clientX - pointerDownPosRef.current.x) > 4 ||
      Math.abs(e.clientY - pointerDownPosRef.current.y) > 4
    ) {
      didMoveRef.current = true;
    }

    if (draggingNodeRef.current) {
      const world = screenToWorld(e.clientX, e.clientY);
      draggingNodeRef.current.x = world.x;
      draggingNodeRef.current.y = world.y;
      draggingNodeRef.current.vx = 0;
      draggingNodeRef.current.vy = 0;
      alphaRef.current = 0.28;
      return;
    }

    if (isPanningRef.current) {
      cameraRef.current.x += dx;
      cameraRef.current.y += dy;
      return;
    }

    const hit = hitTestNode(e.clientX, e.clientY);
    const nextId = hit ? hit.id : null;
    if (hoveredIdRef.current !== nextId) {
      hoveredIdRef.current = nextId;
      setHoveredNode(hit);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasDraggingNode = draggingNodeRef.current;
    draggingNodeRef.current = null;
    isPanningRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!didMoveRef.current && wasDraggingNode) {
      onSelectNode(wasDraggingNode);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left - rect.width / 2;
    const cy = e.clientY - rect.top - rect.height / 2;

    const cam = cameraRef.current;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.min(3, Math.max(0.25, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;

    cam.x = cx - (cx - cam.x) * ratio;
    cam.y = cy - (cy - cam.y) * ratio;
    cam.zoom = nextZoom;
    setZoomPercent(Math.round(nextZoom * 100));
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden bg-bg select-none">
      <canvas
        ref={canvasRef}
        className={`w-full h-full block ${hoveredNode ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          hoveredIdRef.current = null;
          setHoveredNode(null);
        }}
        onWheel={handleWheel}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const hit = hitTestNode(e.clientX, e.clientY);
          onContextMenuGraph?.(e, hit, fitGraph);
        }}
      />

      {graph.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
          <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-fg-dim">
            // empty knowledge graph
          </div>
          <div className="mt-2 max-w-[360px] text-[11px] text-fg-mid leading-relaxed">
            Create a memory note or let your agents record architecture, decisions and handoffs with{' '}
            <code className="text-accent">terminus memory write</code>. Connect notes with{' '}
            <code className="text-accent">[[slug]]</code>.
          </div>
        </div>
      )}

      {/* Top-left legend */}
      <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 pointer-events-none max-w-[75%]">
        {MEMORY_TYPES.map((type) => {
          const meta = getMemoryTypeMeta(type);
          const count = graph.stats.byType[type] || 0;
          if (count === 0) return null;
          return (
            <span
              key={type}
              className="px-2 py-0.5 text-[9px] font-mono uppercase tracking-[0.12em] bg-panel/85 border border-line text-fg-mid flex items-center gap-1.5 backdrop-blur-sm"
            >
              <span
                className="inline-block w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: meta.color }}
              />
              {meta.label} <b className="text-fg font-normal">{count}</b>
            </span>
          );
        })}
        {graph.stats.ghostCount > 0 && (
          <span className="px-2 py-0.5 text-[9px] font-mono uppercase tracking-[0.12em] bg-panel/85 border border-line text-fg-dim flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full border border-dashed border-fg-dim" />
            Unresolved <b className="text-fg-mid font-normal">{graph.stats.ghostCount}</b>
          </span>
        )}
      </div>

      {/* Top-right controls */}
      <div className="absolute top-3 right-3 flex items-center gap-1 bg-panel/90 border border-line p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => zoomBy(0.85)}
          className="h-6 w-6 text-[11px] font-mono text-fg-mid hover:text-fg hover:bg-line-soft/50 cursor-pointer"
          title="Zoom out"
        >
          -
        </button>
        <span className="px-1.5 text-[9.5px] font-mono text-fg-dim min-w-[40px] text-center">
          {zoomPercent}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(1.18)}
          className="h-6 w-6 text-[11px] font-mono text-fg-mid hover:text-fg hover:bg-line-soft/50 cursor-pointer"
          title="Zoom in"
        >
          +
        </button>
        <div className="w-px h-4 bg-line mx-0.5" />
        <button
          type="button"
          onClick={fitGraph}
          className="h-6 px-2 text-[9px] font-mono uppercase tracking-[0.12em] text-fg-mid hover:text-accent hover:bg-accent/10 cursor-pointer"
          title="Fit graph to view"
        >
          FIT
        </button>
      </div>

      {/* Bottom-left hover tooltip */}
      {hoveredNode && (
        <div className="pointer-events-none absolute bottom-3 left-3 bg-panel/95 border border-line px-3 py-2 text-[10px] font-mono max-w-[300px] shadow-xl">
          <div className="flex items-center gap-2">
            <span
              className="inline-block w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor: hoveredNode.ghost
                  ? 'transparent'
                  : getMemoryTypeMeta(hoveredNode.memoryType).color,
                border: hoveredNode.ghost ? '1px dashed var(--theme-fg-dim)' : 'none',
              }}
            />
            <span className="text-fg font-medium truncate">{hoveredNode.title}</span>
          </div>
          <div className="text-fg-dim text-[9px] mt-1">
            {hoveredNode.ghost
              ? `[[${hoveredNode.id}]] · click to create`
              : `${hoveredNode.id} · ${hoveredNode.degree} links · ${hoveredNode.wordCount} words`}
          </div>
        </div>
      )}
    </div>
  );
};
