import React, { useState, useMemo } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import type { Project } from '../utils/projectService';
import type { ScreenState } from '../App';
import { formatTokenCount } from '../domain/usage';
import { AgentProfileInputSchema, type AgentProfile } from '../domain/agentProfiles';
import { saveAgentProfile, deleteAgentProfile } from '../utils/agentProfileService';
import { useI18n } from '../i18n';

interface AgentsScreenProps {
  project?: Project | null;
  onNavigate: (screen: ScreenState, project?: Project) => void;
  profiles: AgentProfile[];
  onProfilesChange: (profiles: AgentProfile[]) => void;
  loadError: string | null;
  onReload: () => void;
  totalPanelsCount?: number;
  totalTokens?: number;
  onCloseProject?: () => void;
}

type ModalMode = 'create' | 'edit';

export const AgentsScreen: React.FC<AgentsScreenProps> = ({
  project,
  onNavigate,
  profiles,
  onProfilesChange,
  loadError,
  onReload,
  totalPanelsCount = 0,
  totalTokens = 0,
  onCloseProject
}) => {
  const { t } = useI18n();
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<ModalMode | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; profileId: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Form states
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formInstructions, setFormInstructions] = useState('');

  const selectedProfile = useMemo(() => {
    if (selectedProfileId) {
      const match = profiles.find((p) => p.id === selectedProfileId);
      if (match) return match;
    }
    return profiles[0] || null;
  }, [profiles, selectedProfileId]);

  const openCreate = () => {
    setFormName('');
    setFormDescription('');
    setFormInstructions('');
    setError(null);
    setModalMode('create');
  };

  const openEdit = (profileToEdit?: AgentProfile) => {
    const target = profileToEdit || selectedProfile;
    if (!target) return;
    setSelectedProfileId(target.id);
    setFormName(target.name);
    setFormDescription(target.description || '');
    setFormInstructions(target.instructions);
    setError(null);
    setModalMode('edit');
  };

  const saveAgent = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = AgentProfileInputSchema.safeParse({
      name: formName.trim(),
      description: formDescription.trim(),
      instructions: formInstructions.trim()
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (modalMode === 'edit' && selectedProfile) {
        const next = await saveAgentProfile(
          parsed.data,
          selectedProfile.id,
          selectedProfile.revision,
          project?.pt
        );
        onProfilesChange(next);
        setSelectedProfileId(selectedProfile.id);
      } else {
        const next = await saveAgentProfile(parsed.data, undefined, undefined, project?.pt);
        onProfilesChange(next);
        const newlyCreated = next[next.length - 1];
        if (newlyCreated) {
          setSelectedProfileId(newlyCreated.id);
        }
      }
      setModalMode(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save agent profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string, revision: number) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await deleteAgentProfile(id, revision, project?.pt);
      onProfilesChange(next);
      setConfirmDeleteId(null);
      if (selectedProfileId === id) {
        setSelectedProfileId(next[0]?.id || null);
      }
    } catch (delError) {
      setError(delError instanceof Error ? delError.message : 'Could not delete agent profile.');
    } finally {
      setBusy(false);
    }
  };

  const copyInstructions = async () => {
    if (!selectedProfile?.instructions) return;
    try {
      await navigator.clipboard.writeText(selectedProfile.instructions);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard write failures
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden relative bg-bg">
      <Titlebar />
      <Topbar
        activeTab="agents"
        onTabChange={onNavigate}
        mode={project ? 'workspace' : 'global'}
        activeProject={project}
        totalPanelsCount={totalPanelsCount}
        onCloseProject={onCloseProject}
      />

      <div className="flex-1 min-h-0 flex px-[32px] pt-[32px] gap-[48px] overflow-hidden">
        {/* Sidebar */}
        <aside className="w-[300px] shrink-0 flex flex-col overflow-hidden pb-[32px]">
          <div className="flex justify-between items-end border-b border-line pb-2 mb-4 text-[10px] uppercase">
            <span className="text-fg-dim font-medium">{t('agents.title')}</span>
            <span className="text-fg-mid font-mono">{profiles.length.toString().padStart(2, '0')}</span>
          </div>

          <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-2">
            {loadError ? (
              <div className="text-[10px] text-danger font-mono p-4 text-center border border-danger/30">
                {t('agents.loadError')}
                <button
                  type="button"
                  onClick={onReload}
                  className="block mt-2 text-accent underline uppercase text-[9px] mx-auto cursor-pointer"
                >
                  {t('common.reload')}
                </button>
              </div>
            ) : profiles.length === 0 ? (
              <div className="text-[10px] text-fg-dim font-mono p-4 text-center border border-dashed border-line">
                {t('agents.emptyProfiles')}
              </div>
            ) : (
              profiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => {
                    setSelectedProfileId(profile.id);
                    setConfirmDeleteId(null);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({ x: event.clientX, y: event.clientY, profileId: profile.id });
                  }}
                  className={`border p-3 flex flex-col gap-2 rounded-[2px] cursor-pointer text-left transition-colors ${
                    selectedProfile?.id === profile.id
                      ? 'border-accent bg-accent/5'
                      : 'border-line hover:border-line-2 bg-panel/45'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[10px] font-mono">
                    <span
                      className={`truncate ${
                        selectedProfile?.id === profile.id ? 'text-accent font-medium' : 'text-fg font-medium'
                      }`}
                    >
                      {profile.name}
                    </span>
                    <span className="text-fg-dim text-[9px] shrink-0">REV {profile.revision}</span>
                  </div>

                  <span className="text-[11px] text-fg-mid line-clamp-2 leading-relaxed">
                    {profile.description || t('agents.noDescription')}
                  </span>

                  <div className="flex items-center justify-between gap-2 text-[9px] uppercase">
                    <span className="text-fg-dim font-mono">
                      {profile.instructions ? `${profile.instructions.length} ${t('agents.chars')}` : `0 ${t('agents.chars')}`}
                    </span>
                    <span className="border border-line-2 px-1.5 py-0.5 text-fg-dim">{t('agents.profileBadge')}</span>
                  </div>
                </button>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="mt-4 w-full bg-panel hover:bg-accent/10 border border-line hover:border-accent text-fg text-[10px] py-2 px-4 transition-colors uppercase tracking-wider cursor-pointer"
          >
            {t('agents.newAgent')}
          </button>
        </aside>

        {/* Main Content Area */}
        <section className="flex-1 overflow-y-auto pr-[32px] pb-[64px]">
          {error && (
            <div className="mb-4 border border-danger/40 bg-danger/5 p-3 text-[10px] text-danger font-mono whitespace-pre-wrap">
              {error}
            </div>
          )}

          {!selectedProfile ? (
            /* Cybernetic Empty State styled exactly like Missions */
            <div className="h-full flex flex-col items-center justify-center pb-[64px] text-center gap-5">
              <div className="text-fg-dim font-mono text-[9px] tracking-[0.25em] uppercase animate-pulse">
                {t('agents.emptyLog')}
              </div>
              <div className="text-accent text-[22px] font-medium tracking-[0.1em] uppercase font-mono">
                {t('agents.emptyTitle')}
              </div>
              <p className="text-fg-mid font-mono text-[11px] max-w-[420px] leading-relaxed">
                {t('agents.emptyDesc')}
              </p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-2 bg-accent text-panel hover:bg-accent/95 font-medium tracking-[0.1em] text-[10px] py-2 px-6 uppercase transition-all shadow-md cursor-pointer border-none"
              >
                {t('agents.createFirst')}
              </button>
            </div>
          ) : (
            /* Agent Inspection View */
            <div className="flex flex-col gap-6">
              <header className="border-b border-line pb-4 flex items-start justify-between gap-6">
                <div className="min-w-0">
                  <div className="flex items-center gap-3 text-[10px] font-mono text-fg-dim mb-2">
                    <span>{selectedProfile.id.slice(0, 8)}</span>
                    <span>REV {selectedProfile.revision}</span>
                    <span>{t('agents.profiles').toUpperCase()}</span>
                  </div>
                  <h1 className="text-[20px] font-medium text-fg m-0 break-words">{selectedProfile.name}</h1>
                  <p className="mt-1.5 text-[12px] text-fg-mid leading-relaxed max-w-[680px]">
                    {selectedProfile.description || t('agents.noDescription')}
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openEdit(selectedProfile)}
                    className="border border-line hover:border-accent text-fg hover:text-accent px-3 py-2 text-[9px] uppercase transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {t('agents.editAgent')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(selectedProfile.id, selectedProfile.revision)}
                    className="border border-danger/30 hover:border-danger text-danger hover:bg-danger/10 px-3 py-2 text-[9px] uppercase transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {confirmDeleteId === selectedProfile.id ? t('common.ok') : t('agents.deleteAgent')}
                  </button>
                </div>
              </header>

              <div className="border-b border-line pb-5">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[9px] uppercase text-fg-dim tracking-wider font-mono">{t('agents.instructions')}</div>
                  <div className="flex items-center gap-3">
                    <span className="text-[9px] text-fg-dim font-mono">
                      {selectedProfile.instructions.length} {t('agents.chars')}
                    </span>
                    <button
                      type="button"
                      onClick={copyInstructions}
                      className="text-[9px] text-accent hover:underline uppercase font-mono cursor-pointer"
                    >
                      {copied ? t('common.copied') : t('common.copy')}
                    </button>
                  </div>
                </div>
                <div className="bg-panel/40 border border-line p-4 font-mono text-[11px] leading-relaxed text-fg whitespace-pre-wrap select-text max-h-[380px] overflow-y-auto">
                  {selectedProfile.instructions}
                </div>
              </div>

              <div className="border-b border-line pb-5">
                <div className="text-[9px] uppercase text-fg-dim mb-2 tracking-wider font-mono">
                  {t('agents.runtimeRoleTitle')}
                </div>
                <p className="text-[11px] text-fg-mid leading-relaxed">
                  {t('agents.runtimeRoleDesc')}
                </p>
              </div>

              <div className="text-[9px] text-fg-dim font-mono flex items-center gap-6">
                <span>{t('agents.created')} {new Date(selectedProfile.createdAt).toLocaleString()}</span>
                <span>{t('agents.updated')} {new Date(selectedProfile.updatedAt).toLocaleString()}</span>
                <span>{t('agents.revision')} {selectedProfile.revision}</span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Create / Edit Modal Dialog styled like Missions */}
      {modalMode && (
        <div className="absolute inset-0 bg-bg/85 flex items-center justify-center z-50 p-4">
          <form
            onSubmit={saveAgent}
            className="w-full max-w-[580px] bg-panel border border-line flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="h-[38px] border-b border-line flex items-center px-4 justify-between bg-panel">
              <span className="text-[10px] uppercase text-fg-dim font-mono tracking-wider">
                {modalMode === 'create' ? t('agents.modalNewTitle') : t('agents.modalEditTitle')}
              </span>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="text-fg-dim hover:text-fg text-[14px] cursor-pointer"
              >
                x
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4 max-h-[72vh] overflow-y-auto">
              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                {t('agents.name')}
                <input
                  autoFocus
                  required
                  maxLength={80}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={t('agents.namePlaceholder')}
                  className="h-[34px] bg-bg border border-line px-3 text-[11px] text-fg normal-case outline-none focus:border-accent rounded-[2px] placeholder:text-fg-dim/40 placeholder:italic"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                {t('agents.description')}
                <input
                  maxLength={300}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder={t('agents.descriptionPlaceholder')}
                  className="h-[34px] bg-bg border border-line px-3 text-[11px] text-fg normal-case outline-none focus:border-accent rounded-[2px] placeholder:text-fg-dim/40 placeholder:italic"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-[9px] uppercase text-fg-dim">
                {t('agents.instructions')}
                <textarea
                  required
                  rows={9}
                  maxLength={16000}
                  value={formInstructions}
                  onChange={(e) => setFormInstructions(e.target.value)}
                  placeholder={t('agents.instructionsPlaceholder')}
                  className="bg-bg border border-line p-3 text-[11px] font-mono text-fg normal-case resize-y outline-none focus:border-accent rounded-[2px] leading-relaxed placeholder:text-fg-dim/40 placeholder:italic"
                />
              </label>

              <p className="text-[10px] text-fg-dim leading-relaxed font-mono">
                {t('agents.roleGuidelinesHelp')}
              </p>
            </div>

            <div className="h-[50px] border-t border-line flex items-center justify-end px-4 gap-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="border border-line px-4 py-2 text-[9px] text-fg uppercase hover:border-line-2 cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={busy || !formName.trim() || !formInstructions.trim()}
                className="bg-accent text-panel px-4 py-2 text-[9px] uppercase font-medium hover:bg-accent/95 disabled:opacity-50 cursor-pointer border-none"
              >
                {modalMode === 'create' ? t('agents.createButton') : t('agents.saveButton')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Right-click Context Menu */}
      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setContextMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            className="fixed z-50 min-w-[150px] border border-line bg-panel p-1 shadow-lg"
            style={{ top: contextMenu.y, left: contextMenu.x }}
          >
            <button
              type="button"
              onClick={() => {
                const prof = profiles.find((p) => p.id === contextMenu.profileId);
                if (prof) openEdit(prof);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 text-[9px] uppercase text-fg hover:bg-accent/10 hover:text-accent cursor-pointer"
            >
              {t('agents.editAgent')}
            </button>
            <button
              type="button"
              onClick={() => {
                const prof = profiles.find((p) => p.id === contextMenu.profileId);
                if (prof) void handleDelete(prof.id, prof.revision);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 text-[9px] uppercase text-danger hover:bg-danger/10 cursor-pointer"
            >
              {t('agents.deleteAgent')}
            </button>
          </div>
        </>
      )}

      {/* Footer bar */}
      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[9px] uppercase">
        <span className="text-fg-dim">{project?.nm || 'Global'}</span>
        {project && (
          <>
            <div className="w-[1px] h-[14px] bg-line mx-4 shrink-0" />
            <span
              onClick={() => onNavigate('usage')}
              className="text-fg-dim cursor-pointer hover:text-fg transition-colors select-none"
              title="Total project tokens (click to view Usage)"
            >
              {t('common.tokens')} <b className="text-accent font-mono ml-1 font-normal">{formatTokenCount(totalTokens)}</b>
            </span>
          </>
        )}
        <div className="flex-1" />
        <span className="text-fg-dim font-mono">
          {profiles.length} {profiles.length === 1 ? t('agents.profileSingle') : t('agents.profilePlural')} {t('agents.registered')}
        </span>
      </div>
    </div>
  );
};
