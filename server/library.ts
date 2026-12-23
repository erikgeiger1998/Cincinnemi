import type { Db } from './db.ts';
import type { AudioTrack, SubtitleTrack } from './media.ts';
import { languageKey } from './languages.ts';
import { fold } from './names.ts';

export interface ItemRow {
  id: number;
  kind: 'movie' | 'show' | 'episode';
  path: string | null;
  parent_id: number | null;
  season: number | null;
  episode: number | null;
  title: string;
  year: number | null;
  overview: string | null;
  genres: string | null;
  rating: number | null;
  poster: string | null;
  backdrop: string | null;
  duration: number | null;
  video_codec: string | null;
  pixel_format: string | null;
  width: number | null;
  height: number | null;
  audio: string | null;
  subtitles: string | null;
  signature: string | null;
  added_at: number;
  /** 1 when it arrived after the library was first filled. */
  later: number;
  position: number | null;
  watched: number | null;
  hidden: number | null;
  show_title: string | null;
  show_poster: string | null;
  show_backdrop: string | null;
  listed_at: number | null;
  reaction: number | null;
  people: string | null;
  chapters: string | null;
  logo: string | null;
  trailer: string | null;
  hdr: number;
  tmdb_id: number | null;
  imdb_id: string | null;
  /** The audio tracks of the item's other files: a list of lists. */
  other_audio: string | null;
  collection_id: number | null;
  released: string | null;
}

/**
 * Every query binds the viewer's id once. It selects their watch progress, list, ratings
 * and the language their profile shows titles in.
 */
const SELECT = `
  WITH viewer AS (
    SELECT id, COALESCE(json_extract(preferences, '$.appLanguage'), '') AS language
    FROM users WHERE id = ?
  )
  SELECT items.*, progress.position, progress.watched, progress.hidden,
    COALESCE(text.title, items.title) AS title,
    COALESCE(text.overview, items.overview) AS overview,
    COALESCE(text.genres, items.genres) AS genres,
    COALESCE(text.logo, items.logo) AS logo,
    COALESCE(text.trailer, items.trailer) AS trailer,
    COALESCE(show_text.title, show.title) AS show_title,
    show.poster AS show_poster, show.backdrop AS show_backdrop,
    my_list.added_at AS listed_at, reactions.value AS reaction,
    (SELECT json_group_array(json(audio)) FROM versions WHERE item_id = items.id) AS other_audio,
    items.added_at > (SELECT MIN(added_at) FROM items) + 86400000 AS later
  FROM items
  CROSS JOIN viewer
  LEFT JOIN progress ON progress.item_id = items.id AND progress.user_id = viewer.id
  LEFT JOIN my_list ON my_list.item_id = items.id AND my_list.user_id = viewer.id
  LEFT JOIN reactions ON reactions.item_id = items.id AND reactions.user_id = viewer.id
  LEFT JOIN items AS show ON show.id = items.parent_id
  LEFT JOIN translations AS text ON text.item_id = items.id AND text.language = viewer.language
  LEFT JOIN translations AS show_text ON show_text.item_id = show.id AND show_text.language = viewer.language`;

const TOP_DAYS = 30;
const NEW_FOR_MS = 14 * 86_400_000;
const CATEGORY_ROWS = 14;
const TITLES = `WHERE items.kind IN ('movie', 'show')`;

export interface Row {
  /** Tells the interface how to name and draw the row. */
  key: 'continue' | 'list' | 'top' | 'new-movies' | 'new-shows' | 'because' | 'rated' | 'again' | 'genre';
  title: string;
  values?: Record<string, string>;
  items: Card[];
}

export const WATCHED_AT = 0.92;
const RESUME_AFTER = 30;

