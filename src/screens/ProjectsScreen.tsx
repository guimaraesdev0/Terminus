import React from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import { Project } from '../utils/projectService';

interface ProjectsScreenProps {
  onNavigate: (screen: 'startup' | 'projects' | 'settings' | 'workspace' | 'missions' | 'runtime' | 'agents', project?: Project) => void;
  projectsHistory: Project[];
  onOpenProject: (project: Project) => void;
  onSelectDirectory: () => void;
  totalPanelsCount?: number;
  runningProjectPaths?: string[];
  activeProject?: Project | null;
  onCloseProject?: () => void;
  onNewProject?: () => void;
}

export const ProjectsScreen: React.FC<ProjectsScreenProps> = ({
  onNavigate,
  projectsHistory = [],
  onOpenProject,
  onSelectDirectory,
  totalPanelsCount = 0,
  runningProjectPaths = [],
  activeProject,
  onCloseProject,
  onNewProject
}) => {
  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      <Titlebar />
      <Topbar
        activeTab="projects"
        onTabChange={onNavigate as any}
        mode={activeProject ? 'workspace' : 'global'}
        totalPanelsCount={totalPanelsCount}
        activeProject={activeProject}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex flex-col px-[32px] pt-[32px] overflow-y-auto">
        <div className="flex justify-between items-end mb-8">
          <div>
            <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">~ / TERMINUS / PROJECTS</div>
            <h1 className="text-[20px] font-medium text-fg m-0">Projects</h1>
          </div>
          <div className="flex gap-2">
            <button
              onClick={onSelectDirectory}
              className="h-[28px] px-3 bg-line-soft hover:bg-line border border-line text-fg-mid hover:text-fg text-[11px] tracking-[0.1em] uppercase transition-colors flex items-center gap-2 font-sans font-medium"
            >
              <span className="border border-line px-1 py-[1px] text-[9.5px] font-mono font-normal">CMD+O</span>
              Open directory
            </button>
            <button
              onClick={onNewProject}
              className="h-[28px] px-3 bg-accent/10 border border-accent/20 text-accent hover:bg-accent/20 hover:border-accent/30 text-[11px] tracking-[0.1em] uppercase transition-colors flex items-center gap-2 font-sans font-medium"
            >
              <span className="border border-accent/20 px-1 py-[1px] text-[9.5px] font-mono font-normal">CMD+N</span>
              New project
            </button>
          </div>
        </div>

        <div className="flex flex-col">
          <div className="flex text-fg-dim text-[10px] tracking-[0.15em] uppercase border-b border-line pb-2 mb-2">
            <span className="w-[40px]">#</span>
            <span className="flex-[2]">Project</span>
            <span className="flex-[2]">Directory</span>
            <span className="w-[100px]">Status</span>
            <span className="w-[120px] text-right">Last run</span>
          </div>
          {projectsHistory.length === 0 ? (
            <div className="text-center py-12 border-b border-line-soft text-fg-dim text-[11px] tracking-[0.1em] uppercase">
              - no recent projects found -
              <div className="mt-2 text-[10px] text-fg-mid normal-case tracking-normal">
                Click on "New project" above to open or create a project in any local folder.
              </div>
            </div>
          ) : (
            projectsHistory.map((project, idx) => {
              const isRunning = runningProjectPaths.includes(project.pt);

              return (
                <div
                  key={project.id || idx}
                  onClick={() => onOpenProject(project)}
                  className="flex items-center text-[11px] tracking-[0.05em] py-2 border-b border-line-soft hover:bg-line-soft/30 transition-colors cursor-pointer group"
                >
                  <span className="w-[40px] text-fg-dim">{String(idx + 1).padStart(2, '0')}</span>
                  <div className="flex-[2] flex flex-col">
                    <div className="text-fg font-medium">{project.nm}</div>
                    <div className="text-fg-dim text-[10px] mt-0.5">{project.ds}</div>
                  </div>
                  <span className="flex-[2] text-fg-mid font-mono text-[10px]">{project.pt}</span>
                  <span className="w-[100px] flex items-center text-[10px] tracking-[0.1em] uppercase">
                    <span className={`inline-block w-1.5 h-1.5 rounded-full mr-2 ${isRunning ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
                    <span className={isRunning ? 'text-fg' : 'text-fg-dim'}>{isRunning ? 'ACTIVE' : 'OFF'}</span>
                  </span>
                  <span className="w-[120px] text-right text-fg-mid">
                    {(project as any).lastRun || (isRunning ? 'running' : '-')}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[10px] tracking-[0.18em] uppercase">
        {activeProject ? (
          <span className="text-fg-dim flex items-center select-none">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1.5 shadow-[0_0_8px_var(--theme-accent)]" />
            ACTIVE PROJECT: <b className="text-fg font-mono normal-case tracking-normal ml-1.5">{activeProject.nm}</b>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCloseProject && onCloseProject();
              }}
              title="Close project"
              className="text-[9.5px] text-accent hover:text-err ml-2 cursor-pointer bg-transparent border-none p-0 flex items-center justify-center font-mono leading-none tracking-normal normal-case hover:underline"
            >
              [CLOSE]
            </button>
          </span>
        ) : (
          <span className="text-fg-dim flex items-center">
            <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${totalPanelsCount > 0 ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
            RUNTIME <b className="text-fg font-normal ml-1.5">{totalPanelsCount > 0 ? 'RUNNING' : 'READY'}</b>
          </span>
        )}
        <span className="text-fg-dim ml-6">
          HISTORY <b className="text-fg font-normal ml-1.5">{projectsHistory.length} PROJECTS</b>
        </span>
        <div className="flex-1" />
        <span className="text-fg-dim mr-6">ENTER OPEN</span>
        <span className="text-accent">CMD+N NEW</span>
      </div>
    </div>
  );
};
