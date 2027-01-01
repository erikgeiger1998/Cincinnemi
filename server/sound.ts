import { spawn, type ChildProcess } from 'node:child_process';
import type { ServerResponse } from 'node:http';

export const SOUND_RATE = 48_000;

/** FFmpeg arguments that turn one audio track, from a place in the film on, into plain stereo samples. */
export function soundArgs(path: string, audioIndex: number, at: number): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(at > 0 ? ['-ss', at.toFixed(3)] : []),
    '-i', path,
    '-map', `0:a:${audioIndex}`, '-vn', '-sn', '-dn',
    // Silence fills any gap, so that the number of samples always tells the time in the film.
    '-af', 'aresample=async=1:first_pts=0',
    '-ac', '2', '-ar', String(SOUND_RATE), '-f', 's16le', 'pipe:1',
  ];
}

/**
 * The sound of a film by itself. A television that shows a film beside an HDMI input can only do so
 * while the film is silent, so the player fetches the sound here and plays it in step.
 * The viewer's connection sets the pace: FFmpeg waits while nobody reads.
 */
export class SoundStreams {
  #ffmpeg: string;
  #running = new Map<number, ChildProcess[]>();

  constructor(ffmpeg: string) {
    this.#ffmpeg = ffmpeg;
  }

  send(userId: number, res: ServerResponse, path: string, audioIndex: number, at: number): void {
    const mine = this.#running.get(userId) ?? [];
    this.#running.set(userId, mine);
    // Every jump in the film opens a new one; a few may overlap, or play on other devices.
    while (mine.length >= 3) mine.shift()!.kill('SIGKILL');
    const child = spawn(this.#ffmpeg, soundArgs(path, audioIndex, at), { stdio: ['ignore', 'pipe', 'ignore'] });
    mine.push(child);
    const forget = () => {
      const place = mine.indexOf(child);
      if (place >= 0) mine.splice(place, 1);
      if (!mine.length && this.#running.get(userId) === mine) this.#running.delete(userId);
    };
    child.on('error', () => {
      forget();
      res.destroy();
    });
    child.on('close', (code) => {
      forget();
      // Only a whole track ends well, so that the player can tell a failure from the end of the film.
      if (code === 0) res.end();
      else res.destroy();
    });
    res.on('close', () => child.kill('SIGKILL'));
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    child.stdout!.pipe(res, { end: false });
  }

  close(): void {
    for (const children of this.#running.values()) for (const child of children) child.kill('SIGKILL');
  }
}
