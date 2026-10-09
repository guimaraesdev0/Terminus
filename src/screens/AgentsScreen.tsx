import { useState } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import type { Project } from '../utils/projectService';
import type { ScreenState } from '../App';
import { AgentProfileInputSchema, type AgentProfile } from '../domain/agentProfiles';
import { saveAgentProfile, deleteAgentProfile } from '../utils/agentProfileService';

interface Props {
  project: Project | null;
  onNavigate: (screen: ScreenState) => void;
  profiles: AgentProfile[];
  onProfilesChange: (profiles: AgentProfile[]) => void;
  loadError: string | null;
  onReload: () => void;
  totalPanelsCount: number;
  onCloseProject: () => void;
}

export function AgentsScreen({ project, onNavigate, profiles, onProfilesChange, loadError, onReload, totalPanelsCount, onCloseProject }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [revision, setRevision] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const field = 'w-full border border-line-2 bg-panel p-2 text-[12px] text-fg outline-none focus:border-accent rounded-[2px]';
  const edit = (profile?: AgentProfile) => {
    setSelectedId(profile?.id || null); setName(profile?.name || ''); setDescription(profile?.description || '');
    setInstructions(profile?.instructions || ''); setRevision(profile?.revision); setError(null); setMessage(null); setConfirmDelete(false);
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = AgentProfileInputSchema.safeParse({ name, description, instructions });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    setBusy(true); setError(null);
    try {
      const next = await saveAgentProfile(parsed.data, selectedId || undefined, revision);
      onProfilesChange(next);
      edit(selectedId ? next.find((profile) => profile.id === selectedId) : next[next.length - 1]);
      setMessage('Agent profile saved. Select it when starting a worker or orchestrator.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save agent profile.'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!selectedId || !revision) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true); setError(null);
    try { const next = await deleteAgentProfile(selectedId, revision); onProfilesChange(next); edit(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not delete agent profile.'); }
    finally { setBusy(false); }
  };
  return <div className="flex h-full flex-col overflow-hidden">
    <Titlebar /><Topbar activeTab="agents" onTabChange={onNavigate} mode={project ? 'workspace' : 'global'} activeProject={project} totalPanelsCount={totalPanelsCount} onCloseProject={onCloseProject} />
    <main className="flex flex-1 min-h-0 gap-8 px-8 py-8">
      <aside className="w-[240px] shrink-0 flex flex-col min-h-0">
        <div className="flex items-center justify-between border-b border-line pb-3"><h1 className="text-[18px] font-medium text-fg">Agents</h1><span className="text-[10px] text-fg-mid">{profiles.length} profiles</span></div>
        <button type="button" disabled={busy} onClick={() => edit()} className="mt-4 mb-3 border border-accent/35 bg-accent/10 px-3 py-2 text-[11px] text-accent hover:bg-accent/20 disabled:opacity-40">+ New agent</button>
        <div className="flex-1 overflow-y-auto">
          {profiles.length === 0 && <p className="text-[11px] text-fg-mid leading-relaxed py-4">Create a profile for Frontend, Backend, Review or any responsibility you need.</p>}
          {profiles.map((profile) => <button type="button" key={profile.id} disabled={busy} onClick={() => edit(profile)} className={`w-full border-b border-line-soft p-3 text-left transition-colors ${selectedId === profile.id ? 'bg-accent-ghost text-accent' : 'text-fg hover:bg-line-soft'}`}><span className="block text-[12px]">{profile.name}</span><span className="mt-1 block text-[10px] text-fg-mid break-words">{profile.description || 'Custom instructions'}</span></button>)}
        </div>
      </aside>
      <section className="min-w-0 flex flex-1 flex-col max-w-[800px]">
        <header className="border-b border-line pb-3"><h2 className="text-[14px] font-medium text-fg">{selectedId ? 'Edit agent' : 'New agent'}</h2><p className="mt-2 text-[11px] text-fg-mid leading-relaxed">Profiles define how an agent works. Choose its CLI provider and worker/orchestrator role separately when starting a terminal.</p></header>
        {loadError && <div role="alert" className="mt-4 text-[11px] text-err">{loadError}<button type="button" className="ml-3 text-accent hover:underline" onClick={onReload}>Reload profiles</button></div>}
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <fieldset disabled={busy || Boolean(loadError)} className="min-h-0 flex-1 overflow-y-auto border-0 py-5 space-y-4">
            <div><label htmlFor="agent-profile-name" className="mb-1.5 block text-[10px] text-fg-mid">Name</label><input id="agent-profile-name" value={name} maxLength={80} onChange={(event) => { setName(event.target.value); setMessage(null); }} placeholder="Frontend" className={field} required /></div>
            <div><label htmlFor="agent-profile-description" className="mb-1.5 block text-[10px] text-fg-mid">Description</label><input id="agent-profile-description" value={description} maxLength={300} onChange={(event) => { setDescription(event.target.value); setMessage(null); }} placeholder="Build and review interfaces" className={field} /></div>
            <div><label htmlFor="agent-profile-instructions" className="mb-1.5 block text-[10px] text-fg-mid">Instructions</label><textarea id="agent-profile-instructions" value={instructions} maxLength={16000} onChange={(event) => { setInstructions(event.target.value); setMessage(null); }} placeholder="Describe this agent's responsibility, working conventions and expected results." className={`${field} min-h-[220px] resize-y leading-relaxed`} required /></div>
            <p className="text-[10px] text-fg-mid leading-relaxed">Terminus automatically adds the session role and CLI guide. These instructions apply on the next launch; running terminals keep their saved profile.</p>
          </fieldset>
          {error && <p role="alert" className="border-l-2 border-err pl-2 mb-3 text-[11px] text-err">{error}</p>}
          {message && <p role="status" className="mb-3 text-[11px] text-ok">{message}</p>}
          <footer className="flex justify-between gap-3 border-t border-line pt-4">
            <div>{selectedId && <button type="button" disabled={busy || Boolean(loadError)} onClick={() => void remove()} className="border border-err/30 px-3 py-2 text-[11px] text-err hover:bg-err/10 disabled:opacity-40">{confirmDelete ? 'Confirm delete' : 'Delete profile'}</button>}</div>
            <button type="submit" disabled={busy || Boolean(loadError)} className="border border-accent/35 bg-accent/10 px-4 py-2 text-[11px] text-accent hover:bg-accent/20 disabled:opacity-40">{busy ? 'Saving...' : 'Save agent'}</button>
          </footer>
        </form>
      </section>
    </main>
    <footer className="h-[28px] shrink-0 flex items-center justify-between border-t border-line bg-panel px-[14px] text-[10px] text-fg-mid"><span>AGENT PROFILES / SAVED ON THIS DEVICE</span><span>CLI + ROLE + PROFILE</span></footer>
  </div>;
}
