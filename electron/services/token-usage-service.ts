import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';
import { resolveProjectStorageDir } from './project-storage';
import type { AgentProvider } from '../../src/domain/runtime';

export interface NodeUsageRecord {
  nodeId: string;
  nodeName: string;
  role: 'shell' | 'worker' | 'orchestrator';
  provider: AgentProvider | string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  reasoningTokens?: number;
  lastContextTokens?: number;
  totalTokens: number;
  status: 'running' | 'idle' | 'stopped';
  lastUpdated: number;
}

export interface ProviderUsageSummary {
  provider: string;
  model?: string;
  nodeCount: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens: number;
}

export interface ProjectUsageRecord {
  projectPath: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  reasoningTokens?: number;
  nodes: Record<string, NodeUsageRecord>;
  byProvider: Record<string, ProviderUsageSummary>;
  lastUpdated: number;
}

export interface ActiveNodeRegistration {
  nodeId: string;
  nodeName?: string;
  role: 'shell' | 'worker' | 'orchestrator';
  provider: AgentProvider | string;
  projectPath: string;
  command?: string;
  sessionId?: string | null;
  status: 'running' | 'idle' | 'stopped';
}

export interface HarvestedTokenStats {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  reasoningTokens?: number;
  lastContextTokens?: number;
  model?: string;
}

const normalizePath = (value: string) => {
  const resolved = path.resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
};

export class TokenUsageService {
  private activeNodes = new Map<string, ActiveNodeRegistration>();
  private projectCache = new Map<string, ProjectUsageRecord>();
  private pollInterval: NodeJS.Timeout | null = null;
  private onUpdateCallback: ((usage: ProjectUsageRecord) => void) | null = null;

  // Cache for async CLI harvests (e.g. opencode export)
  private asyncHarvestCache = new Map<string, { stats: HarvestedTokenStats; timestamp: number }>();
  private inFlightHarvests = new Set<string>();
  private fileMtimeCache = new Map<string, { mtimeMs: number; size: number; stats: HarvestedTokenStats }>();

  constructor() {
    this.startPolling();
  }

  public setOnUpdateCallback(callback: (usage: ProjectUsageRecord) => void) {
    this.onUpdateCallback = callback;
  }

  public registerNode(registration: ActiveNodeRegistration) {
    const existing = this.activeNodes.get(registration.nodeId);
    if (existing) {
      if (registration.sessionId) {
        existing.sessionId = registration.sessionId;
      }
      existing.status = registration.status;
      if (registration.nodeName) existing.nodeName = registration.nodeName;
      if (registration.projectPath) existing.projectPath = registration.projectPath;
      if (registration.role) existing.role = registration.role;
      if (registration.provider) existing.provider = registration.provider;
      if (registration.command) existing.command = registration.command;
      void this.scanNode(existing);
    } else {
      this.activeNodes.set(registration.nodeId, registration);
      void this.scanNode(registration);
    }
  }

  public registerPanelsFromSession(projectPath: string, session: any) {
    if (!session?.panels || !Array.isArray(session.panels)) return;
    for (const panel of session.panels) {
      if (panel.type === 'shell' && panel.metadata?.agent_provider) {
        this.registerNode({
          nodeId: panel.id,
          nodeName: panel.name || panel.id,
          role: panel.metadata.runtime_role || 'worker',
          provider: panel.metadata.agent_provider,
          projectPath,
          command: panel.metadata.agent_command || panel.metadata.initial_command,
          sessionId: panel.metadata.agent_session_id || undefined,
          status: panel.status === 'run' ? 'running' : 'idle'
        });
      }
    }
  }

  public updateNodeSession(nodeId: string, sessionId: string) {
    const existing = this.activeNodes.get(nodeId);
    if (existing) {
      existing.sessionId = sessionId;
      void this.scanNode(existing);
    }
  }

  public updateNodeStatus(nodeId: string, status: 'running' | 'idle' | 'stopped') {
    const existing = this.activeNodes.get(nodeId);
    if (existing) {
      existing.status = status;
      const projectUsage = this.getProjectUsage(existing.projectPath);
      if (projectUsage.nodes[nodeId]) {
        projectUsage.nodes[nodeId].status = status;
        this.saveProjectUsageToFile(existing.projectPath, projectUsage);
        if (this.onUpdateCallback) {
          this.onUpdateCallback(projectUsage);
        }
      }
    }
  }

  public unregisterNode(nodeId: string) {
    this.activeNodes.delete(nodeId);
  }

  public getProjectUsage(projectPath: string): ProjectUsageRecord {
    const normalized = normalizePath(projectPath);
    let usage = this.projectCache.get(normalized);
    if (!usage) {
      usage = this.loadProjectUsageFromFile(projectPath);
      this.projectCache.set(normalized, usage);
    }
    return usage;
  }

  public resetProjectUsage(projectPath: string): ProjectUsageRecord {
    const normalized = normalizePath(projectPath);
    const empty: ProjectUsageRecord = {
      projectPath,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      reasoningTokens: 0,
      nodes: {},
      byProvider: {},
      lastUpdated: Date.now()
    };

    this.projectCache.set(normalized, empty);
    this.saveProjectUsageToFile(projectPath, empty);
    if (this.onUpdateCallback) {
      this.onUpdateCallback(empty);
    }
    return empty;
  }

  private startPolling() {
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.pollInterval = setInterval(() => {
      this.pollActiveNodes();
    }, 3000);
  }

  public destroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  private pollActiveNodes() {
    if (this.activeNodes.size === 0) return;
    for (const node of this.activeNodes.values()) {
      void this.scanNode(node);
    }
  }

