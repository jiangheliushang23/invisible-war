import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, lstatSync, realpathSync, copyFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// All distributable files are copied into new directories; development junctions
// and personal runtime state are never copied wholesale.
const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
process.chdir(root);
if (process.platform !== 'win32') throw new Error('Windows release packaging requires Windows PowerShell.');
const req = createRequire(join(root, 'package.json'));
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric release version.');
const cache = join(root, '.release-cache');
const output = join(root, 'release');
function checkedDirectory(path) {
  mkdirSync(path, { recursive: true });
  if (lstatSync(path).isSymbolicLink() || realpathSync(path).toLowerCase() !== resolve(path).toLowerCase()) throw new Error(`Expected a physical directory: ${path}`);
  return path;
}
checkedDirectory(output);
// A new staging directory for each build avoids recursive deletion entirely.
const stage = mkdtempSync(join(output, 'stage-'));
const playerName = `invisible-war-v${version}-win-x64`;
const sourceName = `invisible-war-v${version}-source`;
const setupName = `${playerName}-setup.exe`;
const player = join(stage, playerName);
const source = join(stage, sourceName);
const nodeVersion = '24.22.3';
const nodeHash = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f';
const nodeExeHash = '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6';
const cloudVersion = '2026.10.7';
const cloudHash = '2493dbc168923bb3e59e5e7716f71deced92992eea9acd6e9d74f84ac7751343';
checkedDirectory(cache);
function run(executable, args, extra = {}) {
  const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...extra });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} failed (${result.status}).`);
}
function ps(script, environment) {
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script], { env: { ...process.env, ...environment } });
}
function hash(path) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
function verify(path, expected) {
  if (!existsSync(path) || hash(path) !== expected) throw new Error(`SHA-256 mismatch: ${path}`);
}
function download(url, destination, expected) {
  if (existsSync(destination) && hash(destination) === expected) return;
  run('curl.exe', ['--fail', '--location', '--retry', '2', '--max-time', '600', '--output', destination, url]);
  verify(destination, expected);
}
function copy(from, to) {
  const actual = realpathSync(from);
  if (lstatSync(actual).isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(actual)) copy(join(actual, entry), join(to, entry));
  } else {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(actual, to);
  }
}
function archive(directory, destination) {
  if (realpathSync(dirname(destination)).toLowerCase() !== output.toLowerCase()) throw new Error('Archive destination must be inside the physical release directory.');
  if (existsSync(destination)) {
    if (!lstatSync(destination).isFile() || lstatSync(destination).isSymbolicLink()) throw new Error('Refusing to overwrite a non-regular archive.');
    rmSync(destination);
  }
  ps('Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:IW_ZIP_SOURCE,$env:IW_ZIP_TARGET,[System.IO.Compression.CompressionLevel]::Optimal,$true)', { IW_ZIP_SOURCE: directory, IW_ZIP_TARGET: destination });
}

console.log('Checking TypeScript and building the web page…');
for (const directory of ['dist', 'dist/web']) checkedDirectory(join(root, directory));
run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']);
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build']);
mkdirSync(join(player, 'app'), { recursive: true });
mkdirSync(join(player, 'runtime'), { recursive: true });
const esbuild = createRequire(req.resolve('vite/package.json'))('esbuild');
await esbuild.build({
  stdin: { contents: "export { createGameServer } from './src/server/app.ts'; export { lanUrls } from './src/server/lan.ts';", resolveDir: root, sourcefile: 'portable-entry.ts', loader: 'ts' },
  outfile: join(player, 'app', 'server.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node24', legalComments: 'none', sourcemap: false,
});
copy('scripts/portable-launcher.cjs', join(player, 'app', 'launcher.cjs'));
copy('dist/web', join(player, 'web'));
run(process.execPath, ['scripts/build-preview.mjs']);
copy('3D沙盘预览.html', join(player, '3D沙盘预览.html'));
copy('portable/invisible-war.ico', join(player, 'invisible-war.ico'));
for (const name of ['局域网开局.cmd', '异地开局.cmd', '开始之前.txt', '使用说明.txt']) copy(join('portable', name), join(player, name));
for (const name of ['LICENSE', 'NOTICE', 'README.md']) copy(name, join(player, name));
const terrainLicense = 'portable/third-party/kaykit-medieval-LICENSE.txt';
copy(terrainLicense, join(player, 'third-party', 'kaykit-medieval-LICENSE.txt'));
const cloudManifestPath = 'portable/third-party/cloudflared-components.json';
const cloudManifest = JSON.parse(readFileSync(cloudManifestPath, 'utf8'));
if (cloudManifest.version !== cloudVersion || cloudManifest.binarySha256 !== cloudHash || cloudManifest.missingLicenseText?.length !== 0) throw new Error('Incomplete cloudflared license inventory.');
const cloudLicenseFiles = cloudManifest.files;
if (!Array.isArray(cloudLicenseFiles) || !cloudLicenseFiles.length || new Set(cloudLicenseFiles).size !== cloudLicenseFiles.length) throw new Error('Invalid cloudflared license file list.');
for (const file of cloudLicenseFiles) {
  if (typeof file !== 'string' || !file || file.includes('\\') || file.includes(':') || file.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Unsafe license inventory path: ${file}`);
  const path = join(root, 'portable', 'third-party', file);
  if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink() || realpathSync(path).toLowerCase() !== path.toLowerCase()) throw new Error(`License file is not physical: ${file}`);
  copy(path, join(player, 'third-party', file));
}
for (const dependency of cloudManifest.dependencies ?? []) {
  for (const file of dependency.files ?? []) {
    if (!cloudLicenseFiles.includes(file.file)) throw new Error(`Unlisted license file: ${file.file}`);
    verify(join(root, 'portable', 'third-party', file.file), file.sha256);
  }
}
copy(cloudManifestPath, join(player, 'third-party', 'cloudflared-components.json'));
copy('docs/隐形战争_规则修订版.docx', join(player, '规则说明.docx'));

