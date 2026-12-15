import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { inputArgs, run } from './media.ts';

/** What is needed of a film to make its preview pictures. */
export interface Source {
  id: number;
  path: string;
  duration: number | null;
  width: number | null;
  height: number | null;
  signature: string | null;
}

export interface Sheets {
  /** Seconds between two pictures. */
  interval: number;
  /** Size of one picture, and how many fit on a sheet. */
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  sheets: number;
  /** Changes when the film does, so that browsers cache the sheets safely. */
  version: string;
}

const WIDTH = 200;
const COLUMNS = 10;
const ROWS = 10;
const MAX_PICTURES = 720;
const CACHE_BYTES = 1024 ** 3;
const RETRY_MS = 20_000;

/** The sheet size is even, as video encoders and scalers like it. */
const evenHeight = (source: Source) =>
  source.width && source.height ? Math.max(2, Math.round((WIDTH * source.height) / source.width / 2) * 2) : 112;

/**
 * Small pictures of a film at regular times, for showing where a viewer is going as they move
 * along the timeline. Each is the keyframe near its time, so that making them reads little of
 * the file, and they are made one film at a time, behind everything else, while nobody is
 * having a video converted.
 */
export class Thumbnails {
  #config: Config;
  #root: string;
  #busy: () => boolean;
  #queue: Source[] = [];
  #working = new Set<string>();
  #failed = new Map<string, number>();
  #running: Promise<void> | null = null;
  #closed = false;
  #wake: (() => void) | null = null;

  #retryMs: number;

  constructor(config: Config, busy: () => boolean = () => false, retryMs = RETRY_MS) {
    this.#config = config;
    this.#busy = busy;
    this.#retryMs = retryMs;
    this.#root = join(config.dataDir, 'thumbnails');
  }

