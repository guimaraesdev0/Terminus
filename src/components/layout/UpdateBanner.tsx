import React from 'react';
import type { UpdateInfo } from '../../domain/updates';
import { openUpdateDownload } from '../../utils/updateService';
import { API_CONFIG } from '../../domain/config';

interface UpdateBannerProps {
  updateInfo: UpdateInfo;
  onOpenPatchNotes: (version?: string) => void;
  onDismiss: () => void;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  updateInfo,
  onOpenPatchNotes,
  onDismiss
}) => {
  const handleDownload = () => {
    if (updateInfo.downloadUrl) {
      void openUpdateDownload(updateInfo.downloadUrl);
    }
  };

  const channelLabel = updateInfo.channel.toUpperCase();

  return (
    <div className="h-[32px] shrink-0 bg-accent/10 border-b border-accent/25 flex items-center px-3 gap-3 text-[11px] font-mono text-fg z-30 select-none transition-all">
      <div className="flex items-center gap-2">
        <span className="inline-block w-2 h-2 rounded-full bg-accent animate-pulse shadow-[0_0_8px_var(--theme-accent)]" />
        <span className="text-accent font-semibold tracking-[0.14em] uppercase">
          [UPDATE AVAILABLE]
        </span>
      </div>

      <div className="flex items-center gap-1.5 text-fg-mid tracking-wide truncate">
        <span className="text-fg font-medium">Terminus v{updateInfo.latestVersion}</span>
        <span className="text-[10px] text-accent/80 border border-accent/30 px-1 py-[0.5px] uppercase">
          {channelLabel}
        </span>
        <span className="text-fg-dim text-[10px] hidden sm:inline">
          (current: v{updateInfo.currentVersion})
        </span>
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-2 shrink-0">
        {API_CONFIG.enableInAppNews && (
          <button
            onClick={() => onOpenPatchNotes(updateInfo.latestVersion)}
            className="h-[22px] px-2.5 bg-panel hover:bg-line-soft border border-line hover:border-accent text-fg-mid hover:text-fg text-[10px] tracking-[0.12em] uppercase transition-colors cursor-pointer"
          >
            View Release Notes
          </button>
        )}

        <button
          onClick={handleDownload}
          className="h-[22px] px-2.5 bg-accent/20 hover:bg-accent/30 border border-accent/40 hover:border-accent text-accent font-medium text-[10px] tracking-[0.12em] uppercase transition-colors cursor-pointer flex items-center gap-1.5 shadow-[0_0_10px_rgba(167,139,250,0.1)]"
        >
          <span>⚡</span>
          <span>Download & Update</span>
        </button>

        <button
          onClick={onDismiss}
          title="Dismiss update banner"
          className="w-[22px] h-[22px] flex items-center justify-center text-fg-dim hover:text-fg hover:bg-panel border border-transparent hover:border-line text-[13px] leading-none cursor-pointer transition-colors ml-1"
        >
          ×
        </button>
      </div>
    </div>
  );
};
