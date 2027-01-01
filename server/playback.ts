import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Config } from './config.ts';
import { deviceArgs, encoderOrder, videoArgs, type Encoder, type Hardware } from './hardware.ts';
import { HttpError } from './http.ts';
import { behindServer, inputArgs, run, type AudioTrack } from './media.ts';

export interface Playable {
  id: number;
  path: string;
  duration: number;
  videoCodec: string;
  pixelFormat: string | null;
  height: number | null;
  audio: AudioTrack[];
  hdr?: boolean;
}

/** What the viewer's browser or app says it can play without help. */
export interface Capabilities {
  hevc?: boolean;
  av1?: boolean;
  /** MKV files, as native apps and TVs open them. Browsers cannot. */
  mkv?: boolean;
  /** Dolby Digital and Dolby Digital Plus sound. */
  ac3?: boolean;
  dts?: boolean;
}

/** Reads the capabilities from a request, ignoring anything unexpected. */
export function readCapabilities(value: unknown): Capabilities {
  const given = (typeof value === 'object' && value ? value : {}) as Record<string, unknown>;
  return {
    hevc: given.hevc === true,
    av1: given.av1 === true,
    mkv: given.mkv === true,
    ac3: given.ac3 === true,
    dts: given.dts === true,
  };
}

/** The qualities a viewer may choose for a converted stream, the height they cap and what they cost. */
export const QUALITIES = {
  '1080': { height: 1080, crf: 22, bitrate: 8 },
  '720': { height: 720, crf: 23, bitrate: 4 },
  '480': { height: 480, crf: 24, bitrate: 1.5 },
} as const;
export type Quality = keyof typeof QUALITIES;
export const isQuality = (value: unknown): value is Quality => typeof value === 'string' && Object.hasOwn(QUALITIES, value);

/**
 * A conversion that is far ahead of the viewer is paused with a signal. Windows has no such
 * signal (a kill there ends the process), so its conversions run on and the video behind the
 * viewer is deleted instead.
 */
export const canPauseConversions = (platform: NodeJS.Platform = process.platform) => platform !== 'win32';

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

  const dolby = caps.ac3 ? ['ac3', 'eac3'] : [];
  const modern = canCopyVideo(item, caps) || (item.videoCodec === 'av1' && caps.av1 === true);
  if (['.mp4', '.m4v', '.mov'].includes(extension)) {
    if (modern && audioIsDefault && (!audio || ['aac', 'mp3', ...dolby].includes(audio.codec))) {
      return { mode: 'direct' };
    }
  }
  if (extension === '.mkv' && caps.mkv && audioIsDefault) {
    const sound = ['aac', 'mp3', 'opus', 'vorbis', 'flac', ...dolby, ...(caps.dts ? ['dts'] : [])];
    if ((modern || item.videoCodec === 'vp9') && (!audio || sound.includes(audio.codec))) return { mode: 'direct' };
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
  encoder?: Encoder;
  device?: string;
  quality?: Quality;
}): string[] {
  const { item, start, audioIndex, copyVideo, output, encoder = 'software', device = '', quality = '1080' } = options;
  const video = copyVideo
    ? ['-c:v', 'copy', ...(item.videoCodec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    : [...videoArgs(encoder, QUALITIES[quality]),
        '-force_key_frames', 'expr:gte(t,n_forced*4)'];
  // HEVC has to travel in fragmented MP4; H.264 uses the widely supported TS segments.
  const fragmented = copyVideo && item.videoCodec === 'hevc';
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    // Convert faster than real time without filling the disk with the whole film at once, and
    // without reading the file from the network at full speed for everyone who starts together.
    '-readrate', '2',
    ...(copyVideo ? [] : deviceArgs(encoder, device)),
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
  convertsVideo: boolean;
  /** Where in the film the stream begins. */
  start: number;
  /** How far into the stream the viewer is, in seconds. */
  viewer: number;
  /** FFmpeg is paused because it is far enough ahead. */
  suspended: boolean;
}

/**
 * How much converted video to keep around each viewer. This bounds the disk space of a
 * stream to a few minutes, however long the film and however many people watch.
 */
export interface Window {
  ahead: number;
  behind: number;
}

export interface Segment {
  name: string;
  /** Seconds from the start of the stream to the end of this segment. */
  end: number;
}

export function playlistSegments(playlist: string): Segment[] {
  const segments: Segment[] = [];
  let end = 0;
  let length = 0;
  for (const line of playlist.split('\n')) {
    if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8)) || 0;
    else if (line.startsWith('seg') && HLS_FILE.test(line)) segments.push({ name: line, end: (end += length) });
  }
  return segments;
}

