import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { app } from 'electron';

// Per-project runtime state (missions, canvas session, screenshots) lives in
// the app data directory, keyed by the project path, so opening a folder never
// requires writing anything into it.
//
// <userData>/projects/<slug>-<hash>/
//   project.json            { projectPath }
//   missions/<id>.json
//   state/active-mission.json
//   state/runtime-session.json
//   screenshots/

const migratedProjects = new Set<string>();

const normalizeKey = (projectPath: string) => {
  const resolved = path.resolve(projectPath);
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
};

export function resolveProjectStorageDir(projectPath: string): string {
  if (!projectPath?.trim()) throw new Error('projectPath is required.');
  const key = normalizeKey(projectPath);
  const hash = createHash('sha1').update(key).digest('hex').slice(0, 12);
  const slug = path.basename(path.resolve(projectPath)).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'project';
  const storageDir = path.join(app.getPath('userData'), 'projects', `${slug}-${hash}`);

  if (!migratedProjects.has(key)) {
    migratedProjects.add(key);
    prepareStorageDir(projectPath, storageDir);
  }

  return storageDir;
}

function prepareStorageDir(projectPath: string, storageDir: string) {
  const isNew = !fs.existsSync(storageDir);
  fs.mkdirSync(storageDir, { recursive: true });
  fs.writeFileSync(
    path.join(storageDir, 'project.json'),
    `${JSON.stringify({ projectPath: path.resolve(projectPath) }, null, 2)}\n`,
    'utf-8'
  );
  if (isNew) migrateLegacyTerminusFolder(projectPath, storageDir);

  const projectAgentsFile = path.join(storageDir, 'agents.json');
  const globalAgentsFile = path.join(app.getPath('userData'), 'agents.json');
  if (!fs.existsSync(projectAgentsFile) && fs.existsSync(globalAgentsFile)) {
    try {
      fs.copyFileSync(globalAgentsFile, projectAgentsFile);
    } catch (error) {
      console.warn('Failed to seed project agents.json from global store:', error);
    }
  }
}

// Projects created before the CLI migration kept their state in
// <project>/.terminus. Copy it once; the legacy folder is left untouched.
function migrateLegacyTerminusFolder(projectPath: string, storageDir: string) {
  const legacyDir = path.join(path.resolve(projectPath), '.terminus');
  const copies: Array<[string, string]> = [
    [path.join(legacyDir, 'missions'), path.join(storageDir, 'missions')],
    [path.join(legacyDir, 'state', 'active-mission.json'), path.join(storageDir, 'state', 'active-mission.json')],
    [path.join(legacyDir, 'state', 'runtime-session.json'), path.join(storageDir, 'state', 'runtime-session.json')],
    [path.join(legacyDir, 'agents.json'), path.join(storageDir, 'agents.json')]
  ];

  for (const [source, target] of copies) {
    try {
      if (!fs.existsSync(source)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(source, target, { recursive: true, errorOnExist: false, force: false });
    } catch (error) {
      console.warn(`Failed to migrate legacy Terminus state from ${source}:`, error);
    }
  }
}
