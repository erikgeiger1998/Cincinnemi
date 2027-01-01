import { spawn, type ChildProcess } from 'node:child_process';
import type { ServerResponse } from 'node:http';
import type { Config } from './config.ts';
import { deviceArgs, encoderOrder, videoArgs, type Encoder, type Hardware } from './hardware.ts';
import { behindServer, inputArgs } from './media.ts';
import { QUALITIES } from './playback.ts';

/** FFmpeg arguments for the picture of a film alone, small enough for a page to decode and draw. */
export function pictureArgs(path: string, at: number, encoder: Encoder = 'software', device = ''): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...deviceArgs(encoder, device),
    ...(at > 0 ? ['-ss', at.toFixed(3)] : []),
    ...inputArgs(path),
    '-map', '0:V:0', '-an', '-sn', '-dn',
    ...videoArgs(encoder, QUALITIES['720']),
    // Without B-frames the pictures arrive in the order they are shown.
    '-bf', '0', '-g', '48', '-fpsmax', '30',
    '-f', 'flv', '-flvflags', 'no_duration_filesize', 'pipe:1',
  ];
}

/**
 * The picture of a film for a page that draws it itself. An LG television shows either a video or an
 * HDMI input, never both, but it does show a drawing beside HDMI.
 */
export class PictureStreams {
  #config: Config;
  #hardware: () => Hardware;
  #running = new Map<string, { child: ChildProcess | null; stop: () => void }>();
  /** The way of converting that last worked for each film. */
  #worked = new Map<string, Encoder>();

  constructor(config: Config, hardware: () => Hardware) {
    this.#config = config;
    this.#hardware = hardware;
  }

  get count(): number {
    return this.#running.size;
  }

  /** Ends what this player was being sent: every jump in the film asks for a new stream. */
  stop(player: string): void {
    this.#running.get(player)?.stop();
  }

  send(player: string, res: ServerResponse, path: string, hdr: boolean, at: number): void {
    this.stop(player);
    const wanted = encoderOrder(this.#hardware(), hdr);
    const worked = this.#worked.get(path);
    const order = worked && wanted.includes(worked) ? [worked, ...wanted.filter((e) => e !== worked)] : wanted;
    const stream = {
      child: null as ChildProcess | null,
      stop: () => {
        if (this.#running.get(player) === stream) this.#running.delete(player);
        stream.child?.kill('SIGKILL');
        if (!res.writableFinished) res.destroy();
      },
    };
    this.#running.set(player, stream);
    res.on('close', stream.stop);

    const attempt = (index: number) => {
      const encoder = order[index]!;
      const child = spawn(this.#config.ffmpeg, pictureArgs(path, at, encoder, this.#config.vaapiDevice), {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      behindServer(child);
      stream.child = child;
      // A file header alone is no picture: a card that fails has often written that much.
      let held: Buffer[] | null = [];
      let size = 0;
      let errors = '';
      child.stderr!.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-4000)));
      child.stdout!.on('data', (chunk: Buffer) => {
        if (held) {
          held.push(chunk);
          size += chunk.length;
          if (size < 2048) return;
          this.#worked.set(path, encoder);
          this.#begin(res);
          chunk = Buffer.concat(held);
          held = null;
        }
        // The viewer's connection sets the pace: FFmpeg waits while nobody reads.
        if (!res.write(chunk)) {
          child.stdout!.pause();
          res.once('drain', () => child.stdout!.resume());
        }
      });
      child.on('error', (error) => (errors ||= error.message));
      child.on('close', (code) => {
        if (this.#running.get(player) !== stream) return;
        if (code !== 0) console.error(`Drawing ${path} (${encoder}) failed:\n${errors}`);
        if (code !== 0 && held && index + 1 < order.length) return attempt(index + 1);
        if (code !== 0) return stream.stop();
        if (held) {
          this.#begin(res);
          res.write(Buffer.concat(held));
        }
        res.end();
      });
    };
    attempt(0);
  }

  #begin(res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
  }

  close(): void {
    for (const stream of [...this.#running.values()]) stream.stop();
  }
}
