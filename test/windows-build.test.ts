import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilerArguments, findChecksum, findNodeZip, installerArguments, thirdPartyNotice } from '../desktop/windows/lib.ts';

test('the Windows zip of Node.js is found in the published list', () => {
  const list = [
    'aaa  node-v24.23.0-darwin-arm64.tar.gz',
    'bbb  node-v24.23.0-win-arm64.zip',
    'ccc  node-v24.23.0-win-x64.7z',
    'ddd  node-v24.23.0-win-x64.zip',
  ].join('\n');
  assert.deepEqual(findNodeZip(list), { file: 'node-v24.23.0-win-x64.zip', sha256: 'ddd', version: '24.23.0' });
  assert.throws(() => findNodeZip('aaa  node-v24.23.0-linux-x64.tar.xz'), /no Windows/);
});

test('a checksum is read from a list, with or without the binary marker', () => {
  const list = 'abc123  other.zip\ndef456 *ffmpeg.zip\n';
  assert.equal(findChecksum(list, 'ffmpeg.zip'), 'def456');
  assert.equal(findChecksum(list, 'other.zip'), 'abc123');
  assert.throws(() => findChecksum(list, 'missing.zip'), /no checksum/);
});

test('the installer and the tray program are built with the right arguments', () => {
  assert.deepEqual(installerArguments({ version: '0.5.0', stage: 'S', out: 'O', script: 'x.nsi' }), [
    '-V2', '-DVERSION=0.5.0', '-DSTAGE=S', '-DOUT=O', 'x.nsi',
  ]);
  assert.throws(() => installerArguments({ version: '0.5', stage: 'S', out: 'O', script: 'x.nsi' }), /not like/);
  const compile = compilerArguments({ output: 'o.exe', icon: 'i.ico', manifest: 'm.xml', source: 'L.cs' });
  assert.ok(compile.includes('/target:winexe') && compile.includes('/win32icon:i.ico') && compile.at(-1) === 'L.cs');
});

test('the notice names what is inside the installer and where its source is', () => {
  const notice = thirdPartyNotice({ version: '0.5.0', node: '24.23.0', ffmpegSource: 'https://example.test/ffmpeg' });
  assert.match(notice, /Node\.js 24\.23\.0/);
  assert.match(notice, /GNU General Public License/);
  assert.match(notice, /https:\/\/example\.test\/ffmpeg/);
});