const nodeArchive = join(cache, `node-v${nodeVersion}-win-x64.zip`);
download(`https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-win-x64.zip`, nodeArchive, nodeHash);
const nodeExtracted = join(cache, `node-v${nodeVersion}-win-x64`);
if (!existsSync(join(nodeExtracted, 'node.exe'))) ps('Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:IW_NODE_ZIP,$env:IW_NODE_CACHE)', { IW_NODE_ZIP: nodeArchive, IW_NODE_CACHE: cache });
checkedDirectory(nodeExtracted);
verify(join(nodeExtracted, 'node.exe'), nodeExeHash);
copy(join(nodeExtracted, 'node.exe'), join(player, 'runtime', 'node.exe'));
copy(join(nodeExtracted, 'LICENSE'), join(player, 'third-party', 'Node.js-LICENSE.txt'));
const cloudCached = join(cache, `cloudflared-${cloudVersion}-windows-amd64.exe`);
const retainedCloud = join(root, 'tmp', 'tools', 'cloudflared.exe');
if (!existsSync(cloudCached) && existsSync(retainedCloud) && hash(retainedCloud) === cloudHash) copy(retainedCloud, cloudCached);
download(`https://github.com/cloudflare/cloudflared/releases/download/${cloudVersion}/cloudflared-windows-amd64.exe`, cloudCached, cloudHash);
copy(cloudCached, join(player, 'runtime', 'cloudflared.exe'));

