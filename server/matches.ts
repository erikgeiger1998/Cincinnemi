import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import type { Services } from './otherLanguages.ts';
import type { Radarr } from './radarr.ts';
import { byWeight, languagesOf, type Release } from './releases.ts';
import type { Sonarr } from './sonarr.ts';

export type Service = 'radarr' | 'sonarr';

/** Why Radarr or Sonarr did not take a release by itself. */
export interface Reason {
  kind: 'language' | 'quality' | 'large' | 'small' | 'sources' | 'unreleased' | 'other';
  /** In Radarr's or Sonarr's own words. */
  text: string;
}

/** A download that exists for a requested title. */
export interface Match {
  /** Stands for the release: its real address may contain the administrator's key for an indexer. */
  key: string;
  guid: string;
  indexerId: number;
  title: string;
  quality: string | null;
  bytes: number;
  languages: string[];
  seeders: number | null;
  /** Empty when it is exactly what was asked for. */
  reasons: Reason[];
  /** Larger than the administrator allows, so only an administrator can choose it. */
  adminOnly: boolean;
  /** For a season: the episodes in it, or null for all of them. */
  episodes: number[] | null;
}

/** What the last look found, for the lists. */
export interface Summary {
  count: number;
  /** Some are exactly what was asked for, so Radarr or Sonarr should take one by itself. */
  exact: boolean;
  /** For a series: the seasons that miss episodes, and what there is for each. */
  seasons: { season: number; count: number }[] | null;
}

interface Found { season: number | null; count: number; exact: number }
interface Row { found: string; complete: number; checked_at: number }

const DAY = 86_400_000;
/** Radarr and Sonarr forget a search after half an hour. */
const SEARCH_KEEPS_MS = 25 * 60_000;
/** Their own search comes first, and they may find what was asked for. */
const THEIR_TURN_MS = 60_000;
/** A chosen download takes a moment to appear in their queue. */
const STARTING_MS = 2 * 60_000;
const AFTER_FAILURE_MS = 10 * 60_000;
/** How long a page counts as open after it last asked. */
const OPEN_MS = 60_000;
const LOOK_AGAIN_MS = { radarr: DAY, sonarr: 3 * DAY };

/** Another title, or nothing a player could open. The rest is offered, with what is different about it. */
const WRONG = /unknown (?:movie|series|episode)|unable to|wrong (?:movie|series|season|episode)|\bsample\b|block ?list|black ?list|retention/i;
const UNPLAYABLE = /^(?:br-?disk|raw-?hd|dvd-r)$/i;

const reason = (text: string): Reason => ({
  text,
  kind:
    /larger than/i.test(text) ? 'large'
    : /smaller than/i.test(text) ? 'small'
    : /seeders/i.test(text) ? 'sources'
    : /not wanted in profile/i.test(text) ? 'quality'
    : /language|is wanted, but found/i.test(text) ? 'language'
    : /considered available|not available/i.test(text) ? 'unreleased'
    : 'other',
});

/** Everything that could be downloaded: exact matches first, then in Radarr's or Sonarr's own order. */
export function possible(releases: Release[], season: { number: number; missing: number[] } | null = null): Match[] {
  const usable = releases.filter((r) => {
    if (!r.guid || r.downloadAllowed === false || UNPLAYABLE.test(r.quality?.quality?.name ?? '')) return false;
    if ((r.rejections ?? []).some((text) => WRONG.test(text))) return false;
    if (!season) return true;
    if ((r.mappedSeasonNumber ?? r.seasonNumber ?? season.number) !== season.number) return false;
    return r.fullSeason || episodesOf(r).some((n) => season.missing.includes(n));
  });
  const exact = (r: Release) => ((r.rejections ?? []).length ? 1 : 0);
  return usable
    .sort((a, b) => exact(a) - exact(b) || byWeight(a, b))
    .map((r) => {
      const reasons = (r.rejections ?? []).map(reason);
      return {
        key: createHash('sha256').update(`${r.indexerId} ${r.guid}`).digest('hex').slice(0, 24),
        guid: r.guid, indexerId: r.indexerId, title: r.title ?? '', quality: r.quality?.quality?.name ?? null,
        bytes: r.size ?? 0, languages: languagesOf(r), seeders: r.seeders ?? null, reasons,
        adminOnly: reasons.some((why) => why.kind === 'large'),
        episodes: season && !r.fullSeason ? episodesOf(r) : null,
      };
    });
}

const episodesOf = (r: Release) => (r.mappedEpisodeNumbers?.length ? r.mappedEpisodeNumbers : (r.episodeNumbers ?? []));

