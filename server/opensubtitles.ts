import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, open, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { LANGUAGE_CODES, languageKey } from './languages.ts';
import type { SubtitleTrack } from './media.ts';
import { describeTracks, type TrackInfo } from './tracks.ts';
import { VERSION } from './version.ts';

/**
 * OpenSubtitles issues one API key per application, and its terms ask developers not to make
 * users create their own. The maintainer of this application puts its key here. Each person
 * then signs in with their own OpenSubtitles account, whose download limit applies.
 * https://opensubtitles.stoplight.io/docs/opensubtitles-api/f43c0749230b3-terms-of-use-for-integrators
 */
const APPLICATION_KEY = '';

const HOSTS = ['api.opensubtitles.com', 'vip-api.opensubtitles.com'];
const AGENT = `Cincinnemi v${VERSION}`;
const SEARCH_AGAIN_MS = 7 * 86_400_000;
const MAX_BYTES = 5 * 1024 * 1024;
/** Downloaded tracks are numbered from here, apart from the tracks found by scanning. */
export const DOWNLOADED = 100_000;
const VARIANTS: Record<string, string[]> = { pt: ['pt-br', 'pt-pt'], zh: ['zh-cn', 'zh-tw'] };

interface Found {
  attributes: {
    language: string;
    download_count?: number;
    hearing_impaired?: boolean;
    foreign_parts_only?: boolean;
    ai_translated?: boolean;
    machine_translated?: boolean;
    moviehash_match?: boolean;
    from_trusted?: boolean;
    files?: { file_id: number }[];
  };
}

interface Video {
  id: number;
  path: string;
  season: number | null;
  episode: number | null;
  tmdb_id: number | null;
  show_tmdb_id: number | null;
}

interface Account {
  username: string;
  secret: string;
  valid: number;
  blocked_until: number;
  remaining: number | null;
}

/** The OpenSubtitles file fingerprint: size plus the sums of the first and last 64 KiB. */
export async function movieHash(path: string): Promise<string | null> {
  const chunk = 65_536;
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    if (size < chunk * 2) return null;
    let hash = BigInt(size);
    const buffer = Buffer.alloc(chunk);
    for (const position of [0, size - chunk]) {
      await file.read(buffer, 0, chunk, position);
      for (let i = 0; i < chunk; i += 8) hash = (hash + buffer.readBigUInt64LE(i)) & 0xffffffffffffffffn;
    }
    return hash.toString(16).padStart(16, '0');
  } finally {
    await file.close();
  }
}

/** The best subtitle in a language, leaving out files that are already taken. */
export function chooseSubtitle(results: Found[], language: string, skip: ReadonlySet<number> = new Set()): Found | null {
  const score = ({ attributes: a }: Found) => [
    a.moviehash_match ? 1 : 0, a.ai_translated ? 0 : 1, a.hearing_impaired ? 0 : 1, a.from_trusted ? 1 : 0,
    a.download_count ?? 0,
  ];
  const usable = results.filter(
    ({ attributes: a }) =>
      languageKey(a.language) === language && !a.foreign_parts_only && !a.machine_translated && a.files?.[0] &&
      !skip.has(a.files[0].file_id),
  );
  usable.sort((x, y) => {
    const [a, b] = [score(x), score(y)];
    const index = a.findIndex((value, i) => value !== b[i]);
    return index === -1 ? 0 : b[index]! - a[index]!;
  });
  return usable[0] ?? null;
}

export class SubtitleService {
  #db: Db;
  #config: Config;
  #request: typeof fetch;
  #folder: string;
  #tokens = new Map<number, { token: string; host: string; expires: number }>();
  #running = new Map<string, Promise<{ added: number; message: string; selected: number | null }>>();

  constructor(db: Db, config: Config, request: typeof fetch = fetch) {
    this.#db = db;
    this.#config = config;
    this.#request = request;
    this.#folder = join(config.dataDir, 'subtitles', 'downloaded');
  }

