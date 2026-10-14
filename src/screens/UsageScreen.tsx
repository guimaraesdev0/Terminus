import React, { useState, useMemo } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { Topbar } from '../components/layout/Topbar';
import type { Project } from '../utils/projectService';
import type { ScreenState } from '../App';
import { 
  ProjectTokenUsage, 
  formatTokenCount 
} from '../domain/usage';

interface UsageScreenProps {
  project: Project;
  onNavigate: (screen: ScreenState, project?: Project) => void;
  usage: ProjectTokenUsage | null;
  onUsageChange: (usage: ProjectTokenUsage) => void;
  totalPanelsCount?: number;
  onCloseProject?: () => void;
}

const PROVIDER_DISPLAY_NAMES: Record<string, { label: string; badge: string; color: string }> = {
  claude: { label: 'Anthropic Claude', badge: 'CLAUDE', color: 'text-[#d97706] border-[#d97706]/30 bg-[#d97706]/10' },
  codex: { label: 'OpenAI / Codex', badge: 'CODEX', color: 'text-[#10b981] border-[#10b981]/30 bg-[#10b981]/10' },
  gemini: { label: 'Google Gemini', badge: 'GEMINI', color: 'text-[#3b82f6] border-[#3b82f6]/30 bg-[#3b82f6]/10' },
  opencode: { label: 'OpenCode', badge: 'OPENCODE', color: 'text-[#8b5cf6] border-[#8b5cf6]/30 bg-[#8b5cf6]/10' },
  kimi: { label: 'Moonshot Kimi', badge: 'KIMI', color: 'text-[#ec4899] border-[#ec4899]/30 bg-[#ec4899]/10' },
  cursor: { label: 'Cursor Agent', badge: 'CURSOR', color: 'text-[#06b6d4] border-[#06b6d4]/30 bg-[#06b6d4]/10' },
  grok: { label: 'xAI Grok', badge: 'GROK', color: 'text-[#f59e0b] border-[#f59e0b]/30 bg-[#f59e0b]/10' },
  antigravity: { label: 'Antigravity AI', badge: 'AGY', color: 'text-[#a78bfa] border-[#a78bfa]/30 bg-[#a78bfa]/10' }
};

