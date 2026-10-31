const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Removes cross-platform / unused architecture binaries from unpacked node_modules
 * (such as onnxruntime-node and @huggingface/transformers) to significantly reduce
 * the final installer size without breaking runtime features.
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

  // Prune onnxruntime-node/bin/napi-v3/<platform>/<arch> that don't match the current build target
  const ortBinDir = path.join(unpackedNodeModules, 'onnxruntime-node', 'bin', 'napi-v3');
  if (fs.existsSync(ortBinDir)) {
    for (const platformDir of fs.readdirSync(ortBinDir)) {
      const platformFull = path.join(ortBinDir, platformDir);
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
