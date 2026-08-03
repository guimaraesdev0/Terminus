import fs from 'node:fs';
import path from 'node:path';

export interface RuntimeBridgeState {
  runtimeBridgeUrl: string;
  runtimeBridgeToken: string;
  projectPath: string;
  updatedAt: string;
}

export function discoverProjectPath(startPath = process.cwd()): string | null {
  let currentPath = path.resolve(startPath);

  while (true) {
    const terminusConfigPath = path.join(currentPath, '.terminus', 'config.json');
    if (fs.existsSync(terminusConfigPath)) {
      return currentPath;
    }

    const parentPath = path.dirname(currentPath);
    if (parentPath === currentPath) {
      return null;
    }

    currentPath = parentPath;
  }
}

export function readRuntimeBridgeState(projectPath: string): RuntimeBridgeState | null {
  const statePath = path.join(projectPath, '.terminus', 'runtime-bridge.json');

  try {
    if (!fs.existsSync(statePath)) {
      return null;
    }

    const raw = fs.readFileSync(statePath, 'utf-8');
    const parsed = JSON.parse(raw);

    if (
      typeof parsed.runtimeBridgeUrl === 'string' &&
      typeof parsed.runtimeBridgeToken === 'string' &&
      typeof parsed.projectPath === 'string'
    ) {
      return parsed as RuntimeBridgeState;
    }

    return null;
  } catch {
    return null;
  }
}
