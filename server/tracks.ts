import { languageKey, LANGUAGE_CODES } from './languages.ts';
import type { AudioTrack, SubtitleTrack } from './media.ts';

export interface TrackInfo extends SubtitleTrack {
  /** Set for subtitles this viewer downloaded. */
  downloaded?: boolean;
}

const WORDS: Record<string, { forced: string; downloaded: string; unknown: string }> = {
  en: { forced: 'forced', downloaded: 'downloaded', unknown: 'Unknown language' },
  hu: { forced: 'kényszerített', downloaded: 'letöltött', unknown: 'Ismeretlen nyelv' },
  ro: { forced: 'forțată', downloaded: 'descărcată', unknown: 'Limbă necunoscută' },
};

/**
 * Names the audio tracks of a title by their language: "Hungarian", or "English · Commentary".
 * The index is the track's place in the list, which is what a player sends back.
 */
export function describeAudio(tracks: AudioTrack[], locale = 'en'): AudioTrack[] {
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  const seen = new Map<string, number>();
  return tracks.map((track, index) => {
    const code = languageKey(track.language);
    const known = LANGUAGE_CODES.includes(code);
    const name = known ? names.of(code)! : '';
    const own = track.title?.trim() ?? '';
    // A track that is only called "English" or "Magyar" says nothing its language does not.
    const extra = known && (languageKey(own) === code || own.toLowerCase() === name.toLowerCase()) ? '' : own;
    const text = [name.charAt(0).toLocaleUpperCase(locale) + name.slice(1), extra].filter(Boolean).join(' · ');
    const count = (seen.get(text) ?? 0) + 1;
    seen.set(text, count);
    return { ...track, index, title: text ? (count > 1 ? `${text} ${count}` : text) : code === 'und' ? (WORDS[locale] ?? WORDS.en!).unknown : null };
  });
}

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
