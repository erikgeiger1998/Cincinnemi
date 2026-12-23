import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fold } from './names.ts';

export type Db = DatabaseSync;

/** Each entry upgrades the schema by one version. Append only. */
export const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('movie', 'show', 'episode')),
    key TEXT NOT NULL UNIQUE,
    root TEXT NOT NULL,
    path TEXT,
    parent_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
    season INTEGER,
    episode INTEGER,
    title TEXT NOT NULL,
    year INTEGER,
    overview TEXT,
    genres TEXT,
    rating REAL,
    poster TEXT,
    backdrop TEXT,
    duration REAL,
    container TEXT,
    video_codec TEXT,
    pixel_format TEXT,
    width INTEGER,
    height INTEGER,
    audio TEXT,
    subtitles TEXT,
    signature TEXT,
    tmdb_checked INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER NOT NULL
  );
  CREATE INDEX items_kind ON items(kind, added_at);
  CREATE INDEX items_parent ON items(parent_id, season, episode);
  CREATE TABLE progress (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    position REAL NOT NULL,
    watched INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_id)
  );
  `,
  `
  ALTER TABLE users ADD COLUMN display_name TEXT;
  ALTER TABLE users ADD COLUMN avatar INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN preferences TEXT NOT NULL DEFAULT '{}';
  UPDATE users SET avatar = (id - 1) % 12;
  ALTER TABLE progress ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE libraries (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('movies', 'shows')),
    path TEXT NOT NULL UNIQUE
  );
  -- Folders already scanned become libraries, so nothing is forgotten by upgrading.
  INSERT OR IGNORE INTO libraries (kind, path)
    SELECT DISTINCT CASE kind WHEN 'movie' THEN 'movies' ELSE 'shows' END, root
    FROM items WHERE kind IN ('movie', 'episode');
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE device_profiles (
    device_hash TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_used INTEGER NOT NULL,
    PRIMARY KEY (device_hash, user_id)
  );
  ALTER TABLE items ADD COLUMN tmdb_id INTEGER;
  ALTER TABLE items ADD COLUMN imdb_id TEXT;
  -- Which details came from an .nfo file, and so are not replaced by TMDB.
  ALTER TABLE items ADD COLUMN nfo_fields TEXT NOT NULL DEFAULT '';
  -- Set when an administrator chose the match; scans then leave the details alone.
  ALTER TABLE items ADD COLUMN manual_match INTEGER NOT NULL DEFAULT 0;
  -- Look every title up again with the improved matching.
  UPDATE items SET tmdb_checked = 0;
  ALTER TABLE items ADD COLUMN people TEXT;
  ALTER TABLE items ADD COLUMN chapters TEXT;
  -- Read every video again, to learn where its intro and credits are.
  UPDATE items SET signature = NULL;
  CREATE TABLE my_list (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_id)
  );
  CREATE TABLE reactions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    value INTEGER NOT NULL CHECK (value IN (-1, 1)),
    PRIMARY KEY (user_id, item_id)
  );
  -- Official titles and descriptions in the languages people use the app in.
  CREATE TABLE translations (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    title TEXT,
    overview TEXT,
    genres TEXT,
    PRIMARY KEY (item_id, language)
  );
  CREATE TABLE subtitle_accounts (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    secret TEXT NOT NULL,
    valid INTEGER NOT NULL DEFAULT 1,
    blocked_until INTEGER NOT NULL DEFAULT 0,
    remaining INTEGER
  );
  CREATE TABLE downloaded_subtitles (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    file_id INTEGER NOT NULL,
    file TEXT NOT NULL,
    exact INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, item_id, file_id)
  );
  CREATE TABLE subtitle_searches (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    searched_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_id, language)
  );
  `,
  `
  ALTER TABLE items ADD COLUMN logo TEXT;
  ALTER TABLE items ADD COLUMN trailer TEXT;
  ALTER TABLE items ADD COLUMN hdr INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE translations ADD COLUMN logo TEXT;
  ALTER TABLE translations ADD COLUMN trailer TEXT;
  -- Fetch artwork and trailers for titles that were looked up before they existed.
  UPDATE items SET tmdb_checked = 0 WHERE kind IN ('movie', 'show');
  DELETE FROM translations;
  -- Read every video again, to learn which ones are HDR.
  UPDATE items SET signature = NULL;
  `,
  `
  CREATE TABLE seasons (
    show_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    season INTEGER NOT NULL,
    -- Empty for the server's description language.
    language TEXT NOT NULL,
    name TEXT,
    overview TEXT,
    poster TEXT,
    PRIMARY KEY (show_id, season, language)
  );
  -- Names are read and matched better now, so look up again whatever was not chosen by hand.
  UPDATE items SET tmdb_checked = 0, tmdb_id = NULL WHERE manual_match = 0;
  DELETE FROM translations;
  `,
  `
  -- Films that belong together, such as a trilogy. The number is TMDB's.
  ALTER TABLE items ADD COLUMN collection_id INTEGER;
  ALTER TABLE items ADD COLUMN released TEXT;
  -- 0 until TMDB has been asked which collection a film is part of.
  ALTER TABLE items ADD COLUMN collection_checked INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE collections (
    id INTEGER NOT NULL,
    -- Empty for the server's description language.
    language TEXT NOT NULL,
    name TEXT,
    overview TEXT,
    poster TEXT,
    backdrop TEXT,
    PRIMARY KEY (id, language)
  );
  CREATE INDEX items_collection ON items(collection_id);
  `,
  `
  -- A title's name in its own language, to search by. NULL until TMDB has been asked.
  ALTER TABLE items ADD COLUMN original_title TEXT;
  `,
  `
  -- Movies someone asked Radarr for, so their progress can be followed.
  CREATE TABLE radarr_requests (
    tmdb_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    year INTEGER,
    poster TEXT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requested_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE radarr_requests ADD COLUMN language TEXT;
  `,
  `
  -- What people did lately, for the administrator's Activity page.
  CREATE TABLE activity (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL
  );
  CREATE INDEX activity_at ON activity(at);
  `,
  `
  -- Series someone asked Sonarr for. The other numbers help find them in the library.
  CREATE TABLE sonarr_requests (
    tvdb_id INTEGER PRIMARY KEY,
    tmdb_id INTEGER,
    imdb_id TEXT,
    title TEXT NOT NULL,
    year INTEGER,
    poster TEXT,
    language TEXT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requested_at INTEGER NOT NULL
  );
  `,
  `
  -- done_at: Radarr delivered the movie, so the request is finished and never searched again.
  -- last_search: when the server last told Radarr to look for a movie it could not find.
  ALTER TABLE radarr_requests ADD COLUMN done_at INTEGER;
  ALTER TABLE radarr_requests ADD COLUMN last_search INTEGER;
  -- Requests that were already downloaded count as finished.
  UPDATE radarr_requests SET done_at = requested_at
    WHERE EXISTS (SELECT 1 FROM items WHERE kind = 'movie' AND tmdb_id = radarr_requests.tmdb_id);
  `,
  `
  -- Further files of a movie or episode, in other languages. The item itself describes the first one.
  CREATE TABLE versions (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE,
    duration REAL,
    container TEXT,
    video_codec TEXT,
    pixel_format TEXT,
    width INTEGER,
    height INTEGER,
    audio TEXT,
    subtitles TEXT,
    signature TEXT,
    chapters TEXT,
    hdr INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX versions_item ON versions(item_id);
  -- Languages someone asked for, for a movie or one season of a show already in the library.
  CREATE TABLE language_requests (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    season INTEGER,
    language TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requested_at INTEGER NOT NULL,
    done_at INTEGER,
    -- The movie or episodes that should get the language, each with the files it had: [{ id, had }].
    wanted TEXT NOT NULL,
    -- Files that were set aside for it: [{ from, to }].
    moved TEXT NOT NULL
  );
  `,
  `
  -- What the indexers have for a request that could not be filled exactly: [{ season, count, exact }].
  -- id is the TMDB number for Radarr and TheTVDB's for Sonarr. complete: every season was looked at.
  CREATE TABLE request_matches (
    service TEXT NOT NULL,
    id INTEGER NOT NULL,
    found TEXT NOT NULL,
    complete INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (service, id)
  );
  `,
];

export function openDatabase(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dataDir, 'cincinnemi.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  // SQLite ignores case only for plain English letters, so searching uses this.
  db.function('fold', { deterministic: true }, (text) => (typeof text === 'string' ? fold(text) : null));
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  for (let next = version; next < MIGRATIONS.length; next++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[next]!);
      db.exec(`PRAGMA user_version = ${next + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}
