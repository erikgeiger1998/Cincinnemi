import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { Config } from './config.ts';
import { run } from './media.ts';

export interface Hardware {
  available: boolean;
  /** Shown to the administrator. */
  message: string;
}

/** How video is converted: on the processor, or on the graphics card (VA-API). */
export type Encoder = 'software' | 'vaapi' | 'vaapi-hdr';

/**
 * Checks that the graphics card really can encode, by converting one second of test video.
 * VA-API covers Intel and AMD graphics on Linux.
 */
export async function detectHardware(config: Config): Promise<Hardware> {
  const no = (message: string): Hardware => ({ available: false, message });
  if (config.hwaccel === 'off') return no('Turned off.');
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
    return { available: true, message: `Working on ${device}.` };
  } catch (error) {
    const lines = String((error as { stderr?: string }).stderr ?? (error as Error).message).trim().split('\n');
    return no(`The test conversion failed: ${lines.at(-1)}`);
  }
}

/** The ways to try, best first. A later one is used when an earlier one fails. */
export function encoderOrder(hardware: Hardware, hdr: boolean): Encoder[] {
  if (!hardware.available) return ['software'];
  return hdr ? ['vaapi-hdr', 'vaapi', 'software'] : ['vaapi', 'software'];
}

/** FFmpeg arguments that go before the input. */
export function deviceArgs(encoder: Encoder, device: string): string[] {
  if (encoder === 'software') return [];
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
  // Frames decoded on the card pass straight through; others are uploaded first.
  const prepare =
    encoder === 'vaapi-hdr'
      ? 'format=p010|vaapi,hwupload,tonemap_vaapi=format=nv12:t=bt709:m=bt709:p=bt709'
      : 'format=nv12|vaapi,hwupload';
  return ['-vf', `${prepare},scale_vaapi=w=-2:h='min(${height},ih)':format=nv12`,
    '-c:v', 'h264_vaapi', '-b:v', `${Math.max(1, Math.round(bitrate * 0.75))}M`, ...limits];
}