/**
 * Looks at what the indexers have for a request that Radarr or Sonarr could not fill exactly, so that
 * people can choose something else, or see that there is nothing. Titles are known by their TMDB number
 * in Radarr and by their TheTVDB number in Sonarr.
 */
export class Matches {
  #db: Db;
  #services: () => Services;
  #searches = new Map<string, { at: number; matches: Match[] }>();
  #running = new Map<string, Promise<Match[]>>();
  #notBefore = new Map<string, number>();
  #chosen = new Map<string, number>();
  #open = new Map<string, { service: Service; id: number; at: number }>();
  #ticking = false;

  constructor(db: Db, services: () => Services) {
    this.#db = db;
    this.#services = services;
  }

  #radarr(): Radarr {
    const { radarr } = this.#services();
    if (!radarr) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    return radarr;
  }

  #sonarr(): Sonarr {
    const { sonarr } = this.#services();
    if (!sonarr) throw new HttpError(400, 'Sonarr is not set up. Ask an administrator.');
    return sonarr;
  }

  #row(service: Service, id: number): Row | undefined {
    return this.#db.prepare('SELECT found, complete, checked_at FROM request_matches WHERE service = ? AND id = ?').get(service, id) as
      | Row
      | undefined;
  }

  #save(service: Service, id: number, found: Found[], complete: boolean): void {
    this.#db
      .prepare('INSERT OR REPLACE INTO request_matches (service, id, found, complete, checked_at) VALUES (?, ?, ?, ?, ?)')
      .run(service, id, JSON.stringify(found), complete ? 1 : 0, Date.now());
  }

  /** What is known about a request, or null while that is still being found out. */
  summary(service: Service, id: number): Summary | null {
    const row = this.#row(service, id);
    if (!row) return null;
    const found = JSON.parse(row.found) as Found[];
    const count = found.reduce((sum, f) => sum + f.count, 0);
    // "Nothing" is only said once every season was looked at.
    if (!found.length || (!count && !row.complete)) return null;
    return {
      count,
      exact: found.some((f) => f.exact > 0),
      seasons: service === 'sonarr' ? found.map((f) => ({ season: f.season!, count: f.count })) : null,
    };
  }

  /** A download was chosen a moment ago, and is not in the queue yet. */
  starting(service: Service, id: number): boolean {
    return Date.now() - (this.#chosen.get(`${service}:${id}`) ?? 0) < STARTING_MS;
  }

  /** A new search starts, or the request is over: what was found before no longer counts. */
  forget(service: Service, id: number): void {
    this.#db.prepare('DELETE FROM request_matches WHERE service = ? AND id = ?').run(service, id);
    this.#notBefore.set(`${service}:${id}`, Date.now() + THEIR_TURN_MS);
    this.#chosen.delete(`${service}:${id}`);
    for (const key of this.#searches.keys()) if (key.startsWith(`${service}:${id}:`)) this.#searches.delete(key);
  }

  /** Someone looks at a title that was added in Radarr itself, so there is no request for it here. */
  opened(service: Service, id: number): void {
    this.#open.set(`${service}:${id}`, { service, id, at: Date.now() });
  }

  async #search(service: Service, id: number, season: number | null): Promise<Match[]> {
    const key = `${service}:${id}:${season}`;
    const known = this.#searches.get(key);
    if (known && Date.now() - known.at < SEARCH_KEEPS_MS) return known.matches;
    // Two people asking for the same thing wait for one search.
    const running = this.#running.get(key);
    if (running) return running;
    const work = (async () => {
      let matches: Match[];
      if (service === 'radarr') {
        const own = await this.#radarr().idOf(id);
        if (!own) throw new HttpError(409, 'Radarr no longer has this movie. Request it again first.');
        matches = possible(await this.#radarr().releases(own));
      } else {
        if (season === null) throw new HttpError(400, 'Choose a season.');
        const own = await this.#sonarr().idByTvdb(id);
        if (!own) throw new HttpError(409, 'Sonarr no longer has this series. Request it again first.');
        const missing = (await this.#sonarr().missing(own)).get(season) ?? [];
        matches = missing.length ? possible(await this.#sonarr().releases(own, season), { number: season, missing }) : [];
      }
      for (const [k, old] of this.#searches) if (Date.now() - old.at > SEARCH_KEEPS_MS) this.#searches.delete(k);
      this.#searches.set(key, { at: Date.now(), matches });
      return matches;
    })().finally(() => this.#running.delete(key));
    this.#running.set(key, work);
    return work;
  }

  /** Everything there is for a movie or a season. Asks the indexers unless that was done just now. */
  async list(service: Service, id: number, season: number | null): Promise<Match[]> {
    const matches = await this.#search(service, id, season);
    const row = this.#row(service, id);
    const others = row ? (JSON.parse(row.found) as Found[]).filter((f) => f.season !== season) : [];
    this.#save(service, id, [...others, this.#count(season, matches)].sort((a, b) => (a.season ?? 0) - (b.season ?? 0)),
      service === 'radarr' || Boolean(row?.complete));
    return matches;
  }

  #count(season: number | null, matches: Match[]): Found {
    return { season, count: matches.length, exact: matches.filter((m) => !m.reasons.length).length };
  }

  /** The seasons of a series that miss episodes which have aired. */
  async seasons(id: number): Promise<number[]> {
    const own = await this.#sonarr().idByTvdb(id);
    if (!own) throw new HttpError(409, 'Sonarr no longer has this series. Request it again first.');
    return [...(await this.#sonarr().missing(own)).keys()];
  }

  /** Downloads one of the matches that were listed. */
  async choose(service: Service, id: number, season: number | null, key: string, isAdmin: boolean): Promise<void> {
    const search = this.#searches.get(`${service}:${id}:${season}`);
    const match = search && Date.now() - search.at < SEARCH_KEEPS_MS ? search.matches.find((m) => m.key === key) : undefined;
    if (!match) throw new HttpError(409, 'That list is no longer up to date. Look at what is available again.');
    if (match.adminOnly && !isAdmin) throw new HttpError(403, 'This file is larger than allowed. Ask an administrator to choose it.');
    if (service === 'radarr') {
      const own = await this.#radarr().idOf(id);
      if (!own) throw new HttpError(409, 'Radarr no longer has this movie. Request it again first.');
      if (this.starting(service, id) || (await this.#radarr().queueOf(own)).length) {
        throw new HttpError(409, 'A download for this movie is already on its way.');
      }
      await this.#radarr().grab(match);
      this.forget(service, id);
    } else await this.#sonarr().grab(match);
    this.#chosen.set(`${service}:${id}`, Date.now());
  }

  /**
   * Looks for one request at a time, as every look asks all the indexers. `requests` are the open ones.
   */
  async tick(requests: { radarr: number[]; sonarr: number[] }): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const { radarr, sonarr } = this.#services();
      if (radarr) await this.#look('radarr', requests.radarr, await radarr.progress());
      if (sonarr) await this.#look('sonarr', requests.sonarr, await sonarr.progress());
    } finally {
      this.#ticking = false;
    }
  }

  async #look(service: Service, requested: number[], progress: Map<number, { state: string }>): Promise<void> {
    for (const { id } of this.#db.prepare('SELECT id FROM request_matches WHERE service = ?').all(service) as { id: number }[]) {
      // It is being downloaded, or was taken out.
      if (progress.get(id)?.state !== 'searching') {
        this.#db.prepare('DELETE FROM request_matches WHERE service = ? AND id = ?').run(service, id);
      }
    }
    for (const [key, page] of this.#open) if (Date.now() - page.at > OPEN_MS) this.#open.delete(key);
    const open = [...this.#open.values()].filter((page) => page.service === service).map((page) => page.id);
    for (const id of new Set([...requested, ...open])) {
      const key = `${service}:${id}`;
      if (progress.get(id)?.state !== 'searching' || this.starting(service, id)) continue;
      if (Date.now() < (this.#notBefore.get(key) ?? 0)) continue;
      const row = this.#row(service, id);
      const old = row && Date.now() - row.checked_at > LOOK_AGAIN_MS[service];
      if (row?.complete && !old) continue;
      try {
        if (service === 'radarr') await this.list(service, id, null);
        else await this.#nextSeason(id, row && !old ? (JSON.parse(row.found) as Found[]) : []);
      } catch {
        // An indexer or Radarr itself may be down.
        this.#notBefore.set(key, Date.now() + AFTER_FAILURE_MS);
      }
      return;
    }
  }

  async #nextSeason(id: number, found: Found[]): Promise<void> {
    const left = (await this.seasons(id)).filter((season) => !found.some((f) => f.season === season));
    const season = left[0];
    if (season !== undefined) found = [...found, this.#count(season, await this.#search('sonarr', id, season))];
    this.#save('sonarr', id, found.sort((a, b) => a.season! - b.season!), left.length <= 1);
  }
}
