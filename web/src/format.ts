import type { Card } from './api.ts';
import { language, t } from './i18n.ts';

export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function length(seconds: number | null): string {
  if (!seconds) return '';
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60
    ? t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 })
    : t('{m} min', { m: minutes });
}

export const episodeCode = (card: Card) => `S${card.season} E${card.episode}`;

export const quality = (height: number | null) =>
  !height ? '' : height > 1440 ? '4K' : height > 800 ? 'Full HD' : height > 576 ? 'HD' : 'SD';

export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([language()], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(language()) + name.slice(1);
  } catch {
    return code;
  }
}

export const LANGUAGES = ['hu', 'en', 'ro', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'nl', 'ru', 'uk', 'cs', 'sk', 'ja', 'ko', 'zh'];

export const timeLeft = (card: Card) =>
  card.duration && card.position ? t('{time} left', { time: length(card.duration - card.position) }) : '';

export function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const step = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return `${(bytes / 1000 ** step).toLocaleString(language(), { maximumFractionDigits: step > 2 ? 1 : 0 })} ${units[step]}`;
}

export const progressOf = (card: Card) =>
  card.duration && card.position ? Math.min(1, card.position / card.duration) : 0;

/** How far each step jumps while an arrow is held down: further the longer it is held. */
export const scrubStep = (steps: number) => (steps < 8 ? 10 : steps < 20 ? 30 : 60);

