import path from 'node:path';
import { TerminusMcpError } from '../errors.js';

export function ensureInsideRoot(rootPath: string, candidatePath: string): string {
  const relative = path.relative(rootPath, candidatePath);
  const isOutside = relative.startsWith('..') || path.isAbsolute(relative);

  if (isOutside) {
    throw new TerminusMcpError(`Path escapes the project root: ${candidatePath}`);
  }

  return candidatePath;
}

export function normalizeRelativePath(inputPath: string): string {
  return inputPath.replace(/\\/g, '/').replace(/^\/+/, '');
}
