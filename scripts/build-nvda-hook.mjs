// Builds the Windows-only NVDA chord hook (electron/nvda-hook).
//
// On any other platform this exits successfully without doing
// anything: there is no hook there, and no native build step. On
// Windows it compiles the N-API addon with node-gyp and copies the
// binary next to the compiled main-process code, so the packager
// picks it up (electron-builder unpacks *.node files from the archive
// automatically) and the loader in electron/nvda-hook/index.ts finds
// it at runtime.
//
// A failed build fails the whole build loudly on purpose: a release
// that silently ships without the hook would claim the NVDA chords
// work when they do not. A Windows machine building this needs the
// Visual Studio build tools and Python (both are present on the
// GitHub-hosted windows-latest runner). Local development without
// them is unaffected: `npm run dev` never runs this script, and the
// app runs with the hook unavailable.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleDir = path.join(root, 'electron', 'nvda-hook');
const built = path.join(moduleDir, 'build', 'Release', 'nvda_hook.node');
const destinationDir = path.join(root, 'dist-electron', 'electron', 'nvda-hook');
const destination = path.join(destinationDir, 'nvda_hook.node');

if (process.platform !== 'win32') {
  console.log('Skipping the NVDA chord hook build: Windows only.');
  process.exit(0);
}

const nodeGyp = path.join(root, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
execFileSync(process.execPath, [nodeGyp, 'rebuild'], { cwd: moduleDir, stdio: 'inherit' });
if (!existsSync(built)) {
  throw new Error(`NVDA chord hook build produced no binary at ${built}`);
}
mkdirSync(destinationDir, { recursive: true });
copyFileSync(built, destination);
console.log(`NVDA chord hook built: ${destination}`);