export function toCard(row: ItemRow) {
  const poster = row.poster ?? row.show_poster;
  const backdrop = row.backdrop ?? row.show_backdrop;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    year: row.year,
    overview: row.overview,
    genres: row.genres ? (JSON.parse(row.genres) as string[]) : [],
    /** The languages spoken in the video, as short codes. */
    languages: spokenLanguages(row),
    rating: row.rating,
    duration: row.duration,
    height: row.height,
    logo: row.logo ? `/api/images/${row.id}/logo?v=${version(row.logo)}` : null,
    /** A YouTube video id. */
    trailer: row.trailer,
    poster: poster ? `/api/images/${row.id}/poster?v=${version(poster)}` : null,
    backdrop: backdrop ? `/api/images/${row.id}/backdrop?v=${version(backdrop)}&w=1920` : null,
    /** The same picture, small enough for a row. */
    thumb: backdrop ? `/api/images/${row.id}/backdrop?v=${version(backdrop)}&w=640` : null,
    position: row.position ?? 0,
    watched: row.watched === 1,
    inList: row.listed_at !== null,
    reaction: row.reaction ?? 0,
    // The first filling of a library is not news.
    isNew: row.later === 1 && Date.now() - row.added_at < NEW_FOR_MS,
    collectionId: row.collection_id,
    showId: row.parent_id,
    showTitle: row.show_title,
    season: row.season,
    episode: row.episode,
  };
}

function spokenLanguages(row: ItemRow): string[] {
  const others = (JSON.parse(row.other_audio ?? '[]') as (AudioTrack[] | null)[]).flatMap((tracks) => tracks ?? []);
  const codes = [...audioTracks(row), ...others]
    .map((track) => languageKey(track.language))
    .filter((code) => code && code !== 'und');
  return [...new Set(codes)];
}

/** Changes when the artwork file changes, so browsers can cache images safely. */
export function version(path: string): string {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
}

export type Card = ReturnType<typeof toCard>;

