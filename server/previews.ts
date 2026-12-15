import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, statfs, utimes } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import type { Config } from './config.ts';
import type { Hardware } from './hardware.ts';
import { inputArgs, probe } from './media.ts';
import { isExtraFile, VIDEO_EXTENSIONS } from './names.ts';

/**
 * Short previews that play behind a title on the home page. A trailer stored with the film
 * is used when there is one; otherwise moments from the film itself are cut together.
 */
const CLIP_SECONDS = 5;
/** Where the clips start, as a share of the film: past the opening titles, well before the end. */
const CLIP_STARTS = [0.12, 0.21, 0.3, 0.39, 0.48, 0.57];
const TRAILER_SECONDS = 150;
const FADE = 0.35;
const SPARE_BYTES = 1024 ** 3;
const QUEUE_LIMIT = 100;
const TONEMAP =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,' +
  'zscale=t=bt709:m=bt709:r=tv';

export interface Moment {
  start: number;
  length: number;
}

export interface PreviewSource {
  id: number;
  path: string;
  /** Changes when the file is replaced. */
  signature: string;
  duration: number;
  hdr: boolean;
  /** Position among the audio streams, or null for a silent video. */
  audio: number | null;
}

export type PreviewState = { status: 'ready'; key: string } | { status: 'preparing' | 'unavailable' };

export function previewMoments(duration: number): Moment[] {
  if (!(duration > 0)) return [];
  if (duration < 90) return [{ start: 0, length: Math.min(duration, 45) }];
  if (duration < 300) return [{ start: Math.round(duration * 0.1), length: 30 }];
  return CLIP_STARTS.map((share) => ({ start: Math.round(duration * share), length: CLIP_SECONDS }));
}

export function previewArgs(options: {
  path: string;
  moments: Moment[];
  audio: number | null;
  tonemap: boolean;
  encoder: 'software' | 'vaapi';
  device: string;
  output: string;
}): string[] {
  const { path, moments, audio, tonemap, encoder, device, output } = options;
  const parts: string[] = [];
  const joined: string[] = [];
  moments.forEach(({ length }, i) => {
    const out = Math.max(0, length - FADE).toFixed(2);
    parts.push(
      `[${i}:V:0]` +
        // Stretch anamorphic pictures to their true shape, then fit inside 1080p.
        "scale=w='trunc(if(gt(sar,0),iw*sar,iw)/2)*2':h=ih," +
        (tonemap ? `${TONEMAP},` : '') +
        "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2," +
        `setsar=1,format=yuv420p,setpts=PTS-STARTPTS,fade=t=in:st=0:d=${FADE},fade=t=out:st=${out}:d=${FADE}[v${i}]`,
    );
    joined.push(`[v${i}]`);
    if (audio !== null) {
      parts.push(
        `[${i}:a:${audio}]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${FADE},afade=t=out:st=${out}:d=${FADE}[a${i}]`,
      );
      joined.push(`[a${i}]`);
    }
  });
  parts.push(`${joined.join('')}concat=n=${moments.length}:v=1:a=${audio === null ? 0 : 1}[joined]${audio === null ? '' : '[a]'}`);
  parts.push(encoder === 'vaapi' ? '[joined]format=nv12,hwupload[v]' : '[joined]null[v]');

  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    ...(encoder === 'vaapi' ? ['-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va'] : []),
    ...moments.flatMap(({ start, length }) => ['-ss', String(start), '-t', String(length), ...inputArgs(path)]),
    '-filter_complex', parts.join(';'),
    '-map', '[v]', ...(audio === null ? [] : ['-map', '[a]']), '-sn', '-dn',
    ...(encoder === 'vaapi'
      ? ['-c:v', 'h264_vaapi', '-b:v', '5M']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-profile:v', 'high']),
    '-maxrate', '6M', '-bufsize', '12M',
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-movflags', '+faststart', '-f', 'mp4', output,
  ];
}

const withoutExtension = (name: string) => basename(name, extname(name));
const isVideo = (name: string) => VIDEO_EXTENSIONS.has(extname(name).toLowerCase());

