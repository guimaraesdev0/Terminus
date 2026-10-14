import { ReleaseChannel } from './news';

export interface UpdateDownloadOption {
  version: string;
  channel: ReleaseChannel;
  os: 'win' | 'mac' | 'linux';
  arch: string;
  filename: string;
  url: string;
}

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  channel: ReleaseChannel;
  downloadUrl?: string;
  releaseDate?: string;
  downloads?: {
    windows?: UpdateDownloadOption;
    macAppleSilicon?: UpdateDownloadOption;
    macIntel?: UpdateDownloadOption;
    linux?: UpdateDownloadOption;
  };
}

/**
 * Compares two SemVer versions, including prerelease suffixes (e.g. 0.0.1-canary.7 vs 0.0.1-canary.3).
 * Returns true if candidate is newer than current.
 */
export function isNewerVersion(candidate: string, current: string, channel?: ReleaseChannel): boolean {
  if (!candidate || !current) return false;
  if (candidate === current) return false;

  const parse = (v: string) => {
    const clean = v.replace(/^v/, '');
    const [core, ...preParts] = clean.split('-');
    const [major = 0, minor = 0, patch = 0] = core.split('.').map(Number);
    const pre = preParts.join('-');
    return { major, minor, patch, pre };
  };

  const c = parse(candidate);
  const cur = parse(current);

  if (c.major !== cur.major) return c.major > cur.major;
  if (c.minor !== cur.minor) return c.minor > cur.minor;
  if (c.patch !== cur.patch) return c.patch > cur.patch;

  // On canary channel, candidate prereleases (e.g. 0.0.1-canary.7) are considered updates for base/dev builds
  if (channel === 'canary' && c.pre && !cur.pre) {
    return true;
  }

  // Prerelease comparison:
  // Non-prerelease (stable 0.0.1) is newer than prerelease (0.0.1-canary.X)
  if (!c.pre && cur.pre) return true;
  if (c.pre && !cur.pre) return false;

  if (c.pre && cur.pre) {
    // Compare numbered suffixes e.g. canary.7 vs canary.3
    const numC = Number((c.pre.match(/\d+$/) || [])[0]);
    const numCur = Number((cur.pre.match(/\d+$/) || [])[0]);
    if (!isNaN(numC) && !isNaN(numCur)) {
      return numC > numCur;
    }
    return c.pre.localeCompare(cur.pre) > 0;
  }

  return false;
}
