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

/** Technical release tags that mark where a title ends. */
const TAGS =
  /(?:^|\s)(?:480p|576p|720p|1080p|1080i|1440p|2160p|4k|uhd|hdr10?|dv|dovi|bluray|blu[ -]ray|bdrip|brrip|webrip|web[ -]?dl|web|hdtv|dvdrip|dvd[59]|remux|xvid|divx|x264|x265|h[ .]?264|h[ .]?265|hevc|avc|aac|ac3|eac3|dts|ddp?[ +]?5[ .]1|dd\+|atmos|truehd|proper|repack)(?=[\s-]|$).*$/i;

/**
 * Language and streaming service tags. They are matched as releases write them, in capitals,
 * so that ordinary words such as "Hun" in "Attila the Hun" are left alone.
 */
const MARKS = /(?:[\s-]+(?:HUN|HuN|ENG|GER|ROM|RoSub|ROSUB|RoDubbed|MULTI|MULTi|DUAL|AMZN|NF|DSNP|HMAX|ATVP|HULU|SKST|iNTERNAL|INTERNAL|COMPLETE))+[\s-]*$/;

export function cleanTitle(raw: string, afterMarker = false): string {
  const spaced = raw
    .replace(/[._]+/g, ' ')
    .replace(/\[[^\]]*\]|\{[^}]*\}|\btt\d{7,9}\b/gi, ' ')
    .replace(/\s+/g, ' ');
  const cut = spaced.replace(TAGS, ' ');
  // Marks are only removed from release names, or from the text after an episode number.
  const release = afterMarker || cut !== spaced;
  const text = release ? ` ${cut.trim()}`.replace(MARKS, ' ') : cut;
  return text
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

/** Where a season or episode number begins in a release name. */
const SEASON_MARK =
  /(?:^|[\s(\-])(?:s\d{1,2}(?:\s*e\d{1,3})*(?:\s*-\s*s?\d{1,2})?|seasons?\s*\d{1,2}|\d{1,2}\s*[ée]vad|[ée]vad\s*\d{1,2}|sez(?:on(?:ul)?)?\s*\d{1,2}|complete series|teljes sorozat)(?=$|[\s)\-])/i;

/** The name of a show from its folder, such as "Show.Name.S02.1080p.HUN-GROUP". */
export function parseShowName(name: string): MovieName {
  const spaced = name.replace(/[._]+/g, ' ');
  const mark = SEASON_MARK.exec(spaced);
  if (!mark || !spaced.slice(0, mark.index).trim()) return parseMovieName(name);
  const before = spaced.slice(0, mark.index);
  // A year may follow the season number instead of preceding it.
  const year = parseMovieName(before).year ?? parseMovieName(spaced).year;
  return { title: parseMovieName(before).title, year };
}

/** What follows an episode number, unless it is only release information. */
function episodeTitle(rest: string): string | null {
  const title = cleanTitle(rest, true).replace(/^r[ée]sz(?:$|\s+)/i, '');
  return /^(?:hun|eng|multi)?$/i.test(title) ? null : title;
}

export function parseEpisodeName(name: string, seasonFolder?: string): EpisodeName | null {
  const match =
    /s(\d{1,2})[\s._-]*e(\d{1,3})/i.exec(name) ??
    /(?<![\dx])(\d{1,2})x(\d{2,3})(?!\d)/i.exec(name) ??
    /(?<!\d)(\d{1,2})[\s._-]*[ée]vad[\s._-]*(\d{1,3})[\s._-]*r[ée]sz/i.exec(name);
  if (match) {
    const rest = name.slice(match.index + match[0].length).replace(/^(?:[\s._-]*e\d{1,3})+/i, '');
    return { season: Number(match[1]), episode: Number(match[2]), title: episodeTitle(rest) };
  }
  const season = seasonFolder ? parseSeasonFolder(seasonFolder) : null;
  const bare = /^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?!\d)(.*)$/i.exec(name);
  if (season !== null && bare) {
    return { season, episode: Number(bare[1]), title: episodeTitle(bare[2]!) };
  }
  return null;
}

export function parseSeasonFolder(name: string): number | null {
  const spaced = name.replace(/[._]+/g, ' ').trim();
  if (/^specials$/i.test(spaced)) return 0;
  const match =
    /^(?:season|series|sezon(?:ul)?|[ée]vad|s)[\s-]*(\d{1,2})$/i.exec(spaced) ??
    /(?:^|\s)(\d{1,2})\s*[ée]vad(?:$|\s)/i.exec(spaced) ??
    // A release folder that holds one season.
    /(?:^|\s)(?:s|season\s*)(\d{1,2})(?=$|\s(?!-))/i.exec(spaced);
  return match ? Number(match[1]) : null;
}

/** Folders that hold extras instead of the film or episodes themselves. */
export const isExtraFolder = (name: string) =>
  /^(?:extras?|extr[aá]k|bonus|b[oó]nusz|featurettes?|trailers?|el[oő]zetes(?:ek)?|samples?|proof|previews?|behind the scenes|deleted scenes|interviews|shorts|@eadir|lost\+found)$/i.test(
    name,
  );

/**
 * True for the samples, trailers and adverts that often come with a download.
 * Takes a file name without its extension.
 */
export function isExtraFile(name: string): boolean {
  return (
    // "sample-film", "film.sample", "film-sample2", "Film Trailer"
    /^sample(?:$|[\s._-])/i.test(name) ||
    /[\s._\-(\[](?:sample|trailer)(?:[\s._-]?\d{1,2})?[)\]]?$/i.test(name) ||
    // The suffixes Plex and Jellyfin use, which need the hyphen: "The Interview" is a film.
    /-(?:behindthescenes|deleted|deletedscene|featurette|interview|scene|short|clip|other|proof|preview)\d{0,2}$/i.test(
      name,
    ) ||
    /^(?:trailer|proof|preview|promo|rarbg(?:\.com)?|etrg|www\..+)$/i.test(name)
  );
}

/** A form of a title for comparing: no accents, punctuation or differences of case. */
export const comparable = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Letters that are written with a stroke or joined, and so do not come apart into a plain one. */
const PLAIN: Record<string, string> = { ø: 'o', đ: 'd', ł: 'l', ß: 'ss', æ: 'ae', œ: 'oe', '’': "'" };

/** Text as it is searched: no accents or differences of case. "Miután" becomes "miutan". */
export const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[øđłßæœ’]/g, (letter) => PLAIN[letter]!);

/** Finds an IMDb ID in a name or a pasted link, such as "Film (2001) {imdb-tt0123456}". */
export function findImdbId(text: string): string | null {
  return /(?<![a-z0-9])(tt\d{7,9})(?!\d)/i.exec(text)?.[1]?.toLowerCase() ?? null;
}
