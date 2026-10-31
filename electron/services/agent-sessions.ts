import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { exec } from 'node:child_process';

// Each harness keeps its own conversation store. Terminus records the session
// id of every agent terminal so the terminal can be resumed after a restart:
//
//   claude       id chosen by Terminus (--session-id), resumed with --resume <id>
//   codex        discovered in $CODEX_HOME/sessions, resumed with `codex resume <id>`
//   opencode     discovered with `opencode session list`, resumed with -s <id>
//   gemini       discovered in ~/.gemini/tmp/*/chats, resumed with --resume <id>
//   antigravity  discovered in ~/.gemini/antigravity-cli, resumed with --conversation <id>

export type DiscoverableProvider = 'codex' | 'opencode' | 'gemini' | 'antigravity';

const normalizePath = (value: string) => {
  const resolved = path.resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
};

// Claude Code stores transcripts in <config>/projects/<cwd with every
// non-alphanumeric character replaced by "-">/<sessionId>.jsonl. The file only
// exists after the first message, and --resume fails without it.
export function claudeTranscriptExists(projectPath: string, sessionId: string): boolean {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const projectDir = path.resolve(projectPath).replace(/[^A-Za-z0-9]/g, '-');
  return fs.existsSync(path.join(configDir, 'projects', projectDir, `${sessionId}.jsonl`));
}

export function antigravityConversationExists(sessionId: string): boolean {
  const antigravityDir = process.env.ANTIGRAVITY_CONFIG_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli');
  return fs.existsSync(path.join(antigravityDir, 'conversations', `${sessionId}.db`));
}

export async function discoverAgentSession(
  provider: DiscoverableProvider,
  projectPath: string,
  launchedAt: number,
  claimed: Set<string>
): Promise<string | null> {
  switch (provider) {
    case 'codex':
      return discoverCodexSession(projectPath, launchedAt, claimed);
    case 'opencode':
      return discoverOpenCodeSession(projectPath, launchedAt, claimed);
    case 'gemini':
      return discoverGeminiSession(projectPath, launchedAt, claimed);
    case 'antigravity':
      return discoverAntigravitySession(projectPath, launchedAt, claimed);
  }
}

// Sessions are created a moment after the process starts (Codex only when the
// first message is sent), so anything created slightly before the launch is
// ignored and the oldest unclaimed match wins.
const LAUNCH_SLACK_MS = 5000;

function readFirstLine(filePath: string, maxBytes = 1024 * 1024): string {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(maxBytes, fs.fstatSync(fd).size));
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.subarray(0, bytesRead).toString('utf-8');
    const newline = text.indexOf('\n');
    return newline >= 0 ? text.slice(0, newline) : text;
  } finally {
    fs.closeSync(fd);
  }
}

function localDateDir(root: string, time: number) {
  const date = new Date(time);
  return path.join(
    root,
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  );
}

function discoverCodexSession(projectPath: string, launchedAt: number, claimed: Set<string>): string | null {
  const sessionsRoot = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const directories = [...new Set([localDateDir(sessionsRoot, launchedAt), localDateDir(sessionsRoot, Date.now())])];
  const target = normalizePath(projectPath);
  const candidates: Array<{ id: string; createdAt: number }> = [];

  for (const directory of directories) {
    let entries: string[];
    try {
      entries = fs.readdirSync(directory);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith('rollout-') || !entry.endsWith('.jsonl')) continue;
      const filePath = path.join(directory, entry);
      try {
        const createdAt = fs.statSync(filePath).birthtimeMs;
        if (createdAt < launchedAt - LAUNCH_SLACK_MS) continue;
        const meta = JSON.parse(readFirstLine(filePath));
        const id = meta?.payload?.id;
        const cwd = meta?.payload?.cwd;
        if (meta?.type !== 'session_meta' || typeof id !== 'string' || typeof cwd !== 'string') continue;
        if (normalizePath(cwd) !== target || claimed.has(id)) continue;
        candidates.push({ id, createdAt });
      } catch {
        // Partially written or unreadable rollout; try again on the next poll.
      }
    }
  }

  candidates.sort((left, right) => left.createdAt - right.createdAt);
  return candidates[0]?.id ?? null;
}

