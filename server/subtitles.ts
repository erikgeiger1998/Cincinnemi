import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

/** Reads a subtitle file, falling back to a legacy encoding when it is not UTF-8. */
export function decodeSubtitle(bytes: Uint8Array, fallback: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(fallback).decode(bytes);
  }
}

const TIME = /(?:(\d{1,3}):)?(\d{2}):(\d{2})[.,](\d{3})/;
const TIMING = new RegExp(`^\\s*(${TIME.source})\\s*-->\\s*(${TIME.source})`);

function seconds(value: string): number {
  const [, h, m, s, ms] = TIME.exec(value)!;
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

function timestamp(value: number): string {
  const ms = Math.round(value * 1000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(
    Math.floor(ms / 1000) % 60,
  )}.${pad(ms % 1000, 3)}`;
}

/**
 * Turns SRT or WebVTT text into WebVTT, moving every cue earlier by `offset` seconds.
 * Converted streams start at zero, so subtitles must be shifted to match.
 */
export function toWebVtt(text: string, offset = 0): string {
  const output = ['WEBVTT', ''];
  for (const block of text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const index = lines.findIndex((line) => TIMING.test(line));
    if (index === -1) continue;
    const match = TIMING.exec(lines[index]!)!;
    const start = seconds(match[1]!) - offset;
    const end = seconds(match[6]!) - offset;
    const body = lines
      .slice(index + 1)
      .join('\n')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<\/?font[^>]*>/gi, '')
      .trim();
    if (end <= 0 || !body) continue;
    output.push(`${timestamp(Math.max(0, start))} --> ${timestamp(end)}`, body, '');
  }
  return output.join('\n');
}

export const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);

export async function readTextSubtitle(path: string, fallback: string): Promise<string> {
  return decodeSubtitle(await readFile(path), fallback);
}

export const needsConversion = (path: string) => ['.ass', '.ssa'].includes(extname(path).toLowerCase());
