import { useCallback, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Card, type Collection, type Detail, type Home, type Discovered, type RadarrMovie, type RadarrRequest, type SonarrRequest, type SonarrSeries, type User } from './api.ts';
import { Art, Facts, Hero, Icon, Link, ListButton, Notice, Row, Spinner, Tile } from './components.tsx';
import { episodeCode, LANGUAGES, languageName, length, progressOf, timeLeft } from './format.ts';
import { navigate, useApi } from './hooks.ts';
import { language, t } from './i18n.ts';
import { OtherLanguages } from './languages.tsx';
import { MatchForm } from './match.tsx';
import { AvailableVersions, searchingText } from './matches.tsx';
import { ConfirmButton } from './ui.tsx';
import { DownloadButton, TitleHeading, TrailerButton } from './media.tsx';
import { useBackdropPreview } from './preview.tsx';
import { inStoreApp } from './store.ts';
import { onTelevision } from './tv.ts';

function Failed({ error, retry }: { error: string; retry: () => void }) {
  return (
    <Notice title={t('That did not load')}>
      <p>{error}</p>
      <button className="button primary" onClick={retry}>
        {t('Try again')}
      </button>
    </Notice>
  );
}

/** The outline of the home page, shown while it loads. */
const HomeSkeleton = () => (
  <div className="skeleton" role="status" aria-label={t('Loading')}>
    <div className="bone hero-bone" />
    {[0, 1].map((row) => (
      <div className="bone-row" key={row}>
        <div className="bone line" />
        <div className="bones">
          {Array.from({ length: 8 }, (_, i) => (
            <div className="bone" key={i} />
          ))}
        </div>
      </div>
    ))}
  </div>
);

/** A collection as one entry among titles: a folder of films. */
function folder(collection: Collection): Card {
  return {
    ...collection.upNext,
    id: collection.id,
    kind: 'collection',
    title: collection.title,
    overview: collection.overview,
    year: collection.year,
    rating: collection.rating,
    genres: collection.genres,
    languages: collection.languages,
    poster: collection.poster,
    backdrop: collection.backdrop,
    thumb: collection.thumb,
    logo: null,
    trailer: null,
    duration: null,
    height: null,
    position: 0,
    watched: collection.watched,
    isNew: false,
    count: collection.count,
    previewId: collection.upNext.id,
  };
}

