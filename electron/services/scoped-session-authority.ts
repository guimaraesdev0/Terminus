import { randomBytes } from 'node:crypto';

// `shell` terminals get the same node-scoped access as workers, so a harness
// started by hand in a plain terminal can still use the `terminus` CLI.
export type ScopedSessionRole = 'orchestrator' | 'worker' | 'shell';

export interface ScopedRuntimeSession {
  token: string;
  projectPath: string;
  orchestratorNodeId: string;
  role: ScopedSessionRole;
  issuedAt: string;
  expiresAt: string;
}

export class ScopedSessionAuthority {
  private readonly sessionsByToken = new Map<string, ScopedRuntimeSession>();
  private readonly tokenByNodeId = new Map<string, string>();

  issue(projectPath: string, orchestratorNodeId: string, role: ScopedSessionRole, lifetimeMs = 24 * 60 * 60 * 1000): ScopedRuntimeSession {
    this.revokeNode(orchestratorNodeId);
    const now = Date.now();
    const session: ScopedRuntimeSession = {
      token: randomBytes(32).toString('base64url'),
      projectPath,
      orchestratorNodeId,
      role,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + lifetimeMs).toISOString()
    };
    this.sessionsByToken.set(session.token, session);
    this.tokenByNodeId.set(orchestratorNodeId, session.token);
    return session;
  }

  authenticate(token: string): ScopedRuntimeSession | null {
    const session = this.sessionsByToken.get(token);
    if (!session) return null;
    if (Date.parse(session.expiresAt) <= Date.now()) {
      this.revokeToken(token);
      return null;
    }
    return session;
  }

  getByNode(orchestratorNodeId: string): ScopedRuntimeSession | null {
    const token = this.tokenByNodeId.get(orchestratorNodeId);
    return token ? this.authenticate(token) : null;
  }

  revokeNode(orchestratorNodeId: string): void {
    const token = this.tokenByNodeId.get(orchestratorNodeId);
    if (token) this.revokeToken(token);
  }

  revokeAll(): void {
    this.sessionsByToken.clear();
    this.tokenByNodeId.clear();
  }

  private revokeToken(token: string): void {
    const session = this.sessionsByToken.get(token);
    if (session) this.tokenByNodeId.delete(session.orchestratorNodeId);
    this.sessionsByToken.delete(token);
  }
}