export class Library {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  #query(userId: number, tail: string, ...params: (string | number)[]): ItemRow[] {
    const rows = this.#db.prepare(`${SELECT} ${tail}`).all(userId, ...params);
    return rows as unknown as ItemRow[];
  }

  item(userId: number, id: number): ItemRow | undefined {
    return this.#query(userId, 'WHERE items.id = ?', id)[0];
  }

  list(userId: number, kind: 'movie' | 'show'): Card[] {
    const sortKey = (card: Card) => card.title.replace(/^(the|a|az) /i, '');
    return this.#query(userId, 'WHERE items.kind = ?', kind)
      .map(toCard)
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true }));
  }

  search(userId: number, text: string): Card[] {
    // Accents and differences of case do not count, in the query or in what it finds.
    const wanted = fold(text);
    if (!wanted) return [];
    const has = (value: string) => `instr(fold(${value}), ?) > 0`;
    // A title is found by its name in the viewer's language, as filed, or in its own language.
    const named = `(${has('items.title')} OR ${has('text.title')} OR ${has('items.original_title')})`;
    // Genres, actors and directors find movies and shows too.
    const tail = `WHERE (items.kind != 'episode' AND (${named}
          OR ${has('COALESCE(text.genres, items.genres)')}
          OR EXISTS (SELECT 1 FROM json_tree(items.people) WHERE type = 'text' AND ${has('value')})))
          OR (items.kind = 'episode' AND ${named})
       ORDER BY items.kind = 'episode', fold(COALESCE(text.title, items.title)) LIMIT 60`;
    return this.#query(userId, tail, ...Array<string>(tail.split('?').length - 1).fill(wanted)).map(toCard);
  }

  episodes(userId: number, showId: number): ItemRow[] {
    return this.#query(userId, 'WHERE items.parent_id = ? ORDER BY season, episode, items.id', showId);
  }

  nextEpisode(userId: number, item: ItemRow): ItemRow | undefined {
    if (!item.parent_id) return undefined;
    const all = this.episodes(userId, item.parent_id);
    const index = all.findIndex((episode) => episode.id === item.id);
    // Skip other files holding the same episode.
    return all.slice(index + 1).find((e) => e.season !== item.season || e.episode !== item.episode);
  }

  /** Names, descriptions and posters of a show's seasons, in the viewer's language. */
  seasons(userId: number, showId: number) {
    const rows = this.#db
      .prepare(
        `WITH viewer AS (
           SELECT COALESCE(json_extract(preferences, '$.appLanguage'), '') AS language FROM users WHERE id = ?
         )
         SELECT base.season, COALESCE(local.name, base.name) AS name,
           COALESCE(local.overview, base.overview) AS overview, COALESCE(local.poster, base.poster) AS poster
         FROM seasons AS base
         CROSS JOIN viewer
         LEFT JOIN seasons AS local ON local.show_id = base.show_id AND local.season = base.season
           AND local.language = viewer.language AND viewer.language != ''
         WHERE base.show_id = ? AND base.language = ''
           AND base.season IN (SELECT season FROM items WHERE parent_id = base.show_id)
         ORDER BY base.season`,
      )
      .all(userId, showId) as { season: number; name: string | null; overview: string | null; poster: string | null }[];
    return rows.map((row) => ({
      ...row,
      poster: row.poster ? `/api/images/${showId}/season-${row.season}?v=${version(row.poster)}` : null,
    }));
  }

  /** The file behind a season poster. */
  seasonPoster(userId: number, showId: number, season: number): string | null {
    const row = this.#db
      .prepare(
        `SELECT seasons.poster FROM seasons JOIN users ON users.id = ?
         WHERE show_id = ? AND season = ? AND poster IS NOT NULL
           AND language IN ('', COALESCE(json_extract(users.preferences, '$.appLanguage'), ''))
         ORDER BY language DESC LIMIT 1`,
      )
      .get(userId, showId, season) as { poster: string } | undefined;
    return row?.poster ?? null;
  }

  /** The episode a show's play button should start. */
  upNext(userId: number, showId: number): ItemRow | undefined {
    const all = this.episodes(userId, showId);
    const latest = this.#db
      .prepare(
        `SELECT item_id, position FROM progress JOIN items ON items.id = progress.item_id
         WHERE user_id = ? AND parent_id = ? ORDER BY updated_at DESC, item_id DESC LIMIT 1`,
      )
      .get(userId, showId) as { item_id: number; position: number } | undefined;
    const current = latest && all.find((episode) => episode.id === latest.item_id);
    if (current) {
      if (latest!.position > 0) return current;
      const next = this.nextEpisode(userId, current);
      if (next) return next;
    }
    // Specials come last when nothing has been watched yet.
    return all.find((e) => !e.watched && e.season !== 0) ?? all.find((e) => !e.watched) ?? all[0];
  }

  continueWatching(userId: number): Card[] {
    const recent = this.#query(
      userId,
      'WHERE progress.user_id IS NOT NULL ORDER BY progress.updated_at DESC, items.id DESC LIMIT 200',
    );
    const shows = new Set<number>();
    /** Collections that already have their film in the row. */
    const series = new Set<number>();
    const cards: Card[] = [];
    for (const row of recent) {
      if (row.kind === 'movie') {
        const taken = row.collection_id !== null && series.has(row.collection_id);
        if (row.collection_id !== null) series.add(row.collection_id);
        if (!row.hidden && (row.position ?? 0) >= RESUME_AFTER) {
          cards.push(toCard(row));
        } else if (!taken && !row.hidden && row.watched && !row.position) {
          // Finishing one film of a collection offers the next, as with episodes.
          const next = this.nextInCollection(userId, row);
          if (next && !next.watched && !next.position) cards.push(toCard(next));
        }
      } else if (row.parent_id && !shows.has(row.parent_id)) {
        shows.add(row.parent_id);
        if (row.hidden) continue;
        if ((row.position ?? 0) >= RESUME_AFTER) cards.push(toCard(row));
        else if (!row.position && row.watched) {
          const next = this.nextEpisode(userId, row);
          if (next && !next.watched) cards.push(toCard(next));
        }
      }
      if (cards.length === 20) break;
    }
    return cards;
  }

  myList(userId: number): Card[] {
    return this.#query(userId, 'WHERE my_list.added_at IS NOT NULL ORDER BY my_list.added_at DESC, items.id DESC').map(toCard);
  }

  setListed(userId: number, itemId: number, listed: boolean): void {
    if (listed) {
      this.#db
        .prepare('INSERT OR IGNORE INTO my_list (user_id, item_id, added_at) VALUES (?, ?, ?)')
        .run(userId, itemId, Date.now());
    } else this.#db.prepare('DELETE FROM my_list WHERE user_id = ? AND item_id = ?').run(userId, itemId);
  }

  setReaction(userId: number, itemId: number, value: -1 | 0 | 1): void {
    if (value === 0) {
      this.#db.prepare('DELETE FROM reactions WHERE user_id = ? AND item_id = ?').run(userId, itemId);
    } else {
      this.#db
        .prepare(
          `INSERT INTO reactions (user_id, item_id, value) VALUES (?, ?, ?)
           ON CONFLICT(user_id, item_id) DO UPDATE SET value = excluded.value`,
        )
        .run(userId, itemId, value);
    }
  }

  /** Titles that share genres, actors or directors with one title, closest first. */
  #similar(source: ItemRow, titles: ItemRow[]): ItemRow[] {
    const features = (row: ItemRow) => {
      const people = JSON.parse(row.people ?? '{}') as { cast?: string[]; directors?: string[] };
      return {
        genres: new Set(row.genres ? (JSON.parse(row.genres) as string[]) : []),
        people: new Set([...(people.cast ?? []), ...(people.directors ?? [])]),
      };
    };
    const wanted = features(source);
    return titles
      .filter((row) => row.id !== source.id && row.reaction !== -1)
      .map((row) => {
        const other = features(row);
        const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length;
        return { row, score: shared(wanted.genres, other.genres) * 2 + shared(wanted.people, other.people) * 3 };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || (b.row.rating ?? 0) - (a.row.rating ?? 0))
      .map((entry) => entry.row);
  }

  /** One movie or show picked at random, preferring what the viewer has not seen. */
  surprise(userId: number): Card | undefined {
    const [row] = this.#query(
      userId,
      `${TITLES} AND COALESCE(reactions.value, 0) != -1
       ORDER BY COALESCE(progress.watched, 0), random() LIMIT 1`,
    );
    return row && toCard(row);
  }

  similar(userId: number, source: ItemRow): Card[] {
    return this.#similar(source, this.#query(userId, TITLES)).slice(0, 12).map(toCard);
  }

  /** The films of a collection in the order they came out. */
  #films(userId: number, collectionId: number): ItemRow[] {
    return this.#query(
      userId,
      `WHERE items.kind = 'movie' AND items.collection_id = ?
       ORDER BY COALESCE(items.released, items.year || '-99'), items.title`,
      collectionId,
    );
  }

  /** The film that follows this one in its collection. */
  nextInCollection(userId: number, item: ItemRow): ItemRow | undefined {
    if (item.kind !== 'movie' || !item.collection_id) return undefined;
    const films = this.#films(userId, item.collection_id);
    return films[films.findIndex((film) => film.id === item.id) + 1];
  }

  /** One collection with its films, or nothing when fewer than two of them are here. */
  collection(userId: number, id: number) {
    const films = this.#films(userId, id);
    if (films.length < 2) return undefined;
    const text = this.#db
      .prepare(
        `WITH viewer AS (
           SELECT COALESCE(json_extract(preferences, '$.appLanguage'), '') AS language FROM users WHERE id = ?
         )
         SELECT COALESCE(local.name, base.name) AS name, COALESCE(local.overview, base.overview) AS overview,
           COALESCE(local.poster, base.poster) AS poster, base.backdrop
         FROM viewer
         LEFT JOIN collections AS base ON base.id = ? AND base.language = ''
         LEFT JOIN collections AS local ON local.id = ? AND local.language = viewer.language AND viewer.language != ''`,
      )
      .get(userId, id, id) as { name: string | null; overview: string | null; poster: string | null; backdrop: string | null };
    // The film to watch now: one left halfway, else the first one not seen.
    const upNext =
      films.find((film) => (film.position ?? 0) >= RESUME_AFTER) ?? films.find((film) => !film.watched) ?? films[0]!;
    const cards = films.map(toCard);
    const art = (path: string | null, kind: 'poster' | 'backdrop') =>
      path ? `/api/collections/${id}/${kind}?v=${version(path)}` : null;
    const backdrop = art(text.backdrop, 'backdrop');
    return {
      id,
      title: text.name ?? cards[0]!.title,
      overview: text.overview,
      poster: art(text.poster, 'poster') ?? cards[0]!.poster,
      backdrop: backdrop ? `${backdrop}&w=1920` : (cards.find((card) => card.backdrop)?.backdrop ?? null),
      thumb: backdrop ? `${backdrop}&w=640` : (cards.find((card) => card.thumb)?.thumb ?? null),
      year: cards[0]!.year,
      rating: Math.max(0, ...cards.map((card) => card.rating ?? 0)) || null,
      genres: [...new Set(cards.flatMap((card) => card.genres))],
      languages: [...new Set(cards.flatMap((card) => card.languages))],
      count: cards.length,
      watched: cards.every((card) => card.watched),
      upNext: toCard(upNext),
      films: cards,
    };
  }

  /** Every collection with at least two films here, by name. */
  collections(userId: number) {
    const rows = this.#db
      .prepare(
        `SELECT collection_id AS id FROM items WHERE kind = 'movie' AND collection_id IS NOT NULL
         GROUP BY collection_id HAVING COUNT(*) > 1`,
      )
      .all() as { id: number }[];
    return rows
      .flatMap(({ id }) => this.collection(userId, id) ?? [])
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  }

  /** The file behind a collection's artwork, in the viewer's language where there is one. */
  collectionArt(userId: number, id: number, kind: 'poster' | 'backdrop'): string | null {
    const row = this.#db
      .prepare(
        `SELECT ${kind === 'poster' ? 'poster' : 'backdrop'} AS path FROM collections JOIN users ON users.id = ?
         WHERE collections.id = ? AND ${kind === 'poster' ? 'poster' : 'backdrop'} IS NOT NULL
           AND language IN ('', COALESCE(json_extract(users.preferences, '$.appLanguage'), ''))
         ORDER BY language DESC LIMIT 1`,
      )
      .get(userId, id) as { path: string } | undefined;
    return row?.path ?? null;
  }

  /** The movies and shows most people on this server watched lately. */
  #popular(): number[] {
    const rows = this.#db
      .prepare(
        `SELECT COALESCE(items.parent_id, items.id) AS id, COUNT(DISTINCT progress.user_id) AS viewers,
           MAX(progress.updated_at) AS latest
         FROM progress JOIN items ON items.id = progress.item_id
         WHERE progress.updated_at > ? GROUP BY 1 ORDER BY viewers DESC, latest DESC LIMIT 10`,
      )
      .all(Date.now() - TOP_DAYS * 86_400_000) as { id: number }[];
    return rows.map((row) => row.id);
  }

  home(userId: number) {
    // Newest first; every row below keeps this order unless it sorts its own way.
    const titles = this.#query(userId, `${TITLES} ORDER BY items.added_at DESC, items.id DESC LIMIT 5000`);
    const byId = new Map(titles.map((row) => [row.id, row]));
    const cards = (rows: ItemRow[]) => rows.slice(0, 24).map(toCard);
    const movies = titles.filter((row) => row.kind === 'movie');
    const shows = titles.filter((row) => row.kind === 'show');
    const rows: Row[] = [];
    const add = (key: Row['key'], title: string, items: Card[], minimum = 1, values?: Row['values']) => {
      if (items.length >= minimum) rows.push({ key, title, items, ...(values ? { values } : {}) });
    };

    add('continue', 'Continue watching', this.continueWatching(userId));
    add('list', 'My list', this.myList(userId).slice(0, 24));
    const popular = this.#popular().flatMap((id) => byId.get(id) ?? []);
    add('top', 'Popular on this server', cards(popular), 3);
    add('new-movies', 'New movies', cards(movies));
    add('new-shows', 'New in TV shows', cards(shows));

    // Suggestions start from the last title this viewer finished or liked.
    const seed = this.#db
      .prepare(
        `SELECT id FROM (
           SELECT COALESCE(items.parent_id, items.id) AS id, progress.updated_at AS at
           FROM progress JOIN items ON items.id = progress.item_id WHERE user_id = ? AND watched = 1
           UNION ALL SELECT item_id, 0 FROM reactions WHERE user_id = ? AND value = 1
         ) ORDER BY at DESC LIMIT 1`,
      )
      .get(userId, userId) as { id: number } | undefined;
    const source = seed && byId.get(seed.id);
    if (source) {
      const unseen = this.#similar(source, titles).filter((row) => !row.watched);
      add('because', 'Because you watched {title}', cards(unseen), 2, { title: source.title as string });
    }

    add(
      'rated',
      'Highly rated',
      cards(titles.filter((row) => (row.rating ?? 0) >= 7).sort((a, b) => b.rating! - a.rating!)),
      2,
    );

    // One row for each category in the library, the largest first.
    const genres = new Map<string, ItemRow[]>();
    for (const row of titles) {
      for (const genre of row.genres ? (JSON.parse(row.genres) as string[]) : []) {
        const list = genres.get(genre);
        if (list) list.push(row);
        else genres.set(genre, [row]);
      }
    }
    const ordered = [...genres].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    for (const [genre, list] of ordered.slice(0, CATEGORY_ROWS)) add('genre', genre, cards(list));

    add('again', 'Watch again', cards(movies.filter((row) => row.watched === 1 && !row.position)));

    const featured = [...movies.slice(0, 12), ...shows.slice(0, 12)]
      .map(toCard)
      .filter((card) => card.backdrop && card.reaction !== -1);
    return {
      hero: (featured.length ? featured : cards(titles)).slice(0, 5),
      rows,
      // Kept apart from the rows, whose entries are all single titles.
      collections: this.collections(userId),
    };
  }

  saveProgress(userId: number, item: ItemRow, position: number): void {
    const duration = item.duration ?? 0;
    const finished = duration > 0 && position >= duration * WATCHED_AT;
    this.#db
      .prepare(
        `INSERT INTO progress (user_id, item_id, position, watched, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = excluded.position, hidden = 0,
           watched = MAX(watched, excluded.watched), updated_at = excluded.updated_at`,
      )
      .run(userId, item.id, finished ? 0 : Math.min(position, duration || position), finished ? 1 : 0, Date.now());
  }

  /** Marks a movie or episode, or every episode of a show. */
  setWatched(userId: number, id: number, watched: boolean): void {
    this.#db
      .prepare(
        `INSERT INTO progress (user_id, item_id, position, watched, updated_at)
         SELECT ?, id, 0, ?, ? FROM items WHERE (id = ? OR parent_id = ?) AND kind != 'show'
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = 0, hidden = 0,
           watched = excluded.watched, updated_at = excluded.updated_at`,
      )
      .run(userId, watched ? 1 : 0, Date.now(), id, id);
  }

  /** Takes a movie, or a whole show, out of "Continue watching" without losing progress. */
  hideFromContinue(userId: number, item: ItemRow): void {
    this.#db
      .prepare(
        `UPDATE progress SET hidden = 1 WHERE user_id = ?
         AND item_id IN (SELECT id FROM items WHERE id = ? OR parent_id = ? OR collection_id = ?)`,
      )
      .run(userId, item.id, item.parent_id ?? item.id, item.collection_id);
  }

  counts() {
    const rows = this.#db.prepare('SELECT kind, COUNT(*) AS n FROM items GROUP BY kind').all() as {
      kind: string;
      n: number;
    }[];
    const count = (kind: string) => rows.find((r) => r.kind === kind)?.n ?? 0;
    return { movies: count('movie'), shows: count('show'), episodes: count('episode') };
  }
}

export const audioTracks = (row: ItemRow): AudioTrack[] => JSON.parse(row.audio ?? '[]') as AudioTrack[];
export const subtitleTracks = (row: ItemRow): SubtitleTrack[] =>
  JSON.parse(row.subtitles ?? '[]') as SubtitleTrack[];