/** A trailer that came with a film, named after it or kept in the film's own folder. */
export async function findTrailer(video: string): Promise<string | null> {
  const folder = dirname(video);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => e.isFile() && isVideo(e.name)).map((e) => e.name).sort();

  const film = withoutExtension(video).toLowerCase();
  const named = files.find((file) => {
    const name = withoutExtension(file).toLowerCase();
    return name.startsWith(film) && /^[\s._-]+trailer\d?$/.test(name.slice(film.length));
  });
  if (named) return join(folder, named);

  // A file called just "trailer" says nothing about its film unless the folder holds only one.
  if (files.filter((file) => !isExtraFile(withoutExtension(file))).length !== 1) return null;
  const own = files.find((file) => /(?:^|[\s._-])trailer\d?$/i.test(withoutExtension(file)));
  if (own) return join(folder, own);
  const extras = entries.find((e) => e.isDirectory() && /^(?:trailers?|el[oő]zetes(?:ek)?)$/i.test(e.name));
  if (!extras) return null;
  const inside = (await readdir(join(folder, extras.name)).catch(() => [])).filter(isVideo).sort()[0];
  return inside ? join(folder, extras.name, inside) : null;
}

const KEY = /^\d+-[0-9a-f]{12}$/;

/** Prepares previews one at a time at low priority and keeps them until space is needed. */
export class Previews {
  #config: Config;
  #hardware: () => Hardware;
  /** True while someone is watching; previews then wait. */
  #busy: () => boolean;
  #checkMs: number;
  #folder: string;
  #queue: { key: string; source: PreviewSource; urgent: boolean }[] = [];
  #working: string | null = null;
  #process: ChildProcess | undefined;
  #failed = new Set<string>();
  #retry: NodeJS.Timeout | undefined;
  /** Set when the running FFmpeg was stopped because someone started watching. */
  #interrupted = false;
  #closed = false;

  constructor(config: Config, hardware: () => Hardware, busy: () => boolean = () => false, checkMs = 5_000) {
    this.#checkMs = checkMs;
    this.#config = config;
    this.#hardware = hardware;
    this.#busy = busy;
    this.#folder = join(config.dataDir, 'previews');
  }

