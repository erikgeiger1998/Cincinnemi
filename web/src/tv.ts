/**
 * Use on a television: arrow keys move the focus around the screen and the remote's Back
 * key goes back. Enabled by the TV app, or when the browser is a TV browser.
 */
import { goBack, store } from './hooks.ts';

export const BACK_KEY = 461;
/** Remote control keys for playback, as LG televisions send them. */
export const MEDIA_KEYS = { play: 415, pause: 19, forward: 417, rewind: 412 };

/** True once television mode has been switched on. */
export const onTelevision = (): boolean => document.documentElement.classList.contains('tv');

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

/**
 * The control to move to when going up or down: on the nearest line in that direction,
 * the one closest to where the focus is. Nothing is jumped over to reach something that
 * is merely better aligned further away.
 */
export function nextLine(from: Box, boxes: Box[], direction: 'up' | 'down'): number {
  const gap = (box: Box) => (direction === 'down' ? box.top - from.bottom : from.top - box.bottom);
  const beyond = boxes
    .map((box, index) => ({ box, index, gap: Math.max(0, gap(box)) }))
    .filter(({ box }) => {
      const middle = (box.top + box.bottom) / 2;
      return direction === 'down' ? middle > from.bottom - 2 : middle < from.top + 2;
    });
  if (!beyond.length) return -1;
  const first = beyond.reduce((a, b) => (b.gap < a.gap ? b : a));
  const reach = first.gap + (first.box.bottom - first.box.top) * 0.7;
  const aside = (box: Box) => Math.max(0, box.left - from.right, from.left - box.right);
  return beyond
    .filter((entry) => entry.gap <= reach)
    .sort((a, b) => aside(a.box) - aside(b.box) || Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left))[0]!
    .index;
}

function candidates(): HTMLElement[] {
  // An open window keeps the focus inside itself.
  const scope: ParentNode = document.querySelector('dialog[open]') ?? document;
  return [...scope.querySelectorAll<HTMLElement>(SELECTOR)].filter((element) => {
    if (element.classList.contains('arrow') || element.closest('.idle .player-top, .idle .player-bottom')) return false;
    // The credits link leads away from the app, where a remote is no help.
    if (element.closest('.credit')) return false;
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    // The newer test is far quicker than working out every element's style.
    return element.checkVisibility
      ? element.checkVisibility({ visibilityProperty: true })
      : getComputedStyle(element).visibility !== 'hidden';
  });
}

let moved = 0;

function focus(element: HTMLElement): void {
  // While a button is held down, jumping keeps up; single presses glide.
  const now = Date.now();
  const behavior: ScrollBehavior = now - moved < 220 ? 'auto' : 'smooth';
  moved = now;
  element.focus({ preventScroll: true });
  // The large picture at the top is shown whole.
  if (element.closest('.hero:not(.detail)')) window.scrollTo({ top: 0, behavior });
  else if (element.closest('.track')) {
    // Rows slide sideways by themselves; the page only has to move up or down.
    const box = element.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + box.top + box.height / 2 - window.innerHeight / 2, behavior });
  } else element.scrollIntoView({ block: 'center', inline: 'nearest', behavior });
}

/**
 * Moves between posters by looking only at the row concerned, which stays quick however
 * large the library is. Answers false when the general search has to decide.
 */
function moveInRows(active: HTMLElement, direction: Direction): boolean {
  const row = active.matches('.tile') ? active.closest('.track') : null;
  if (!row) return false;
  if (direction === 'left' || direction === 'right') {
    const cell = active.closest('.cell');
    const beside = direction === 'right' ? cell?.nextElementSibling : cell?.previousElementSibling;
    const tile = beside?.querySelector<HTMLElement>('.tile');
    if (tile) focus(tile);
    // The end of a row is the end: pressing on does not jump somewhere else.
    return Boolean(tile) || direction === 'right';
  }
  const rows = [...document.querySelectorAll('.track')];
  const next = rows[rows.indexOf(row) + (direction === 'down' ? 1 : -1)];
  if (!next) {
    // Above the first row of the home page, the picture's main button is the natural stop.
    const main = direction === 'up' ? document.querySelector<HTMLElement>('.hero:not(.detail) .button.primary') : null;
    if (main) focus(main);
    return Boolean(main);
  }
  const from = active.getBoundingClientRect().left;
  let best: HTMLElement | undefined;
  let nearest = Infinity;
  for (const tile of next.querySelectorAll<HTMLElement>('.tile')) {
    const gap = Math.abs(tile.getBoundingClientRect().left - from);
    if (gap < nearest) [best, nearest] = [tile, gap];
  }
  if (best) focus(best);
  return Boolean(best);
}

/** The page last left for the menu, so that going right returns to the same place. */
let left: HTMLElement | null = null;

/** Moves within the side menu, and between it and the page. */
function moveInMenu(active: HTMLElement, direction: Direction): boolean {
  const rail = active.closest('.rail');
  if (!rail) return false;
  if (direction === 'up' || direction === 'down') {
    const items = [...rail.querySelectorAll<HTMLElement>('.rail-item')];
    const next = items[items.indexOf(active) + (direction === 'down' ? 1 : -1)];
    if (next) next.focus();
  } else if (direction === 'right') {
    if (left?.isConnected) focus(left);
    else focusPage();
  }
  // The menu is left only to the right.
  return true;
}