export const UsageScreen: React.FC<UsageScreenProps> = ({
  project,
  onNavigate,
  usage,
  onUsageChange,
  totalPanelsCount = 0,
  onCloseProject
}) => {
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [selectedProviderFilter, setSelectedProviderFilter] = useState<string>('all');

  const nodesList = useMemo(() => {
    if (!usage?.nodes) return [];
    return Object.values(usage.nodes).sort((a, b) => b.totalTokens - a.totalTokens);
  }, [usage?.nodes]);

  const filteredNodes = useMemo(() => {
    if (selectedProviderFilter === 'all') return nodesList;
    return nodesList.filter((n) => n.provider.toLowerCase() === selectedProviderFilter.toLowerCase());
  }, [nodesList, selectedProviderFilter]);

  const providersList = useMemo(() => {
    if (!usage?.byProvider) return [];
    return Object.values(usage.byProvider).sort((a, b) => b.totalTokens - a.totalTokens);
  }, [usage?.byProvider]);

  const handleReset = async () => {
    try {
      setIsResetting(true);
      const res = await (window as any).ipcRenderer?.invoke('reset-project-token-usage', project.pt);
      if (res) {
        onUsageChange(res);
      }
      setResetModalOpen(false);
    } catch (err) {
      console.error('Failed to reset project token usage:', err);
    } finally {
      setIsResetting(false);
    }
  };

  const totalTokens = usage?.totalTokens ?? 0;
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  const cachedTokens = usage?.cachedTokens ?? 0;
  const cachedReadTokens = usage?.cachedReadTokens ?? 0;
  const cachedWriteTokens = usage?.cachedWriteTokens ?? 0;
  const reasoningTokens = usage?.reasoningTokens ?? 0;

  return (
    <div className="flex flex-col h-full overflow-hidden relative bg-[var(--theme-bg)] text-fg select-none">
      <Titlebar />
      <Topbar
        activeTab="usage"
        onTabChange={(tab) => {
          if (tab === 'runtime') onNavigate('runtime');
          else if (tab === 'missions') onNavigate('missions');
          else if (tab === 'agents') onNavigate('agents');
          else if (tab === 'projects') onNavigate('projects');
          else if (tab === 'settings') onNavigate('settings');
          else if (tab === 'startup') onNavigate('startup');
        }}
        mode="workspace"
        totalPanelsCount={totalPanelsCount}
        activeProject={project}
        onCloseProject={onCloseProject}
      />

      {/* Sub-header info bar */}
      <div className="h-[42px] shrink-0 border-b border-line flex items-center px-6 text-[10px] tracking-[0.1em] uppercase bg-panel/40 overflow-x-auto no-scrollbar">
        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Project</span>
          <span className="text-accent font-medium tracking-[0.05em]">{project.nm}</span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Usage Analytics</span>
          <span className="text-fg tracking-[0.05em]">{nodesList.length} tracked nodes</span>
        </div>
        <div className="w-[1px] h-[24px] bg-line mx-6 shrink-0" />

        <div className="flex flex-col gap-0.5 min-w-fit">
          <span className="text-fg-dim">Audit Mode</span>
          <span className="text-ok tracking-[0.05em] flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-ok shadow-[0_0_8px_rgba(34,197,94,0.4)]" />
            100% Normalized Multi-Provider Audit
          </span>
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setResetModalOpen(true)}
            className="h-[24px] px-3 border border-line-2 hover:border-danger/60 text-fg-dim hover:text-danger text-[9.5px] tracking-wider uppercase transition-colors cursor-pointer bg-panel/30"
            title="Reset token counts for this project"
          >
            Reset Project Usage
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6 custom-scrollbar">
        {/* KPI Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
          <div className="bg-panel border border-line p-4 rounded-[2px] flex flex-col gap-1.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-fg-dim">
              <span>Total Tokens</span>
              <span className="text-accent">◈</span>
            </div>
            <div className="text-[26px] font-mono font-medium text-fg tracking-tight">
              {formatTokenCount(totalTokens)}
            </div>
            <div className="text-[10px] text-fg-dim font-mono">
              {totalTokens.toLocaleString()} processed / billed
            </div>
          </div>

          <div className="bg-panel border border-line p-4 rounded-[2px] flex flex-col gap-1.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-fg-dim">
              <span>Input Tokens</span>
              <span className="text-fg-dim">▲</span>
            </div>
            <div className="text-[26px] font-mono font-medium text-fg tracking-tight">
              {formatTokenCount(inputTokens)}
            </div>
            <div className="text-[10px] text-fg-dim font-mono">
              {inputTokens.toLocaleString()} uncached prompt
            </div>
          </div>

          <div className="bg-panel border border-line p-4 rounded-[2px] flex flex-col gap-1.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-fg-dim">
              <span>Output Tokens</span>
              <span className="text-fg-dim">▼</span>
            </div>
            <div className="text-[26px] font-mono font-medium text-fg tracking-tight">
              {formatTokenCount(outputTokens)}
            </div>
            <div className="text-[10px] text-fg-dim font-mono">
              {outputTokens.toLocaleString()} generated by models
            </div>
          </div>

          <div className="bg-panel border border-line p-4 rounded-[2px] flex flex-col gap-1.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-fg-dim">
              <span>Cached Tokens</span>
              <span className="text-accent">⚡</span>
            </div>
            <div className="text-[26px] font-mono font-medium text-accent tracking-tight">
              {formatTokenCount(cachedTokens)}
            </div>
            <div className="text-[10px] text-fg-dim font-mono">
              {cachedReadTokens.toLocaleString()} read · {cachedWriteTokens.toLocaleString()} write
            </div>
          </div>

          <div className="bg-panel border border-line p-4 rounded-[2px] flex flex-col gap-1.5 shadow-sm">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-fg-dim">
              <span>Reasoning</span>
              <span className="text-[#a78bfa]">✦</span>
            </div>
            <div className="text-[26px] font-mono font-medium text-[#a78bfa] tracking-tight">
              {formatTokenCount(reasoningTokens)}
            </div>
            <div className="text-[10px] text-fg-dim font-mono">
              {reasoningTokens.toLocaleString()} thinking tokens
            </div>
          </div>
        </div>

        {/* AI Providers Breakdown */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="text-[11px] uppercase tracking-[0.16em] text-fg-dim font-medium">
              Provider Breakdown
            </div>
            {providersList.length > 0 && (
              <div className="flex gap-1.5 text-[9.5px]">
                <button
                  onClick={() => setSelectedProviderFilter('all')}
                  className={`px-2 py-0.5 border cursor-pointer uppercase transition-colors ${
                    selectedProviderFilter === 'all'
                      ? 'border-accent text-accent bg-accent/10'
                      : 'border-line text-fg-dim hover:text-fg'
                  }`}
                >
                  All ({nodesList.length})
                </button>
                {providersList.map((p) => (
                  <button
                    key={p.provider}
                    onClick={() => setSelectedProviderFilter(p.provider)}
                    className={`px-2 py-0.5 border cursor-pointer uppercase transition-colors ${
                      selectedProviderFilter === p.provider
                        ? 'border-accent text-accent bg-accent/10'
                        : 'border-line text-fg-dim hover:text-fg'
                    }`}
                  >
                    {p.provider} ({p.nodeCount})
                  </button>
                ))}
              </div>
            )}
          </div>

          {providersList.length === 0 ? (
            <div className="bg-panel/40 border border-line p-6 rounded-[2px] text-center text-fg-dim text-[11px]">
              No active provider activity recorded yet. Run an agent node to see provider aggregation.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {providersList.map((providerSummary) => {
                const info = PROVIDER_DISPLAY_NAMES[providerSummary.provider.toLowerCase()] || {
                  label: providerSummary.provider,
                  badge: providerSummary.provider.toUpperCase(),
                  color: 'text-fg-mid border-line bg-panel'
                };
                const inRatio = providerSummary.totalTokens > 0 
                  ? Math.round((providerSummary.inputTokens / providerSummary.totalTokens) * 100) 
                  : 50;
                const sharePercent = totalTokens > 0
                  ? Math.round((providerSummary.totalTokens / totalTokens) * 100)
                  : 0;

                return (
                  <div
                    key={providerSummary.provider}
                    onClick={() => setSelectedProviderFilter(
                      selectedProviderFilter === providerSummary.provider ? 'all' : providerSummary.provider
                    )}
                    className={`bg-panel border p-4 rounded-[2px] flex flex-col gap-3 transition-colors cursor-pointer ${
                      selectedProviderFilter === providerSummary.provider
                        ? 'border-accent shadow-[0_0_12px_rgba(167,139,250,0.12)]'
                        : 'border-line hover:border-line-2'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className={`text-[9px] px-1.5 py-0.5 border font-mono tracking-wider font-semibold rounded-[2px] ${info.color}`}>
                          {info.badge}
                        </span>
                        <span className="text-[12px] font-medium text-fg tracking-wide">
                          {info.label}
                        </span>
                      </div>
                      <span className="text-[10px] text-fg-dim font-mono">
                        {providerSummary.nodeCount} {providerSummary.nodeCount === 1 ? 'node' : 'nodes'}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between pt-1">
                      <div>
                        <div className="text-[20px] font-mono font-medium text-fg">
                          {formatTokenCount(providerSummary.totalTokens)}
                        </div>
                        <div className="text-[9.5px] text-fg-dim font-mono">
                          {providerSummary.totalTokens.toLocaleString()} tokens
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[14px] font-mono font-medium text-accent">
                          {sharePercent}%
                        </div>
                        <div className="text-[9.5px] text-fg-dim">
                          of project total
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar of Input vs Output */}
                    <div className="flex flex-col gap-1 pt-1">
                      <div className="w-full h-1.5 bg-bg rounded-full overflow-hidden flex">
                        <div
                          style={{ width: `${inRatio}%` }}
                          className="bg-accent/70 h-full"
                          title={`Input: ${inRatio}%`}
                        />
                        <div
                          style={{ width: `${100 - inRatio}%` }}
                          className="bg-fg-mid/60 h-full"
                          title={`Output: ${100 - inRatio}%`}
                        />
                      </div>
                      <div className="flex justify-between text-[9px] font-mono text-fg-dim">
                        <span>IN: {formatTokenCount(providerSummary.inputTokens)} ({inRatio}%)</span>
                        <span>OUT: {formatTokenCount(providerSummary.outputTokens)} ({100 - inRatio}%)</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Individual Node Breakdown Table */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="text-[11px] uppercase tracking-[0.16em] text-fg-dim font-medium">
              Node Session Audit ({filteredNodes.length})
            </div>
            {selectedProviderFilter !== 'all' && (
              <button
                onClick={() => setSelectedProviderFilter('all')}
                className="text-[9.5px] text-accent hover:underline cursor-pointer uppercase"
              >
                Clear filter ({selectedProviderFilter})
              </button>
            )}
          </div>

          <div className="border border-line bg-panel rounded-[2px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-line bg-panel/70 text-[9.5px] uppercase tracking-[0.14em] text-fg-dim font-medium">
                    <th className="py-2.5 px-4">Node</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Provider</th>
                    <th className="py-2.5 px-3">Model</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right" title="Current turn context size shown in CLI terminal / TUI">Context</th>
                    <th className="py-2.5 px-3 text-right">Input</th>
                    <th className="py-2.5 px-3 text-right">Output</th>
                    <th className="py-2.5 px-3 text-right">Cached</th>
                    <th className="py-2.5 px-4 text-right">Total Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {filteredNodes.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 px-4 text-center text-fg-dim text-[11px]">
                        No node sessions recorded yet. Launch agents from the Canvas to track tokens in real time.
                      </td>
                    </tr>
                  ) : (
                    filteredNodes.map((node) => {
                      const statusColor = 
                        node.status === 'running' 
                          ? 'text-ok bg-ok/10 border-ok/30' 
                          : node.status === 'idle'
                            ? 'text-accent bg-accent/10 border-accent/30'
                            : 'text-fg-dim bg-panel border-line';

                      const roleBadge = 
                        node.role === 'orchestrator' 
                          ? 'border-accent/40 text-accent bg-accent/10' 
                          : 'border-line text-fg-mid bg-panel';

                      return (
                        <tr key={node.nodeId} className="hover:bg-panel/40 transition-colors">
                          <td className="py-3 px-4 font-mono font-medium text-fg">
                            <div className="flex flex-col">
                              <span>{node.nodeName}</span>
                              <span className="text-[9px] text-fg-dim">{node.nodeId}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span className={`text-[9px] px-1.5 py-0.5 border font-mono uppercase tracking-wider rounded-[2px] ${roleBadge}`}>
                              {node.role}
                            </span>
                          </td>
                          <td className="py-3 px-3 uppercase tracking-wider text-[10px] text-fg-mid">
                            {node.provider}
                          </td>
                          <td className="py-3 px-3 font-mono text-[10px] text-accent">
                            {node.model}
                          </td>
                          <td className="py-3 px-3">
                            <span className={`text-[9px] px-1.5 py-0.5 border font-mono uppercase tracking-wider rounded-[2px] ${statusColor}`}>
                              {node.status || 'running'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-accent" title="Size of the current turn prompt + context, what the CLI shows">
                            {node.lastContextTokens ? formatTokenCount(node.lastContextTokens) : '-'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-fg-mid">
                            {formatTokenCount(node.inputTokens)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-fg-mid">
                            {formatTokenCount(node.outputTokens)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-fg-mid" title={`Cache Read: ${node.cachedReadTokens || 0}, Cache Write: ${node.cachedWriteTokens || 0}`}>
                            {formatTokenCount(node.cachedTokens || 0)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-medium text-fg">
                            {formatTokenCount(node.totalTokens)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation Modal for Reset */}
      {resetModalOpen && (
        <div className="fixed inset-0 bg-bg/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="w-[420px] bg-panel border border-line shadow-2xl p-5 flex flex-col gap-4 text-fg">
            <div className="text-[12px] font-semibold tracking-wide uppercase text-danger flex items-center gap-2">
              <span>⚠ Reset Token Usage</span>
            </div>
            <p className="text-[11px] text-fg-mid leading-relaxed">
              Are you sure you want to reset the token usage metrics for project <b className="text-fg">{project.nm}</b>?
              This will clear the persisted audit counts and reset all node records to zero.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-line">
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                disabled={isResetting}
                className="px-3 py-1.5 border border-line text-fg text-[10px] uppercase tracking-wider hover:border-line-2 cursor-pointer bg-transparent"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReset}
                disabled={isResetting}
                className="px-3 py-1.5 bg-danger text-white text-[10px] uppercase tracking-wider hover:bg-danger/80 cursor-pointer disabled:opacity-50"
              >
                {isResetting ? 'Resetting...' : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer bar */}
      <div className="h-[28px] shrink-0 border-t border-line flex items-center px-[14px] bg-panel text-[10px] tracking-[0.18em] uppercase">
        <span className="text-fg-dim flex items-center select-none">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1.5 shadow-[0_0_8px_var(--theme-accent)]" />
          {project.nm}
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
        <span className="text-fg-dim ml-6">
          TRACKED NODES <b className="text-fg font-normal ml-1.5">{nodesList.length}</b>
        </span>

        <div className="w-[1px] h-[14px] bg-line mx-5 shrink-0" />

        <span className="text-fg-dim select-none">
          TOKENS <b className="text-accent font-mono ml-1.5 font-normal">{formatTokenCount(totalTokens)}</b>
        </span>

        <div className="flex-1" />
        <span className="text-fg-dim font-mono">
          INPUT {formatTokenCount(inputTokens)} · OUTPUT {formatTokenCount(outputTokens)}
        </span>
      </div>
    </div>
  );
};
