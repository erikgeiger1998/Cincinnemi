import { languageKey, LANGUAGE_CODES } from './languages.ts';
import type { SubtitleTrack } from './media.ts';

export interface TrackInfo extends SubtitleTrack {
  /** Set for subtitles this viewer downloaded. */
  downloaded?: boolean;
}

const WORDS: Record<string, { forced: string; downloaded: string; unknown: string }> = {
  en: { forced: 'forced', downloaded: 'downloaded', unknown: 'Unknown language' },
  hu: { forced: 'kényszerített', downloaded: 'letöltött', unknown: 'Ismeretlen nyelv' },
  ro: { forced: 'forțată', downloaded: 'descărcată', unknown: 'Limbă necunoscută' },
};

/** Turns "hun", "FORCED" and the like into names a person can read. */
export function describeTracks(tracks: TrackInfo[], locale = 'en') {
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  const words = WORDS[locale] ?? WORDS.en!;
  const capital = (text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  const seen = new Map<string, number>();
  return tracks.map((track) => {
    const key = languageKey(track.language);
    const code = LANGUAGE_CODES.includes(key) ? key : '';
    const text = `${track.label} ${track.language ?? ''}`;
    const forced = track.forced === true || /forced/i.test(text);
    const hearing = /\bsdh\b|\bhearing|\bcc\b/i.test(text);
    let name = code
      ? capital(names.of(code)!)
      : track.label.replace(/\b(forced|sdh)\b/gi, '').trim() || words.unknown;
    if (forced) name += ` (${words.forced})`;
    if (hearing) name += ' (SDH)';
    if (track.downloaded) name += ` · ${words.downloaded}`;
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return { id: track.id, name: count > 1 ? `${name} ${count}` : name, code, forced };
  });
}
