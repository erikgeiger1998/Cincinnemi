export interface MovieName {
  title: string;
  year: number | null;
}

export interface EpisodeName {
  season: number;
  episode: number;
  title: string | null;
}

export const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.ts', '.m2ts', '.wmv', '.mpg', '.mpeg',
]);

/** Release tags that mark where a title ends. */
const TAGS =
  /(?:^|\s)(?:480p|576p|720p|1080p|1440p|2160p|4k|uhd|hdr10?|dv|bluray|blu ray|bdrip|brrip|webrip|web dl|webdl|web|hdtv|dvdrip|remux|x264|x265|h ?264|h ?265|hevc|avc|aac|ac3|eac3|dts|ddp?5 1|atmos|proper|repack)(?=\s|$).*$/i;

export function cleanTitle(raw: string): string {
  return raw
    .replace(/[._]+/g, ' ')
    .replace(/\[[^\]]*\]|\{[^}]*\}|\btt\d{7,9}\b/gi, ' ')
    .replace(TAGS, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–(]+|[\s\-–(]+$/g, '')
    .trim();
}

export function parseMovieName(name: string): MovieName {
  const spaced = name.replace(/[._]+/g, ' ');
  // Take the last plausible year so that titles such as "2001 A Space Odyssey (1968)" work.
  const years = [...spaced.matchAll(/(?<=[\s([])((?:19|20)\d{2})(?=$|[\s)\]])/g)];
  const last = years.at(-1);
  const title = cleanTitle(last ? spaced.slice(0, last.index) : spaced);
  return {
    title: title || cleanTitle(spaced) || name,
    year: last ? Number(last[1]) : null,
  };
}

export function parseEpisodeName(name: string, seasonFolder?: string): EpisodeName | null {
  const match =
    /s(\d{1,2})[\s._-]*e(\d{1,3})/i.exec(name) ?? /(?<![\dx])(\d{1,2})x(\d{2,3})(?!\d)/i.exec(name);
  if (match) {
    const rest = name.slice(match.index + match[0].length).replace(/^(?:[\s._-]*e\d{1,3})+/i, '');
    return { season: Number(match[1]), episode: Number(match[2]), title: cleanTitle(rest) || null };
  }
  const season = seasonFolder ? parseSeasonFolder(seasonFolder) : null;
  const bare = /^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?!\d)(.*)$/i.exec(name);
  if (season !== null && bare) {
    return { season, episode: Number(bare[1]), title: cleanTitle(bare[2]!) || null };
  }
  return null;
}

/** Finds an IMDb ID in a name or a pasted link, such as "Film (2001) {imdb-tt0123456}". */
export function findImdbId(text: string): string | null {
  return /(?<![a-z0-9])(tt\d{7,9})(?!\d)/i.exec(text)?.[1]?.toLowerCase() ?? null;
}

export function parseSeasonFolder(name: string): number | null {
  if (/^specials$/i.test(name)) return 0;
  const match = /^(?:season|series|sezon(?:ul)?|s)[\s._-]*(\d{1,2})$/i.exec(name);
  return match ? Number(match[1]) : null;
}
