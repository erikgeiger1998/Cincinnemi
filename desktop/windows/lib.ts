// Small pure helpers for build.mjs, kept apart so that they can be tested without Windows.

/** Finds the Windows 64-bit zip of Node.js, and its checksum, in a SHASUMS256.txt file. */
export function findNodeZip(shasums: string): { file: string; sha256: string; version: string } {
  for (const line of shasums.split('\n')) {
    const [hash, file] = line.trim().split(/\s+/);
    if (file && /^node-v\d+\.\d+\.\d+-win-x64\.zip$/.test(file)) return { file, sha256: hash!, version: /v(\d+\.\d+\.\d+)/.exec(file)![1]! };
  }
  throw new Error('That list of Node.js files has no Windows 64-bit zip.');
}

/** Finds a file's checksum in a "hash  name" list, as most projects publish them. */
export function findChecksum(list: string, name: string): string {
  for (const line of list.split('\n')) {
    const [hash, file] = line.trim().split(/\s+/);
    if (file === name || file === `*${name}`) return hash!;
  }
  throw new Error(`There is no checksum for ${name}.`);
}

/** The arguments that make the installer. */
export function installerArguments({ version, stage, out, script }: { version: string; stage: string; out: string; script: string }): string[] {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The version "${version}" is not like 1.2.3.`);
  return ['-V2', `-DVERSION=${version}`, `-DSTAGE=${stage}`, `-DOUT=${out}`, script];
}

/** The arguments that compile the tray program with the compiler that comes with Windows. */
export function compilerArguments({ output, icon, manifest, source }: { output: string; icon: string; manifest: string; source: string }): string[] {
  return [
    '/nologo', '/target:winexe', '/optimize+', '/platform:x64', `/out:${output}`, `/win32icon:${icon}`,
    `/win32manifest:${manifest}`, '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', source,
  ];
}

/** The text of THIRD-PARTY.txt, which says what is in the installer and where its source is. */
export function thirdPartyNotice({ version, node, ffmpegSource }: { version: string; node: string; ffmpegSource: string }): string {
  return `Cincinnemi ${version} for Windows

Cincinnemi is free software under the GNU General Public License, version 3 (see LICENSE).
Its source is at https://github.com/erikgeiger1998/Cincinnemi

This installer also contains the following programs, which are separate works:

Node.js ${node}  (runtime/node.exe)
  Licence: MIT, with the licences of the libraries inside it at
  https://github.com/nodejs/node/blob/main/LICENSE
  Source: https://nodejs.org/

FFmpeg  (ffmpeg/ffmpeg.exe, ffmpeg/ffprobe.exe)
  A GPL build made by the BtbN FFmpeg-Builds project, under the GNU General Public License,
  version 3. Its licence text is in ffmpeg/LICENSE.txt.
  Source and build scripts: ${ffmpegSource}
  FFmpeg itself: https://ffmpeg.org/

Fonts of the web interface are under the SIL Open Font Licence.
`;
}