const IDLE_MS = 90_000;
const STALE_MS = 25_000;
export const HLS_FILE = /^(?:index\.m3u8|init\.mp4|seg\d{5}\.(?:ts|m4s))$/;

const report = (error: unknown) => console.error('Cleaning up converted video failed:', error);

export class Transcoder {
  #sessions = new Map<string, Session>();
  #config: Config;
  #root: string;
  #window: Window;
  #hardware: () => Hardware;
  #timers: NodeJS.Timeout[];
  /** Conversions for viewers that are not kept here, but need the same processor. */
  others: () => number = () => 0;
  /** Conversions being prepared: true when they convert video. */
  #starting = new Set<{ convertsVideo: boolean }>();
  /** The way of converting that last worked for each film. */
  #worked = new Map<number, Encoder>();
  #tidying = false;

  constructor(
    config: Config,
    window: Window = { ahead: 180, behind: 120 },
    hardware: () => Hardware = () => ({ available: false, message: '' }),
  ) {
    this.#config = config;
    this.#hardware = hardware;
    this.#window = window;
    this.#root = join(config.dataDir, 'transcodes');
    this.#timers = [
      // A failed clean-up is logged and tried again; it must never stop the server.
      setInterval(() => void this.#sweep().catch(report), 15_000),
      setInterval(() => void this.tidy().catch(report), 2_000),
    ];
    for (const timer of this.#timers) timer.unref();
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
    quality: Quality = '1080',
  ): Promise<{ sessionId: string; start: number; accelerated: boolean }> {
    // Seeking or switching audio replaces this player's previous conversion.
    if (replaces && this.touch(replaces, userId)) await this.stop(replaces);
    if (this.#full(!copyVideo)) {
      // Make room from a stream the same viewer has evidently abandoned.
      const stale = [...this.#sessions.values()].find(
        (s) => s.userId === userId && Date.now() - s.lastUsed > STALE_MS,
      );
      if (stale) await this.stop(stale.id);
    }
    if (this.#full(!copyVideo)) {
      throw new HttpError(
        503,
        copyVideo
          ? 'Too many people are watching right now. An administrator can raise the limit under Settings.'
          : 'The server is already converting as many videos as it can. Try again later, or play another title.',
      );
    }
    const reservation = { convertsVideo: !copyVideo };
    this.#starting.add(reservation);
    try {
      const start =
        copyVideo && position > 0
          ? await copyStart(this.#config, item.path, position).catch(() => position)
          : position;
      const wanted = encoderOrder(this.#hardware(), item.hdr === true);
      // What worked for this film before goes first, so a card that cannot do it all is not tried again each time.
      const worked = this.#worked.get(item.id);
      const order: Encoder[] = copyVideo
        ? ['software']
        : worked && wanted.includes(worked) ? [worked, ...wanted.filter((e) => e !== worked)] : wanted;
      for (const encoder of order) {
        const id = randomBytes(18).toString('base64url');
        const dir = join(this.#root, id);
        await mkdir(dir);
        const args = hlsArgs({
          item, start: position, audioIndex, copyVideo, output: dir, encoder, device: this.#config.vaapiDevice, quality,
        });
        const child = spawn(this.#config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        behindServer(child);
        const session: Session = {
          id, userId, itemId: item.id, dir, process: child, lastUsed: Date.now(), failed: null,
          convertsVideo: !copyVideo, start, viewer: 0, suspended: false,
        };
        let errors = '';
        child.stderr!.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-4000)));
        child.on('error', (error) => (session.failed = error.message));
        child.on('exit', (code) => {
          if (code && this.#sessions.has(id)) {
            session.failed = errors || `ffmpeg exited with ${code}`;
            console.error(`Conversion of item ${item.id} (${encoder}) failed:\n${session.failed}`);
          }
        });
        // From here the session itself counts against the limits.
        this.#sessions.set(id, session);
        this.#starting.delete(reservation);

        const playlist = join(dir, 'index.m3u8');
        const deadline = Date.now() + 30_000;
        let ready = false;
        while (!session.failed && this.#sessions.has(id) && Date.now() <= deadline) {
          if (await stat(playlist).catch(() => null)) {
            ready = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (ready) {
          if (!copyVideo) this.#worked.set(item.id, encoder);
          return { sessionId: id, start, accelerated: !copyVideo && encoder !== 'software' };
        }
        const replaced = !this.#sessions.has(id);
        if (!replaced) this.#starting.add(reservation);
        await this.stop(id);
        if (replaced) break;
      }
      throw new HttpError(500, 'The video could not be converted. The server log has the details.');
    } finally {
      this.#starting.delete(reservation);
    }
  }

  /** Sound-only conversion is cheap, so only video conversion has the strict limit. */
  /** True while a video is being converted for someone who is watching. */
  get converting(): boolean {
    return this.#starting.size > 0 || this.others() > 0 || [...this.#sessions.values()].some((session) => session.convertsVideo);
  }

  /** No further video can be converted now. */
  get crowded(): boolean {
    return this.#full(true);
  }

  #full(convertsVideo: boolean): boolean {
    const active = [...this.#sessions.values(), ...this.#starting];
    const others = this.others();
    if (active.length + others >= this.#config.maxStreams) return true;
    return convertsVideo && active.filter((s) => s.convertsVideo).length + others >= this.#config.maxTranscodes;
  }

  /** Records where the viewer is, in film time, and keeps the stream alive. */
  report(sessionId: string, userId: number, position: number): boolean {
    if (this.touch(sessionId, userId) === null) return false;
    const session = this.#sessions.get(sessionId)!;
    session.viewer = Math.max(0, position - session.start);
    return true;
  }

  /** Pauses conversions that are far ahead and deletes video that has been watched. */
  async tidy(): Promise<void> {
    if (this.#tidying) return;
    this.#tidying = true;
    try {
      for (const session of this.#sessions.values()) {
        const playlist = await readFile(join(session.dir, 'index.m3u8'), 'utf8').catch(() => null);
        if (playlist === null || !this.#sessions.has(session.id)) continue;
        const segments = playlistSegments(playlist);
        const child = session.process;
        if (canPauseConversions() && child.exitCode === null && child.signalCode === null) {
          const ahead = (segments.at(-1)?.end ?? 0) - session.viewer;
          if (!session.suspended && ahead > this.#window.ahead) {
            session.suspended = child.kill('SIGSTOP');
          } else if (session.suspended && ahead < (this.#window.ahead * 2) / 3) {
            session.suspended = !child.kill('SIGCONT');
          }
        }
        for (const segment of segments) {
          if (segment.end < session.viewer - this.#window.behind) {
            await rm(join(session.dir, segment.name), { force: true });
          }
        }
      }
    } finally {
      this.#tidying = false;
    }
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
    for (const timer of this.#timers) clearInterval(timer);
    await Promise.all([...this.#sessions.keys()].map((id) => this.stop(id)));
  }

  async #sweep(): Promise<void> {
    for (const session of this.#sessions.values()) {
      if (Date.now() - session.lastUsed > IDLE_MS) await this.stop(session.id);
    }
  }
}