  private async scanNode(node: ActiveNodeRegistration) {
    if (!node.projectPath) return;

    try {
      const stats = await this.harvestNodeTokens(node);
      if (!stats) return;

      const projectUsage = this.getProjectUsage(node.projectPath);
      const prevNode = projectUsage.nodes[node.nodeId];

      const inputTokens = Math.max(0, stats.inputTokens);
      const outputTokens = Math.max(0, stats.outputTokens);
      const cachedReadTokens = Math.max(0, stats.cachedReadTokens || 0);
      const cachedWriteTokens = Math.max(0, stats.cachedWriteTokens || 0);
      const cachedTokens = cachedReadTokens + cachedWriteTokens;
      const reasoningTokens = Math.max(0, stats.reasoningTokens || 0);
      const lastContextTokens = Math.max(0, stats.lastContextTokens || 0);

      // Real tokens consumed (input + output + reasoning)
      const totalTokens = inputTokens + outputTokens + reasoningTokens;
      const model = stats.model || (prevNode?.model && prevNode.model !== 'gemini-2.5-pro' ? prevNode.model : undefined) || this.defaultModelForProvider(node.provider);

      const hasChanged = !prevNode ||
        prevNode.totalTokens !== totalTokens ||
        prevNode.inputTokens !== inputTokens ||
        prevNode.outputTokens !== outputTokens ||
        prevNode.cachedTokens !== cachedTokens ||
        prevNode.reasoningTokens !== reasoningTokens ||
        prevNode.lastContextTokens !== lastContextTokens ||
        prevNode.status !== node.status ||
        prevNode.model !== model;

      if (!hasChanged) return;

      projectUsage.nodes[node.nodeId] = {
        nodeId: node.nodeId,
        nodeName: node.nodeName || `Node ${node.nodeId.slice(0, 6)}`,
        role: node.role || 'worker',
        provider: node.provider,
        model,
        inputTokens,
        outputTokens,
        cachedTokens,
        cachedReadTokens,
        cachedWriteTokens,
        reasoningTokens,
        lastContextTokens,
        totalTokens,
        status: node.status,
        lastUpdated: Date.now()
      };

      this.recalculateProjectSummary(projectUsage);
      this.saveProjectUsageToFile(node.projectPath, projectUsage);

      if (this.onUpdateCallback) {
        this.onUpdateCallback(projectUsage);
      }
    } catch {
      // Non-blocking scan warning
    }
  }

  private recalculateProjectSummary(usage: ProjectUsageRecord) {
    let sumIn = 0;
    let sumOut = 0;
    let sumCachedRead = 0;
    let sumCachedWrite = 0;
    let sumReasoning = 0;
    const byProvider: Record<string, ProviderUsageSummary> = {};

    for (const node of Object.values(usage.nodes)) {
      sumIn += node.inputTokens;
      sumOut += node.outputTokens;
      const cr = node.cachedReadTokens || 0;
      const cw = node.cachedWriteTokens || 0;
      sumCachedRead += cr;
      sumCachedWrite += cw;
      sumReasoning += (node.reasoningTokens || 0);

      const pKey = node.provider.toLowerCase();
      if (!byProvider[pKey]) {
        byProvider[pKey] = {
          provider: node.provider,
          model: node.model,
          nodeCount: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          cachedReadTokens: 0,
          cachedWriteTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0
        };
      }

      byProvider[pKey].nodeCount += 1;
      byProvider[pKey].inputTokens += node.inputTokens;
      byProvider[pKey].outputTokens += node.outputTokens;
      byProvider[pKey].cachedReadTokens = (byProvider[pKey].cachedReadTokens || 0) + cr;
      byProvider[pKey].cachedWriteTokens = (byProvider[pKey].cachedWriteTokens || 0) + cw;
      byProvider[pKey].cachedTokens = (byProvider[pKey].cachedTokens || 0) + (cr + cw);
      byProvider[pKey].reasoningTokens = (byProvider[pKey].reasoningTokens || 0) + (node.reasoningTokens || 0);
      byProvider[pKey].totalTokens += node.totalTokens;
      if (node.model && !byProvider[pKey].model) {
        byProvider[pKey].model = node.model;
      }
    }

    usage.inputTokens = sumIn;
    usage.outputTokens = sumOut;
    usage.cachedReadTokens = sumCachedRead;
    usage.cachedWriteTokens = sumCachedWrite;
    usage.cachedTokens = sumCachedRead + sumCachedWrite;
    usage.reasoningTokens = sumReasoning;
    usage.totalTokens = sumIn + sumOut + sumReasoning;
    usage.byProvider = byProvider;
    usage.lastUpdated = Date.now();
  }

  private async harvestNodeTokens(node: ActiveNodeRegistration): Promise<HarvestedTokenStats | null> {
    const provider = node.provider.toLowerCase();

    switch (provider) {
      case 'claude':
        return this.harvestClaude(node);
      case 'opencode':
        return this.harvestOpenCode(node);
      case 'codex':
        return this.harvestCodex(node);
      case 'gemini':
        return this.harvestGemini(node);
      case 'grok':
        return this.harvestGrok(node);
      case 'kimi':
        return this.harvestKimi(node);
      case 'cursor':
        return this.harvestCursor(node);
      case 'copilot':
        return this.harvestCopilot(node);
      case 'antigravity':
        return this.harvestAntigravity(node);
      case 'custom':
        return this.harvestCustom(node);
      default:
        return null;
    }
  }

