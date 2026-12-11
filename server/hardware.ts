import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { Config } from './config.ts';
import { run } from './media.ts';

/** The kinds of graphics hardware that can convert video: VA-API on Linux, the others on Windows. */
export type Kind = 'vaapi' | 'nvenc' | 'qsv' | 'amf';

export interface Hardware {
  available: boolean;
  /** Shown to the administrator. */
  message: string;
  /** Which kind works. Left out, a working card means VA-API. */
  kind?: Kind;
}

/** How video is converted: on the processor, or on the graphics card. */
/**
 * vaapi: the card decodes, scales and encodes. vaapi-hdr: the same, with tone mapping.
 * vaapi-dl: the card decodes and encodes, the processor only scales. vaapi-soft: the processor
 * decodes and scales, the card encodes. Some cards cannot scale 10-bit video (most 4K films), so
 * the later ones keep the work off the processor as far as the card allows.
 */
export type Encoder = 'software' | 'vaapi' | 'vaapi-hdr' | 'vaapi-dl' | 'vaapi-soft' | 'nvenc' | 'qsv' | 'amf';

/** What each Windows card maker calls its encoder, in the order they are tried. */
const WINDOWS_CARDS: { kind: Kind; encoder: string; name: string }[] = [
  { kind: 'nvenc', encoder: 'h264_nvenc', name: 'NVIDIA' },
  { kind: 'qsv', encoder: 'h264_qsv', name: 'Intel' },
  { kind: 'amf', encoder: 'h264_amf', name: 'AMD' },
];

/** Finds a graphics card on Windows by trying each maker's encoder on one second of test video. */
async function detectWindowsCard(config: Config, test: typeof run): Promise<Hardware> {
  const tried: string[] = [];
  for (const card of WINDOWS_CARDS) {
    try {
      await test(
        config.ffmpeg,
        ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1',
          '-pix_fmt', 'yuv420p', '-c:v', card.encoder, '-f', 'null', '-'],
        { timeout: 30_000 },
      );
      return { available: true, kind: card.kind, message: `Working on the ${card.name} graphics card.` };
    } catch {
      tried.push(card.name);
    }
  }
  return { available: false, message: `No supported graphics card found (tried ${tried.join(', ')}).` };
}

/**
 * Checks that the graphics card really can encode, by converting one second of test video.
 * VA-API covers Intel and AMD graphics on Linux; on Windows NVIDIA, Intel and AMD cards each
 * have their own encoder.
 */
export async function detectHardware(
  config: Config,
  platform: NodeJS.Platform = process.platform,
  test: typeof run = run,
): Promise<Hardware> {
  const no = (message: string): Hardware => ({ available: false, message });
  if (config.hwaccel === 'off') return no('Turned off.');
  if (platform === 'win32') return detectWindowsCard(config, test);
  const device = config.vaapiDevice;
  try {
    await access(device, constants.R_OK | constants.W_OK);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? no(`No graphics device at ${device}.`)
      : no(`The server is not allowed to use ${device}.`);
  }
  try {
    await run(
      config.ffmpeg,
      ['-v', 'error', '-nostdin', '-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va',
        '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=1', '-vf', 'format=nv12,hwupload',
        '-c:v', 'h264_vaapi', '-f', 'null', '-'],
      { timeout: 30_000 },
    );
    return { available: true, kind: 'vaapi', message: `Working on ${device}.` };
  } catch (error) {
    const lines = String((error as { stderr?: string }).stderr ?? (error as Error).message).trim().split('\n');
    return no(`The test conversion failed: ${lines.at(-1)}`);
  }
}

/** The ways to try, best first. A later one is used when an earlier one fails. */
export function encoderOrder(hardware: Hardware, hdr: boolean): Encoder[] {
  if (!hardware.available) return ['software'];
  const kind = hardware.kind ?? 'vaapi';
  if (kind !== 'vaapi') return [kind, 'software'];
  return hdr
    ? ['vaapi-hdr', 'vaapi', 'vaapi-dl', 'vaapi-soft', 'software']
    : ['vaapi', 'vaapi-dl', 'vaapi-soft', 'software'];
}

/** FFmpeg arguments that go before the input. */
export function deviceArgs(encoder: Encoder, device: string): string[] {
  if (encoder === 'software') return [];
  // On Windows the card decodes too when it can, and the frames come back to the encoder.
  if (encoder === 'nvenc' || encoder === 'qsv' || encoder === 'amf') return ['-hwaccel', 'auto'];
  if (encoder === 'vaapi-soft') return ['-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va'];
  return ['-init_hw_device', `vaapi=va:${device}`, '-filter_hw_device', 'va', '-hwaccel', 'vaapi',
    '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi'];
}

export function videoArgs(encoder: Encoder, quality: { height: number; crf: number; bitrate: number }): string[] {
  const { height, crf, bitrate } = quality;
  const limits = ['-maxrate', `${bitrate}M`, '-bufsize', `${bitrate * 2}M`];
  if (encoder === 'software') {
    return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), ...limits,
      '-vf', `scale=-2:'min(${height},trunc(ih/2)*2)'`, '-pix_fmt', 'yuv420p'];
  }
  const scale = `scale=-2:'min(${height},trunc(ih/2)*2)'`;
  if (encoder === 'nvenc') {
    return ['-vf', `${scale},format=yuv420p`, '-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(crf),
      '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
  }
  if (encoder === 'qsv') {
    return ['-vf', `${scale},format=nv12`, '-c:v', 'h264_qsv', '-preset', 'veryfast',
      '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
  }
  if (encoder === 'amf') {
    return ['-vf', `${scale},format=yuv420p`, '-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'vbr_peak',
      '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
  }
  const encode = ['-c:v', 'h264_vaapi', '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
  if (encoder === 'vaapi-dl') return ['-vf', `hwdownload,format=p010le|nv12,${scale},format=nv12,hwupload`, ...encode];
  if (encoder === 'vaapi-soft') return ['-vf', `${scale},format=nv12,hwupload`, ...encode];
  // Frames decoded on the card pass straight through; others are uploaded first.
  const prepare =
    encoder === 'vaapi-hdr'
      ? 'format=p010|vaapi,hwupload,tonemap_vaapi=format=nv12:t=bt709:m=bt709:p=bt709'
      : 'format=nv12|vaapi,hwupload';
  return ['-vf', `${prepare},scale_vaapi=w=-2:h='min(${height},ih)':format=nv12`,
    '-c:v', 'h264_vaapi', '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
}
