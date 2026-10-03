import React, { useEffect, useRef, useState } from 'react';

interface AndroidScreenProps {
  serial: string;
  isSelected: boolean;
}

type ScreenFrame = { src: string; width: number; height: number };

type RouteInfo = {
  state: 'playing' | 'paused' | 'finished' | 'stopped' | 'error';
  speedKmh: number;
  progress: number;
  totalMeters: number;
  etaSeconds: number | null;
  error: string | null;
};

const formatDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m${String(seconds % 60).padStart(2, '0')}s` : `${seconds}s`;
};

const FRAME_INTERVAL_MS = 350;

const sendInput = (input: Record<string, unknown>) => window.ipcRenderer.invoke('android:input', input);

// Live portal to an adb device: the screen is mirrored with `screencap`, a
// click becomes `input tap`, a drag becomes `input swipe` and the wheel
// scrolls. Coordinates are mapped from the rendered image to device pixels.
export const AndroidScreen: React.FC<AndroidScreenProps> = ({ serial, isSelected }) => {
  const [frame, setFrame] = useState<ScreenFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const refreshRef = useRef<() => void>(() => undefined);
  const [route, setRoute] = useState<RouteInfo | null>(null);

  // Route playback runs in the main process (CLI or agent); poll its status.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      const result = await window.ipcRenderer.invoke('android:route-status', serial).catch(() => null);
      if (!cancelled) setRoute(result?.route ?? null);
    };
    void poll();
    const timer = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [serial]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let failed = false;

    const capture = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      if (timer) clearTimeout(timer);
      try {
        const result = await window.ipcRenderer.invoke('android:screencap', serial);
        if (cancelled) return;
        if (result?.success) {
          setFrame({ src: `data:image/png;base64,${result.base64}`, width: result.width, height: result.height });
          setError(null);
          failed = false;
        } else {
          setError(result?.error || 'Screen capture failed.');
          failed = true;
        }
      } finally {
        inFlight = false;
        // Hidden windows and errors poll slower.
        if (!cancelled) timer = setTimeout(capture, document.hidden ? 3000 : failed ? 2000 : FRAME_INTERVAL_MS);
      }
    };

    refreshRef.current = () => { void capture(); };
    void capture();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serial]);

  const toDevicePoint = (clientX: number, clientY: number) => {
    const image = imageRef.current;
    if (!image || !frame) return null;
    const rect = image.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * frame.width;
    const y = ((clientY - rect.top) / rect.height) * frame.height;
    if (x < 0 || y < 0 || x > frame.width || y > frame.height) return null;
    return { x: Math.round(x), y: Math.round(y) };
  };

  const run = async (input: Record<string, unknown>) => {
    const result = await sendInput({ serial, ...input });
    if (!result?.success) setError(result?.error || 'Input failed.');
    setTimeout(() => refreshRef.current(), 150);
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    if (!isSelected) return;
    event.stopPropagation();
    dragRef.current = { x: event.clientX, y: event.clientY, at: Date.now() };
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start || !isSelected) return;
    event.stopPropagation();
    const from = toDevicePoint(start.x, start.y);
    const to = toDevicePoint(event.clientX, event.clientY);
    if (!from || !to) return;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved < 6) {
      void run({ kind: 'tap', x: from.x, y: from.y });
    } else {
      void run({ kind: 'swipe', x: from.x, y: from.y, x2: to.x, y2: to.y, durationMs: Math.max(120, Date.now() - start.at) });
    }
  };

  const handleWheel = (event: React.WheelEvent) => {
    if (!isSelected || event.ctrlKey || !frame) return;
    event.stopPropagation();
    const point = toDevicePoint(event.clientX, event.clientY);
    if (!point) return;
    const distance = Math.sign(event.deltaY) * frame.height * 0.25;
    void run({ kind: 'swipe', x: point.x, y: point.y, x2: point.x, y2: point.y - distance, durationMs: 200 });
  };

  const submitText = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text) return;
    void run({ kind: 'text', text }).then(() => setText(''));
  };

  const keyButton = (key: string, label: string, title: string) => (
    <button
      type="button"
      onClick={() => void run({ kind: 'key', key })}
      className="h-[22px] px-2 text-[10px] font-mono text-fg-dim hover:text-fg border border-line-2 hover:border-line bg-panel/40"
      title={title}
    >
      {label}
    </button>
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-panel">
      <div className="h-[30px] border-b border-line flex items-center px-2 gap-1.5 bg-panel select-none">
        {keyButton('back', '◀', 'Back')}
        {keyButton('home', '●', 'Home')}
        {keyButton('recents', '■', 'Recent apps')}
        <form onSubmit={submitText} className="flex-1 flex m-0 min-w-0">
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="type text + enter"
            className="flex-1 min-w-0 bg-bg border border-line px-2 py-0.5 text-[10px] font-mono text-fg outline-none focus:border-accent"
          />
        </form>
        {keyButton('enter', '↵', 'Enter')}
      </div>

      {route && (
        <div className="h-[22px] border-b border-line flex items-center gap-2 px-2 text-[9.5px] font-mono bg-panel">
          <span className={route.state === 'playing' ? 'text-ok' : route.state === 'error' ? 'text-err' : 'text-fg-dim'}>
            ⌖ route {route.state}
          </span>
          <span className="text-fg-mid">{Math.round(route.progress * 100)}%</span>
          <span className="text-fg-dim">{route.speedKmh} km/h</span>
          <span className="text-fg-dim">{(route.totalMeters / 1000).toFixed(1)} km</span>
          {route.etaSeconds !== null && <span className="text-fg-dim">eta {formatDuration(route.etaSeconds)}</span>}
          {route.error && <span className="text-err truncate">{route.error}</span>}
          <div className="flex-1" />
          {(route.state === 'playing' || route.state === 'paused') && (
            <button
              type="button"
              onClick={() => void window.ipcRenderer.invoke('android:route-stop', serial).then(() => setRoute(null))}
              className="text-fg-dim hover:text-err"
              title="Stop route"
            >
              ■ stop
            </button>
          )}
        </div>
      )}

      <div
        className="flex-1 min-h-0 relative flex items-center justify-center bg-black overflow-hidden"
        onWheel={handleWheel}
      >
        {frame ? (
          <img
            ref={imageRef}
            src={frame.src}
            alt={serial}
            draggable={false}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            className={`max-w-full max-h-full object-contain select-none ${isSelected ? 'cursor-pointer' : 'cursor-default'}`}
          />
        ) : (
          <span className="text-[10px] font-mono text-fg-dim">{error ? '' : 'connecting…'}</span>
        )}
        {error && (
          <div className="absolute bottom-0 inset-x-0 bg-err/15 border-t border-err/40 px-2 py-1 text-[10px] font-mono text-err">
            {error}
          </div>
        )}
        {!isSelected && frame && (
          <div className="absolute inset-x-0 top-0 text-center text-[9px] font-mono text-fg-dim bg-black/50 py-0.5">
            select to interact
          </div>
        )}
      </div>
    </div>
  );
};
