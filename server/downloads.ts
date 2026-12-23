import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { deviceArgs, encoderOrder, videoArgs, type Encoder, type Hardware } from './hardware.ts';
import { HttpError } from './http.ts';
import { inputArgs } from './media.ts';

/** Smaller MP4 copies that play on phones and tablets without further conversion. */
const QUALITY = { height: 720, crf: 23, bitrate: 4 };
const KEEP_MS = 48 * 3_600_000;
const PER_USER = 5;
const SPARE_BYTES = 1024 ** 3;

export interface Source {
  id: number;
  path: string;
  duration: number;
  hdr: boolean;
  /** Position among the audio streams of this file. */
  audioIndex: number;
  /** Position among the audio tracks of all files of the title, which tells copies apart. */
  sound: number;
}

interface Copy {
  key: string;
  source: Source;
  status: 'waiting' | 'preparing' | 'ready' | 'failed';
  progress: number;
  size: number;
  readyAt: number;
  users: Set<number>;
  process?: ChildProcess;
}

export function copyArgs(source: Source, encoder: Encoder, device: string, output: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    ...deviceArgs(encoder, device),
    ...inputArgs(source.path),
    '-map', '0:V:0', '-map', `0:a:${source.audioIndex}?`, '-sn', '-dn',
    ...videoArgs(encoder, QUALITY),
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mp4', output,
  ];
}

/** Prepares copies one at a time, so that people who are watching stay first in line. */
export class Downloads {
  #config: Config;
  #hardware: () => Hardware;
  #folder: string;
  #copies = new Map<string, Copy>();
  #busy = false;
  #closed = false;
  #timer: NodeJS.Timeout;

  constructor(config: Config, hardware: () => Hardware) {
    this.#config = config;
    this.#hardware = hardware;
    this.#folder = join(config.dataDir, 'downloads');
    this.#timer = setInterval(() => {
      this.#expire().catch((error) => console.error('Removing old downloads failed:', error));
    }, 3_600_000);
    this.#timer.unref();
  }

  async prepare(): Promise<void> {
    await rm(this.#folder, { recursive: true, force: true });
    await mkdir(this.#folder, { recursive: true });
  }

  #file(copy: Copy): string {
    return join(this.#folder, `${copy.key}.mp4`);
  }

  #mine(userId: number, itemId: number): Copy | undefined {
    return [...this.#copies.values()].find((c) => c.source.id === itemId && c.users.has(userId));
  }

  status(userId: number, itemId: number) {
    const copy = this.#mine(userId, itemId);
    return copy ? { status: copy.status, progress: copy.progress, size: copy.size } : null;
  }

  path(userId: number, itemId: number): string {
    const copy = this.#mine(userId, itemId);
    if (copy?.status !== 'ready') throw new HttpError(404, 'That copy is not ready.');
    return this.#file(copy);
  }

  async request(userId: number, source: Source): Promise<void> {
    const key = `${source.id}-${source.sound}`;
    const existing = this.#copies.get(key);
    if (existing && existing.status !== 'failed') {
      existing.users.add(userId);
      return;
    }
    const mine = [...this.#copies.values()].filter((c) => c.users.has(userId) && c.status !== 'failed');
    if (mine.length >= PER_USER) {
      throw new HttpError(429, 'You have too many prepared downloads. Remove one first.');
    }
    const disk = await statfs(this.#folder);
    const waiting = [...this.#copies.values()].filter((c) => c.status === 'waiting' || c.status === 'preparing');
    const needed = [...waiting.map((c) => c.source), source]
      .reduce((sum, s) => sum + (s.duration * QUALITY.bitrate * 1_000_000) / 8, SPARE_BYTES);
    if (disk.bavail * disk.bsize < needed) {
      throw new HttpError(507, 'The server does not have enough free disk space for this copy.');
    }
    this.#copies.set(key, {
      key, source, status: 'waiting', progress: 0, size: 0, readyAt: 0, users: new Set([userId]),
    });
    void this.#work();
  }

  async cancel(userId: number, itemId: number): Promise<void> {
    const copy = this.#mine(userId, itemId);
    if (!copy) return;
    copy.users.delete(userId);
    if (!copy.users.size) await this.#discard(copy);
  }

  async cancelUser(userId: number): Promise<void> {
    for (const copy of [...this.#copies.values()]) {
      if (copy.users.delete(userId) && !copy.users.size) await this.#discard(copy);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearInterval(this.#timer);
    for (const copy of [...this.#copies.values()]) await this.#discard(copy);
  }

  async #discard(copy: Copy): Promise<void> {
    this.#copies.delete(copy.key);
    const child = copy.process;
    if (child && child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      await new Promise<void>((done) => {
        child.once('exit', () => done());
        child.kill('SIGKILL');
      });
    }
    await rm(this.#file(copy), { force: true });
    await rm(`${this.#file(copy)}.part`, { force: true });
  }

  async #expire(): Promise<void> {
    for (const copy of [...this.#copies.values()]) {
      if (copy.status === 'ready' && Date.now() - copy.readyAt > KEEP_MS) await this.#discard(copy);
    }
  }

  async #work(): Promise<void> {
    if (this.#busy || this.#closed) return;
    const copy = [...this.#copies.values()].find((c) => c.status === 'waiting');
    if (!copy) return;
    this.#busy = true;
    copy.status = 'preparing';
    try {
      const part = `${this.#file(copy)}.part`;
      let failure = '';
      for (const encoder of encoderOrder(this.#hardware(), copy.source.hdr)) {
        if (this.#copies.get(copy.key) !== copy) return;
        failure = await this.#convert(copy, copyArgs(copy.source, encoder, this.#config.vaapiDevice, part));
        if (!failure) break;
      }
      if (this.#copies.get(copy.key) !== copy) return;
      if (failure) throw new Error(failure);
      await rename(part, this.#file(copy));
      copy.size = (await stat(this.#file(copy))).size;
      copy.progress = 1;
      copy.readyAt = Date.now();
      copy.status = 'ready';
    } catch (error) {
      if (this.#copies.get(copy.key) === copy) {
        copy.status = 'failed';
        console.error(`Preparing a copy of item ${copy.source.id} failed:`, (error as Error).message);
      }
    } finally {
      this.#busy = false;
      void this.#work();
    }
  }

  /** Runs FFmpeg and returns its error output, or an empty string on success. */
  #convert(copy: Copy, args: string[]): Promise<string> {
    return new Promise((resolve) => {
      const child = spawn(this.#config.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      copy.process = child;
      try {
        if (child.pid !== undefined) setPriority(child.pid, 10);
      } catch {
        // Lower priority is a courtesy; the copy works without it.
      }
      let errors = '';
      child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-2000)));
      child.stdout.on('data', (chunk: Buffer) => {
        const time = [...String(chunk).matchAll(/out_time_us=(\d+)/g)].at(-1);
        if (time && copy.source.duration) {
          copy.progress = Math.min(0.99, Number(time[1]) / 1_000_000 / copy.source.duration);
        }
      });
      child.on('error', (error) => resolve(error.message));
      child.on('close', (code) => resolve(code === 0 ? '' : errors || `ffmpeg exited with ${code}`));
    });
  }
}

/** A Content-Disposition value that keeps accented titles readable. */
export function attachment(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'video';
  const plain = safe.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}
