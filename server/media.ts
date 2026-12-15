import { execFile, type ChildProcess, type ExecFileOptionsWithStringEncoding } from 'node:child_process';
import { setPriority } from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Lets the server answer first. FFmpeg can use every core, and when it does the server
 * itself gets too little time to answer, which the viewers see as a frozen player and a
 * server that cannot be reached. At a lower priority, conversions take what is left over.
 */
export function behindServer(child: ChildProcess, niceness = 10): void {
  try {
    if (child.pid !== undefined) setPriority(child.pid, niceness);
  } catch {
    // Lower priority is a courtesy; the conversion works without it.
  }
}

/** Runs a program to the end and returns its output, behind the server. */
export function run(file: string, args: readonly string[], options: Omit<ExecFileOptionsWithStringEncoding, 'encoding'> = {}) {
  const call = execFileAsync(file, args, { ...options, encoding: 'utf8' });
  behindServer(call.child);
  return call;
}

export interface AudioTrack {
  /** Position among the audio streams, as used by ffmpeg's 0:a:N. */
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number;
  isDefault: boolean;
}

export interface SubtitleTrack {
  id: number;
  language: string | null;
  label: string;
  /** Set for files next to the video. */
  file?: string;
  /** Set for streams inside the video: position among the subtitle streams. */
  stream?: number;
  /** Only translates foreign dialogue. */
  forced?: boolean;
}

/** A part of a video the player can offer to skip, taken from its chapter names. */
export interface Marker {
  kind: 'intro' | 'credits';
  start: number;
  end: number;
}

interface RawChapter {
  start_time?: string;
  end_time?: string;
  tags?: Record<string, string>;
}

const INTRO = /^(intro|opening( credits| titles)?|title sequence|op|főcím)$/i;
const CREDITS = /^(end ?credits|closing credits|credits|outro|ending|ed|stáblista|vége ?főcím|generic final)$/i;

export function chapterMarkers(chapters: RawChapter[]): Marker[] {
  return chapters.flatMap((chapter) => {
    const title = chapter.tags?.title?.trim() ?? '';
    const kind = INTRO.test(title) ? 'intro' : CREDITS.test(title) ? 'credits' : null;
    const start = Number(chapter.start_time);
    const end = Number(chapter.end_time);
    return kind && end > start ? [{ kind, start, end } as Marker] : [];
  });
}

export interface Probe {
  /** High dynamic range, which needs tone mapping when converted. */
  hdr: boolean;
  markers: Marker[];
  duration: number;
  container: string;
  videoCodec: string;
  pixelFormat: string | null;
  width: number | null;
  height: number | null;
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  color_transfer?: string;
  width?: number;
  height?: number;
  channels?: number;
  tags?: Record<string, string>;
  disposition?: Record<string, number>;
}

/** Only local files may be opened, whatever a media file claims to reference. */
export const inputArgs = (path: string) => ['-protocol_whitelist', 'file,pipe,fd', '-i', `file:${path}`];

const TEXT_SUBTITLES = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);

export async function probe(ffprobe: string, path: string): Promise<Probe> {
  const { stdout } = await run(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', ...inputArgs(path)],
    { maxBuffer: 16 * 1024 * 1024, timeout: 60_000 },
  );
  const data = JSON.parse(stdout) as {
    streams?: RawStream[];
    chapters?: RawChapter[];
    format?: { duration?: string; format_name?: string };
  };
  const streams = data.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video?.codec_name) throw new Error('No video stream found.');

  const audio = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s, index) => ({
      index,
      codec: s.codec_name ?? 'unknown',
      language: s.tags?.language ?? null,
      title: s.tags?.title ?? null,
      channels: s.channels ?? 2,
      isDefault: s.disposition?.default === 1,
    }));

  const subtitles = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s, stream) => ({ s, stream }))
    // Picture-based subtitles (PGS, VobSub) cannot become text tracks.
    .filter(({ s }) => TEXT_SUBTITLES.has(s.codec_name ?? ''))
    .map(({ s, stream }) => ({
      id: 0,
      stream,
      language: s.tags?.language ?? null,
      label: s.tags?.title || s.tags?.language || `Track ${stream + 1}`,
      forced: s.disposition?.forced === 1,
    }));

  return {
    hdr: video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67',
    markers: chapterMarkers(data.chapters ?? []),
    duration: Number(data.format?.duration) || 0,
    container: data.format?.format_name ?? '',
    videoCodec: video.codec_name,
    pixelFormat: video.pix_fmt ?? null,
    width: video.width ?? null,
    height: video.height ?? null,
    audio,
    subtitles,
  };
}

/** Saves one frame as a JPEG, used when a title has no artwork. */
export async function grabFrame(ffmpeg: string, path: string, at: number, output: string): Promise<void> {
  await run(
    ffmpeg,
    ['-v', 'error', '-threads', '1', '-ss', at.toFixed(2), ...inputArgs(path), '-map', '0:V:0', '-frames:v', '1',
      '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', '-y', output],
    { timeout: 60_000 },
  );
}
