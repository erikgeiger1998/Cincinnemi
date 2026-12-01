import type { Card } from './api.ts';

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
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

export const episodeCode = (card: Card) => `S${card.season} E${card.episode}`;

export const quality = (height: number | null) =>
  !height ? '' : height > 1440 ? '4K' : height > 800 ? 'Full HD' : height > 576 ? 'HD' : 'SD';

export const progressOf = (card: Card) =>
  card.duration && card.position ? Math.min(1, card.position / card.duration) : 0;
