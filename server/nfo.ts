/** Reads the small part of Kodi/Jellyfin .nfo files that the library shows. */
export interface Nfo {
  title?: string;
  year?: number;
  overview?: string;
  rating?: number;
  genres?: string[];
  imdbId?: string;
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const code = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return named[entity.toLowerCase()] ?? whole;
  });
}

function values(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  return [...xml.matchAll(pattern)]
    .map((m) => {
      const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(m[1]!);
      return (cdata ? cdata[1]! : decodeEntities(m[1]!)).trim();
    })
    .filter(Boolean);
}

export function parseNfo(xml: string): Nfo {
  // Cast entries have their own <title>-like fields, so drop them first.
  const body = xml.replace(/<actor>[\s\S]*?<\/actor>/g, '');
  const result: Nfo = {};
  const title = values(body, 'title')[0];
  if (title) result.title = title;
  const year = Number(values(body, 'year')[0]);
  if (year > 1800) result.year = year;
  const overview = values(body, 'plot')[0] ?? values(body, 'outline')[0];
  if (overview) result.overview = overview;
  const rating = Number(values(body, 'rating')[0] ?? values(body, 'value')[0]);
  if (rating > 0 && rating <= 10) result.rating = rating;
  const genres = values(body, 'genre');
  if (genres.length) result.genres = genres;
  const imdb =
    /<uniqueid[^>]*type=["']imdb["'][^>]*>\s*(tt\d{7,9})\s*</i.exec(body) ??
    /<(?:imdbid|imdb_id|id)>\s*(tt\d{7,9})\s*</i.exec(body);
  if (imdb) result.imdbId = imdb[1]!.toLowerCase();
  return result;
}
