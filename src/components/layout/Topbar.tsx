import React, { useState } from 'react';
import { Agent } from '../../mock/agents';
import { Project } from '../../utils/projectService';
import { MicIcon, SpeechWave } from './SpeechWave';

type RuntimeNodeType = 'terminal' | 'browser' | 'text';
type AppTab = 'startup' | 'projects' | 'agents' | 'settings' | 'workspace' | 'missions' | 'runtime';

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
  speechActive = false,
  speechSupported = true,
  speechEnabled = false,
  onToggleSpeech
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const resolvedTotalPanels = totalPanelsCount ?? activePanelsCount ?? 0;
  const runtimeState = resolvedTotalPanels > 0 ? 'running' : 'idle';

  const addNode = (type: RuntimeNodeType, id?: string) => {
    onAddPanel?.(type, id);
    setDropdownOpen(false);
  };

  const navItem = (tab: AppTab, label: string) => (
    <a
      onClick={() => onTabChange?.(tab)}
      className={`cursor-pointer relative py-1 px-0.5 transition-colors ${
        activeTab === tab
          ? "text-fg after:content-[''] after:absolute after:left-0 after:right-0 after:-bottom-[11px] after:h-[1px] after:bg-accent"
          : 'text-fg-mid hover:text-fg'
      }`}
    >
      {label}
    </a>
  );

  return (
    <div className="h-[36px] shrink-0 border-b border-line flex items-center px-[14px] bg-panel text-[11px] tracking-[0.16em] uppercase text-fg-mid relative">
      <div
        className="text-fg tracking-[0.24em] font-semibold cursor-pointer"
        onClick={() => onTabChange?.('startup')}
      >
        TERMIN<b className="text-accent font-semibold">US</b>
      </div>

      {mode === 'workspace' ? (
        <nav className="flex gap-[22px] ml-[32px]">
          {navItem('runtime', 'Runtime')}
          {navItem('missions', 'Missions')}
          {navItem('projects', 'Projects')}
          {navItem('agents', 'Agents')}
          {navItem('settings', 'Settings')}
        </nav>
      ) : (
        <nav className="flex gap-[22px] ml-[32px]">
          {navItem('projects', 'Projects')}
          {navItem('agents', 'Agents')}
          {navItem('settings', 'Settings')}
        </nav>
      )}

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

      <div className="flex gap-[18px] shrink-0">
        <span className="text-fg-dim flex items-center">
          <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${resolvedTotalPanels > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
          Runtime <b className="text-fg font-normal ml-1.5 tracking-[0.05em] normal-case">{runtimeState}</b>
        </span>
        <span className="text-fg-dim flex items-center">
          <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${resolvedTotalPanels > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
          Panels <b className="text-fg font-normal ml-1.5 tracking-[0.05em] normal-case">{resolvedTotalPanels}</b>
        </span>
      </div>

      {activeTab === 'runtime' && (
        <div className="relative ml-5 no-drag">
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="bg-accent/10 border border-accent/20 hover:border-accent text-accent text-[9px] font-semibold tracking-wider px-3 py-1 rounded-[2px] cursor-pointer flex items-center gap-1.5 transition-all uppercase outline-none select-none"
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
                <button onClick={() => addNode('terminal')} className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2">
                  $ New Terminal
                </button>
                <button onClick={() => addNode('browser')} className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2">
                  @ New Browser
                </button>
                <button onClick={() => addNode('text')} className="w-full text-left px-3.5 py-2 hover:bg-accent-ghost/20 hover:text-accent text-[9.5px] font-mono tracking-wide transition-colors uppercase border-none bg-transparent cursor-pointer flex items-center gap-2">
                  T Text
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
