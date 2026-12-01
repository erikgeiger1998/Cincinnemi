// Builds the Windows installer:  node desktop/windows/build.mjs
//
// It gathers the server, the web interface, Node.js and FFmpeg into a folder, compiles the tray
// program, and makes Cincinnemi-Setup-<version>.exe with NSIS. The last two steps need
// Windows; on another system, --stage-only gathers the folder and stops, to check the rest.
//
//   --stage-only   gather the files, and do not compile or make the installer
//   --no-web       do not build the web interface again (use the existing dist folder)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { compilerArguments, findChecksum, findNodeZip, installerArguments, thirdPartyNotice } from './lib.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..');
const stage = join(here, 'stage');
const cache = join(here, 'cache');
const out = join(here, 'out');
const args = new Set(process.argv.slice(2));
const windows = process.platform === 'win32';
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const FFMPEG = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest';

const say = (text) => console.log(`\n==> ${text}`);
const run = (file, parameters, options = {}) => execFileSync(file, parameters, { stdio: 'inherit', ...options });

async function download(url, name, expected) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, name);
  const sum = (path) => new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
  if (!existsSync(file) || (await sum(file)) !== expected) {
    console.log(`Downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
    const actual = await sum(file);
    if (actual !== expected) throw new Error(`${name} does not match its checksum (${actual}).`);
  }
  return file;
}

function unzip(zip, folder) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  // Windows has had a tar that reads zip files since 2018; PowerShell's Expand-Archive fails on some machines.
  if (windows) run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', folder]);
  else run('unzip', ['-q', '-o', zip, '-d', folder]);
}

const text = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
};

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'app'), { recursive: true });

say('The server and the web interface');
if (!args.has('--no-web')) run('npm', ['run', 'build'], { cwd: root, shell: windows });
if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('The web interface is not built. Run npm run build first.');
cpSync(join(root, 'server'), join(stage, 'app', 'server'), { recursive: true });
cpSync(join(root, 'dist'), join(stage, 'app', 'dist'), { recursive: true });
cpSync(join(root, 'package.json'), join(stage, 'app', 'package.json'));
cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));

say('Node.js');
const nodeList = await text('https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt');
const node = findNodeZip(nodeList);
const nodeZip = await download(`https://nodejs.org/dist/latest-v24.x/${node.file}`, node.file, node.sha256);
unzip(nodeZip, join(cache, 'node'));
mkdirSync(join(stage, 'runtime'), { recursive: true });
cpSync(join(cache, 'node', node.file.replace(/\.zip$/, ''), 'node.exe'), join(stage, 'runtime', 'node.exe'));

say('FFmpeg');
const ffmpegName = 'ffmpeg-master-latest-win64-gpl.zip';
const ffmpegSum = findChecksum(await text(`${FFMPEG}/checksums.sha256`), ffmpegName);
const ffmpegZip = await download(`${FFMPEG}/${ffmpegName}`, ffmpegName, ffmpegSum);
unzip(ffmpegZip, join(cache, 'ffmpeg'));
const unpacked = join(cache, 'ffmpeg', readdirSync(join(cache, 'ffmpeg'))[0]);
mkdirSync(join(stage, 'ffmpeg'), { recursive: true });
for (const program of ['ffmpeg.exe', 'ffprobe.exe']) cpSync(join(unpacked, 'bin', program), join(stage, 'ffmpeg', program));
cpSync(join(unpacked, 'LICENSE.txt'), join(stage, 'ffmpeg', 'LICENSE.txt'));

writeFileSync(
  join(stage, 'THIRD-PARTY.txt'),
  thirdPartyNotice({ version, node: node.version, ffmpegSource: 'https://github.com/BtbN/FFmpeg-Builds' }),
);

if (args.has('--stage-only')) {
  console.log(`\nThe files are in ${stage}`);
  process.exit(0);
}
if (!windows) throw new Error('Compiling the tray program and making the installer need Windows. Use --stage-only here.');

say('The tray program');
const csc = ['C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', 'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'].find(existsSync);
if (!csc) throw new Error('The C# compiler of .NET Framework 4 was not found.');
run(csc, compilerArguments({
  output: join(stage, 'Cincinnemi.exe'), icon: join(here, 'assets', 'icon.ico'),
  manifest: join(here, 'Launcher.manifest'), source: join(here, 'Launcher.cs'),
}));

say('The installer');
const nsis = ['makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe'].find((candidate) => {
  try {
    execFileSync(candidate, ['/VERSION'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});
if (!nsis) throw new Error('NSIS was not found. Install it from https://nsis.sourceforge.io or with: choco install nsis');
mkdirSync(out, { recursive: true });
const installer = join(out, `Cincinnemi-Setup-${version}.exe`);
run(nsis, installerArguments({ version, stage, out: installer, script: join(here, 'installer.nsi') }), { cwd: here });
const sum = createHash('sha256').update(readFileSync(installer)).digest('hex');
writeFileSync(`${installer}.sha256`, `${sum}  Cincinnemi-Setup-${version}.exe\n`);
console.log(`\nMade ${installer}\nSHA-256 ${sum}`);
