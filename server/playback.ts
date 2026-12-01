import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Config } from './config.ts';
import { HttpError } from './http.ts';
import { inputArgs, run, type AudioTrack } from './media.ts';

export interface Playable {
  id: number;
  path: string;
  duration: number;
  videoCodec: string;
  pixelFormat: string | null;
  height: number | null;
  audio: AudioTrack[];
}

/** What the viewer's browser says it can decode. */
export interface Capabilities {
  hevc?: boolean;
  av1?: boolean;
}

export type Plan = { mode: 'direct' } | { mode: 'hls'; copyVideo: boolean };

const EIGHT_BIT = new Set(['yuv420p', 'yuvj420p']);

export function canCopyVideo(item: Playable, caps: Capabilities): boolean {
  if (item.videoCodec === 'h264') return EIGHT_BIT.has(item.pixelFormat ?? '');
  return item.videoCodec === 'hevc' && caps.hevc === true;
}

export function planPlayback(item: Playable, audioIndex: number, caps: Capabilities): Plan {
  const extension = extname(item.path).toLowerCase();
  const audio = item.audio[audioIndex];
  // Browsers play the default track of a file; choosing another one needs a new stream.
  const defaultIndex = Math.max(0, item.audio.findIndex((track) => track.isDefault));
  const audioIsDefault = !audio || audioIndex === defaultIndex;

  if (['.mp4', '.m4v', '.mov'].includes(extension)) {
    const video = canCopyVideo(item, caps) || (item.videoCodec === 'av1' && caps.av1 === true);
    if (video && audioIsDefault && (!audio || ['aac', 'mp3'].includes(audio.codec))) {
      return { mode: 'direct' };
    }
  }
  if (extension === '.webm' && audioIsDefault) {
    const video = ['vp8', 'vp9'].includes(item.videoCodec) || (item.videoCodec === 'av1' && caps.av1);
    if (video && (!audio || ['opus', 'vorbis'].includes(audio.codec))) return { mode: 'direct' };
  }
  return { mode: 'hls', copyVideo: canCopyVideo(item, caps) };
}

export function hlsArgs(options: {
  item: Playable;
  start: number;
  audioIndex: number;
  copyVideo: boolean;
  output: string;
}): string[] {
  const { item, start, audioIndex, copyVideo, output } = options;
  const video = copyVideo
    ? ['-c:v', 'copy', ...(item.videoCodec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', '8M', '-bufsize', '16M',
        '-vf', "scale=-2:'min(1080,trunc(ih/2)*2)'", '-pix_fmt', 'yuv420p',
        '-force_key_frames', 'expr:gte(t,n_forced*4)'];
  // HEVC has to travel in fragmented MP4; H.264 uses the widely supported TS segments.
  const fragmented = copyVideo && item.videoCodec === 'hevc';
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    // Convert faster than real time without filling the disk with the whole film at once.
    '-readrate', '4',
    ...seekArgs(start, copyVideo),
    ...inputArgs(item.path),
    '-map', '0:V:0', '-map', `0:a:${audioIndex}?`, '-sn', '-dn',
    ...video,
    '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    '-max_muxing_queue_size', '1024',
    '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event', '-hls_list_size', '0',
    '-hls_flags', 'independent_segments+temp_file',
    ...(fragmented
      ? ['-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4',
          '-hls_segment_filename', join(output, 'seg%05d.m4s')]
      : ['-hls_segment_filename', join(output, 'seg%05d.ts')]),
    join(output, 'index.m3u8'),
  ];
}

/** Seeking without trimming keeps copied video and converted audio starting together. */
const seekArgs = (start: number, copyVideo: boolean) =>
  start > 0 ? [...(copyVideo ? ['-noaccurate_seek'] : []), '-ss', start.toFixed(3)] : [];

/**
 * Copied video can only begin on a keyframe, and where a seek lands differs between containers.
 * This performs the same seek as the conversion and reads the time of the first frame it yields,
 * so that the player and the subtitles know where the stream really starts.
 */
export async function copyStart(
  config: Pick<Config, 'ffmpeg' | 'ffprobe'>,
  path: string,
  at: number,
): Promise<number> {
  const options = { timeout: 30_000 };
  const [first, format] = await Promise.all([
    run(
      config.ffmpeg,
      ['-v', 'error', '-nostdin', ...seekArgs(at, true), ...inputArgs(path), '-map', '0:V:0',
        '-c:v', 'copy', '-frames:v', '1', '-copyts', '-f', 'framecrc', 'pipe:1'],
      options,
    ),
    run(
      config.ffprobe,
      ['-v', 'error', '-show_entries', 'format=start_time', '-of', 'csv=p=0', ...inputArgs(path)],
      options,
    ),
  ]);
  // framecrc prints the time base in a header, then "stream, dts, pts, duration, size, checksum".
  const base = /^#tb 0: (\d+)\/(\d+)/m.exec(first.stdout);
  const packet = /^0,\s*-?\d+,\s*(-?\d+),/m.exec(first.stdout);
  if (!base || !packet) return at;
  const time = (Number(packet[1]) * Number(base[1])) / Number(base[2]);
  return Math.max(0, time - (Number(format.stdout.trim()) || 0));
}