function discoverOpenCodeSession(projectPath: string, launchedAt: number, claimed: Set<string>): Promise<string | null> {
  return new Promise((resolve) => {
    const options = { cwd: projectPath, timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
    exec('opencode session list --format json -n 20', options, (error, stdout) => {
      if (error) return resolve(null);
      try {
        const start = stdout.indexOf('[');
        const sessions = JSON.parse(start >= 0 ? stdout.slice(start) : stdout) as Array<{ id?: unknown; created?: unknown; directory?: unknown }>;
        const target = normalizePath(projectPath);
        const match = sessions
          .filter((session) => (
            typeof session.id === 'string' &&
            typeof session.directory === 'string' &&
            typeof session.created === 'number' &&
            session.created >= launchedAt - LAUNCH_SLACK_MS &&
            normalizePath(session.directory) === target &&
            !claimed.has(session.id)
          ))
          .sort((left, right) => (left.created as number) - (right.created as number))[0];
        resolve(match ? match.id as string : null);
      } catch {
        resolve(null);
      }
    });
  });
}

function discoverGeminiSession(projectPath: string, launchedAt: number, claimed: Set<string>): string | null {
  const tmpRoot = path.join(os.homedir(), '.gemini', 'tmp');
  const projectHash = createHash('sha256').update(path.resolve(projectPath)).digest('hex');
  const candidates: Array<{ id: string; createdAt: number }> = [];

  let projectDirs: string[];
  try {
    projectDirs = fs.readdirSync(tmpRoot);
  } catch {
    return null;
  }

  for (const projectDir of projectDirs) {
    const chatsDir = path.join(tmpRoot, projectDir, 'chats');
    let entries: string[];
    try {
      entries = fs.readdirSync(chatsDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith('session-') || !entry.endsWith('.json')) continue;
      const filePath = path.join(chatsDir, entry);
      try {
        const createdAt = fs.statSync(filePath).birthtimeMs;
        if (createdAt < launchedAt - LAUNCH_SLACK_MS) continue;
        const chat = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        const id = chat?.sessionId;
        if (typeof id !== 'string' || claimed.has(id)) continue;
        const hash = typeof chat.projectHash === 'string' ? chat.projectHash : projectDir;
        if (hash !== projectHash && projectDir !== projectHash) continue;
        candidates.push({ id, createdAt });
      } catch {
        // Chat file being written; try again on the next poll.
      }
    }
  }

  candidates.sort((left, right) => left.createdAt - right.createdAt);
  return candidates[0]?.id ?? null;
}

function discoverAntigravitySession(projectPath: string, launchedAt: number, claimed: Set<string>): string | null {
  const antigravityDir = process.env.ANTIGRAVITY_CONFIG_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli');
  const target = normalizePath(projectPath);
  const historyPath = path.join(antigravityDir, 'history.jsonl');

  if (fs.existsSync(historyPath)) {
    try {
      const content = fs.readFileSync(historyPath, 'utf-8');
      const lines = content.trim().split(/\r?\n/);
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 200); i--) {
        const line = lines[i]?.trim();
        if (!line) continue;
        try {
          const entry = JSON.parse(line);
          const id = entry?.conversationId;
          const workspace = entry?.workspace;
          const timestamp = entry?.timestamp;
          if (typeof id === 'string' && typeof workspace === 'string' && typeof timestamp === 'number') {
            if (timestamp >= launchedAt - LAUNCH_SLACK_MS && normalizePath(workspace) === target && !claimed.has(id)) {
              return id;
            }
          }
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // ignore read error
    }
  }

  const convDir = path.join(antigravityDir, 'conversations');
  if (fs.existsSync(convDir)) {
    try {
      const files = fs.readdirSync(convDir);
      const candidates: Array<{ id: string; createdAt: number }> = [];
      for (const file of files) {
        if (!file.endsWith('.db')) continue;
        const id = file.slice(0, -3);
        if (/^[a-f0-9-]{36}$/i.test(id) && !claimed.has(id)) {
          const stat = fs.statSync(path.join(convDir, file));
          const createdAt = Math.max(stat.birthtimeMs, stat.mtimeMs);
          if (createdAt >= launchedAt - LAUNCH_SLACK_MS) {
            candidates.push({ id, createdAt });
          }
        }
      }
      candidates.sort((a, b) => b.createdAt - a.createdAt);
      if (candidates.length > 0) return candidates[0].id;
    } catch {
      // ignore
    }
  }

  return null;
}