  /** Removes files whose title or owner no longer exists. */
  async prepare(): Promise<void> {
    await mkdir(this.#folder, { recursive: true });
    const rows = this.#db.prepare('SELECT file FROM downloaded_subtitles').all() as { file: string }[];
    const wanted = new Set(rows.map((r) => r.file));
    for (const file of await readdir(this.#folder)) {
      if (!wanted.has(file)) await rm(join(this.#folder, file), { force: true });
    }
  }

  get available(): boolean {
    return Boolean(this.#key);
  }

  get #key(): string {
    return this.#config.opensubtitlesKey || APPLICATION_KEY;
  }

  // ---- Accounts. Passwords are encrypted with a key kept beside the database. ----

  #secretKey(): Buffer {
    const path = join(this.#config.dataDir, 'secret.key');
    if (!existsSync(path)) writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx' });
    return readFileSync(path);
  }

  #encrypt(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#secretKey(), iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }

  #decrypt(value: string): string {
    const data = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.#secretKey(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  }

  #account(userId: number): Account | undefined {
    return this.#db
      .prepare('SELECT username, secret, valid, blocked_until, remaining FROM subtitle_accounts WHERE user_id = ?')
      .get(userId) as Account | undefined;
  }

  account(userId: number) {
    const account = this.#account(userId);
    return account
      ? {
          username: account.username,
          valid: account.valid === 1,
          remaining: account.remaining,
          blockedUntil: account.blocked_until > Date.now() ? account.blocked_until : null,
        }
      : null;
  }

  async #call(host: string, path: string, init: RequestInit = {}, token?: string): Promise<Response> {
    return this.#request(`https://${host}/api/v1${path}`, {
      ...init,
      headers: {
        'Api-Key': this.#key,
        'User-Agent': AGENT,
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
  }

  async #login(userId: number, username: string, password: string) {
    const response = await this.#call(HOSTS[0]!, '/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (response.status === 401) throw new HttpError(400, 'OpenSubtitles did not accept that username and password.');
    if (!response.ok) throw new HttpError(502, `OpenSubtitles answered ${response.status}. Try again later.`);
    const data = (await response.json()) as { token: string; base_url?: string };
    const session = {
      token: data.token,
      // Only ever send the token to OpenSubtitles itself.
      host: HOSTS.includes(data.base_url ?? '') ? data.base_url! : HOSTS[0]!,
      expires: Date.now() + 23 * 3_600_000,
    };
    this.#tokens.set(userId, session);
    return session;
  }

  async link(userId: number, username: string, password: string): Promise<void> {
    if (!this.available) throw new HttpError(400, 'Subtitle downloads are not set up on this server.');
    await this.#login(userId, username, password);
    this.#db
      .prepare(
        `INSERT INTO subtitle_accounts (user_id, username, secret) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, secret = excluded.secret,
           valid = 1, blocked_until = 0, remaining = NULL`,
      )
      .run(userId, username, this.#encrypt(password));
    this.#db.prepare('DELETE FROM subtitle_searches WHERE user_id = ?').run(userId);
  }

  unlink(userId: number): void {
    this.#tokens.delete(userId);
    this.#db.prepare('DELETE FROM subtitle_accounts WHERE user_id = ?').run(userId);
  }

  async #session(userId: number, account: Account) {
    const cached = this.#tokens.get(userId);
    if (cached && cached.expires > Date.now()) return cached;
    try {
      return await this.#login(userId, account.username, this.#decrypt(account.secret));
    } catch (error) {
      // Repeating a rejected password gets applications blocked, so stop until it is re-entered.
      if (error instanceof HttpError && error.status === 400) {
        this.#db.prepare('UPDATE subtitle_accounts SET valid = 0 WHERE user_id = ?').run(userId);
      }
      throw error;
    }
  }

  // ---- Tracks ----

  /** The subtitles a viewer may choose from: the file's own and the ones they downloaded. */
  tracks(userId: number, itemId: number, scanned: SubtitleTrack[]): TrackInfo[] {
    const rows = this.#db
      .prepare('SELECT id, language, file FROM downloaded_subtitles WHERE user_id = ? AND item_id = ? ORDER BY id')
      .all(userId, itemId) as { id: number; language: string; file: string }[];
    return [
      ...scanned,
      ...rows.map((row) => ({
        id: DOWNLOADED + row.id,
        language: row.language,
        label: row.language,
        file: join(this.#folder, basename(row.file)),
        downloaded: true,
      })),
    ];
  }

  /** Wanted languages that have no full subtitles yet and were not searched for recently. */
  missing(userId: number, itemId: number, scanned: SubtitleTrack[], wanted: string[], again = false): string[] {
    const have = new Set(
      describeTracks(this.tracks(userId, itemId, scanned)).filter((t) => !t.forced).map((t) => t.code),
    );
    const recent = this.#db.prepare(
      'SELECT 1 FROM subtitle_searches WHERE user_id = ? AND item_id = ? AND language = ? AND searched_at > ?',
    );
    return wanted.filter(
      (language) =>
        !have.has(language) && (again || !recent.get(userId, itemId, language, Date.now() - SEARCH_AGAIN_MS)),
    );
  }

  /** True when playing this title should quietly fetch subtitles for the viewer. */
  shouldFetch(userId: number, itemId: number, scanned: SubtitleTrack[], wanted: string[]): boolean {
    const account = this.#account(userId);
    return Boolean(
      this.available && account?.valid && account.blocked_until <= Date.now() &&
        this.missing(userId, itemId, scanned, wanted).length,
    );
  }

  /**
   * Downloads subtitles for a title. Without a language that is the viewer's wanted ones that
   * are missing; with one, the best file in that language that the viewer does not have yet.
   * `selected` is the new track, for the player to switch to.
   */
  fetch(userId: number, itemId: number, scanned: SubtitleTrack[], wanted: string[], again: boolean, only?: string) {
    const key = `${userId}:${itemId}:${only ?? ''}`;
    let job = this.#running.get(key);
    if (!job) {
      job = this.#fetch(userId, itemId, scanned, wanted, again, only).finally(() => this.#running.delete(key));
      this.#running.set(key, job);
    }
    return job;
  }

  async #fetch(
    userId: number, itemId: number, scanned: SubtitleTrack[], wanted: string[], again: boolean, only?: string,
  ) {
    if (!this.available) throw new HttpError(400, 'Subtitle downloads are not set up on this server.');
    if (only && !LANGUAGE_CODES.includes(only)) throw new HttpError(400, 'Choose one of the listed languages.');
    if (!only && !wanted.length) {
      return { added: 0, message: 'Choose subtitle languages under Settings → My profile.', selected: null };
    }
    const languages = only ? [only] : this.missing(userId, itemId, scanned, wanted, again);
    if (!languages.length) {
      return { added: 0, message: 'You already have every language you asked for.', selected: null };
    }
    // Files this viewer has downloaded already, so asking again brings another one.
    const taken = new Set(
      (this.#db.prepare('SELECT file_id FROM downloaded_subtitles WHERE user_id = ? AND item_id = ?')
        .all(userId, itemId) as { file_id: number }[]).map((row) => row.file_id),
    );
    const had = describeTracks(this.tracks(userId, itemId, scanned)).some((t) => t.code === only && !t.forced);
    const account = this.#account(userId);
    if (account && !account.valid) {
      throw new HttpError(400, 'Sign in to OpenSubtitles again under Settings → My profile.');
    }
    if (account && account.blocked_until > Date.now()) {
      return { added: 0, message: 'Your daily OpenSubtitles download limit is used up.', selected: null };
    }

    const video = this.#db
      .prepare(
        `SELECT items.id, items.path, items.season, items.episode, items.tmdb_id, show.tmdb_id AS show_tmdb_id
         FROM items LEFT JOIN items AS show ON show.id = items.parent_id WHERE items.id = ?`,
      )
      .get(itemId) as unknown as Video;
    const query: Record<string, string> = {
      languages: languages.flatMap((l) => VARIANTS[l] ?? [l]).sort().join(','),
    };
    const hash = await movieHash(video.path).catch(() => null);
    if (hash) query.moviehash = hash;
    if (video.show_tmdb_id) {
      query.parent_tmdb_id = String(video.show_tmdb_id);
      query.season_number = String(video.season);
      query.episode_number = String(video.episode);
    } else if (video.tmdb_id && video.season === null) query.tmdb_id = String(video.tmdb_id);
    else query.query = basename(video.path).replace(/\.[^.]+$/, '').toLowerCase();

    const session = account ? await this.#session(userId, account) : null;
    const host = session?.host ?? HOSTS[0]!;
    // OpenSubtitles asks for parameters in alphabetical order.
    const parameters = new URLSearchParams(Object.entries(query).sort(([a], [b]) => a.localeCompare(b)));
    const response = await this.#call(host, `/subtitles?${parameters}`, {}, session?.token);
    if (!response.ok) throw new HttpError(502, `OpenSubtitles search failed (${response.status}). Try again later.`);
    const { data } = (await response.json()) as { data: Found[] };

    let added = 0;
    let selected: number | null = null;
    for (const language of languages) {
      const best = chooseSubtitle(data ?? [], language, taken);
      if (best) {
        const fileId = best.attributes.files![0]!.file_id;
        const answer = await this.#call(
          host, '/download', { method: 'POST', body: JSON.stringify({ file_id: fileId }) }, session?.token,
        );
        const result = (await answer.json().catch(() => ({}))) as {
          link?: string; remaining?: number; reset_time_utc?: string;
        };
        if (answer.status === 406 || answer.status === 429) {
          const reset = Date.parse(result.reset_time_utc ?? '') || Date.now() + 3_600_000;
          this.#db.prepare('UPDATE subtitle_accounts SET blocked_until = ?, remaining = 0 WHERE user_id = ?').run(reset, userId);
          return {
            added,
            selected,
            message: account
              ? 'Your daily OpenSubtitles download limit is used up.'
              : 'The free downloads for today are used up. Sign in to OpenSubtitles under Settings → My profile.',
          };
        }
        if (answer.status === 401) this.#tokens.delete(userId);
        if (!answer.ok || !result.link) throw new HttpError(502, `OpenSubtitles download failed (${answer.status}).`);
        selected =
          (await this.#save(userId, itemId, language, fileId, best.attributes.moviehash_match === true, result.link)) ??
          selected;
        if (typeof result.remaining === 'number') {
          this.#db.prepare('UPDATE subtitle_accounts SET remaining = ? WHERE user_id = ?').run(result.remaining, userId);
        }
        added++;
      }
      this.#db
        .prepare(
          `INSERT INTO subtitle_searches (user_id, item_id, language, searched_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, item_id, language) DO UPDATE SET searched_at = excluded.searched_at`,
        )
        .run(userId, itemId, language, Date.now());
    }
    const nothing = !only
      ? 'OpenSubtitles has nothing in your languages for this title.'
      : had
        ? 'OpenSubtitles has nothing more in that language for this title.'
        : 'OpenSubtitles has nothing in that language for this title.';
    return { added, selected, message: added ? `Downloaded subtitles: ${added}.` : nothing };
  }

  /** Saves a downloaded file and returns the id of its track, or null when it was there already. */
  async #save(
    userId: number, itemId: number, language: string, fileId: number, exact: boolean, link: string,
  ): Promise<number | null> {
    const url = new URL(link);
    if (url.protocol !== 'https:' || !/(^|\.)opensubtitles\.(com|org)$/.test(url.hostname)) {
      throw new HttpError(502, 'OpenSubtitles returned an unexpected download address.');
    }
    const response = await this.#request(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new HttpError(502, `The subtitle file could not be downloaded (${response.status}).`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body!) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new HttpError(502, 'The subtitle file is unreasonably large.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (!bytes.includes('-->')) throw new HttpError(502, 'The downloaded file is not a subtitle.');
    const file = `${userId}-${itemId}-${fileId}.srt`;
    await writeFile(join(this.#folder, file), bytes);
    const saved = this.#db
      .prepare(
        `INSERT INTO downloaded_subtitles (user_id, item_id, language, file_id, file, exact) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item_id, file_id) DO NOTHING`,
      )
      .run(userId, itemId, language, fileId, file, exact ? 1 : 0);
    return saved.changes ? DOWNLOADED + Number(saved.lastInsertRowid) : null;
  }
}
