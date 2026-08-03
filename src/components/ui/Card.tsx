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
      className="flex-1 max-w-[220px] border border-line p-2.5 px-3 flex flex-col gap-1.5 bg-panel hover:border-accent-dim transition-colors cursor-pointer group"
      onClick={onClick}
    >
      <div className="flex justify-between text-fg-dim text-[10px] tracking-[0.14em] uppercase group-hover:text-fg-mid transition-colors">
        <span>{topLabelLeft}</span>
        <span>{topLabelRight}</span>
      </div>
      
      <div className="text-fg text-[11.5px] tracking-[0.04em]">
        {title}
      </div>
      
      <div className="text-fg-dim text-[10px]">
        {subtitle}
      </div>
      
      <div className="flex justify-between text-fg-dim text-[10px] tracking-[0.14em] uppercase mt-auto group-hover:text-accent transition-colors">
        <span>{bottomLabelLeft}</span>
        <span>{bottomLabelRight}</span>
      </div>
    </div>
  );
};
