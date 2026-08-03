import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverProjectPath, readRuntimeBridgeState } from './discovery.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const projectPath = process.env.TERMINUS_PROJECT_PATH?.trim() || discoverProjectPath();
  const bridgeState = projectPath ? readRuntimeBridgeState(projectPath) : null;
  const serverPath = path.join(__dirname, 'server.js');

  const child = spawn(process.execPath, [serverPath], {
    cwd: projectPath || process.cwd(),
    env: {
      ...process.env,
      ...(projectPath ? { TERMINUS_PROJECT_PATH: projectPath } : {}),
      ...(bridgeState ? {
        TERMINUS_RUNTIME_BRIDGE_URL: bridgeState.runtimeBridgeUrl,
        TERMINUS_RUNTIME_BRIDGE_TOKEN: bridgeState.runtimeBridgeToken
      } : {})
    },
    stdio: 'inherit'
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`[terminus-mcp-launcher] ${message}\n`);
  process.exit(1);
});
