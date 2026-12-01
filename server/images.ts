import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inputArgs, run } from './media.ts';

/** The widths wide pictures are served in: for a row of posters, and for a whole screen. */
export const WIDTHS = [640, 1920] as const;
const AT_ONCE = 2;

/**
 * Smaller copies of large artwork. Pictures as published can be 3840 pixels wide, which
 * televisions and phones are slow to unpack.
 */
export class Images {
  #ffmpeg: string;
  #folder: string;
  #making = new Map<string, Promise<string>>();
  #running = 0;
  #waiting: (() => void)[] = [];

  constructor(ffmpeg: string, dataDir: string) {
    this.#ffmpeg = ffmpeg;
    this.#folder = join(dataDir, 'thumbs');
  }

  async prepare(): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
  }

  /** The file to send for a picture at most `width` wide; the original if no copy can be made. */
  async sized(source: string, width: number): Promise<string> {
    const info = await stat(source).catch(() => null);
    if (!info) return source;
    const name = createHash('sha1').update(`${source}\n${info.size}\n${info.mtimeMs}\n${width}`).digest('hex');
    const file = join(this.#folder, `${name}.jpg`);
    if (await stat(file).catch(() => null)) return file;
    let making = this.#making.get(file);
    if (!making) {
      making = this.#make(source, file, width).finally(() => this.#making.delete(file));
      this.#making.set(file, making);
    }
    return making;
  }

  async #make(source: string, file: string, width: number): Promise<string> {
    // A page asks for many pictures together; only a few are worked on at a time.
    while (this.#running >= AT_ONCE) await new Promise<void>((next) => this.#waiting.push(next));
    this.#running++;
    const part = `${file}.${randomBytes(4).toString('hex')}.part`;
    try {
      await run(
        this.#ffmpeg,
        ['-v', 'error', '-nostdin', ...inputArgs(source), '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2`,
          '-q:v', '3', '-f', 'mjpeg', '-y', part],
        { timeout: 60_000 },
      );
      await rename(part, file);
      return file;
    } catch (error) {
      console.error('Making a smaller picture failed:', (error as Error).message);
      await rm(part, { force: true });
      return source;
    } finally {
      this.#running--;
      this.#waiting.shift()?.();
    }
  }
}
