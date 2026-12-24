import React, { useState } from 'react';
import { Agent } from '../../mock/agents';
import { Project } from '../../utils/projectService';
import { MicIcon, SpeechWave } from './SpeechWave';
import { UpdateBanner } from './UpdateBanner';
import { useUpdateState } from '../../utils/updateState';
import { API_CONFIG } from '../../domain/config';
import { useI18n } from '../../i18n';

export type RuntimeNodeType = 'terminal' | 'browser' | 'text' | 'notepad';
export type AppTab = 'startup' | 'projects' | 'agents' | 'settings' | 'workspace' | 'missions' | 'memory' | 'runtime' | 'usage';

interface TopbarProps {
  activeTab?: AppTab;
  onTabChange?: (tab: AppTab) => void;
  mode?: 'global' | 'workspace';
  agents?: Agent[];
  activePanelsCount?: number;
  totalPanelsCount?: number;
  onAddPanel?: (type: RuntimeNodeType, id?: string) => void;
  activeProject?: Project | null;
  onCloseProject?: () => void;
  speechActive?: boolean;
  speechSupported?: boolean;
  speechEnabled?: boolean;
  onToggleSpeech?: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  activeTab,
  onTabChange,
  mode = 'global',
  activePanelsCount,
  totalPanelsCount,
  onAddPanel,
  activeProject,
  onCloseProject,
  speechActive = false,
  speechSupported = true,
  speechEnabled = false,
  onToggleSpeech
}) => {
  const { t } = useI18n();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const resolvedTotalPanels = totalPanelsCount ?? activePanelsCount ?? 0;
  const runtimeState = resolvedTotalPanels > 0 ? 'running' : 'idle';
  const { updateInfo, isDismissed, dismissBanner, openNewsModal } = useUpdateState();

  const addNode = (type: RuntimeNodeType, id?: string) => {
    onAddPanel?.(type, id);
    setDropdownOpen(false);
  };

  const openFeedback = (kind: 'bug' | 'suggestion' | 'portal') => {
    void window.systemInfo.openFeedback(kind).catch(() => undefined);
    setFeedbackOpen(false);
  };

  const navItem = (tab: AppTab, label: string) => {
    const isActive = activeTab === tab;
    return (
      <a
        onClick={() => onTabChange?.(tab)}
        className={`cursor-pointer relative py-1 px-0.5 transition-colors ${
          isActive
            ? "text-fg after:content-[''] after:absolute after:left-0 after:right-0 after:-bottom-[11px] after:h-[1px] after:bg-accent"
            : 'text-fg-mid hover:text-fg'
        }`}
      >
        {label}
      </a>
    );
  };

  const subnavItem = (tab: AppTab, label: string) => {
    const isActive = activeTab === tab || (tab === 'runtime' && activeTab === 'workspace');
    return (
      <a
        onClick={() => onTabChange?.(tab)}
        className={`cursor-pointer relative py-1 px-0.5 transition-colors ${
          isActive
            ? "text-accent font-medium after:content-[''] after:absolute after:left-0 after:right-0 after:-bottom-[8px] after:h-[1px] after:bg-accent"
            : 'text-fg-mid hover:text-fg'
        }`}
      >
        {label}
      </a>
    );
  };

  const showSubnav = Boolean(
    mode === 'workspace' &&
    activeProject &&
    (activeTab === 'runtime' || activeTab === 'workspace' || activeTab === 'missions' || activeTab === 'memory' || activeTab === 'agents' || activeTab === 'usage')
  );

  return (
    <>
      {updateInfo?.available && !isDismissed && (
        <UpdateBanner
          updateInfo={updateInfo}
          onOpenPatchNotes={(version) => openNewsModal(version)}
          onDismiss={dismissBanner}
        />
      )}

      {/* Primary Global Navigation */}
      <div className="h-[36px] shrink-0 border-b border-line flex items-center px-[14px] bg-panel text-[11px] tracking-[0.16em] uppercase text-fg-mid relative">
        <div
          className="text-fg tracking-[0.24em] font-semibold cursor-pointer select-none"
          onClick={() => onTabChange?.('startup')}
        >
          TERMIN<b className="text-accent font-semibold">US</b>
        </div>

        <nav className="flex gap-[22px] ml-[32px]">
          {navItem('projects', t('nav.projects'))}
          {navItem('settings', t('nav.settings'))}
        </nav>

        <div className="flex-1" />

        {onToggleSpeech && (
          <div className="flex items-center gap-2 shrink-0">
            {speechActive && <SpeechWave />}
            <button
              onClick={onToggleSpeech}
              title={speechActive ? 'Stop voice input' : 'Start voice input (speech to text)'}
              disabled={!speechSupported}
              className={`group flex items-center h-[24px] w-max shrink-0 border px-2 cursor-pointer transition-colors ${
                speechActive
                  ? 'border-accent text-accent bg-accent/10'
                  : speechSupported && speechEnabled
                    ? 'border-line-2 text-fg-mid hover:text-fg hover:border-accent'
                    : 'border-line-2 text-fg-faint hover:text-fg'
              }`}
            >
              <MicIcon active={speechActive} />
            </button>
            <div className="w-[1px] h-[24px] bg-line mx-3 shrink-0" />
          </div>
        )}

        <div className="flex gap-[18px] shrink-0 select-none">
          <span className="text-fg-dim flex items-center">
            <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${resolvedTotalPanels > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
            Runtime <b className="text-fg font-normal ml-1.5 tracking-[0.05em] normal-case">{runtimeState}</b>
          </span>
          <span className="text-fg-dim flex items-center">
            <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${resolvedTotalPanels > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
            Panels <b className="text-fg font-normal ml-1.5 tracking-[0.05em] normal-case">{resolvedTotalPanels}</b>
          </span>
        </div>

        <div className="flex items-center gap-2 ml-4 shrink-0">
          {API_CONFIG.enableInAppNews && (
            <button
              onClick={() => openNewsModal()}
              className={`h-[24px] px-2 flex items-center gap-1.5 border transition-colors cursor-pointer text-[9.5px] tracking-[0.14em] uppercase ${
                updateInfo?.available
                  ? 'border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 shadow-[0_0_8px_rgba(167,139,250,0.15)]'
                  : 'border-line-2 text-fg-mid hover:text-fg hover:border-line bg-transparent'
              }`}
              title={updateInfo?.available ? `Terminus v${updateInfo.latestVersion} update available` : 'Latest News & Releases'}
            >
              <span className="text-accent text-[11px]">◈</span>
              <span>News</span>
              {updateInfo?.available && (
                <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
              )}
            </button>
          )}

          <div className="relative">
            <button
              onClick={() => setFeedbackOpen(!feedbackOpen)}
              className={`h-[24px] px-2 flex items-center gap-1.5 border transition-colors cursor-pointer text-[9.5px] tracking-[0.14em] uppercase ${
                feedbackOpen
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-line-2 text-fg-mid hover:text-fg hover:border-line bg-transparent'
              }`}
              title={t('feedback.title')}
              aria-haspopup="menu"
              aria-expanded={feedbackOpen}
            >
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M5.5 2.5 4 1M10.5 2.5 12 1M3 6H1M15 6h-2M3.5 10 1.5 11M12.5 10l2 1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                <rect x="4" y="3.5" width="8" height="10" rx="4" stroke="currentColor" strokeWidth="1.2" />
                <path d="M6 7h4M6 9.5h4M8 3.5v10" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
              </svg>
              <span>{t('feedback.title')}</span>
            </button>

            {feedbackOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-transparent cursor-default"
                  onClick={() => setFeedbackOpen(false)}
                />
                <div className="absolute right-0 top-full mt-1 z-50 min-w-[220px] border border-line bg-panel py-1.5 shadow-lg" role="menu">
                  <button
                    onClick={() => openFeedback('bug')}
                    className="w-full bg-transparent px-3.5 py-2 text-left text-[10px] font-mono uppercase tracking-[0.08em] text-fg-mid transition-colors hover:bg-accent-ghost/20 hover:text-accent"
                    role="menuitem"
                  >
                    {t('feedback.menuBug')}
                  </button>
                  <button
                    onClick={() => openFeedback('suggestion')}
                    className="w-full bg-transparent px-3.5 py-2 text-left text-[10px] font-mono uppercase tracking-[0.08em] text-fg-mid transition-colors hover:bg-accent-ghost/20 hover:text-accent"
                    role="menuitem"
                  >
                    {t('feedback.menuSuggestion')}
                  </button>
                  <div className="my-1 h-px bg-line" />
                  <button
                    onClick={() => openFeedback('portal')}
                    className="w-full bg-transparent px-3.5 py-2 text-left text-[10px] font-mono uppercase tracking-[0.08em] text-fg-dim transition-colors hover:bg-accent-ghost/20 hover:text-fg"
                    role="menuitem"
                  >
                    {t('feedback.menuPortal')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Secondary Project Navigation (shown when inside project runtime context) */}
      {showSubnav && activeProject && (
        <div className="h-[32px] shrink-0 border-b border-line flex items-center px-[14px] bg-panel/75 text-[10.5px] tracking-[0.14em] uppercase text-fg-mid relative">
          <nav className="flex gap-[22px]">
            {subnavItem('runtime', t('nav.workspace'))}
            {subnavItem('missions', t('nav.missions'))}
            {subnavItem('memory', t('nav.memory'))}
            {subnavItem('agents', t('nav.agents'))}
            {subnavItem('usage', t('nav.usage'))}
          </nav>

          <div className="flex-1" />

          <div className="flex items-center gap-3 shrink-0">
            {(activeTab === 'runtime' || activeTab === 'workspace') && onAddPanel && (
              <div className="relative no-drag">
                <button
                  onClick={() => setDropdownOpen(!dropdownOpen)}
                  className="bg-accent/10 border border-accent/20 hover:border-accent text-accent text-[9px] font-semibold tracking-wider px-2.5 py-1 rounded-[2px] cursor-pointer flex items-center gap-1.5 transition-all uppercase outline-none select-none"
                >
                  + ADD NODE <span className="text-[7px]">v</span>
                </button>

                {dropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40 bg-transparent cursor-default"
                      onClick={() => setDropdownOpen(false)}
                    />
                    <div className="absolute right-0 top-full mt-1 bg-panel border border-line py-1.5 rounded-[2px] shadow-lg z-50 min-w-[180px] text-left">
                      <button
                        onClick={() => addNode('terminal')}
                        className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
                      >
                        $ New Terminal
                      </button>
                      <button
                        onClick={() => addNode('browser')}
                        className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
                      >
                        @ New Browser
                      </button>
                      <button
                        onClick={() => addNode('notepad')}
                        className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
                      >
                        # New Notepad
                      </button>
                      <button
                        onClick={() => addNode('text')}
                        className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2"
                      >
                        T Text
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {onCloseProject && (
              <button
                onClick={onCloseProject}
                title="Close current project"
                className="h-[22px] px-2 border border-line-2 hover:border-line text-fg-dim hover:text-fg text-[9px] tracking-wider uppercase transition-colors cursor-pointer bg-transparent"
              >
                {t('nav.closeProject')}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
};