function openMenu(from: HTMLElement): boolean {
  const item =
    document.querySelector<HTMLElement>('.rail-item[aria-current="page"]') ??
    document.querySelector<HTMLElement>('.rail-item[data-home]');
  if (!item) return false;
  left = from;
  item.focus();
  return true;
}

const inPage = (element: HTMLElement) => !element.closest('.rail');

/** Selects the first thing on the page, waiting a moment for it to load. */
export function focusPage(tries = 20): void {
  setTimeout(() => {
    const first =
      document.querySelector<HTMLElement>(
        '.with-rail .tv-search, .with-rail .button.primary, .with-rail .tile, .with-rail .tabs a, .with-rail .tabs button',
      ) ??
      // Pages of plain controls, such as Discover and Requests: their first one.
      document.querySelector<HTMLElement>(
        '.with-rail main select, .with-rail main button:not([disabled]), .with-rail main input:not([disabled]), .with-rail main a[href]',
      );
    if (first) focus(first);
    else if (tries > 0) focusPage(tries - 1);
  }, 150);
}

function move(direction: Direction): boolean {
  const active = document.activeElement as HTMLElement | null;
  const dialog = document.querySelector('dialog[open]');
  if (active && !dialog && (moveInMenu(active, direction) || moveInRows(active, direction))) return true;
  // The menu is entered from the page's left edge, never by moving up or down.
  const all = candidates().filter(inPage);
  if (!active || !all.includes(active)) {
    const first = all.find((e) => e.matches('.button.primary, .tile')) ?? all[0];
    if (first) focus(first);
    return Boolean(first);
  }
  const from = active.getBoundingClientRect();
  const others = all.filter((element) => element !== active);
  let best: HTMLElement | null = null;
  if (direction === 'up' || direction === 'down') {
    // The buttons in a picture's corner stand aside from the way down the page.
    const way = others.filter((element) => !element.closest('.hero-corner') || active.closest('.hero-corner'));
    best = way[nextLine(from, way.map((element) => element.getBoundingClientRect()), direction)] ?? null;
    // Arriving at the seasons lands on the one that is open.
    const tabs = best?.closest('.tabs');
    if (tabs && !tabs.contains(active)) best = tabs.querySelector<HTMLElement>('[aria-pressed="true"]') ?? best;
  } else {
    let bestDistance = Infinity;
    for (const element of others) {
      const d = distance(from, element.getBoundingClientRect(), direction);
      if (d !== null && d < bestDistance) [best, bestDistance] = [element, d];
    }
    // They are reached by going on to the right of the buttons, and left again.
    const hero = active.closest('.hero');
    if (!best && hero && direction === 'right') best = hero.querySelector<HTMLElement>('.hero-corner button');
    if (!best && hero && direction === 'left' && active.closest('.hero-corner')) {
      best = hero.querySelector<HTMLElement>('.button.primary');
    }
  }
  if (best) focus(best);
  else if (direction === 'left' && !dialog) return openMenu(active);
  return Boolean(best);
}

/** Some televisions leave the pointer remote's wheel to the page; scroll it ourselves then. */
function wheel(event: WheelEvent): void {
  if (!event.deltaY || document.querySelector('dialog[open], .player')) return;
  const before = window.scrollY;
  setTimeout(() => {
    if (window.scrollY === before && !event.defaultPrevented) {
      window.scrollBy({ top: Math.sign(event.deltaY) * window.innerHeight * 0.3, behavior: 'smooth' });
    }
  }, 120);
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
};

const pressed = new Set<string>();
const repeats = new WeakSet<KeyboardEvent>();
/** True for the further presses a held key sends; not every television marks them. */
export const isHeld = (event: KeyboardEvent): boolean => event.repeat || repeats.has(event);

export function enableTelevision(): void {
  document.documentElement.classList.add('tv');
  window.addEventListener('wheel', wheel, { passive: true });
  window.addEventListener('keyup', (event) => pressed.delete(event.key), true);
  window.addEventListener('blur', () => pressed.clear());
  window.addEventListener(
    'keydown',
    (event) => {
      if (pressed.has(event.key)) repeats.add(event);
      pressed.add(event.key);
      if (event.keyCode === BACK_KEY) {
        event.preventDefault();
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
        if (dialog) dialog.close();
        // Back on the first page leaves the app, as LG expects of apps on its televisions.
        else if (location.pathname === '/' && /web0s|webos/i.test(navigator.userAgent)) window.close();
        else goBack('/');
        return;
      }
      const direction = ARROWS[event.key];
      if (!direction) return;
      // While a film plays with no button selected, the arrows belong to the player, and
      // so does holding left or right, which winds through the film.
      if (document.querySelector('.player.idle')) return;
      if (document.querySelector('.player') && document.activeElement === document.body) return;
      const winding = isHeld(event) && (direction === 'left' || direction === 'right');
      if (winding && document.querySelector('.player') && !document.querySelector('.player .menu')) return;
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
      } else if ((direction === 'up' || direction === 'down') && !document.querySelector('.player, dialog[open]')) {
        // With nothing further to select, the rest of the page can still be seen.
        event.preventDefault();
        window.scrollBy({ top: (direction === 'down' ? 0.4 : -0.4) * window.innerHeight, behavior: 'smooth' });
      }
    },
    true,
  );
}
