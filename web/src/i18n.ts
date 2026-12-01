import { store } from './hooks.ts';
import { TRANSLATIONS } from './translations.ts';

export const INTERFACE_LANGUAGES = [
  ['en', 'English'],
  ['hu', 'Magyar'],
  ['ro', 'Română'],
] as const;

let current = 'en';

/**
 * Uses the profile's language. Signed-out screens keep the last one used on this device,
 * and a new device follows the browser.
 */
export function setLanguage(chosen: string | undefined): string {
  const wanted =
    chosen !== undefined ? chosen || 'en' : (store.get('language') ?? navigator.language.slice(0, 2));
  current = INTERFACE_LANGUAGES.some(([code]) => code === wanted) ? wanted : 'en';
  if (chosen !== undefined) store.set('language', current);
  document.documentElement.lang = current;
  return current;
}

export const language = () => current;

/** Translates interface text, filling in {placeholders}. Unknown text stays as it is. */
export function t(text: string, values: Record<string, string | number> = {}): string {
  const entry = Object.hasOwn(TRANSLATIONS, text) ? TRANSLATIONS[text] : undefined;
  const translated = current === 'hu' ? entry?.[0] : current === 'ro' ? entry?.[1] : undefined;
  return (translated ?? text).replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
}
