import React from 'react';

interface CenterAlertProps {
  message?: string | null;
  variant?: 'loading' | 'error';
}

export const CenterAlert: React.FC<CenterAlertProps> = ({
  message,
  variant = 'loading'
}) => {
  if (!message) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none">
      <div className="flex items-center gap-3 bg-panel border border-line rounded-[2px] px-4 py-3 shadow-[0_8px_32px_rgba(0,0,0,0.45)] max-w-[70vw]">
        {variant === 'loading' ? (
          <span className="w-3.5 h-3.5 rounded-full border-[2px] border-line-2 border-t-accent animate-spin shrink-0" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-warn shrink-0" />
        )}
        <span className="text-[11px] text-fg font-mono tracking-wide normal-case">
          {message}
        </span>
      </div>
    </div>
  );
};
