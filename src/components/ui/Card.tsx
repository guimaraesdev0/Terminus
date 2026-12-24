import React from 'react';

interface CardProps {
  topLabelLeft: string;
  topLabelRight: React.ReactNode;
  title: string;
  subtitle: string;
  bottomLabelLeft: string;
  bottomLabelRight: React.ReactNode;
  onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({
  topLabelLeft,
  topLabelRight,
  title,
  subtitle,
  bottomLabelLeft,
  bottomLabelRight,
  onClick,
}) => {
  return (
    <div 
      className="flex-1 min-w-0 max-w-[220px] overflow-hidden border border-line p-2.5 px-3 flex flex-col gap-1.5 bg-panel hover:border-accent-dim transition-colors cursor-pointer group"
      onClick={onClick}
    >
      <div className="flex justify-between gap-2 text-fg-dim text-[10px] tracking-[0.14em] uppercase group-hover:text-fg-mid transition-colors">
        <span className="truncate">{topLabelLeft}</span>
        <span className="shrink-0">{topLabelRight}</span>
      </div>
      
      <div className="text-fg text-[11.5px] tracking-[0.04em] truncate" title={title}>
        {title}
      </div>
      
      <div className="text-fg-dim text-[10px] truncate" title={subtitle}>
        {subtitle}
      </div>
      
      <div className="flex justify-between gap-2 text-fg-dim text-[10px] tracking-[0.14em] uppercase mt-auto group-hover:text-accent transition-colors">
        <span className="truncate">{bottomLabelLeft}</span>
        <span className="shrink-0">{bottomLabelRight}</span>
      </div>
    </div>
  );
};
