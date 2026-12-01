import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api.ts';

const NAVIGATED = 'cincinnemi:navigate';
let depth = 0;

export function navigate(to: string, replace = false): void {
  if (replace) history.replaceState(null, '', to);
  else {
    history.pushState(null, '', to);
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
