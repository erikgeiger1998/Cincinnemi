import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api.ts';

const NAVIGATED = 'cincinnemi:navigate';
let depth = 0;

// ---- Where each page was left, so that Back returns there ----

/** How far down a page was, and the link that was used on it (for a television's remote). */
const places = new Map<string, { y: number; link: string | null }>();
const newKey = () => Math.random().toString(36).slice(2);
// Tests load this file without a browser.
const inBrowser = typeof history !== 'undefined';
let entry: string = (inBrowser && history.state?.key) || newKey();
let stopReturning = () => {};

// The browser would restore the position before the page has its content, and end up at the bottom.
if (inBrowser) {
  history.scrollRestoration = 'manual';
  history.replaceState({ key: entry }, '');
}

/** Scrolls back once the page has grown tall enough again. Anything the viewer does stops it. */
function returnTo({ y, link }: { y: number; link: string | null }): void {
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  let tries = 60;
  let timer = setTimeout(step, 50);
  stopReturning = () => {
    clearTimeout(timer);
    for (const name of events) window.removeEventListener(name, stopReturning);
  };
  for (const name of events) window.addEventListener(name, stopReturning, { passive: true });
  function step() {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    if (room < y && --tries > 0) {
      // A list that loads more as its end is reached has to be taken there.
      if (document.querySelector('.more')) window.scrollTo(0, room);
      timer = setTimeout(step, 50);
      return;
    }
    window.scrollTo(0, y);
    // A television selects the first thing on a new page; select what was used instead.
    if (link && document.documentElement.classList.contains('tv')) {
      timer = setTimeout(() => {
        document.querySelector<HTMLElement>(`a[href="${CSS.escape(link)}"]`)?.focus({ preventScroll: true });
        window.scrollTo(0, y);
        stopReturning();
      }, 300);
    } else stopReturning();
  }
}

// Registered before the pages listen, so it runs before the next page is drawn.
if (inBrowser) {
  window.addEventListener('popstate', () => {
    stopReturning();
    entry = history.state?.key ?? newKey();
    const place = places.get(entry);
    window.scrollTo(0, 0);
    if (place?.y) returnTo(place);
  });
}

export function navigate(to: string, replace = false): void {
  stopReturning();
  if (replace) history.replaceState({ key: entry }, '', to);
  else {
    places.set(entry, { y: window.scrollY, link: document.activeElement?.getAttribute('href') ?? null });
    entry = newKey();
    history.pushState({ key: entry }, '', to);
    depth++;
  }
  window.dispatchEvent(new Event(NAVIGATED));
  if (!replace) window.scrollTo(0, 0);
}

/** Goes back inside the app, or to `fallback` when the page was opened directly. */
export function goBack(fallback: string): void {
  if (depth > 0) {
    depth--;
    history.back();
  } else navigate(fallback, true);
}

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener(NAVIGATED, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(NAVIGATED, listener);
  };
}

export function useLocation(): URL {
  const href = useSyncExternalStore(subscribe, () => location.href);
  return new URL(href);
}

let saving: Promise<unknown> = Promise.resolve();

/** Pages loaded after leaving the player wait for the position to be saved first. */
export function trackSave(request: Promise<unknown>): void {
  saving = Promise.allSettled([saving, request]);
}

export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let current = true;
    saving.then(() => api<T>(path)).then(
      (data) => current && setState({ path, data }),
      (error: Error) =>
        current && setState((old) => ({ path, data: old.path === path ? old.data : undefined, error: error.message })),
    );
    return () => {
      current = false;
    };
  }, [path, version]);

  // Never show one page's data under another page's address.
  const fresh = state.path === path ? state : { data: undefined, error: undefined };
  return { data: fresh.data, error: fresh.error, reload };
}

export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`cincinnemi:${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`cincinnemi:${key}`, value);
    } catch {
      // Preferences are a convenience only.
    }
  },
};
