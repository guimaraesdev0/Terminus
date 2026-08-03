import React, { useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import { Project } from '../utils/projectService';
import { ScreenState } from '../App';
import { Agent } from '../mock/agents';

interface AgentsScreenProps {
  project: Project;
  onNavigate: (screen: ScreenState, project?: Project) => void;
  agents: Agent[];
  setAgents: React.Dispatch<React.SetStateAction<Agent[]>>;
  totalPanelsCount?: number;
  onCloseProject?: () => void;
}

export const AgentsScreen: React.FC<AgentsScreenProps> = ({ project, onNavigate, agents, setAgents, totalPanelsCount = 0, onCloseProject }) => {
  const [selectedAgentId, setSelectedAgentId] = useState<string>("01");
  const [showModal, setShowModal] = useState<false | 'create' | 'edit'>(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; agentId: string } | null>(null);

  // Form states for creating/editing agents
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('BACKEND');
  const [formProv, setFormProv] = useState('claude-sonnet-4.5');
  const [formWorkingDir, setFormWorkingDir] = useState('./');
  const [formInstructions, setFormInstructions] = useState('');
  const [formPerms, setFormPerms] = useState({ read: true, write: false, shell: false, network: false });

  const selectedAgent = agents.find(a => a.id === selectedAgentId) || agents[0];

  const handleContextMenu = (e: React.MouseEvent, agentId: string) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      agentId
    });
  };

  const handleDeleteAgent = (agentId: string) => {
    const remaining = agents.filter(a => a.id !== agentId);
    setAgents(remaining);
    
    if (selectedAgentId === agentId) {
      if (remaining.length > 0) {
        setSelectedAgentId(remaining[0].id);
      } else {
        setSelectedAgentId("");
      }
    }
  };

  const handleOpenCreate = () => {
    setFormName('');
    setFormRole('DEVELOPER');
    setFormProv('claude-sonnet-4.5');
    setFormWorkingDir('./');
    setFormInstructions('');
    setFormPerms({ read: true, write: false, shell: false, network: false });
    setShowModal('create');
  };

  const handleOpenEdit = () => {
    if (!selectedAgent) return;
    setFormName(selectedAgent.nm);
    setFormRole(selectedAgent.role);
    setFormProv(selectedAgent.prov);
    setFormWorkingDir(selectedAgent.workingDir);
    setFormInstructions(selectedAgent.instructions);
    setFormPerms({ ...selectedAgent.permissions });
    setShowModal('edit');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;

    if (showModal === 'create') {
      const newAgent: Agent = {
        id: (agents.length + 1).toString().padStart(2, '0'),
        nm: formName,
        role: formRole.toUpperCase(),
        prov: formProv,
        state: 'IDLE',
        on: false,
        workingDir: formWorkingDir,
        instructions: formInstructions,
        permissions: { ...formPerms }
      };
      setAgents([...agents, newAgent]);
      setSelectedAgentId(newAgent.id);
    } else if (showModal === 'edit' && selectedAgent) {
      setAgents(agents.map(a => a.id === selectedAgent.id ? {
        ...a,
        nm: formName,
        role: formRole.toUpperCase(),
        prov: formProv,
        workingDir: formWorkingDir,
        instructions: formInstructions,
        permissions: { ...formPerms }
      } : a));
    }
    setShowModal(false);
  };

  const toggleAgentStatus = () => {
    if (!selectedAgent) return;
    setAgents(agents.map(a => {
      if (a.id === selectedAgent.id) {
        const nextOn = !a.on;
        return {
          ...a,
          on: nextOn,
          state: nextOn ? 'ACTIVE' : 'IDLE'
        };
      }
      return a;
    }));
  };

  return (
    <div className="flex flex-col h-full overflow-hidden relative bg-bg">
      <Titlebar />
      <Topbar 
        activeTab="agents" 
        onTabChange={onNavigate as any} 
        mode="workspace" 
        totalPanelsCount={totalPanelsCount}
        activeProject={project}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex px-[32px] pt-[32px] gap-[48px] overflow-hidden">
        {/* Left Side: Agents List */}
        <aside className="w-[260px] shrink-0 flex flex-col overflow-hidden pb-[32px]">
          <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] tracking-[0.15em] uppercase">
            <span className="text-fg-dim font-medium">Agents</span>
            <span className="text-fg-mid font-mono">{agents.length.toString().padStart(2, '0')}</span>
          </div>

          <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-2">
            {agents.length === 0 ? (
              <div className="text-[10px] text-fg-dim font-mono italic p-4 text-center border border-dashed border-line bg-panel/10 rounded-[2px] tracking-wide">
                No agents configured.
              </div>
            ) : (
              agents.map(a => (
                <div
                  key={a.id}
                  onClick={() => setSelectedAgentId(a.id)}
                  onContextMenu={(e) => handleContextMenu(e, a.id)}
                  className={`row border p-3 flex flex-col gap-2 rounded-[2px] cursor-pointer transition-all ${
                    selectedAgentId === a.id 
                      ? 'border-accent bg-accent-ghost/20 shadow-md' 
                      : 'border-line hover:border-line-2 bg-panel/45'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`inline-block w-1.5 h-1.5 rounded-full ${a.on ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
                      <span className="text-[12px] font-medium text-fg tracking-[0.02em]">{a.nm}</span>
                    </div>
                    <span className="text-[9px] text-fg-dim border border-line px-1 rounded-[1px] uppercase font-mono tracking-wider">{a.role}</span>
                  </div>
                  <div className="flex justify-between items-center text-[10px] text-fg-mid font-mono">
                    <span>{a.prov}</span>
                    <span className={a.on ? 'text-accent' : 'text-fg-dim'}>{a.state}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="mt-4 pt-2">
            <button 
              onClick={handleOpenCreate}
              className="w-full bg-panel hover:bg-accent-ghost/20 border border-line hover:border-accent text-fg font-medium tracking-[0.1em] text-[10px] py-2 px-4 transition-colors uppercase"
            >
              ＋ NEW AGENT
            </button>
          </div>
        </aside>

        {/* Right Side: Agent Details or Empty State */}
        {agents.length === 0 ? (
          <section className="flex-1 flex flex-col items-center justify-center pr-[32px] pb-[64px] text-center gap-5">
            <div className="text-fg-dim font-mono text-[9px] tracking-[0.25em] uppercase animate-pulse">// empty roster</div>
            <div className="text-accent text-[22px] font-medium tracking-[0.1em] uppercase font-mono">NO_AGENTS_CONFIGURED</div>
            <p className="text-fg-mid font-mono text-[11px] max-w-[400px] leading-relaxed">
              No agents are currently registered to this workspace. Create your first agent to automate workflows, monitor runtime services, and run tasks!
            </p>
            <button 
              onClick={handleOpenCreate}
              className="mt-2 bg-accent text-panel hover:bg-accent/95 font-medium tracking-[0.1em] text-[10px] py-2 px-6 uppercase transition-all shadow-md cursor-pointer border-none"
            >
              ＋ CREATE FIRST AGENT
            </button>
          </section>
        ) : selectedAgent ? (
          <section className="flex-1 overflow-y-auto pr-[32px] pb-[64px] flex flex-col gap-6">
            <div className="flex justify-between items-start border-b border-line pb-4">
              <div>
                <div className="text-fg-dim text-[10px] tracking-[0.2em] uppercase mb-1">// agent profile</div>
                <h1 className="text-[20px] font-medium text-fg m-0 flex items-center gap-2">
                  {selectedAgent.nm}
                  <span className={`inline-block w-2 h-2 rounded-full ${selectedAgent.on ? 'bg-accent shadow-[0_0_8px_var(--theme-accent)]' : 'bg-fg-dim'}`} />
                </h1>
              </div>
              <div className="flex gap-2">
                <button 
                  onClick={toggleAgentStatus}
                  className="btn bg-panel hover:bg-line-soft border border-line text-fg text-[10px] tracking-[0.1em] font-medium px-4 py-2 uppercase transition-all"
                >
                  {selectedAgent.on ? 'PAUSE' : 'ACTIVATE'}
                </button>
                <button 
                  onClick={handleOpenEdit}
                  className="btn bg-accent text-panel hover:bg-accent/95 text-[10px] tracking-[0.1em] font-medium px-4 py-2 uppercase transition-all"
                >
                  EDIT
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-8 gap-y-4">
              <div className="flex flex-col gap-1.5">
                <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">Role</span>
                <span className="text-[12px] text-fg font-medium">{selectedAgent.role} Engineer</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">Provider</span>
                <span className="text-[12px] text-fg font-mono">{selectedAgent.prov}</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">Working Directory</span>
                <span className="text-[12px] text-fg font-mono path bg-line-soft/30 px-2 py-0.5 rounded-[1px] w-fit">{selectedAgent.workingDir}</span>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">Status</span>
                <span className="text-[12px] text-fg flex items-center gap-1.5">
                  <span className={`inline-block w-1.5 h-1.5 rounded-full ${selectedAgent.on ? 'bg-accent' : 'bg-fg-dim'}`} />
                  {selectedAgent.state}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">System Instructions</span>
              <div className="border border-line bg-panel p-4 text-[11px] font-mono leading-relaxed text-fg-mid whitespace-pre-wrap rounded-[2px]">
                <span className="text-accent mr-1.5">›</span> {selectedAgent.instructions}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-fg-dim text-[10px] tracking-[0.15em] uppercase">Permissions</span>
              <div className="flex gap-6 flex-wrap text-[11px] font-mono">
                <div className="flex items-center gap-1.5">
                  <span className={selectedAgent.permissions.read ? 'text-accent' : 'text-fg-dim'}>
                    {selectedAgent.permissions.read ? '[✓]' : '[ ]'}
                  </span>
                  <span className="text-fg">Read files</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={selectedAgent.permissions.write ? 'text-accent' : 'text-fg-dim'}>
                    {selectedAgent.permissions.write ? '[✓]' : '[ ]'}
                  </span>
                  <span className="text-fg">Write files</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={selectedAgent.permissions.shell ? 'text-accent' : 'text-fg-dim'}>
                    {selectedAgent.permissions.shell ? '[✓]' : '[ ]'}
                  </span>
                  <span className="text-fg">Run shell</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={selectedAgent.permissions.network ? 'text-accent' : 'text-fg-dim'}>
                    {selectedAgent.permissions.network ? '[✓]' : '[ ]'}
                  </span>
                  <span className="text-fg">Network</span>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>

      {/* New/Edit Agent Modal */}
      {showModal && (
        <div className="absolute inset-0 bg-panel/75 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <form 
            onSubmit={handleSave}
            className="w-full max-w-[500px] bg-panel border border-line rounded-[2px] flex flex-col overflow-hidden"
          >
            <div className="h-[36px] bg-panel border-b border-line flex items-center px-4 justify-between">
              <span className="text-[10px] tracking-[0.2em] uppercase text-fg-dim">
                {showModal === 'create' ? '// create new agent' : '// edit agent profile'}
              </span>
              <button 
                type="button"
                onClick={() => setShowModal(false)}
                className="text-fg-dim hover:text-fg font-mono text-[14px]"
              >
                ×
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4 overflow-y-auto max-h-[70vh]">
              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono">Agent Name</label>
                <input 
                  type="text" 
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="e.g. backend.eng"
                  className="bg-panel border border-line focus:border-accent text-fg font-mono text-[11px] p-2 outline-none rounded-[1px]"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono">Role / Tag</label>
                  <select 
                    value={formRole}
                    onChange={e => setFormRole(e.target.value)}
                    className="bg-panel border border-line focus:border-accent text-fg font-mono text-[11px] p-2 outline-none rounded-[1px] appearance-none"
                  >
                    <option value="DEVELOPER">DEVELOPER</option>
                    <option value="BACKEND">BACKEND</option>
                    <option value="FRONTEND">FRONTEND</option>
                    <option value="REVIEWER">REVIEWER</option>
                    <option value="TESTER">TESTER</option>
                    <option value="SECURITY">SECURITY</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono">LLM Provider</label>
                  <select 
                    value={formProv}
                    onChange={e => setFormProv(e.target.value)}
                    className="bg-panel border border-line focus:border-accent text-fg font-mono text-[11px] p-2 outline-none rounded-[1px]"
                  >
                    <option value="claude-sonnet-4.5">claude-sonnet-4.5</option>
                    <option value="claude-opus-4">claude-opus-4</option>
                    <option value="gpt-5-codex">gpt-5-codex</option>
                    <option value="gpt-5-mini">gpt-5-mini</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono">Working Directory</label>
                <input 
                  type="text" 
                  value={formWorkingDir}
                  onChange={e => setFormWorkingDir(e.target.value)}
                  placeholder="./"
                  className="bg-panel border border-line focus:border-accent text-fg font-mono text-[11px] p-2 outline-none rounded-[1px]"
                  required
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono">Instructions</label>
                <textarea 
                  value={formInstructions}
                  onChange={e => setFormInstructions(e.target.value)}
                  placeholder="What is this agent's system prompt or guidelines?"
                  rows={4}
                  className="bg-panel border border-line focus:border-accent text-fg font-mono text-[11px] p-2 outline-none rounded-[1px] resize-none"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[9px] tracking-[0.15em] uppercase text-fg-dim font-mono mb-1">Permissions</label>
                <div className="grid grid-cols-2 gap-3 text-[11px] font-mono">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={formPerms.read}
                      onChange={e => setFormPerms({...formPerms, read: e.target.checked})}
                      className="accent-accent"
                    />
                    Read files
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={formPerms.write}
                      onChange={e => setFormPerms({...formPerms, write: e.target.checked})}
                      className="accent-accent"
                    />
                    Write files
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={formPerms.shell}
                      onChange={e => setFormPerms({...formPerms, shell: e.target.checked})}
                      className="accent-accent"
                    />
                    Run shell
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={formPerms.network}
                      onChange={e => setFormPerms({...formPerms, network: e.target.checked})}
                      className="accent-accent"
                    />
                    Network Access
                  </label>
                </div>
              </div>
            </div>

            <div className="h-[48px] bg-panel border-t border-line flex items-center justify-end px-4 gap-2">
              <button 
                type="button" 
                onClick={() => setShowModal(false)}
                className="bg-panel border border-line hover:border-fg-mid px-4 py-1.5 text-[10px] font-medium tracking-[0.08em] uppercase text-fg"
              >
                CANCEL
              </button>
              <button 
                type="submit" 
                className="bg-accent hover:bg-accent/95 px-4 py-1.5 text-[10px] font-medium tracking-[0.08em] uppercase text-panel"
              >
                SAVE AGENT
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Footer bar */}
      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[10px] tracking-[0.18em] uppercase">
        <span className="text-fg-dim flex items-center">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1.5 shadow-[0_0_8px_var(--theme-accent)]" />
          {project.nm} // AGENT {selectedAgent?.nm}
        </span>
        <div className="flex-1" />
        <span className="text-fg-dim mr-6">↑↓ SELECT</span>
        <span className="text-accent">↵ EDIT</span>
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <>
          <div 
            className="fixed inset-0 z-45" 
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => { e.preventDefault(); setContextMenu(null); }}
          />
          <div 
            className="fixed bg-panel border border-line p-1 rounded-[2px] shadow-lg z-50 flex flex-col min-w-[120px]"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            <button
              onClick={() => {
                handleDeleteAgent(contextMenu.agentId);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-accent-ghost/20 hover:text-accent text-[10px] text-fg-dim font-mono tracking-wider transition-all uppercase flex items-center gap-1.5 border-none bg-transparent outline-none cursor-pointer"
            >
              <span className="text-accent font-bold">×</span> Delete Agent
            </button>
          </div>
        </>
      )}
    </div>
  );
};
