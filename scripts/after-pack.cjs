const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Recursively removes files matching a predicate inside a directory.
 */
function removeMatchingFiles(dir, predicate) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeMatchingFiles(fullPath, predicate);
    } else if (predicate(fullPath, entry.name)) {
      fs.rmSync(fullPath, { force: true });
    }
  }
}

/**
 * Removes cross-platform / unused architecture binaries and debug symbols from
 * unpacked node_modules (onnxruntime-node, node-pty, @huggingface/transformers)
 * to drastically reduce the final installer size without breaking runtime features.
 */
function pruneUnpackedBinaries(context) {
  const resourcesDir =
    context.electronPlatformName === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources');

  const unpackedNodeModules = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
  if (!fs.existsSync(unpackedNodeModules)) return;

  const targetPlatform = context.electronPlatformName; // 'win32' | 'darwin' | 'linux'
  const archMap = { 1: 'x64', 3: 'arm64' };
  const targetArch = archMap[context.arch] || process.arch;

  // 1. Prune onnxruntime-node/bin/napi-v*/<platform>/<arch> across all napi versions (e.g. napi-v3, napi-v6)
  const ortBinRoot = path.join(unpackedNodeModules, 'onnxruntime-node', 'bin');
  if (fs.existsSync(ortBinRoot)) {
    for (const napiDir of fs.readdirSync(ortBinRoot)) {
      const napiFull = path.join(ortBinRoot, napiDir);
      if (!fs.statSync(napiFull).isDirectory()) continue;
      for (const platformDir of fs.readdirSync(napiFull)) {
        const platformFull = path.join(napiFull, platformDir);
        if (platformDir !== targetPlatform) {
          fs.rmSync(platformFull, { recursive: true, force: true });
          continue;
        }
        if (fs.statSync(platformFull).isDirectory()) {
          for (const archDir of fs.readdirSync(platformFull)) {
            if (archDir !== targetArch) {
              fs.rmSync(path.join(platformFull, archDir), { recursive: true, force: true });
            }
          }
        }
      }
    }
  }

  // 2. Prune node-pty/prebuilds/<platform>-<arch> that don't match the current build target
  const ptyPrebuilds = path.join(unpackedNodeModules, 'node-pty', 'prebuilds');
  if (fs.existsSync(ptyPrebuilds)) {
    const expectedPrebuild = `${targetPlatform}-${targetArch}`;
    for (const dirName of fs.readdirSync(ptyPrebuilds)) {
      if (dirName !== expectedPrebuild) {
        fs.rmSync(path.join(ptyPrebuilds, dirName), { recursive: true, force: true });
      }
    }
  }

  // 3. Remove any .pdb debug symbol files or .map files inside app.asar.unpacked
  removeMatchingFiles(
    path.join(resourcesDir, 'app.asar.unpacked'),
    (_fullPath, name) => name.endsWith('.pdb') || name.endsWith('.map') || name.endsWith('.d.ts')
  );
}

/**
 * electron-builder afterPack hook.
 * 1. Prunes unused cross-platform native binaries from app.asar.unpacked.
 * 2. When building on macOS without a paid Apple Developer ID certificate,
 * applies an ad-hoc signature (`codesign --force --deep --sign -`) to the
 * .app bundle BEFORE electron-builder packs the .dmg and .zip archives.
 */
exports.default = async function afterPack(context) {
  try {
    pruneUnpackedBinaries(context);
  } catch (err) {
    console.warn('[afterPack] Non-fatal warning while pruning unpacked binaries:', err);
  }

  if (context.electronPlatformName !== 'darwin' || process.platform !== 'darwin') {
    return;
  }

  // If a real Apple Developer certificate is configured, let electron-builder sign normally.
  if (process.env.CSC_LINK || process.env.CSC_NAME) {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);

  console.log(`[afterPack] Applying ad-hoc signature to ${appPath}...`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit'
  });
};
