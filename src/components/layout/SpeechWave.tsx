import React, { useEffect, useRef } from 'react';
import { speechController, speechLevelToBlock } from '../../utils/speechService';

const IDLE_WAVE = Array(10).fill('▁').join(' ');

export const MicIcon: React.FC<{ active?: boolean }> = ({ active }) => (
  <svg
    viewBox="0 0 24 24"
    className={`select-none transition-colors ${active ? 'text-accent' : 'text-fg-mid group-hover:text-fg'}`}
    width="13"
    height="13"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
    <line x1="12" y1="18" x2="12" y2="21" />
    <line x1="8" y1="21" x2="16" y2="21" />
  </svg>
);

export const SpeechWave: React.FC = () => {
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let frame = 0;

    const render = () => {
      const element = preRef.current;
      if (element) {
        const levels = speechController.levelSnapshot;
        element.textContent = levels.map((level) => speechLevelToBlock(level)).join(' ');
      }
      frame = window.requestAnimationFrame(render);
    };

    frame = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <pre
      ref={preRef}
      className="m-0 select-none leading-none font-mono text-accent animate-pulse"
      style={{ fontSize: 8, letterSpacing: 1.5 }}
      aria-hidden="true"
    >
      {IDLE_WAVE}
    </pre>
  );
};