// Follow the actual installed production dependency closure, preserving distinct
// versions and each component's complete LICENSE / NOTICE text.
const packages = new Map();
// The npm tarball for Fiber 9.8.2 omits the license present at its upstream tag.
// https://raw.githubusercontent.com/pmndrs/react-three-fiber/v9.8.2/LICENSE
const upstreamLicenses = new Map([
  ['@react-three/fiber@9.8.2', 'portable/third-party/react-three-fiber-9.8.2-LICENSE.txt'],
]);
function packageDirectory(name, resolver) {
  // Some dependencies export only named subpaths, without a package root.
  for (const base of resolver.resolve.paths(`${name}/package.json`) ?? []) {
    const candidate = join(base, name, 'package.json');
    if (existsSync(candidate) && JSON.parse(readFileSync(candidate, 'utf8')).name === name) return realpathSync(dirname(candidate));
  }
  let directory = dirname(resolver.resolve(name));
  while (true) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === name) return directory;
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`Cannot locate package ${name}`);
    directory = parent;
  }
}
function collect(name, resolver) {
  const directory = packageDirectory(name, resolver);
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const id = `${manifest.name}@${manifest.version}`;
  if (packages.has(id)) return;
  packages.set(id, { name: manifest.name, version: manifest.version, license: manifest.license ?? 'See license file' });
  const destination = join(player, 'third-party', id.replaceAll('/', '__'));
  const licenseFiles = readdirSync(directory).filter(file => /^(licen[cs]e|copying|notice)([.-]|$)/i.test(file));
  if (!licenseFiles.length) {
    const upstreamLicense = upstreamLicenses.get(id);
    if (!upstreamLicense) throw new Error(`Missing license text for ${id}`);
    copy(upstreamLicense, join(destination, 'LICENSE'));
  }
  for (const file of licenseFiles) copy(join(directory, file), join(destination, file));
  const nested = createRequire(join(directory, 'package.json'));
  for (const dependency of Object.keys(manifest.dependencies ?? {})) collect(dependency, nested);
}
for (const dependency of Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies)) collect(dependency, req);
writeFileSync(join(player, 'third-party', 'components.json'), JSON.stringify([...packages.values()].sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n');
writeFileSync(join(player, 'version.json'), JSON.stringify({ version, platform: 'win32-x64', node: nodeVersion, cloudflared: cloudVersion, source: 'https://github.com/jiangheliushang23/invisible-war', credit: 'isin ，R' }, null, 2) + '\n');

// Public source is an explicit allowlist. Saves, configs, logs, temporary URLs,
// build output, downloaded runtimes and development caches are never included.
mkdirSync(source, { recursive: true });
const sourceFiles = [
  'src/shared/roles.ts', 'src/shared/protocol.ts', 'src/shared/internal.ts',
  'src/server/lan.ts', 'src/server/index.ts', 'src/server/app.ts', 'src/rules/engine.ts',
  'src/client/useRoom.ts', 'src/client/styles.css', 'src/client/main.tsx', 'src/client/LanAccess.tsx', 'src/client/App.tsx',
  'src/client/Battlefield.tsx', 'src/client/SandboxScene.tsx', 'src/client/boardLayout.ts', 'src/client/battlefield.css',
  'src/client/assets/kaykit-medieval.glb', terrainLicense,
  'src/preview/main.tsx', 'src/preview/offline.css', 'scripts/build-preview.mjs',
  'scripts/windows-setup.nsi', 'portable/invisible-war.ico', 'portable/setup.bmp',
  'tests/server.test.ts', 'tests/rules.test.ts', 'tests/properties.test.ts', 'tests/lan.test.ts',
  'e2e/lan.spec.ts', 'e2e/game.spec.ts',
  'scripts/dev.mjs', 'scripts/browser-server.mjs', 'scripts/build-release.mjs', 'scripts/portable-launcher.cjs', 'scripts/check-portable.mjs', 'scripts/check-public.mjs',
  'portable/局域网开局.cmd', 'portable/异地开局.cmd', 'portable/开始之前.txt', 'portable/使用说明.txt', cloudManifestPath,
  ...upstreamLicenses.values(),
  ...cloudLicenseFiles.map(file => `portable/third-party/${file}`),
];
for (const file of sourceFiles) {
  if (lstatSync(join(root, file)).isSymbolicLink() || realpathSync(join(root, file)).toLowerCase() !== join(root, file).toLowerCase()) throw new Error(`Source file is not physical: ${file}`);
  copy(file, join(source, file));
}
for (const file of ['README.md', 'LICENSE', 'NOTICE', '.gitignore', '.gitattributes', '.dockerignore', '.env.example', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'tsconfig.server.json', 'vite.config.ts', 'playwright.config.ts', 'index.html', 'Dockerfile', 'compose.yaml', 'Caddyfile']) copy(file, join(source, file));
const documents = ['隐形战争_规则修订版.docx', `RELEASE-v${version}.md`, 'PORTABLE-VALIDATION.md'];
for (const file of documents) copy(join('docs', file), join(player, 'docs', file));
for (const file of [...documents, 'RELEASE-v1.0.0.md']) copy(join('docs', file), join(source, 'docs', file));

// Expand the verified compiler into a new build directory. No system install is needed.
const nsisZip = join(cache, 'nsis-3.13.zip');
download('https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip', nsisZip,
  'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8');
ps('Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:IW_NSIS_ZIP,$env:IW_STAGE)', { IW_NSIS_ZIP: nsisZip, IW_STAGE: stage });
const nsis = join(stage, 'nsis-3.13');
copy(join(nsis, 'COPYING'), join(player, 'third-party', 'NSIS-COPYING.txt'));

function audit(directory) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`Link found in release: ${path}`);
    if (stat.isDirectory()) {
      if (['data', 'logs', 'tmp', 'node_modules', '.git', '.pnpm-store', 'test-results', 'playwright-report'].includes(entry)) throw new Error(`Private/runtime directory found in release: ${path}`);
      audit(path);
    } else {
      if (entry === '.env' || /\.(sqlite(?:-wal|-shm)?|log|map)$/i.test(entry)) throw new Error(`Runtime/test file found in release: ${path}`);
      if (/\.(?:c?js|mjs|ts|tsx|json|yaml|yml|md|txt|cmd|ps1|html|css)$/.test(entry) && /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+/i.test(readFileSync(path, 'utf8'))) throw new Error(`Personal absolute path found in release: ${path}`);
    }
  }
}
audit(player);
audit(source);
archive(player, join(output, playerName + '.zip'));
archive(source, join(output, sourceName + '.zip'));
// Generate non-recursive removal instructions from the audited payload, never user data.
const removeList = join(stage, 'uninstall-files.nsh');
const removal = [];
function listFiles(directory) {
  for (const entry of readdirSync(join(player, directory), { withFileTypes: true })) {
    if (/[$"!\r\n]/.test(entry.name)) throw new Error(`Unsupported installer filename: ${entry.name}`);
    const path = join(directory, entry.name);
    if (entry.isDirectory()) listFiles(path);
    removal.push(`${entry.isDirectory() ? 'RMDir' : 'Delete'} "$INSTDIR\\${path}"`);
  }
}
listFiles('');
writeFileSync(removeList, '\ufeff' + removal.join('\n') + '\n');
const setup = join(output, setupName);
if (existsSync(setup) && !lstatSync(setup).isFile()) throw new Error('Invalid installer destination.');
run(join(nsis, 'makensis.exe'), ['/V2', '/INPUTCHARSET', 'UTF8', `/DVERSION=${version}`, `/DSETUP=${setup}`,
  `/DPAYLOAD=${player}`, `/DREMOVE_LIST=${removeList}`, 'scripts/windows-setup.nsi']);
const sums = [setupName, playerName + '.zip', sourceName + '.zip'].map(name => `${hash(join(output, name))}  ${name}`).join('\n') + '\n';
writeFileSync(join(output, 'SHA256SUMS'), sums);
writeFileSync(join(output, 'latest-stage.json'), JSON.stringify({ player, source }, null, 2) + '\n');
console.log(`Release files created in ${output}`);
console.log(sums);