  // 1. Claude Code Parser (Accurate Deduplication by message.id)
  private harvestClaude(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const projectDirSlug = path.resolve(node.projectPath).replace(/[^A-Za-z0-9]/g, '-');
    const projectProjectsDir = path.join(configDir, 'projects', projectDirSlug);

    let sessionFile: string | null = null;
    if (node.sessionId) {
      const target = path.join(projectProjectsDir, `${node.sessionId}.jsonl`);
      if (fs.existsSync(target)) sessionFile = target;
    }

    if (!sessionFile && fs.existsSync(projectProjectsDir)) {
      try {
        const files = fs.readdirSync(projectProjectsDir)
          .filter(f => f.endsWith('.jsonl'))
          .map(f => path.join(projectProjectsDir, f));
        if (files.length > 0) {
          files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
          sessionFile = files[0];
        }
      } catch {
        // ignore
      }
    }

    if (!sessionFile || !fs.existsSync(sessionFile)) return null;

    try {
      const stat = fs.statSync(sessionFile);
      const cached = this.fileMtimeCache.get(sessionFile);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.stats;
      }

      const content = fs.readFileSync(sessionFile, 'utf-8');
      const lines = content.split(/\r?\n/);

      // Deduplicate by entry.message.id or entry.uuid so streaming blocks are not counted repeatedly
      const messageMap = new Map<string, {
        usage: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
          output_tokens_details?: { thinking_tokens?: number };
        };
        model?: string;
        isSidechain?: boolean;
      }>();

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line);
          const usage = entry.message?.usage;
          if (usage) {
            const id = entry.message?.id || entry.uuid || `${entry.type}-${messageMap.size}`;
            messageMap.set(id, {
              usage,
              model: entry.message?.model,
              isSidechain: Boolean(entry.isSidechain)
            });
          }
        } catch {
          // ignore malformed lines
        }
      }

      let totalInput = 0;
      let totalOutput = 0;
      let totalCacheRead = 0;
      let totalCacheWrite = 0;
      let totalReasoning = 0;
      let model = 'claude-opus-5';
      let lastContextTokens = 0;

      for (const item of messageMap.values()) {
        if (item.model === '<synthetic>') continue;
        const u = item.usage;
        totalInput += (u.input_tokens || 0);
        totalOutput += (u.output_tokens || 0);
        totalCacheRead += (u.cache_read_input_tokens || 0);
        totalCacheWrite += (u.cache_creation_input_tokens || 0);
        totalReasoning += (u.output_tokens_details?.thinking_tokens || 0);
        if (item.model) model = item.model;

        // Context size of the last non-sidechain turn
        if (!item.isSidechain) {
          lastContextTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        }
      }

      const stats: HarvestedTokenStats = {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedReadTokens: totalCacheRead,
        cachedWriteTokens: totalCacheWrite,
        reasoningTokens: totalReasoning,
        lastContextTokens,
        model
      };

      this.fileMtimeCache.set(sessionFile, { mtimeMs: stat.mtimeMs, size: stat.size, stats });
      return stats;
    } catch {
      return null;
    }
  }

  // 2. OpenCode Parser (Runs opencode export with non-blocking cache)
  private async harvestOpenCode(node: ActiveNodeRegistration): Promise<HarvestedTokenStats | null> {
    let sessionId = node.sessionId;

    // Auto-discover session if not yet populated
    if (!sessionId && node.projectPath) {
      const claimed = new Set<string>();
      for (const [otherId, otherNode] of this.activeNodes) {
        if (otherId !== node.nodeId && otherNode.sessionId) {
          claimed.add(otherNode.sessionId);
        }
      }
      sessionId = await this.discoverOpenCodeSessionId(node.projectPath, claimed);
      if (sessionId) {
        node.sessionId = sessionId;
      }
    }

    if (!sessionId) return null;

    const cacheKey = `opencode:${sessionId}`;
    const cached = this.asyncHarvestCache.get(cacheKey);
    const now = Date.now();

    // Return cached stats if fresh (within 2.0 seconds)
    if (cached && (now - cached.timestamp < 2000 || this.inFlightHarvests.has(cacheKey))) {
      return cached.stats;
    }

    if (this.inFlightHarvests.has(cacheKey)) {
      return cached ? cached.stats : null;
    }

    this.inFlightHarvests.add(cacheKey);

    try {
      if (!/^[A-Za-z0-9._-]+$/.test(sessionId)) {
        return cached ? cached.stats : null;
      }
      const stats = await new Promise<HarvestedTokenStats | null>((resolve) => {
        // Use exec for cross-platform/Windows shell resolution of npm wrappers
        exec(`opencode export "${sessionId}"`, {
          cwd: node.projectPath,
          timeout: 12000,
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024
        }, (err, stdout) => {
          if (err || !stdout) return resolve(null);
          try {
            const jsonStart = stdout.indexOf('{');
            if (jsonStart < 0) return resolve(null);
            const data = JSON.parse(stdout.slice(jsonStart));

            const info = data.info || {};
            const infoTokens = info.tokens || {};
            let model = info.model?.id || info.model?.providerID || 'muse-spark-1.3-contributor-free';

            let totalIn = infoTokens.input || 0;
            let totalOut = infoTokens.output || 0;
            let totalReasoning = infoTokens.reasoning || 0;
            let totalCacheRead = infoTokens.cache?.read || 0;
            let totalCacheWrite = infoTokens.cache?.write || 0;
            let lastContext = 0;

            const messages = Array.isArray(data.messages) ? data.messages : [];
            const hasInfoTokens = Boolean(info.tokens);

            for (const msg of messages) {
              const mInfo = msg.info || {};
              if (mInfo.role !== 'assistant') continue;
              if (mInfo.modelID) model = mInfo.modelID;
              const tk = mInfo.tokens || {};

              if (!hasInfoTokens) {
                totalIn += (tk.input || 0);
                totalOut += (tk.output || 0);
                totalReasoning += (tk.reasoning || 0);
                totalCacheRead += (tk.cache?.read || 0);
                totalCacheWrite += (tk.cache?.write || 0);
              }

              const turnContext = tk.total || (
                (tk.input || 0) + (tk.output || 0) + (tk.reasoning || 0) + (tk.cache?.read || 0) + (tk.cache?.write || 0)
              );
              if (turnContext > 0) {
                lastContext = turnContext;
              }
            }

            resolve({
              inputTokens: totalIn,
              outputTokens: totalOut,
              cachedReadTokens: totalCacheRead,
              cachedWriteTokens: totalCacheWrite,
              reasoningTokens: totalReasoning,
              lastContextTokens: lastContext,
              model
            });
          } catch {
            resolve(null);
          }
        });
      });

      if (stats) {
        this.asyncHarvestCache.set(cacheKey, { stats, timestamp: Date.now() });
        return stats;
      } else if (node.projectPath) {
        // If export failed or returned null, session ID might have changed; re-discover
        const claimed = new Set<string>();
        for (const [otherId, otherNode] of this.activeNodes) {
          if (otherId !== node.nodeId && otherNode.sessionId) {
            claimed.add(otherNode.sessionId);
          }
        }
        const fresh = await this.discoverOpenCodeSessionId(node.projectPath, claimed);
        if (fresh && fresh !== node.sessionId) {
          node.sessionId = fresh;
        }
      }
    } finally {
      this.inFlightHarvests.delete(cacheKey);
    }

    return cached ? cached.stats : null;
  }

  private discoverOpenCodeSessionId(projectPath: string, claimed: Set<string> = new Set()): Promise<string | null> {
    return new Promise((resolve) => {
      exec('opencode session list --format json -n 10', {
        cwd: projectPath,
        timeout: 10000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      }, (err, stdout) => {
        if (err || !stdout) return resolve(null);
        try {
          const start = stdout.indexOf('[');
          if (start < 0) return resolve(null);
          const sessions = JSON.parse(stdout.slice(start));
          const target = normalizePath(projectPath);
          const match = sessions
            .filter((s: any) => typeof s.id === 'string' && typeof s.directory === 'string' && normalizePath(s.directory) === target && !claimed.has(s.id))
            .sort((a: any, b: any) => (b.updated || b.created || 0) - (a.updated || a.created || 0))[0];
          resolve(match ? match.id : null);
        } catch {
          resolve(null);
        }
      });
    });
  }

  // 3. OpenAI Codex CLI Parser (Cumulative token_count in rollout-*.jsonl)
  private harvestCodex(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const sessionsRoot = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
    if (!fs.existsSync(sessionsRoot)) return null;

    try {
      const candidateFiles = this.findCodexSessionFiles(sessionsRoot, node);
      for (const file of candidateFiles) {
        const stats = this.parseCodexRolloutFile(file, node);
        if (stats) return stats;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private findCodexSessionFiles(sessionsRoot: string, node: ActiveNodeRegistration): string[] {
    const files: string[] = [];
    const dates = [0, 1, 2].map(daysAgo => {
      const d = new Date(Date.now() - daysAgo * 86400000);
      return path.join(
        sessionsRoot,
        String(d.getFullYear()),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
      );
    });

    for (const dir of dates) {
      if (!fs.existsSync(dir)) continue;
      try {
        const entries = fs.readdirSync(dir);
        for (const entry of entries) {
          if (!entry.startsWith('rollout-') || !entry.endsWith('.jsonl')) continue;
          if (node.sessionId && entry.includes(node.sessionId)) {
            return [path.join(dir, entry)];
          }
          files.push(path.join(dir, entry));
        }
      } catch {
        // ignore
      }
    }

    return files.sort((a, b) => {
      try {
        return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
      } catch {
        return 0;
      }
    });
  }

  private parseCodexRolloutFile(file: string, node: ActiveNodeRegistration): HarvestedTokenStats | null {
    try {
      const stat = fs.statSync(file);
      const cached = this.fileMtimeCache.get(file);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.stats;
      }

      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split(/\r?\n/).filter(Boolean);
      if (lines.length === 0) return null;

      const firstLine = JSON.parse(lines[0]);
      if (node.sessionId && firstLine.payload?.id !== node.sessionId && firstLine.payload?.session_id !== node.sessionId) {
        return null;
      }

      if (!node.sessionId && node.projectPath) {
        const cwd = firstLine.payload?.cwd;
        if (cwd && normalizePath(cwd) !== normalizePath(node.projectPath)) {
          return null;
        }
      }

      let model = firstLine.payload?.base_instructions?.provenance?.model || 'gpt-6.1-sol';
      let totalUsage: any = null;
      let lastUsage: any = null;

      for (const line of lines) {
        try {
          const item = JSON.parse(line);
          if (item.payload?.model) {
            model = item.payload.model;
          }
          if (item.payload?.type === 'token_count' && item.payload.info?.total_token_usage) {
            totalUsage = item.payload.info.total_token_usage;
            lastUsage = item.payload.info.last_token_usage;
          }
        } catch {
          // ignore line
        }
      }

      if (!totalUsage) return null;

      const rawInput = totalUsage.input_tokens || 0;
      const cachedInput = totalUsage.cached_input_tokens || 0;
      const cacheWrite = totalUsage.cache_write_input_tokens || 0;
      const output = totalUsage.output_tokens || 0;
      const reasoning = totalUsage.reasoning_output_tokens || 0;

      // In OpenAI token accounting, input_tokens includes cached_input_tokens
      const uncachedInput = Math.max(0, rawInput - cachedInput - cacheWrite);
      const lastContextTokens = lastUsage ? (lastUsage.input_tokens || 0) + (lastUsage.output_tokens || 0) : 0;

      const stats: HarvestedTokenStats = {
        inputTokens: uncachedInput,
        outputTokens: output,
        cachedReadTokens: cachedInput,
        cachedWriteTokens: cacheWrite,
        reasoningTokens: reasoning,
        lastContextTokens,
        model
      };

      this.fileMtimeCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, stats });
      return stats;
    } catch {
      return null;
    }
  }

  // 4. Google Gemini CLI Parser (Supports both .jsonl and .json in tmp/*/chats)
  private harvestGemini(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const tmpRoot = path.join(os.homedir(), '.gemini', 'tmp');
    if (!fs.existsSync(tmpRoot)) return null;

    try {
      const projectDirs = fs.readdirSync(tmpRoot);
      for (const pDir of projectDirs) {
        const chatsDir = path.join(tmpRoot, pDir, 'chats');
        if (!fs.existsSync(chatsDir)) continue;

        const entries = fs.readdirSync(chatsDir);
        for (const entry of entries) {
          const chatFile = path.join(chatsDir, entry);

          if (entry.endsWith('.jsonl')) {
            const stats = this.parseGeminiJsonlChat(chatFile, node);
            if (stats) return stats;
          } else if (entry.endsWith('.json')) {
            const stats = this.parseGeminiJsonChat(chatFile, node);
            if (stats) return stats;
          }
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  private parseGeminiJsonlChat(filePath: string, node: ActiveNodeRegistration): HarvestedTokenStats | null {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split(/\r?\n/).filter(Boolean);
      if (lines.length === 0) return null;

      const firstLine = JSON.parse(lines[0]);
      if (node.sessionId && firstLine.sessionId !== node.sessionId) return null;

      let totalInput = 0;
      let totalOutput = 0;
      let totalCached = 0;
      let totalThoughts = 0;
      let lastContextTokens = 0;
      let model = 'gemini-2.5-pro';

      const messagesMap = new Map<string, any>();

      for (const line of lines) {
        try {
          const rec = JSON.parse(line);
          if (rec.$rewindTo) {
            const rewindId = rec.$rewindTo;
            let deleteRest = false;
            for (const id of Array.from(messagesMap.keys())) {
              if (id === rewindId) deleteRest = true;
              if (deleteRest) messagesMap.delete(id);
            }
          } else if (rec.id && rec.type === 'gemini') {
            messagesMap.set(rec.id, rec);
          }
        } catch {
          // ignore
        }
      }

      for (const msg of messagesMap.values()) {
        if (msg.model) model = msg.model;
        if (msg.tokens) {
          const rawIn = msg.tokens.input || 0;
          const cached = msg.tokens.cached || 0;
          totalInput += Math.max(0, rawIn - cached);
          totalCached += cached;
          totalOutput += (msg.tokens.output || 0);
          totalThoughts += (msg.tokens.thoughts || 0);
          lastContextTokens = msg.tokens.total || (rawIn + (msg.tokens.output || 0));
        }
      }

      return {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedReadTokens: totalCached,
        reasoningTokens: totalThoughts,
        lastContextTokens,
        model
      };
    } catch {
      return null;
    }
  }

  private parseGeminiJsonChat(filePath: string, node: ActiveNodeRegistration): HarvestedTokenStats | null {
    try {
      const chat = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (node.sessionId && chat.sessionId !== node.sessionId) return null;

      let totalInput = 0;
      let totalOutput = 0;
      let totalCached = 0;
      let totalThoughts = 0;
      let lastContextTokens = 0;
      let model = chat.model || 'gemini-2.5-pro';

      if (Array.isArray(chat.messages)) {
        for (const msg of chat.messages) {
          if (msg.tokens) {
            const rawIn = msg.tokens.input || 0;
            const cached = msg.tokens.cached || 0;
            totalInput += Math.max(0, rawIn - cached);
            totalCached += cached;
            totalOutput += (msg.tokens.output || 0);
            totalThoughts += (msg.tokens.thoughts || 0);
            lastContextTokens = msg.tokens.total || (rawIn + (msg.tokens.output || 0));
            if (msg.model) model = msg.model;
          }
        }
      }

      return {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedReadTokens: totalCached,
        reasoningTokens: totalThoughts,
        lastContextTokens,
        model
      };
    } catch {
      return null;
    }
  }

  // 5. xAI Grok Build Parser (Direct usage.json inside ~/.grok/sessions/<encoded-path>/<session>)
  private harvestGrok(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const grokDirs = [
      path.join(os.homedir(), '.grok', 'sessions'),
      path.join(os.homedir(), '.xai', 'sessions')
    ];

    for (const root of grokDirs) {
      if (!fs.existsSync(root)) continue;
      try {
        const projectDirs = fs.readdirSync(root);
        for (const pDir of projectDirs) {
          const sessionPath = path.join(root, pDir);
          if (!fs.statSync(sessionPath).isDirectory()) continue;

          // If node has sessionId, check directly
          if (node.sessionId) {
            const usageFile = path.join(sessionPath, node.sessionId, 'usage.json');
            if (fs.existsSync(usageFile)) {
              return this.parseGrokUsageDir(path.join(sessionPath, node.sessionId));
            }
          }

          // Otherwise check all sessions in the matching project directory
          try {
            const sessions = fs.readdirSync(sessionPath);
            for (const sId of sessions) {
              const uFile = path.join(sessionPath, sId, 'usage.json');
              if (fs.existsSync(uFile)) {
                return this.parseGrokUsageDir(path.join(sessionPath, sId));
              }
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    return null;
  }

  private parseGrokUsageDir(sessionDir: string): HarvestedTokenStats | null {
    try {
      const usageFile = path.join(sessionDir, 'usage.json');
      const summaryFile = path.join(sessionDir, 'summary.json');
      if (!fs.existsSync(usageFile)) return null;

      const data = JSON.parse(fs.readFileSync(usageFile, 'utf-8'));
      let model = 'grok-4.7';
      if (fs.existsSync(summaryFile)) {
        try {
          const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf-8'));
          model = summary.current_model_id || summary.agent_name || model;
        } catch {
          // ignore
        }
      }

      const s = data.session || {};
      const turns = Array.isArray(data.turns) ? data.turns : [];
      const lastTurn = turns[turns.length - 1] || {};
      const lastContextTokens = (lastTurn.inputTokens || 0) + (lastTurn.outputTokens || 0);

      return {
        inputTokens: s.inputTokens || 0,
        outputTokens: s.outputTokens || 0,
        cachedReadTokens: s.cachedReadTokens || 0,
        cachedWriteTokens: s.cacheCreationTokens || 0,
        reasoningTokens: s.reasoningTokens || 0,
        lastContextTokens,
        model
      };
    } catch {
      return null;
    }
  }

  // 6. Moonshot Kimi Code Parser (wire.jsonl and state.json in ~/.kimi-code/sessions)
  private harvestKimi(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const kimiDirs = [
      path.join(os.homedir(), '.kimi-code', 'sessions'),
      path.join(os.homedir(), '.kimi', 'sessions'),
      path.join(os.homedir(), '.moonshot', 'sessions')
    ];

    for (const root of kimiDirs) {
      if (!fs.existsSync(root)) continue;
      try {
        const workDirBuckets = fs.readdirSync(root);
        for (const bucket of workDirBuckets) {
          const bucketDir = path.join(root, bucket);
          if (!fs.statSync(bucketDir).isDirectory()) continue;

          const sessionEntries = fs.readdirSync(bucketDir);
          for (const sEntry of sessionEntries) {
            if (node.sessionId && !sEntry.includes(node.sessionId)) continue;
            const sessionDir = path.join(bucketDir, sEntry);

            // Check wire.jsonl in agents/* or sessionDir
            const stats = this.parseKimiSessionDir(sessionDir);
            if (stats) return stats;
          }
        }
      } catch {
        // ignore
      }
    }

    return null;
  }

  private parseKimiSessionDir(sessionDir: string): HarvestedTokenStats | null {
    try {
      let wireFile: string | null = null;
      const agentsDir = path.join(sessionDir, 'agents');
      if (fs.existsSync(agentsDir)) {
        const sub = fs.readdirSync(agentsDir);
        for (const a of sub) {
          const candidate = path.join(agentsDir, a, 'wire.jsonl');
          if (fs.existsSync(candidate)) {
            wireFile = candidate;
            break;
          }
        }
      }

      if (!wireFile) {
        const candidate = path.join(sessionDir, 'wire.jsonl');
        if (fs.existsSync(candidate)) wireFile = candidate;
      }

      let totalIn = 0;
      let totalOut = 0;
      let totalCacheRead = 0;
      let totalCacheWrite = 0;
      let model = 'kimi-latest';
      let lastContext = 0;

      if (wireFile && fs.existsSync(wireFile)) {
        const lines = fs.readFileSync(wireFile, 'utf-8').split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          try {
            const entry = JSON.parse(line);
            const u = entry.usage || entry.token_count || entry.status_update?.usage;
            if (u) {
              const inOther = u.input_other || u.prompt_tokens || u.input_tokens || 0;
              const out = u.output || u.completion_tokens || u.output_tokens || 0;
              const cr = u.input_cache_read || u.cached_tokens || 0;
              const cw = u.input_cache_creation || 0;

              totalIn += inOther;
              totalOut += out;
              totalCacheRead += cr;
              totalCacheWrite += cw;
              lastContext = inOther + cr + cw;
              if (entry.model) model = entry.model;
            }
          } catch {
            // ignore
          }
        }
      }

      const stateFile = path.join(sessionDir, 'state.json');
      if (fs.existsSync(stateFile)) {
        try {
          const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
          if (state.model) model = state.model;
          if (state.totalTokens && totalIn === 0 && totalOut === 0) {
            totalIn = state.totalTokens.input || 0;
            totalOut = state.totalTokens.output || 0;
          }
        } catch {
          // ignore
        }
      }

      return {
        inputTokens: totalIn,
        outputTokens: totalOut,
        cachedReadTokens: totalCacheRead,
        cachedWriteTokens: totalCacheWrite,
        lastContextTokens: lastContext,
        model
      };
    } catch {
      return null;
    }
  }

  // 7. Cursor Agent Parser (~/.cursor/projects/*/agent-transcripts or ~/.cursor/chats)
  private harvestCursor(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const cursorRoot = path.join(os.homedir(), '.cursor');
    if (!fs.existsSync(cursorRoot)) return null;

    try {
      // 1. Check chats meta.json
      if (node.sessionId) {
        const chatsDir = path.join(cursorRoot, 'chats');
        if (fs.existsSync(chatsDir)) {
          const candidates = fs.readdirSync(chatsDir);
          for (const cand of candidates) {
            const metaPath = path.join(chatsDir, cand, node.sessionId, 'meta.json');
            if (fs.existsSync(metaPath)) {
              const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
              if (meta.tokensIn !== undefined || meta.inputTokens !== undefined) {
                return {
                  inputTokens: meta.tokensIn || meta.inputTokens || 0,
                  outputTokens: meta.tokensOut || meta.outputTokens || 0,
                  cachedReadTokens: meta.cacheReadTokens || 0,
                  cachedWriteTokens: meta.cacheWriteTokens || 0,
                  model: meta.model || 'cursor-agent'
                };
              }
            }
          }
        }
      }

      // 2. Check agent-transcripts
      const projectsDir = path.join(cursorRoot, 'projects');
      if (fs.existsSync(projectsDir)) {
        const projects = fs.readdirSync(projectsDir);
        for (const p of projects) {
          const transcriptsDir = path.join(projectsDir, p, 'agent-transcripts');
          if (!fs.existsSync(transcriptsDir)) continue;

          const sessions = fs.readdirSync(transcriptsDir);
          for (const s of sessions) {
            if (node.sessionId && !s.includes(node.sessionId)) continue;
            const transcriptFile = path.join(transcriptsDir, s, `${s}.jsonl`);
            if (fs.existsSync(transcriptFile)) {
              return this.parseCursorTranscript(transcriptFile);
            }
          }
        }
      }
    } catch {
      // ignore
    }

    return null;
  }

  private parseCursorTranscript(filePath: string): HarvestedTokenStats | null {
    try {
      const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/).filter(Boolean);
      let totalIn = 0;
      let totalOut = 0;
      let totalCr = 0;
      let totalCw = 0;
      let lastContext = 0;
      let model = 'cursor-agent';

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          const usage = entry.tokenUsage || entry.usage;
          if (usage) {
            const inTok = usage.inputTokens || usage.input_tokens || 0;
            const outTok = usage.outputTokens || usage.output_tokens || 0;
            const cr = usage.cacheReadTokens || usage.cache_read_tokens || 0;
            const cw = usage.cacheWriteTokens || usage.cache_write_tokens || 0;
            totalIn += Math.max(0, inTok - cr - cw);
            totalOut += outTok;
            totalCr += cr;
            totalCw += cw;
            lastContext = inTok;
            if (entry.model) model = entry.model;
          }
        } catch {
          // ignore
        }
      }

      return {
        inputTokens: totalIn,
        outputTokens: totalOut,
        cachedReadTokens: totalCr,
        cachedWriteTokens: totalCw,
        lastContextTokens: lastContext,
        model
      };
    } catch {
      return null;
    }
  }

  // 8. GitHub Copilot CLI Parser
  private harvestCopilot(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const copilotDir = path.join(os.homedir(), '.copilot');
    if (!fs.existsSync(copilotDir)) return null;

    try {
      // Check session logs or state
      const stateDir = path.join(copilotDir, 'session-state');
      if (fs.existsSync(stateDir) && node.sessionId) {
        const candidate = path.join(stateDir, node.sessionId, 'events.jsonl');
        if (fs.existsSync(candidate)) {
          const lines = fs.readFileSync(candidate, 'utf-8').split(/\r?\n/).filter(Boolean);
          let inTok = 0;
          let outTok = 0;
          for (const line of lines) {
            try {
              const ev = JSON.parse(line);
              if (ev.type === 'assistant.usage' || ev.usage) {
                const u = ev.usage || ev;
                inTok += (u.inputTokens || u.input_tokens || 0);
                outTok += (u.outputTokens || u.output_tokens || 0);
              }
            } catch {
              // ignore
            }
          }
          return {
            inputTokens: inTok,
            outputTokens: outTok,
            model: 'copilot-cli'
          };
        }
      }
    } catch {
      // ignore
    }

    return null;
  }

  // 9. Custom CLI Parser (.terminus/usage.json in workspace)
  private harvestCustom(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    if (!node.projectPath) return null;
    try {
      const candidates = [
        path.join(node.projectPath, '.terminus', 'usage.json'),
        path.join(node.projectPath, '.terminus-usage.json')
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) {
          const data = JSON.parse(fs.readFileSync(c, 'utf-8'));
          return {
            inputTokens: data.inputTokens || data.prompt_tokens || 0,
            outputTokens: data.outputTokens || data.completion_tokens || 0,
            cachedReadTokens: data.cachedReadTokens || data.cachedTokens || 0,
            cachedWriteTokens: data.cachedWriteTokens || 0,
            reasoningTokens: data.reasoningTokens || 0,
            model: data.model || 'custom-agent'
          };
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  // 10. Antigravity CLI Parser (transcript.jsonl in ~/.gemini/antigravity-cli/brain/<sessionId>/.system_generated/logs)
  private harvestAntigravity(node: ActiveNodeRegistration): HarvestedTokenStats | null {
    const homedir = os.homedir();
    const agyBrainDir = path.join(homedir, '.gemini', 'antigravity-cli', 'brain');
    let sessionFile: string | null = null;

    if (node.sessionId) {
      const candidate = path.join(agyBrainDir, node.sessionId, '.system_generated', 'logs', 'transcript.jsonl');
      if (fs.existsSync(candidate)) {
        sessionFile = candidate;
      }
    }

    if (!sessionFile) {
      const historyFile = path.join(homedir, '.gemini', 'antigravity-cli', 'history.jsonl');
      if (fs.existsSync(historyFile)) {
        try {
          const lines = fs.readFileSync(historyFile, 'utf-8').split(/\r?\n/).filter(Boolean);
          const normalizedProject = normalizePath(node.projectPath);
          for (let i = lines.length - 1; i >= 0; i--) {
            try {
              const entry = JSON.parse(lines[i]);
              if (entry.conversationId && entry.workspace && normalizePath(entry.workspace) === normalizedProject) {
                const candidate = path.join(agyBrainDir, entry.conversationId, '.system_generated', 'logs', 'transcript.jsonl');
                if (fs.existsSync(candidate)) {
                  sessionFile = candidate;
                  break;
                }
              }
            } catch {
              // ignore line
            }
          }
        } catch {
          // ignore
        }
      }
    }

    if (!sessionFile && fs.existsSync(agyBrainDir)) {
      try {
        const dirs = fs.readdirSync(agyBrainDir);
        let bestFile: string | null = null;
        let bestMtime = 0;
        for (const dir of dirs) {
          const candidate = path.join(agyBrainDir, dir, '.system_generated', 'logs', 'transcript.jsonl');
          if (fs.existsSync(candidate)) {
            const mtime = fs.statSync(candidate).mtimeMs;
            if (mtime > bestMtime) {
              bestMtime = mtime;
              bestFile = candidate;
            }
          }
        }
        if (bestFile) sessionFile = bestFile;
      } catch {
        // ignore
      }
    }

    if (!sessionFile || !fs.existsSync(sessionFile)) return null;

    try {
      const stat = fs.statSync(sessionFile);
      const cached = this.fileMtimeCache.get(sessionFile);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.stats;
      }

      const content = fs.readFileSync(sessionFile, 'utf-8');
      const lines = content.split(/\r?\n/);
      let totalInput = 0;
      let totalOutput = 0;
      let totalCached = 0;
      let lastContextTokens = 0;
      let model = this.getAntigravityCurrentModel();

      if (node.command) {
        const flagMatch = node.command.match(/--model(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/i);
        if (flagMatch) {
          const matched = (flagMatch[1] || flagMatch[2] || flagMatch[3] || '').trim();
          if (matched) model = matched;
        }
      }

      for (const line of lines) {
        if (!line.trim()) continue;
        const modelMatch = line.match(/Model Selection.*?from \S+ to (.+?)\. No need to comment/);
        if (modelMatch && modelMatch[1]?.trim()) {
          model = modelMatch[1].trim();
        }
        try {
          const entry = JSON.parse(line);
          if (entry.type === 'PLANNER_RESPONSE') {
            const inTok = Number(entry.input_tokens) || 0;
            const outTok = Number(entry.output_tokens) || 0;
            const cacheRead = Number(entry.cache_read_tokens) || 0;
            totalInput += inTok;
            totalOutput += outTok;
            totalCached += cacheRead;
            lastContextTokens = inTok + outTok + cacheRead;
          }
        } catch {
          // ignore line
        }
      }

      const stats: HarvestedTokenStats = {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedReadTokens: totalCached,
        lastContextTokens,
        model
      };

      this.fileMtimeCache.set(sessionFile, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        stats
      });

      return stats;
    } catch {
      return null;
    }
  }

  private getAntigravityCurrentModel(): string {
    try {
      const settingsPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
      if (fs.existsSync(settingsPath)) {
        const raw = fs.readFileSync(settingsPath, 'utf-8');
        const data = JSON.parse(raw);
        if (typeof data.model === 'string' && data.model.trim()) {
          return data.model.trim();
        }
      }
    } catch {
      // ignore
    }
    return 'Gemini 3.8 Flash (High)';
  }

  private defaultModelForProvider(provider: string): string {
    switch (provider.toLowerCase()) {
      case 'claude': return 'claude-opus-5';
      case 'codex': return 'gpt-6.1-sol';
      case 'gemini': return 'gemini-2.5-pro';
      case 'antigravity': return this.getAntigravityCurrentModel();
      case 'opencode': return 'opencode-default';
      case 'kimi': return 'kimi-latest';
      case 'cursor': return 'cursor-agent';
      case 'grok': return 'grok-4.7';
      case 'copilot': return 'copilot-cli';
      default: return 'custom-agent';
    }
  }

  private loadProjectUsageFromFile(projectPath: string): ProjectUsageRecord {
    try {
      const storageDir = resolveProjectStorageDir(projectPath);
      const usageFile = path.join(storageDir, 'usage.json');
      if (fs.existsSync(usageFile)) {
        const raw = fs.readFileSync(usageFile, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          projectPath,
          totalTokens: parsed.totalTokens || 0,
          inputTokens: parsed.inputTokens || 0,
          outputTokens: parsed.outputTokens || 0,
          cachedTokens: parsed.cachedTokens || 0,
          cachedReadTokens: parsed.cachedReadTokens || parsed.cachedTokens || 0,
          cachedWriteTokens: parsed.cachedWriteTokens || 0,
          reasoningTokens: parsed.reasoningTokens || 0,
          nodes: parsed.nodes || {},
          byProvider: parsed.byProvider || {},
          lastUpdated: parsed.lastUpdated || Date.now()
        };
      }
    } catch (error) {
      console.warn('Could not read project usage.json:', error);
    }

    return {
      projectPath,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      reasoningTokens: 0,
      nodes: {},
      byProvider: {},
      lastUpdated: Date.now()
    };
  }

  private saveProjectUsageToFile(projectPath: string, usage: ProjectUsageRecord) {
    try {
      const storageDir = resolveProjectStorageDir(projectPath);
      const usageFile = path.join(storageDir, 'usage.json');
      fs.writeFileSync(usageFile, JSON.stringify(usage, null, 2), 'utf-8');
    } catch (error) {
      console.warn('Could not write project usage.json:', error);
    }
  }
}

export const tokenUsageService = new TokenUsageService();