export function HomePage({ user }: { user: User }) {
  const { data, error, reload } = useApi<Home>('/home');
  const empty = data !== undefined && !data.rows.length;
  useEffect(() => {
    if (!empty) return;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [empty, reload]);

  if (!data) return error ? <Failed error={error} retry={reload} /> : <HomeSkeleton />;
  if (empty) {
    return (
      <Notice title={t('Your library is empty')}>
        <p>{t('Titles appear here while the server scans your media folders.')}</p>
        {user.isAdmin && (
          <Link to="/settings/libraries" className="button primary">
            {t('Set up libraries')}
          </Link>
        )}
      </Notice>
    );
  }
  return (
    <>
      <Hero items={data.hero} />
      <div className="rows">
        {data.unmatched > 0 && (
          <div className="banner">
            <span>
              {t('Titles without a cover or description')}: <strong>{data.unmatched}</strong>
            </span>
            <Link to="/settings/libraries" className="button small primary">
              {t('Add their IMDb ID')}
            </Link>
          </div>
        )}
        {data.rows.map((row, index) => {
          const resume = row.key === 'continue';
          // Collections follow the viewer's own rows.
          const here = index === data.rows.findIndex((r) => r.key !== 'continue' && r.key !== 'list');
          return (
            <Fragment key={`${row.key}-${row.title}`}>
              {here && data.collections?.length > 0 && (
                <Row title={t('Collections')} items={data.collections.map(folder)} />
              )}
            <Row
              // Category names come from the library, already in the viewer's language.
              title={row.key === 'genre' ? row.title : t(row.title, row.values)}
              items={row.items}
              wide={resume}
              ranked={row.key === 'top'}
              onRemove={
                resume
                  ? (card) => api(`/items/${card.id}/hide`, { method: 'POST' }).then(reload, reload)
                  : undefined
              }
            />
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

function Grid({ items }: { items: Card[] }) {
  return (
    <div className="grid">
      {items.map((card) => (
        <Tile key={`${card.kind}-${card.id}`} card={card} />
      ))}
    </div>
  );
}

export function BrowsePage({ kind }: { kind: 'movies' | 'shows' }) {
  const titles = useApi<Card[]>(`/${kind}`);
  const { data: collections } = useApi<Collection[]>('/collections');
  const [genre, setGenre] = useState('');
  const [spoken, setSpoken] = useState('');
  const [sort, setSort] = useState('title');
  // Films that belong together stand in their folder instead of one by one.
  const data = useMemo(() => {
    if (!titles.data || !collections) return undefined;
    if (kind !== 'movies') return titles.data;
    const inside = new Set(collections.flatMap((c) => c.films.map((film) => film.id)));
    const sortKey = (card: Card) => card.title.replace(/^(the|a|az) /i, '');
    return [...titles.data.filter((card) => !inside.has(card.id)), ...collections.map(folder)].sort((a, b) =>
      sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true }),
    );
  }, [titles.data, collections, kind]);
  const { error, reload } = titles;
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;

  const genres = [...new Set(data.flatMap((card) => card.genres))].sort();
  const spokenLanguages = [...new Set(data.flatMap((card) => card.languages))].sort((a, b) =>
    languageName(a).localeCompare(languageName(b)),
  );
  const items = data.filter(
    (card) => (!genre || card.genres.includes(genre)) && (!spoken || card.languages.includes(spoken)),
  );
  if (sort === 'year') items.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  if (sort === 'rating') items.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));

  return (
    <main className="page">
      <div className="page-head">
        <h1>{t(kind === 'movies' ? 'Movies' : 'TV shows')}</h1>
        {genres.length > 0 && (
          <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label={t('Genre')}>
            <option value="">{t('All genres')}</option>
            {genres.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {spokenLanguages.length > 1 && (
          <select value={spoken} onChange={(e) => setSpoken(e.target.value)} aria-label={t('Language')}>
            <option value="">{t('All languages')}</option>
            {spokenLanguages.map((code) => (
              <option key={code} value={code}>
                {languageName(code)}
              </option>
            ))}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('Sort by')}>
          <option value="title">{t('A to Z')}</option>
          <option value="year">{t('Newest year')}</option>
          <option value="rating">{t('Highest rated')}</option>
        </select>
      </div>
      {!genre && !spoken && sort === 'title' && genres.length > 1 && (
        <div className="categories">
          {genres
            .map((name) => ({ name, items: data.filter((card) => card.genres.includes(name)) }))
            .sort((a, b) => b.items.length - a.items.length)
            .map((category) => (
              <Row key={category.name} title={category.name} items={category.items.slice(0, 30)} />
            ))}
          <h2>{t('All titles')}</h2>
        </div>
      )}
      {items.length ? <Grid items={items} /> : <p className="muted">{t('Nothing here yet.')}</p>}
    </main>
  );
}

export function MyListPage() {
  const { data, error, reload } = useApi<Card[]>('/my-list');
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;
  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('My list')}</h1>
      </div>
      {data.length ? (
        <Grid items={data} />
      ) : (
        <p className="muted">{t('Add movies and shows with the My list button, and find them here.')}</p>
      )}
    </main>
  );
}

export function SearchPage({ query }: { query: string }) {
  const [settled, setSettled] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const { data, error, reload } = useApi<Card[]>(`/search?q=${encodeURIComponent(settled)}`);
  if (error) return <Failed error={error} retry={reload} />;
  return (
    <main className="page">
      <div className="page-head">
        <h1>{settled ? t('Results for “{query}”', { query: settled }) : t('Search your library')}</h1>
      </div>
      {/* A television has no top bar, so its search box is on the page. */}
      {onTelevision() && (
        <input
          className="tv-search"
          type="search"
          autoFocus
          placeholder={t('Search')}
          aria-label={t('Search')}
          value={query}
          onChange={(e) => navigate(`/search?q=${encodeURIComponent(e.target.value)}`, true)}
        />
      )}
      {!data ? <Spinner /> : data.length ? <Grid items={data} /> : settled && <p className="muted">{t('No matches.')}</p>}
      {!inStoreApp() && <RadarrResults text={settled} />}
      {!inStoreApp() && <SonarrResults text={settled} />}
    </main>
  );
}

type AnyRequest = (RadarrRequest & { service: 'radarr' }) | (SonarrRequest & { service: 'sonarr' });

interface Requests<T> {
  enabled: boolean;
  problem: string | null;
  requests: T[];
}

/** How many more requests each press of "Show more" adds. */
const REQUESTS_PAGE = 20;

/** Movies and series someone asked for, and how far each has come. */
export function RequestsPage() {
  const movies = useApi<Requests<RadarrRequest>>('/radarr/requests');
  const series = useApi<Requests<SonarrRequest>>('/sonarr/requests');
  const { reload: reloadMovies } = movies;
  const { reload: reloadSeries } = series;
  const reload = useCallback(() => {
    reloadMovies();
    reloadSeries();
  }, [reloadMovies, reloadSeries]);
  useEffect(() => {
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const [shown, setShown] = useState(REQUESTS_PAGE);
  const error = movies.error || series.error;
  if (error) return <Failed error={error} retry={reload} />;
  if (!movies.data || !series.data) return <Spinner />;
  const requests: AnyRequest[] = [
    ...movies.data.requests.map((r) => ({ ...r, service: 'radarr' as const })),
    ...series.data.requests.map((r) => ({ ...r, service: 'sonarr' as const })),
  ].sort((a, b) => b.requestedAt - a.requestedAt);
  const idOf = (r: AnyRequest) => (r.service === 'radarr' ? r.tmdbId : r.tvdbId);
  const act = (r: AnyRequest, method: 'POST' | 'DELETE') => {
    const key = `${r.service}-${idOf(r)}`;
    api(`/${r.service}/requests/${idOf(r)}${method === 'POST' ? '/retry' : ''}`, { method }).then(
      () => {
        const again = r.service === 'radarr' ? t('Radarr was asked to look again.') : t('Sonarr was asked to look again.');
        setNotice({ key, text: method === 'POST' ? again : '' });
        reload();
      },
      (e: Error) => setNotice({ key, text: e.message }),
    );
  };
  const describe = (r: AnyRequest): string => {
    const p = r.progress;
    if (!p) return t('Status unknown');
    const sonarr = r.service === 'sonarr';
    switch (p.state) {
      case 'ready': return t('In your library');
      case 'importing':
        return sonarr ? t('Download finished. Sonarr is moving it into place…') : t('Download finished. Radarr is moving it into place…');
      case 'downloaded': return t('Downloaded, adding to your library…');
      case 'downloading': return `${t('Downloading')} ${p.percent ?? 0}%${p.timeLeft ? ` · ${p.timeLeft}` : ''}`;
      case 'problem': return `${t('Problem')}: ${p.message ?? ''}`;
      case 'done': return t('Downloaded earlier. Request it again to get it back.');
      case 'removed': return sonarr ? t('No longer in Sonarr') : t('No longer in Radarr');
      default: return searchingText(p);
    }
  };
  const link = (r: AnyRequest) =>
    r.itemId ? `/title/${r.itemId}` : r.service === 'radarr' ? `/discover/${r.tmdbId}` : null;
  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Requests')}</h1>
      </div>
      {movies.data.problem && <p className="error">{movies.data.problem}</p>}
      {series.data.problem && <p className="error">{series.data.problem}</p>}
      {requests.length ? (
        <ul className="requests">
          {requests.slice(0, shown).map((r) => {
            const key = `${r.service}-${idOf(r)}`;
            const to = link(r);
            return (
              <li key={key}>
                {r.poster && <img src={r.poster} alt="" loading="lazy" />}
                <div>
                  <b>
                    {to ? <Link to={to}>{r.title}</Link> : r.title}
                    {r.year ? ` (${r.year})` : ''}
                    {r.service === 'sonarr' ? ` · ${t('TV show')}` : ''}
                    {r.language ? ` · ${languageName(r.language)}` : ''}
                  </b>
                  <span role="status">{describe(r)}</span>
                  {r.service === 'sonarr' && r.progress?.total ? (
                    <small>{t('{have} of {total} episodes', { have: r.progress.have ?? 0, total: r.progress.total })}</small>
                  ) : null}
                  {r.warning && <small>{r.warning}</small>}
                  {r.progress?.state === 'downloading' && <progress max={100} value={r.progress.percent ?? 0} />}
                  {r.by && <small>{t('Requested by {name}', { name: r.by })}</small>}
                  {r.progress?.state !== 'ready' && (
                    <span className="request-actions">
                      {r.progress?.state !== 'downloaded' && r.progress?.state !== 'downloading' && (
                        <button className="button small" onClick={() => act(r, 'POST')}>
                          {t('Request again')}
                        </button>
                      )}
                      <ConfirmButton label={t('Cancel request')} confirm={t('Cancel it?')} onConfirm={() => act(r, 'DELETE')} />
                    </span>
                  )}
                  {r.progress?.state === 'searching' && !r.progress.starting && (
                    <AvailableVersions service={r.service} id={idOf(r)} summary={r.progress.matches} onChosen={reload} />
                  )}
                  {notice && notice.key === key && <small role="alert">{notice.text}</small>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">{t('Search for a movie or a series and choose it to request it.')}</p>
      )}
      {requests.length > shown && (
        <button className="button" onClick={() => setShown((n) => n + REQUESTS_PAGE)}>
          {t('Show more')}
        </button>
      )}
    </main>
  );
}

/** Movies Radarr can fetch. Choosing one asks Radarr to download it; it joins the library once it is ready. */
function RadarrResults({ text }: { text: string }) {
  const { data } = useApi<{ enabled: boolean; languages: string[]; movies: RadarrMovie[] }>(
    `/radarr/search?q=${encodeURIComponent(text)}`,
  );
  if (!data?.enabled) return null;
  const movies = data.movies.filter((m) => !m.inLibrary);
  if (!movies.length) return null;
  return (
    <section className="radarr-results">
      <h2>{t('Get more movies')}</h2>
      <RequestGrid movies={movies} languages={data.languages} />
    </section>
  );
}

/** Series Sonarr can fetch. */
function SonarrResults({ text }: { text: string }) {
  const { data } = useApi<{ enabled: boolean; languages: string[]; series: SonarrSeries[] }>(
    `/sonarr/search?q=${encodeURIComponent(text)}`,
  );
  if (!data?.enabled) return null;
  const series = data.series.filter((s) => !s.inLibrary);
  if (!series.length) return null;
  return (
    <section className="radarr-results">
      <h2>{t('Get more series')}</h2>
      <RequestGrid series={series} languages={data.languages} />
    </section>
  );
}

/** A movie or a series that can be requested. */
type Requestable = (RadarrMovie | SonarrSeries | Discovered) & { series?: boolean };

/** Movies or series that can be requested, each with a language to choose and a button. */
function RequestGrid({
  movies, series, languages, seriesLanguages = languages,
}: {
  movies?: Requestable[];
  series?: Requestable[];
  languages: string[];
  seriesLanguages?: string[];
}) {
  const [asked, setAsked] = useState<Record<string, 'busy' | 'done' | 'cancelled' | string>>({});
  /** The number of a request made here: a series found by browsing gets it from Sonarr. */
  const [made, setMade] = useState<Record<string, number>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const items = [...(movies ?? []), ...(series ?? []).map((s) => ({ ...s, series: true }))].map((m) => {
    const isSeries = Boolean(m.series) || 'tvdbId' in m;
    // Found by searching, a series is known by TheTVDB; found by browsing, by TMDB.
    const id = 'tvdbId' in m ? m.tvdbId : m.tmdbId;
    return {
      ...m, series: isSeries, id, key: `${isSeries ? 's' : 'm'}${id}`,
      page: isSeries ? null : `/discover/${id}`,
      path: isSeries ? '/sonarr/add' : '/radarr/add',
      body: isSeries
        ? ('tvdbId' in m ? { tvdbId: id } : { tmdbId: id })
        : { tmdbId: id, title: m.title, year: m.year, poster: m.poster },
      languages: isSeries ? seriesLanguages : languages,
    };
  });
  const request = (item: (typeof items)[number]) => {
    setAsked((now) => ({ ...now, [item.key]: 'busy' }));
    api<{ id?: number }>(item.path, { body: { ...item.body, language: chosen[item.key] ?? item.languages[0] ?? '' } }).then(
      (answer) => {
        setMade((now) => ({ ...now, [item.key]: answer.id ?? item.id }));
        setAsked((now) => ({ ...now, [item.key]: 'done' }));
      },
      (e: Error) => setAsked((now) => ({ ...now, [item.key]: e.message })),
    );
  };
  const [failed, setFailed] = useState<Record<string, string>>({});
  const cancel = (item: (typeof items)[number], id: number) => {
    setFailed((now) => ({ ...now, [item.key]: '' }));
    api(`/${item.series ? 'sonarr' : 'radarr'}/requests/${id}`, { method: 'DELETE' }).then(
      () => setAsked((now) => ({ ...now, [item.key]: 'cancelled' })),
      (e: Error) => setFailed((now) => ({ ...now, [item.key]: e.message })),
    );
  };
  return (
    <div className="grid">
      {items.map((item) => {
        // What was done here counts for more than what the list said when it was loaded.
        const state = asked[item.key] ?? (item.requested ? 'done' : undefined);
        const known = made[item.key] === undefined ? item.request : null;
        const cancelId = made[item.key] ?? (item.request?.canCancel ? item.request.id : undefined);
        const matches = known?.matches && !known.matches.exact ? known.matches : null;
        const locked = state === 'busy' || state === 'done';
        const face = (
          <>
            <span className="frame">{item.poster && <img src={item.poster} alt="" loading="lazy" />}</span>
            <span className="tile-title">
              {item.title}
              {item.year ? ` (${item.year})` : ''}
            </span>
          </>
        );
        return (
          <div key={item.key} className="tile" title={item.overview ?? item.title}>
            {item.page ? (
              <Link to={item.page} className="open">
                {face}
              </Link>
            ) : (
              <div className="open">{face}</div>
            )}
            {item.genres && item.genres.length > 0 && (
              <small className="genres">{item.genres.slice(0, 3).join(' · ')}</small>
            )}
            {/* At the bottom, so the buttons of a row line up whatever the length of the titles. */}
            <div className="controls">
              {item.languages.length > 0 && !locked && (
                <select
                  aria-label={t('Language to download')}
                  value={chosen[item.key] ?? item.languages[0]}
                  onChange={(e) => setChosen((now) => ({ ...now, [item.key]: e.target.value }))}
                >
                  {item.languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code)}
                    </option>
                  ))}
                </select>
              )}
              {locked ? (
                <>
                  <small role="status">
                    {state === 'busy'
                      ? t('Requesting…')
                      : matches ? searchingText({ matches }) : t(item.downloaded ? 'Downloaded, adding soon' : 'Requested. It will appear in your library when downloaded.')}{' '}
                    {state !== 'busy' && (
                      <Link to={matches?.count && item.page ? item.page : '/requests'}>
                        {matches?.count ? t('Show available versions') : t('See progress')}
                      </Link>
                    )}
                  </small>
                  {state === 'done' && cancelId !== undefined && !item.downloaded && (
                    <ConfirmButton label={t('Cancel request')} confirm={t('Cancel it?')} onConfirm={() => cancel(item, cancelId)} />
                  )}
                  {failed[item.key] && <small role="alert">{failed[item.key]}</small>}
                </>
              ) : (
                <>
                  <button className="button" onClick={() => request(item)}>
                    {item.series ? t('Fetch this series') : t('Fetch this movie')}
                  </button>
                  {state === 'cancelled' ? <small role="status">{t('Request cancelled')}</small> : state && <small role="alert">{state}</small>}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const BROWSES: [string, string][] = [
  ['recommended', 'Recommended for you'],
  ['trending', 'Trending'],
  ['new', 'New releases'],
  ['popular', 'Most popular'],
  ['rating', 'Highest rated'],
];

/** Finds movies and series to request: recommended, new, or filtered by genre, year and original language. */
export function DiscoverPage() {
  const [type, setType] = useState('');
  const [browse, setBrowse] = useState('recommended');
  const [genre, setGenre] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [original, setOriginal] = useState('');
  const [market, setMarket] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState<Discovered[]>([]);
  const query = new URLSearchParams({ type, browse, genre, from, to, original, market, page: String(page) });
  for (const [key, value] of [...query]) if (!value) query.delete(key);
  const { data, error, reload } = useApi<{
    genres: { id: number; name: string }[];
    languages: string[];
    seriesLanguages: string[];
    types: string[];
    type: string;
    movies: Discovered[];
    more: boolean;
  }>(`/discover?${query}`);
  const end = useRef<HTMLDivElement>(null);
  // Changing a filter starts the list again from the first page.
  const change = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setPage(1);
    setPages([]);
  };
  const same = (a: Discovered, b: Discovered) => a.tmdbId === b.tmdbId && Boolean(a.series) === Boolean(b.series);
  const shown = [...pages, ...(data?.movies ?? [])].filter((m, i, all) => all.findIndex((o) => same(o, m)) === i);
  // Scrolling to the end of the list loads the next page.
  useEffect(() => {
    const mark = end.current;
    if (!mark || !data?.more) return;
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setPages(shown);
        setPage((now) => now + 1);
      },
      { rootMargin: '600px' },
    );
    watcher.observe(mark);
    return () => watcher.disconnect();
  }, [data, shown.length]);
  const year = new Date().getFullYear();
  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Discover')}</h1>
        {data && data.types.length > 1 && (
          <select value={data.type} onChange={change(setType)} aria-label={t('Type')}>
            {data.types.map((value) => (
              <option key={value} value={value}>
                {value === 'movie' ? t('Movies') : value === 'tv' ? t('TV shows') : t('Movies and TV shows')}
              </option>
            ))}
          </select>
        )}
        <select value={browse} onChange={change(setBrowse)} aria-label={t('Show')}>
          {BROWSES.map(([value, label]) => (
            <option key={value} value={value}>
              {t(label)}
            </option>
          ))}
        </select>
        <select value={genre} onChange={change(setGenre)} aria-label={t('Genre')}>
          <option value="">{t('All genres')}</option>
          {data?.genres.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <select value={original} onChange={change(setOriginal)} aria-label={t('Original language')}>
          <option value="">{t('Any original language')}</option>
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {languageName(code)}
            </option>
          ))}
        </select>
        <select value={market} onChange={change(setMarket)} aria-label={t('Released for')}>
          <option value="">{t('Released anywhere')}</option>
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {t('Released for: {language}', { language: languageName(code) })}
            </option>
          ))}
        </select>
        <input className="year" type="number" min={1888} max={year + 2} placeholder={t('From year')} aria-label={t('From year')}
          value={from} onChange={change(setFrom)} />
        <input className="year" type="number" min={1888} max={year + 2} placeholder={t('To year')} aria-label={t('To year')}
          value={to} onChange={change(setTo)} />
      </div>
      {error ? (
        <Failed error={error} retry={reload} />
      ) : !data && !shown.length ? (
        <Spinner />
      ) : shown.length ? (
        <>
          <section className="radarr-results">
            <RequestGrid movies={shown} languages={data?.languages ?? []} seriesLanguages={data?.seriesLanguages ?? []} />
          </section>
          {data?.more && <div ref={end} className="more" aria-hidden />}
        </>
      ) : (
        <p className="muted">{t('No matches.')}</p>
      )}
    </main>
  );
}

/** The large picture of a title, which starts moving after a moment. */
function Showcase({ card, previewId, children }: { card: Card; previewId?: number; children: React.ReactNode }) {
  const preview = useBackdropPreview(previewId ?? card.id, 2500);
  return (
    <header ref={preview.ref} className={preview.playing ? 'hero detail playing' : 'hero detail'}>
      <div className="hero-art">
        <Art src={card.backdrop} title="" />
        {preview.video}
      </div>
      <div className="hero-text">{children}</div>
      <div className="hero-corner">{preview.buttons}</div>
    </header>
  );
}

/** When something started now would be over. */
function endsAt(card: Card): string | undefined {
  const left = (card.duration ?? 0) - card.position;
  if (left <= 0) return undefined;
  const time = new Date(Date.now() + left * 1000).toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit' });
  return t('Ends at {time}', { time });
}

/** Films that belong together, listed in order like the episodes of a season. */
export function CollectionPage({ id }: { id: string }) {
  const { data, error, reload } = useApi<Collection>(`/collections/${id}`);
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;
  const target = data.upNext;
  const mark = (film: Card) =>
    api(`/items/${film.id}/watched`, { body: { watched: !film.watched } }).then(reload, reload);
  return (
    <>
      <Showcase card={folder(data)} previewId={target.id}>
        <span className="eyebrow">{t('Collection')}</span>
        <h1>{data.title}</h1>
        <p className="facts">
          <span>{t('{n} films', { n: data.count })}</span>
          <span>
            {data.films[0]!.year}–{data.films.at(-1)!.year}
          </span>
          {data.genres.slice(0, 3).map((genre) => (
            <span key={genre}>{genre}</span>
          ))}
        </p>
        {data.overview && <p className="overview">{data.overview}</p>}
        <div className="actions">
          <Link to={`/watch/${target.id}`} className="button primary">
            <Icon name="play" /> {t(target.position ? 'Resume' : 'Play')}: {target.title}
          </Link>
        </div>
      </Showcase>
      <main className="page episodes">
        <ol>
          {data.films.map((film, index) => (
            <li key={film.id}>
              <Link to={`/title/${film.id}`} className="episode">
                <div className="frame">
                  <Art src={film.thumb ?? film.poster} title={film.title} />
                  {progressOf(film) > 0 && (
                    <span className="progress">
                      <span style={{ width: `${progressOf(film) * 100}%` }} />
                    </span>
                  )}
                </div>
                <div>
                  <h3>
                    {index + 1}. {film.title}
                  </h3>
                  <small>
                    {[film.year, film.position ? timeLeft(film) : length(film.duration)].filter(Boolean).join(' · ')}
                  </small>
                  {film.overview && <p>{film.overview}</p>}
                </div>
              </Link>
              <button
                className={film.watched ? 'round on' : 'round'}
                aria-pressed={film.watched}
                aria-label={t(film.watched ? 'Mark as unwatched' : 'Mark as watched')}
                title={t(film.watched ? 'Mark as unwatched' : 'Mark as watched')}
                onClick={() => mark(film)}
              >
                <Icon name="check" />
              </button>
            </li>
          ))}
        </ol>
      </main>
    </>
  );
}

/** On a film's own page: the rest of its collection. */
function SameCollection({ id }: { id: number }) {
  const { data } = useApi<Collection>(`/collections/${id}`);
  if (!data) return null;
  return (
    <div className="similar">
      <Row title={data.title} items={[folder(data), ...data.films]} />
    </div>
  );
}

export function TitlePage({ id, admin, downloads }: { id: string; admin: boolean; downloads: boolean }) {
  const { data, error, reload } = useApi<Detail>(`/items/${id}`);
  const [season, setSeason] = useState<number | null>(null);
  const [problem, setProblem] = useState('');

  // An episode address leads to its show.
  useEffect(() => {
    if (data?.kind === 'episode' && data.showId) navigate(`/title/${data.showId}`, true);
  }, [data]);

  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;

  const episodes = data.episodes ?? [];
  const seasons = [...new Set(episodes.map((e) => e.season!))].sort((a, b) => (a || 999) - (b || 999));
  const selected = season !== null && seasons.includes(season) ? season : (data.upNext?.season ?? seasons[0]);
  const watched = data.kind === 'show' ? episodes.every((e) => e.watched) : data.watched;
  const about = data.seasons?.find((s) => s.season === selected);
  const seasonName = (number: number) => number === 0 ? t('Specials') : t('Season {n}', { n: number });
  const target = data.kind === 'show' ? data.upNext : data;

  const mark = (itemId: number, value: boolean) =>
    api(`/items/${itemId}/watched`, { body: { watched: value } }).then(
      () => {
        setProblem('');
        reload();
      },
      (e: Error) => setProblem(e.message),
    );

  return (
    <>
      <Showcase card={data}>
          <TitleHeading card={data} />
          <Facts card={data} ends={data.kind === 'movie' ? endsAt(data) : undefined} />
          {data.kind === 'movie' && progressOf(data) > 0 && (
            <div className="resume">
              <span className="progress">
                <span style={{ width: `${progressOf(data) * 100}%` }} />
              </span>
              <small>{timeLeft(data)}</small>
            </div>
          )}
          {data.overview && <p className="overview">{data.overview}</p>}
          <div className="actions">
            {target && (
              <Link to={`/watch/${target.id}`} className="button primary">
                <Icon name="play" />
                {data.kind === 'show'
                  ? `${t(target.position ? 'Resume' : 'Play')} ${episodeCode(target)}`
                  : t(target.position ? 'Resume' : 'Play')}
              </Link>
            )}
            {data.kind === 'movie' && data.position > 0 && (
              <Link to={`/watch/${data.id}?t=0`} className="button">
                <Icon name="rewind" /> {t('Start over')}
              </Link>
            )}
            <TrailerButton card={data} />
            {downloads && data.kind === 'movie' && <DownloadButton id={data.id} />}
            <ListButton card={data} onChange={reload} />
            <span className="thumbs">
              {([1, -1] as const).map((value) => (
                <button
                  key={value}
                  className={data.reaction === value ? 'round on' : 'round'}
                  aria-pressed={data.reaction === value}
                  aria-label={t(value === 1 ? 'I like this' : 'Not for me')}
                  title={t(value === 1 ? 'I like this' : 'Not for me')}
                  onClick={() =>
                    api(`/items/${data.id}/reaction`, { body: { value: data.reaction === value ? 0 : value } }).then(
                      reload,
                      (e: Error) => setProblem(e.message),
                    )
                  }
                >
                  <Icon name={value === 1 ? 'up' : 'down'} />
                </button>
              ))}
            </span>
            <button className="button" onClick={() => mark(data.id, !watched)}>
              <Icon name="check" /> {t(watched ? 'Mark as unwatched' : 'Mark as watched')}
            </button>
          </div>
          {problem && <p className="error">{problem}</p>}
          {data.kind === 'movie' && <OtherLanguages id={data.id} onArrival={reload} />}
          {data.cast.length > 0 && (
            <p className="people-line">
              <span className="muted">{t('Cast')}:</span> {data.cast.slice(0, 6).join(', ')}
            </p>
          )}
          {data.directors.length > 0 && (
            <p className="people-line">
              <span className="muted">{t(data.kind === 'show' ? 'Created by' : 'Director')}:</span>{' '}
              {data.directors.join(', ')}
            </p>
          )}
          {admin && (
            <details className="fix" open={!data.overview || !data.poster}>
              <summary>
                {t(!data.overview || !data.poster ? 'Cover or description missing' : 'Wrong details?')}
              </summary>
              <MatchForm id={data.id} title={data.title} onDone={reload} />
            </details>
          )}
          {data.subtitles && data.subtitles.length > 0 && (
            <p className="muted">{t('Subtitles: {list}', { list: data.subtitles.join(', ') })}</p>
          )}
      </Showcase>

      {data.kind === 'show' && (
        <main className="page episodes">
          <div className="tabs">
            {seasons.map((number) => (
              <button key={number} aria-pressed={number === selected} onClick={() => setSeason(number)}>
                {seasonName(number)}
              </button>
            ))}
          </div>
          {about && (about.poster || about.overview) && (
            <div className="season">
              {about.poster && <img src={about.poster} alt="" />}
              <div>
                <h2>{about.name ?? seasonName(about.season)}</h2>
                {about.overview && <p>{about.overview}</p>}
              </div>
            </div>
          )}
          {selected !== undefined && (
            <OtherLanguages
              key={selected}
              id={data.id}
              season={selected}
              episodes={episodes.filter((e) => e.season === selected).length}
              onArrival={reload}
            />
          )}
          <ol>
            {episodes
              .filter((e) => e.season === selected)
              .map((e) => (
                <li key={e.id}>
                  <Link to={`/watch/${e.id}`} className="episode">
                    <div className="frame">
                      <Art src={e.backdrop} title={t('Episode {n}', { n: e.episode! })} />
                      {progressOf(e) > 0 && (
                        <span className="progress">
                          <span style={{ width: `${progressOf(e) * 100}%` }} />
                        </span>
                      )}
                    </div>
                    <div>
                      <h3>
                        {e.episode}. {e.title}
                      </h3>
                      <small>{e.position ? timeLeft(e) : length(e.duration)}</small>
                      {e.overview && <p>{e.overview}</p>}
                    </div>
                  </Link>
                  {downloads && <DownloadButton id={e.id} compact />}
                  <button
                    className={e.watched ? 'round on' : 'round'}
                    aria-pressed={e.watched}
                    aria-label={t('Episode {n} watched', { n: e.episode! })}
                    title={t(e.watched ? 'Mark as unwatched' : 'Mark as watched')}
                    onClick={() => mark(e.id, !e.watched)}
                  >
                    <Icon name="check" />
                  </button>
                </li>
              ))}
          </ol>
        </main>
      )}
      {data.collectionId && <SameCollection id={data.collectionId} />}
      {data.similar.length > 0 && (
        <div className="similar">
          <Row title={t('More like this')} items={data.similar} />
        </div>
      )}
    </>
  );
}
