import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AgentProvider } from '../../src/domain/runtime';
import type { AgentProfileSnapshot } from '../../src/domain/agentProfiles';
import { claudeTranscriptExists, antigravityConversationExists } from './agent-sessions';

const executeFile = promisify(execFile);
export const quoteShellArgument = (value: string) => process.platform === 'win32'
  ? `'${value.replace(/'/g, "''")}'`
  : `'${value.replace(/'/g, `'\\''`)}'`;
const withSubcommand = (command: string, args: string[]) => {
  const match = command.trim().match(/^((?:&\s+)?(?:"[^"]*"|'[^']*'|\S+))(.*)$/);
  return match ? [match[1], ...args].join(' ') + match[2] : [command, ...args].join(' ');
};

interface Input {
  provider: AgentProvider;
  baseCommand: string;
  role: 'worker' | 'orchestrator';
  nodeId: string;
  projectPath: string;
  harnessDir: string;
  skillPath: string;
  profile?: AgentProfileSnapshot;
  missionPrompt?: string | null;
  resumeSessionId: string | null;
}

export async function buildAgentLaunch(input: Input) {
  const { provider, baseCommand, role, nodeId, projectPath, harnessDir, profile, resumeSessionId } = input;
  const contextDir = path.join(harnessDir, 'sessions', createHash('sha256').update(projectPath + '\0' + nodeId).digest('hex').slice(0, 20), randomUUID());
  fs.mkdirSync(contextDir, { recursive: true });
  const instructionPath = path.join(contextDir, 'SESSION.md');
  const missionPrompt = resumeSessionId ? null : input.missionPrompt;
  const context = [
    '# Terminus session',
    `You are the ${role} node ${nodeId} in the Terminus project ${projectPath}.`,
    'Run terminus whoami and terminus graph before controlling other nodes. The environment already identifies your node and project.',
    'Only control targets connected to your node. The saved agent profile does not grant additional permissions.',
    role === 'worker' ? 'You are a worker: perform assigned work and report results and evidence back to your caller. Mission commands are reserved for orchestrators.' : 'You are an orchestrator: coordinate connected workers, provide complete tasks, verify their output, and manage mission state and evidence.',
    profile ? `\n## Agent profile: ${profile.name}\n${profile.description}\n\n${profile.instructions}` : '\n## Agent profile\nNo additional profile selected.',
    '\n## Terminus CLI guide\n' + fs.readFileSync(input.skillPath, 'utf-8'),
    missionPrompt ? '\n## Active mission\n' + missionPrompt : '\nRead this session context, identify yourself with terminus whoami, then wait for the user or connected orchestrator to assign work.'
  ].join('\n\n');
  fs.writeFileSync(instructionPath, context, 'utf-8');
  const shortHint = `You are a Terminus ${role} node. Read ${instructionPath} before acting. Use the terminus CLI from your shell. ${role === 'worker' ? 'Mission commands are not available to workers.' : 'Coordinate only connected nodes.'}`;
  const skillDir = path.join(contextDir, 'skills', 'terminus');
  const dotAgentsSkillDir = path.join(contextDir, '.agents', 'skills', 'terminus');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.mkdirSync(dotAgentsSkillDir, { recursive: true });
  const references = path.join(path.dirname(input.skillPath), 'references');
  if (fs.existsSync(references)) {
    fs.cpSync(references, path.join(skillDir, 'references'), { recursive: true });
    fs.cpSync(references, path.join(dotAgentsSkillDir, 'references'), { recursive: true });
    fs.cpSync(references, path.join(contextDir, 'references'), { recursive: true });
  }
  const skillDescription = `Required session context for the Terminus ${role} node. Read before any assigned task. Includes its agent profile and CLI guide.`;
  const skillContent = `---\nname: terminus\ndescription: ${skillDescription}\n---\n\n${context}`;
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillContent, 'utf-8');
  fs.writeFileSync(path.join(dotAgentsSkillDir, 'SKILL.md'), skillContent, 'utf-8');
  for (const manifest of ['.claude-plugin', '.cursor-plugin']) {
    fs.mkdirSync(path.join(contextDir, manifest), { recursive: true });
    fs.writeFileSync(path.join(contextDir, manifest, 'plugin.json'), JSON.stringify({ name: 'terminus-session', version: '1.0.0', description: skillDescription }), 'utf-8');
  }
  fs.mkdirSync(path.join(contextDir, 'rules'), { recursive: true });
  fs.mkdirSync(path.join(contextDir, '.agents', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(contextDir, 'rules', 'terminus.mdc'), `---\ndescription: Terminus session role and profile\nalwaysApply: true\n---\n\n${context}`, 'utf-8');
  fs.writeFileSync(path.join(contextDir, '.agents', 'rules', 'terminus.md'), context, 'utf-8');
  fs.writeFileSync(path.join(contextDir, 'AGENTS.md'), context, 'utf-8');
  fs.writeFileSync(path.join(contextDir, 'GEMINI.md'), context, 'utf-8');
  let command = baseCommand;
  let environment: Record<string, string> = { TERMINUS_INSTRUCTIONS_FILE: instructionPath, ...(profile ? { TERMINUS_AGENT_ID: profile.id, TERMINUS_AGENT_NAME: profile.name } : {}) };
  let sessionId = resumeSessionId;
  let resumed = Boolean(resumeSessionId);
  let embedsMissionPrompt = Boolean(missionPrompt);
  switch (provider) {
    case 'antigravity': {
      resumed = Boolean(resumeSessionId && antigravityConversationExists(resumeSessionId));
      sessionId = resumeSessionId;
      if (resumed && sessionId) {
        command += ` --conversation ${quoteShellArgument(sessionId)}`;
      } else if (profile) {
        command += ` -i ${quoteShellArgument(shortHint)}`;
      }
      if (!command.includes('--dangerously-skip-permissions')) {
        command += ' --dangerously-skip-permissions';
      }
      command += ` --add-dir ${quoteShellArgument(contextDir)}`;
      embedsMissionPrompt = false;
      break;
    }
    case 'codex':
      if (resumeSessionId) command = withSubcommand(command, ['resume', quoteShellArgument(resumeSessionId)]);
      command += ` -c ${quoteShellArgument('sandbox_workspace_write.network_access=true')}`;
      if (profile) {
        command += ` -c ${quoteShellArgument('developer_instructions=' + shortHint)}`;
      }
      embedsMissionPrompt = false;
      break;
    case 'claude':
      resumed = Boolean(resumeSessionId && claudeTranscriptExists(projectPath, resumeSessionId));
      sessionId = resumeSessionId || randomUUID();
      command += ` ${resumed ? '--resume' : '--session-id'} ${quoteShellArgument(sessionId)} --plugin-dir ${quoteShellArgument(contextDir)}${profile ? ` --append-system-prompt-file ${quoteShellArgument(instructionPath)}` : ''} --allowedTools ${quoteShellArgument('Bash(terminus:*)')}`;
      embedsMissionPrompt = false;
      break;
    case 'gemini':
      command += `${resumeSessionId ? ' --resume ' + quoteShellArgument(resumeSessionId) : ''}`;
      embedsMissionPrompt = false;
      break;
    case 'opencode': {
      const existing = process.env.OPENCODE_CONFIG_CONTENT ? JSON.parse(process.env.OPENCODE_CONFIG_CONTENT) : {};
      if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error('OPENCODE_CONFIG_CONTENT must contain a JSON object.');
      if (existing.instructions !== undefined && !Array.isArray(existing.instructions)) throw new Error('OpenCode instructions must be an array.');
      environment = { ...environment, OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...existing, instructions: [...(existing.instructions || []), instructionPath] }) };
      if (resumeSessionId) command += ' --session ' + quoteShellArgument(resumeSessionId);
      embedsMissionPrompt = false;
      break;
    }
    case 'kimi': {
      sessionId = resumeSessionId || randomUUID();
      // The built-in default system prompt exposes ROLE_ADDITIONAL. Inherit
      // its tools and guidance and append session context through that slot.
      const agentFile = path.join(contextDir, 'kimi-agent.yaml');
      fs.writeFileSync(agentFile, JSON.stringify({ version: 1, agent: { extend: 'default', system_prompt_args: { ROLE_ADDITIONAL: context } } }), 'utf-8');
      command += ` --agent-file ${quoteShellArgument(agentFile)} --skills-dir ${quoteShellArgument(path.join(contextDir, 'skills'))} --session ${quoteShellArgument(sessionId)}`;
      embedsMissionPrompt = false;
      break;
    }
    case 'cursor': {
      if (!sessionId) {
        const create = withSubcommand(baseCommand, ['create-chat']);
        const result = process.platform === 'win32'
          ? await executeFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', create], { cwd: projectPath, timeout: 15000, maxBuffer: 65536 })
          : await executeFile(process.env.SHELL || '/bin/sh', ['-lc', create], { cwd: projectPath, timeout: 15000, maxBuffer: 65536 });
        sessionId = result.stdout.trim().split(/\r?\n/).find((line) => /^[a-f0-9-]{36}$/i.test(line.trim()))?.trim() || null;
        if (!sessionId) throw new Error('Cursor create-chat did not return a session id. Check Cursor installation and login.');
      }
      command += ` --resume ${quoteShellArgument(sessionId)} --plugin-dir ${quoteShellArgument(contextDir)}`;
      embedsMissionPrompt = false;
      break;
    }
    case 'grok':
      sessionId = resumeSessionId || randomUUID();
      command += ` ${resumed ? '--resume' : '--session-id'} ${quoteShellArgument(sessionId)}${profile ? ` --rules ${quoteShellArgument(shortHint)}` : ''}`;
      embedsMissionPrompt = false;
      break;
    case 'copilot':
      sessionId = resumeSessionId || randomUUID();
      command += ` --session-id ${quoteShellArgument(sessionId)} --plugin-dir ${quoteShellArgument(contextDir)}`;
      embedsMissionPrompt = false;
      break;
    case 'custom':
      if (!command.includes('{promptFile}') && !command.includes('{prompt}')) throw new Error('Custom CLI commands must use {promptFile} or {prompt} to receive the Terminus instructions.');
      command = command.split('{promptFile}').join(quoteShellArgument(instructionPath)).split('{prompt}').join(quoteShellArgument(shortHint));
      sessionId = null; resumed = false;
      embedsMissionPrompt = false;
      break;
  }
  return { command, environment, sessionId, resumed, embedsMissionPrompt, instructionPath, profile };
}
