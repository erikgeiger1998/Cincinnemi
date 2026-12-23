import { languageKey, LANGUAGE_CODES } from './languages.ts';

/** One download that Radarr or Sonarr found, as their search lists it. */
export interface Release {
  guid: string;
  indexerId: number;
  title?: string;
  size?: number;
  /** Torrents only. */
  seeders?: number;
  languages?: { name?: string }[];
  quality?: { quality?: { name?: string } };
  /** Their own order: the best release has the lowest. */
  releaseWeight?: number;
  downloadAllowed?: boolean;
  rejections?: string[];
  fullSeason?: boolean;
  seasonNumber?: number;
  mappedSeasonNumber?: number;
  episodeNumbers?: number[];
  mappedEpisodeNumbers?: number[];
}

/** Radarr and Sonarr ask every indexer before they answer. */
export const SEARCH_TIMEOUT_MS = 120_000;

/** Asks again until something is so, for about half a minute. */
export async function untilTrue(check: () => Promise<boolean>, tries = 30, pause = 1000): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, pause));
  }
  return false;
}

/**
 * Reasons that make a release unsuitable in any language. Others are ignored: that a file exists
 * already, or that the quality profile prefers a language, is why the person is asking.
 */
const UNSUITABLE =
  /unknown (?:movie|series|episode)|unable to|wrong (?:movie|series|season|episode)|smaller than|larger than|\bsample\b|block ?list|black ?list|seeders|not wanted in profile|retention|minimum age|(?:free|disk) space|hardcoded|raw.?hd/i;

export const suitable = (release: Release) =>
  Boolean(release.guid) && release.downloadAllowed !== false &&
  !(release.rejections ?? []).some((reason) => UNSUITABLE.test(reason));

export const languagesOf = (release: Release): string[] => [
  ...new Set((release.languages ?? []).map((l) => languageKey(l.name)).filter((code) => LANGUAGE_CODES.includes(code))),
];

export const byWeight = (a: Release, b: Release) => (a.releaseWeight ?? 0) - (b.releaseWeight ?? 0);

/** The best release for each language. */
export function bestByLanguage(releases: Release[]): Map<string, Release> {
  const best = new Map<string, Release>();
  for (const release of releases.filter(suitable).sort(byWeight)) {
    for (const code of languagesOf(release)) if (!best.has(code)) best.set(code, release);
  }
  return best;
}

export interface SeasonChoice {
  releases: { release: Release; episodes: number[] }[];
  /** The wanted episodes that these releases contain. */
  episodes: number[];
}

/** For each language, one download of the whole season, or else single episodes for as many as there are. */
export function chooseForSeason(
  releases: Release[], season: number, wanted: (language: string) => number[],
): Map<string, SeasonChoice> {
  const usable = releases
    .filter((r) => suitable(r) && (r.mappedSeasonNumber ?? r.seasonNumber ?? season) === season)
    .sort(byWeight);
  const result = new Map<string, SeasonChoice>();
  for (const language of new Set(usable.flatMap(languagesOf))) {
    const need = wanted(language);
    if (!need.length) continue;
    const spoken = usable.filter((r) => languagesOf(r).includes(language));
    const whole = spoken.find((r) => r.fullSeason);
    if (whole) {
      result.set(language, { releases: [{ release: whole, episodes: need }], episodes: need });
      continue;
    }
    const chosen: SeasonChoice = { releases: [], episodes: [] };
    for (const release of spoken) {
      const inside = release.mappedEpisodeNumbers?.length ? release.mappedEpisodeNumbers : (release.episodeNumbers ?? []);
      const fresh = inside.filter((n) => need.includes(n) && !chosen.episodes.includes(n));
      if (!fresh.length) continue;
      chosen.releases.push({ release, episodes: fresh });
      chosen.episodes.push(...fresh);
    }
    if (chosen.episodes.length) result.set(language, chosen);
  }
  return result;
}
