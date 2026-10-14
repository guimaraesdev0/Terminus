import React from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import { Statusbar } from '../components/layout/Statusbar';
import { Card } from '../components/ui/Card';
import { AsciiLogo } from '../components/ui/AsciiLogo';
import { Project } from '../utils/projectService';

interface StartupScreenProps {
  onNavigate?: (screen: 'startup' | 'projects' | 'settings' | 'workspace' | 'missions' | 'runtime' | 'agents' | 'usage') => void;
  recentProject: Project | null;
  historyCount: number;
  totalPanelsCount?: number;
  totalTokens?: number;
  onOpenProject: (project: Project) => void;
  onSelectDirectory: () => void;
  activeProject?: Project | null;
  onCloseProject?: () => void;
  onNewProject?: () => void;
  onOpenUsage?: () => void;
}

export const StartupScreen: React.FC<StartupScreenProps> = ({
  onNavigate,
  recentProject,
  historyCount,
  totalPanelsCount = 0,
  totalTokens = 0,
  onOpenProject,
  onSelectDirectory,
  activeProject,
  onCloseProject,
  onNewProject,
  onOpenUsage
}) => {
  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      <Titlebar />
      <Topbar
        activeTab="startup"
        onTabChange={onNavigate as any}
        mode="global"
        totalPanelsCount={totalPanelsCount}
        activeProject={activeProject}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex items-center justify-center relative">
        <div className="absolute top-[18px] right-[24px] text-fg-dim text-[10.5px] tracking-[0.18em] uppercase">
          <span className="border border-line-2 py-[1px] px-1.5 text-fg-mid mr-1">CMD+N</span>
          NEW PROJECT &nbsp;|&nbsp;
          <span className="border border-line-2 py-[1px] px-1.5 text-fg-mid mr-1 ml-2">CMD+O</span>
          OPEN
        </div>

        <div className="text-center">
          <AsciiLogo />
          <div className="mt-[18px] text-fg-mid tracking-[0.32em] uppercase text-[11px]">
            Multi-Agent Engineering Runtime
          </div>
          <div className="mt-2 text-fg-dim tracking-[0.18em] text-[10px]">
            // awaiting input
          </div>

          <div className="mt-[42px] flex gap-[48px] justify-center text-fg-mid text-[11px] tracking-[0.16em] uppercase">
            <span>
              Runtime<b className="text-accent ml-2 font-normal tracking-[0.06em] normal-case">{totalPanelsCount > 0 ? 'Running' : 'Idle'}</b>
            </span>
            <span>
              Agents<b className="text-fg ml-2 font-normal tracking-[0.06em] normal-case">Offline</b>
            </span>
            <span>
              Projects<b className="text-fg ml-2 font-normal tracking-[0.06em] normal-case">{historyCount}</b>
            </span>
          </div>
        </div>

        <div className="absolute bottom-[28px] left-[32px] right-[32px] flex gap-[14px] justify-center">
          {recentProject ? (
            <Card
              topLabelLeft="RECENT"
              topLabelRight="LAST"
              title={recentProject.nm}
              subtitle={recentProject.pt}
              bottomLabelLeft="open"
              bottomLabelRight={<span className="text-accent">-&gt;</span>}
              onClick={() => onOpenProject(recentProject)}
            />
          ) : (
            <Card
              topLabelLeft="RECENT"
              topLabelRight="-"
              title="- no recent projects -"
              subtitle="press CMD+N to begin"
              bottomLabelLeft="idle"
              bottomLabelRight={<span className="text-accent">.</span>}
            />
          )}
          <Card
            topLabelLeft="QUICK"
            topLabelRight="CMD+N"
            title="New Project"
            subtitle="scaffold from template"
            bottomLabelLeft="create"
            bottomLabelRight={<span className="text-accent">-&gt;</span>}
            onClick={onNewProject}
          />
          <Card
            topLabelLeft="QUICK"
            topLabelRight="CMD+O"
            title="Open Directory"
            subtitle="attach to existing repo"
            bottomLabelLeft="open"
            bottomLabelRight={<span className="text-accent">-&gt;</span>}
            onClick={onSelectDirectory}
          />
        </div>
      </div>

      <Statusbar activeProject={activeProject} onCloseProject={onCloseProject} totalTokens={totalTokens} onOpenUsage={onOpenUsage} />
    </div>
  );
};
