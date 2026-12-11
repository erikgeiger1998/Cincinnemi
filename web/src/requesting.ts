import { useApi } from './hooks.ts';
import { inStoreApp } from './store.ts';

/** Which kinds of title can be requested here. Neither is offered in the store apps. */
export function useRequesting() {
  const movies = useApi<{ enabled: boolean }>('/radarr/requests').data?.enabled && !inStoreApp();
  const series = useApi<{ enabled: boolean }>('/sonarr/requests').data?.enabled && !inStoreApp();
  return { movies: Boolean(movies), series: Boolean(series), any: Boolean(movies || series) };
}
