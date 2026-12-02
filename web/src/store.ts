/**
 * The app from a television's store opens the server with "?store=1". It has no way to
 * request films: the pages and settings for that are left out.
 */
import { store } from './hooks.ts';

let known: boolean | undefined;

export function inStoreApp(): boolean {
  if (known === undefined) {
    // "store=0" switches it off again, for a television that had the store app before.
    const asked = new URLSearchParams(location.search).get('store');
    if (asked !== null) store.set('store', asked);
    known = (asked ?? store.get('store')) === '1';
  }
  return known;
}