  async prepare(): Promise<void> {
    await mkdir(this.#root, { recursive: true });
    // Anything half made by a server that stopped is started again later.
    for (const name of await readdir(this.#root)) {
      if (/\.(tmp|work)$/.test(name)) await rm(join(this.#root, name), { recursive: true, force: true });
    }
  }

  #name = (source: Source) => `${source.id}-${(source.signature ?? 'x').replace(/\W/g, '-')}`;

  /** The sheets of a film, or null while they are still being made. */
  async info(source: Source): Promise<Sheets | null> {
    const folder = join(this.#root, this.#name(source));
    const meta = await readFile(join(folder, 'meta.json'), 'utf8').catch(() => null);
    if (meta === null) return null;
    // Looked at lately, so they are the last to be removed.
    const now = new Date();
    void utimes(join(folder, 'meta.json'), now, now).catch(() => {});
    return { ...(JSON.parse(meta) as Omit<Sheets, 'version'>), version: this.#name(source) };
  }

  async sheet(source: Source, number: number): Promise<string | null> {
    const path = join(this.#root, this.#name(source), `sheet-${number}.jpg`);
    return (await stat(path).catch(() => null)) ? path : null;
  }

  /** Makes the pictures of a film in the background, unless it is already done or underway. */
  async request(source: Source): Promise<void> {
    const name = this.#name(source);
    const retry = this.#failed.get(name);
    if (this.#closed || this.#working.has(name) || (retry && retry > Date.now())) return;
    if (!source.duration || source.duration < 30 || (await this.info(source))) return;
    this.#working.add(name);
    this.#queue.push(source);
    this.#running ??= this.#drain().finally(() => (this.#running = null));
  }

  async #drain(): Promise<void> {
    while (this.#queue.length && !this.#closed) {
      await this.#idle();
      if (this.#closed) return;
      const source = this.#queue.shift()!;
      const name = this.#name(source);
      try {
        await this.#make(source, name);
        await this.#trim();
      } catch (error) {
        console.error(`Preview pictures of item ${source.id} could not be made:`, (error as Error).message);
        // Not tried again for a while, so that one bad file does not keep the server busy.
        this.#failed.set(name, Date.now() + 6 * 3_600_000);
      } finally {
        this.#working.delete(name);
      }
    }
  }

  /** Never compete with the people who are watching. */
  async #idle(): Promise<void> {
    while (this.#busy() && !this.#closed) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.#retryMs);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  async #make(source: Source, name: string): Promise<void> {
    const duration = source.duration!;
    const interval = Math.max(10, Math.ceil(duration / MAX_PICTURES));
    const count = Math.max(1, Math.floor(duration / interval));
    const height = evenHeight(source);
    const work = join(this.#root, `${name}.work`);
    const finished = join(this.#root, `${name}.tmp`);
    await rm(work, { recursive: true, force: true });
    await rm(finished, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    await mkdir(finished, { recursive: true });
    const file = (i: number) => join(work, `${String(i).padStart(4, '0')}.jpg`);
    try {
      let good = -1;
      for (let i = 0; i < count && !this.#closed; i++) {
        // Someone may have started watching halfway through a film.
        await this.#idle();
        if (this.#closed) break;
        // The keyframe at or before the time: seeking there reads only a little of the file.
        const at = Math.min(i * interval + interval / 2, Math.max(0, duration - 2));
        await run(
          this.#config.ffmpeg,
          ['-v', 'error', '-nostdin', '-threads', '1', '-noaccurate_seek', '-ss', at.toFixed(2), ...inputArgs(source.path),
            '-map', '0:V:0', '-an', '-sn', '-dn', '-frames:v', '1', '-vf', `scale=${WIDTH}:${height}`,
            '-q:v', '6', file(i)],
          { timeout: 60_000 },
        ).catch(() => {});
        if (await stat(file(i)).catch(() => null)) {
          // A picture that could not be taken is replaced by the one before it.
          for (let gap = good + 1; gap < i; gap++) await copyFile(good >= 0 ? file(good) : file(i), file(gap));
          good = i;
        } else if (good >= 0) await copyFile(file(good), file(i));
      }
      if (this.#closed) return;
      if (good < 0) throw new Error('no picture could be taken');
      // Pictures after the last good one repeat it.
      for (let i = good + 1; i < count; i++) await copyFile(file(good), file(i));
      await run(
        this.#config.ffmpeg,
        ['-v', 'error', '-nostdin', '-framerate', '1', '-start_number', '0', '-i', join(work, '%04d.jpg'),
          '-vf', `tile=${COLUMNS}x${ROWS}`, '-q:v', '6', '-start_number', '0', join(finished, 'sheet-%d.jpg')],
        { timeout: 120_000 },
      );
      const meta: Omit<Sheets, 'version'> = {
        interval, width: WIDTH, height, columns: COLUMNS, rows: ROWS, count,
        sheets: Math.ceil(count / (COLUMNS * ROWS)),
      };
      await writeFile(join(finished, 'meta.json'), JSON.stringify(meta));
      await rm(join(this.#root, name), { recursive: true, force: true });
      await rename(finished, join(this.#root, name));
    } finally {
      await rm(work, { recursive: true, force: true });
      await rm(finished, { recursive: true, force: true });
    }
  }

  /** Removes the pictures of films nobody has looked at for the longest, to stay within the limit. */
  async #trim(): Promise<void> {
    const entries: { path: string; size: number; used: number }[] = [];
    for (const name of await readdir(this.#root)) {
      if (/\.(tmp|work)$/.test(name)) continue;
      const folder = join(this.#root, name);
      const used = (await stat(join(folder, 'meta.json')).catch(() => null))?.mtimeMs ?? 0;
      let size = 0;
      for (const part of await readdir(folder).catch(() => [])) size += (await stat(join(folder, part)).catch(() => null))?.size ?? 0;
      entries.push({ path: folder, size, used });
    }
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of entries.sort((a, b) => a.used - b.used)) {
      if (total <= CACHE_BYTES) break;
      await rm(entry.path, { recursive: true, force: true });
      total -= entry.size;
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#queue.length = 0;
    this.#wake?.();
    await this.#running;
  }
}
