import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const releaseDir = join(root, 'release');

execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit'], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: root, stdio: 'inherit' });

const manifestPath = join(dist, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const versionParts = typeof manifest.version === 'string' && /^\d+(\.\d+){0,3}$/.test(manifest.version)
  ? manifest.version.split('.').map(Number)
  : null;
if (!versionParts || versionParts.every((n) => n === 0) || versionParts.some((n) => n > 65535)) {
  throw new Error(`Invalid Chrome Web Store version in dist/manifest.json: ${manifest.version}`);
}
if (manifest.manifest_version !== 3) {
  throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}
for (const iconPath of Object.values(manifest.icons ?? {})) {
  await stat(join(dist, iconPath));
}

await copyFile(join(root, 'LICENSE'), join(dist, 'LICENSE'));
await mkdir(releaseDir, { recursive: true });

const zipName = `fitlimit-web-store-${manifest.version}.zip`;
const zipPath = join(releaseDir, zipName);
await rm(zipPath, { force: true });
execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: dist, stdio: 'inherit' });

const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n');
if (!listing.includes('manifest.json')) {
  throw new Error('manifest.json is not at the root of the store zip');
}
const forbidden = listing.filter((f) => f.endsWith('.map') || f.startsWith('__MACOSX'));
if (forbidden.length > 0) {
  throw new Error(`Unexpected files in store zip: ${forbidden.join(', ')}`);
}

console.log(`Chrome Web Store ZIP ready: ${zipPath} (${listing.length} files, v${manifest.version})`);
