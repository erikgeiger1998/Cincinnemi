/**
 * Use on a television: arrow keys move the focus around the screen and the remote's Back
 * key goes back. Enabled by the TV app, or when the browser is a TV browser.
 */
import { goBack, store } from './hooks.ts';

export const BACK_KEY = 461;
/** Remote control keys for playback, as LG televisions send them. */
export const MEDIA_KEYS = { play: 415, pause: 19, forward: 417, rewind: 412 };

export const isTelevision = (): boolean => {
  if (new URLSearchParams(location.search).has('tv')) store.set('tv', '1');
  return store.get('tv') === '1' || /web0s|webos|smart-?tv|netcast/i.test(navigator.userAgent);
};

type Direction = 'left' | 'right' | 'up' | 'down';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** How far a box is in one direction, or null when it does not lie that way. */
export function distance(from: Box, to: Box, direction: Direction): number | null {
  const horizontal = direction === 'left' || direction === 'right';
  const ahead =
    direction === 'right' ? (to.left + to.right) / 2 - (from.left + from.right) / 2
    : direction === 'left' ? (from.left + from.right) / 2 - (to.left + to.right) / 2
    : direction === 'down' ? (to.top + to.bottom) / 2 - (from.top + from.bottom) / 2
    : (from.top + from.bottom) / 2 - (to.top + to.bottom) / 2;
  if (ahead <= 1) return null;
  const gap = horizontal
    ? Math.max(0, to.top - from.bottom, from.top - to.bottom)
    : Math.max(0, to.left - from.right, from.left - to.right);
  // Sideways moves stay in their own row.
  if (horizontal && gap > 0) return null;
  const drift = horizontal
    ? Math.abs((to.top + to.bottom) / 2 - (from.top + from.bottom) / 2)
    : Math.abs((to.left + to.right) / 2 - (from.left + from.right) / 2);
  return ahead + gap * 4 + drift * 0.3;
}

const SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select, summary';

function candidates(): HTMLElement[] {
  // An open window keeps the focus inside itself.
  const scope: ParentNode = document.querySelector('dialog[open]') ?? document;
  return [...scope.querySelectorAll<HTMLElement>(SELECTOR)].filter((element) => {
    if (element.classList.contains('arrow') || element.closest('.idle .player-top, .idle .player-bottom')) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
  });
}

function focus(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  // The large picture at the top is shown whole.
  if (element.closest('.hero:not(.detail)')) window.scrollTo({ top: 0, behavior: 'smooth' });
  else if (element.closest('.track')) {
    // Rows slide sideways by themselves; the page only has to move up or down.
    const box = element.getBoundingClientRect();
    window.scrollBy({ top: box.top + box.height / 2 - window.innerHeight / 2, behavior: 'smooth' });
  } else element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
}

/** The poster to go to when moving from one row to the one above or below it. */
function neighbourRow(active: HTMLElement, direction: Direction, all: HTMLElement[]): HTMLElement | undefined {
  const row = active.closest('.track');
  if (!row || (direction !== 'up' && direction !== 'down')) return undefined;
  const rows = [...document.querySelectorAll('.track')];
  const next = rows[rows.indexOf(row) + (direction === 'down' ? 1 : -1)];
  if (!next) return undefined;
  const from = active.getBoundingClientRect().left;
  const offset = (element: HTMLElement) => Math.abs(element.getBoundingClientRect().left - from);
  return all.filter((element) => element.matches('.tile') && next.contains(element)).sort((a, b) => offset(a) - offset(b))[0];
}

function move(direction: Direction): boolean {
  const all = candidates();
  const active = document.activeElement as HTMLElement | null;
  if (!active || !all.includes(active)) {
    const first = all.find((e) => e.matches('.button.primary, .tile')) ?? all[0];
    if (first) focus(first);
    return Boolean(first);
  }
  const below = neighbourRow(active, direction, all);
  if (below) {
    focus(below);
    return true;
  }
  const from = active.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestDistance = Infinity;
  for (const element of all) {
    if (element === active) continue;
    const d = distance(from, element.getBoundingClientRect(), direction);
    if (d !== null && d < bestDistance) [best, bestDistance] = [element, d];
  }
  if (best) focus(best);
  return Boolean(best);
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
};

export function enableTelevision(): void {
  document.documentElement.classList.add('tv');
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.keyCode === BACK_KEY) {
        event.preventDefault();
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
        if (dialog) dialog.close();
        else goBack('/');
        return;
      }
      const direction = ARROWS[event.key];
      if (!direction) return;
      // While a film plays with hidden controls, the arrows belong to the player.
      if (document.querySelector('.player.idle')) return;
      const field = event.target;
      if (field instanceof HTMLInputElement) {
        if (field.type === 'range' && (direction === 'left' || direction === 'right')) return;
        const text = !['range', 'checkbox'].includes(field.type);
        if (text && direction === 'left' && (field.selectionStart ?? 0) > 0) return;
        if (text && direction === 'right' && (field.selectionStart ?? 0) < field.value.length) return;
      }
      if (move(direction)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
}