interface Session {
  id: string;
  userId: number;
  itemId: number;
  dir: string;
  process: ChildProcess;
  lastUsed: number;
  failed: string | null;
}

const IDLE_MS = 90_000;
const STALE_MS = 25_000;
export const HLS_FILE = /^(?:index\.m3u8|init\.mp4|seg\d{5}\.(?:ts|m4s))$/;

export class Transcoder {
  #sessions = new Map<string, Session>();
  #config: Config;
  #root: string;
  #timer: NodeJS.Timeout;
  #starting = 0;

  constructor(config: Config) {
    this.#config = config;
    this.#root = join(config.dataDir, 'transcodes');
    this.#timer = setInterval(() => void this.#sweep(), 15_000);
    this.#timer.unref();
  }

  async prepare(): Promise<void> {
    await rm(this.#root, { recursive: true, force: true });
    await mkdir(this.#root, { recursive: true });
  }

  async start(
    userId: number,
    item: Playable,
    position: number,
    audioIndex: number,
    copyVideo: boolean,
    replaces?: string,
  ): Promise<{ sessionId: string; start: number }> {
    // Seeking or switching audio replaces this player's previous conversion.
    if (replaces && this.touch(replaces, userId)) await this.stop(replaces);
    if (this.#full()) {
      // Make room from a stream the same viewer has evidently abandoned.
      const stale = [...this.#sessions.values()].find(
        (s) => s.userId === userId && Date.now() - s.lastUsed > STALE_MS,
      );
      if (stale) await this.stop(stale.id);
    }
    if (this.#full()) {
      throw new HttpError(503, 'The server is already converting as many videos as it is allowed to.');
    }
    this.#starting++;
    let reserved = true;
    const release = () => {
      if (reserved) this.#starting--;
      reserved = false;
    };
    try {
      const start =
        copyVideo && position > 0
          ? await copyStart(this.#config, item.path, position).catch(() => position)
          : position;
      const id = randomBytes(18).toString('base64url');
      const dir = join(this.#root, id);
      await mkdir(dir);
      const args = hlsArgs({ item, start: position, audioIndex, copyVideo, output: dir });
      const child = spawn(this.#config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      const session: Session = {
        id, userId, itemId: item.id, dir, process: child, lastUsed: Date.now(), failed: null,
      };
      let errors = '';
      child.stderr!.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-4000)));
      child.on('error', (error) => (session.failed = error.message));
      child.on('exit', (code) => {
        if (code && this.#sessions.has(id)) {
          session.failed = errors || `ffmpeg exited with ${code}`;
          console.error(`Conversion of item ${item.id} failed:\n${session.failed}`);
        }
      });
      this.#sessions.set(id, session);
      release();

      const playlist = join(dir, 'index.m3u8');
      const deadline = Date.now() + 30_000;
      while (!(await stat(playlist).catch(() => null))) {
        if (session.failed || !this.#sessions.has(id) || Date.now() > deadline) {
          await this.stop(id);
          throw new HttpError(500, 'The video could not be converted. The server log has the details.');
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return { sessionId: id, start };
    } finally {
      release();
    }
  }

  #full(): boolean {
    return this.#sessions.size + this.#starting >= this.#config.maxTranscodes;
  }

  /** Returns the folder of a session owned by this viewer and keeps it alive. */
  touch(sessionId: string, userId: number): string | null {
    const session = this.#sessions.get(sessionId);
    if (!session || session.userId !== userId) return null;
    session.lastUsed = Date.now();
    return session.dir;
  }

  async stop(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    this.#sessions.delete(sessionId);
    const child = session.process;
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGKILL');
      });
    }
    await rm(session.dir, { recursive: true, force: true });
  }

  async stopUser(userId: number): Promise<void> {
    for (const session of this.#sessions.values()) {
      if (session.userId === userId) await this.stop(session.id);
    }
  }

  async close(): Promise<void> {
    clearInterval(this.#timer);
    await Promise.all([...this.#sessions.keys()].map((id) => this.stop(id)));
  }

  async #sweep(): Promise<void> {
    for (const session of this.#sessions.values()) {
      if (Date.now() - session.lastUsed > IDLE_MS) await this.stop(session.id);
    }
  }
}