  async prepare(): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    for (const name of await readdir(this.#folder)) {
      if (name.endsWith('.part')) await rm(join(this.#folder, name), { force: true });
    }
  }

  /** The file behind a key, or null when the key is not one of ours. */
  file(key: string): string | null {
    return KEY.test(key) ? join(this.#folder, `${key}.mp4`) : null;
  }

  /** Where a title's preview stands, putting it in line when it does not exist yet. */
  async get(source: PreviewSource, urgent: boolean): Promise<PreviewState> {
    if (!this.#config.previews || this.#closed) return { status: 'unavailable' };
    const hash = createHash('sha1').update(`${source.path}\n${source.signature}`).digest('hex').slice(0, 12);
    const key = `${source.id}-${hash}`;
    const file = this.file(key)!;
    const now = new Date();
    // Showing a preview marks it as recently used, so it is the last to be removed.
    if (await utimes(file, now, now).then(() => true, () => false)) return { status: 'ready', key };
    if (this.#failed.has(key)) return { status: 'unavailable' };
    if (this.#working !== key) {
      const at = this.#queue.findIndex((job) => job.key === key);
      const job = at < 0 ? { key, source, urgent } : this.#queue.splice(at, 1)[0]!;
      job.urgent ||= urgent;
      // What someone is looking at now goes first.
      if (urgent) this.#queue.unshift(job);
      else if (at < 0) this.#queue.push(job);
      else this.#queue.splice(at, 0, job);
      this.#queue.length = Math.min(this.#queue.length, QUEUE_LIMIT);
      void this.#work();
    }
    return { status: 'preparing' };
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#retry);
    this.#queue = [];
    const child = this.#process;
    if (child && child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      await new Promise<void>((done) => {
        child.once('exit', () => done());
        child.kill('SIGKILL');
      });
    }
  }

  async #work(): Promise<void> {
    if (this.#working || this.#closed || !this.#queue.length) return;
    if (this.#busy()) {
      clearTimeout(this.#retry);
      this.#retry = setTimeout(() => void this.#work(), 60_000);
      this.#retry.unref();
      return;
    }
    const job = this.#queue.shift()!;
    const { key, source } = job;
    this.#working = key;
    this.#interrupted = false;
    try {
      await this.#make(key, source);
    } catch (error) {
      if (!this.#closed) {
        this.#failed.add(key);
        console.error(`Preparing a preview of item ${source.id} failed:`, (error as Error).message);
      }
    } finally {
      await rm(`${this.file(key)}.part`, { force: true });
      this.#working = null;
      // Started again from the beginning once nobody is watching.
      if (this.#interrupted && !this.#closed) this.#queue.unshift(job);
      void this.#work();
    }
  }

  async #make(key: string, source: PreviewSource): Promise<void> {
    // Storage that is not mounted yet is worth trying again later.
    if (!(await stat(source.path).catch(() => null))) return;
    const disk = await statfs(this.#folder);
    if (disk.bavail * disk.bsize < SPARE_BYTES) return;

    let { path, hdr, audio } = source;
    let moments = previewMoments(source.duration);
    const trailer = await findTrailer(path);
    if (trailer) {
      const found = await probe(this.#config.ffprobe, trailer).catch(() => null);
      if (found && found.duration > 0) {
        path = trailer;
        hdr = found.hdr;
        audio = found.audio.length ? 0 : null;
        moments = [{ start: 0, length: Math.min(found.duration, TRAILER_SECONDS) }];
      }
    }
    if (!moments.length) throw new Error('The length of the video is not known.');

    const part = `${this.file(key)}.part`;
    const card = this.#hardware();
    const encoders = card.available && (card.kind ?? 'vaapi') === 'vaapi' ? (['vaapi', 'software'] as const) : (['software'] as const);
    let failure = '';
    // Correct colours matter more than which chip does the encoding.
    for (const tonemap of hdr ? [true, false] : [false]) {
      for (const encoder of encoders) {
        if (this.#closed || this.#interrupted) return;
        failure = await this.#run(
          previewArgs({ path, moments, audio, tonemap, encoder, device: this.#config.vaapiDevice, output: part }),
        );
        if (this.#interrupted) return;
        if (!failure) {
          // Older versions go first, so that a title never has two previews at once.
          await this.#forget(source.id, key);
          await rename(part, this.file(key)!);
          await this.#trim(key);
          return;
        }
      }
    }
    throw new Error(failure);
  }

  /** Removes earlier versions of a title's preview. */
  async #forget(id: number, newest: string): Promise<void> {
    for (const name of await readdir(this.#folder)) {
      if (name.startsWith(`${id}-`) && name.endsWith('.mp4') && name !== `${newest}.mp4`) {
        await rm(join(this.#folder, name), { force: true });
      }
    }
  }

  /** Removes the least used previews while they take more than the size limit. */
  async #trim(newest: string): Promise<void> {
    const files: { name: string; size: number; used: number }[] = [];
    for (const name of await readdir(this.#folder)) {
      if (!name.endsWith('.mp4')) continue;
      const info = await stat(join(this.#folder, name)).catch(() => null);
      if (info) files.push({ name, size: info.size, used: info.mtimeMs });
    }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files.sort((a, b) => a.used - b.used)) {
      if (total <= this.#config.previewCacheGb * 1024 ** 3) break;
      if (file.name === `${newest}.mp4`) continue;
      await rm(join(this.#folder, file.name), { force: true });
      total -= file.size;
    }
  }

  /** Runs FFmpeg and returns its error output, or an empty string on success. */
  #run(args: string[]): Promise<string> {
    return new Promise((resolve) => {
      const child = spawn(this.#config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 20 * 60_000 });
      this.#process = child;
      try {
        if (child.pid !== undefined) setPriority(child.pid, 15);
      } catch {
        // Lower priority is a courtesy.
      }
      const check = setInterval(() => {
        if (!this.#busy()) return;
        this.#interrupted = true;
        child.kill('SIGKILL');
      }, this.#checkMs);
      let errors = '';
      child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-2000)));
      const done = (failure: string) => {
        clearInterval(check);
        resolve(failure);
      };
      child.on('error', (error) => done(error.message));
      child.on('close', (code) => done(code === 0 ? '' : errors || `ffmpeg exited with ${code}`));
    });
  }
}
