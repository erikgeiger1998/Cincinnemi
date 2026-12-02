import { Fragment, useEffect, useMemo, useState } from 'react';
import { api, type Card, type Collection, type Detail, type Home, type RadarrMovie, type RadarrRequest, type User } from './api.ts';
import { Art, Facts, Hero, Icon, Link, ListButton, Notice, Row, Spinner, Tile } from './components.tsx';
import { episodeCode, languageName, length, progressOf, timeLeft } from './format.ts';
import { navigate, useApi } from './hooks.ts';
import { language, t } from './i18n.ts';
import { MatchForm } from './match.tsx';
import { DownloadButton, TitleHeading, TrailerButton } from './media.tsx';
import { useBackdropPreview } from './preview.tsx';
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
      <RadarrResults text={settled} />
    </main>
  );
}

/** Movies someone asked for, and how far each has come. */
export function RequestsPage() {
  const { data, error, reload } = useApi<{ enabled: boolean; problem: string | null; requests: RadarrRequest[] }>(
    '/radarr/requests',
  );
  useEffect(() => {
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Spinner />;
  const describe = (r: RadarrRequest): string => {
    const p = r.progress;
    if (!p) return t('Status unknown');
    switch (p.state) {
      case 'ready': return t('In your library');
      case 'downloaded': return t('Downloaded, adding to your library…');
      case 'downloading': return `${t('Downloading')} ${p.percent ?? 0}%${p.timeLeft ? ` · ${p.timeLeft}` : ''}`;
      case 'problem': return `${t('Problem')}: ${p.message ?? ''}`;
      case 'removed': return t('No longer in Radarr');
      default: return t('Found. Looking for a download…');
    }
  };
  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Requests')}</h1>
      </div>
      {data.problem && <p className="error">{data.problem}</p>}
      {data.requests.length ? (
        <ul className="requests">
          {data.requests.map((r) => (
            <li key={r.tmdbId}>
              {r.poster && <img src={r.poster} alt="" loading="lazy" />}
              <div>
                <b>
                  {r.itemId ? <Link to={`/title/${r.itemId}`}>{r.title}</Link> : r.title}
                  {r.year ? ` (${r.year})` : ''}
                  {r.language ? ` · ${languageName(r.language)}` : ''}
                </b>
                <span role="status">{describe(r)}</span>
                {r.progress?.state === 'downloading' && <progress max={100} value={r.progress.percent ?? 0} />}
                {r.by && <small>{t('Requested by {name}', { name: r.by })}</small>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('Search for a movie and choose it to request it.')}</p>
      )}
    </main>
  );
}

/** Movies Radarr can fetch. Choosing one asks Radarr to download it; it joins the library once it is ready. */
function RadarrResults({ text }: { text: string }) {
  const { data } = useApi<{ enabled: boolean; languages: string[]; movies: RadarrMovie[] }>(
    `/radarr/search?q=${encodeURIComponent(text)}`,
  );
  const [asked, setAsked] = useState<Record<number, 'busy' | 'done' | string>>({});
  const [chosen, setChosen] = useState<Record<number, string>>({});
  if (!data?.enabled) return null;
  const movies = data.movies.filter((m) => !m.inLibrary);
  if (!movies.length) return null;
  const fetchMovie = (movie: RadarrMovie) => {
    setAsked((now) => ({ ...now, [movie.tmdbId]: 'busy' }));
    api('/radarr/add', {
      body: {
        tmdbId: movie.tmdbId, title: movie.title, year: movie.year, poster: movie.poster,
        language: chosen[movie.tmdbId] ?? data.languages[0] ?? '',
      },
    }).then(
      () => setAsked((now) => ({ ...now, [movie.tmdbId]: 'done' })),
      (e: Error) => setAsked((now) => ({ ...now, [movie.tmdbId]: e.message })),
    );
  };
  return (
    <section className="radarr-results">
      <h2>{t('Get more movies')}</h2>
      <div className="grid">
        {movies.map((movie) => {
          const state = movie.requested ? 'done' : asked[movie.tmdbId];
          const locked = state === 'busy' || state === 'done';
          return (
            <div key={movie.tmdbId} className="tile" title={movie.overview ?? movie.title}>
              <span className="frame">{movie.poster && <img src={movie.poster} alt="" loading="lazy" />}</span>
              <span className="tile-title">
                {movie.title}
                {movie.year ? ` (${movie.year})` : ''}
              </span>
              {data.languages.length > 0 && !locked && (
                <select
                  aria-label={t('Language to download')}
                  value={chosen[movie.tmdbId] ?? data.languages[0]}
                  onChange={(e) => setChosen((now) => ({ ...now, [movie.tmdbId]: e.target.value }))}
                >
                  {data.languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code)}
                    </option>
                  ))}
                </select>
              )}
              {locked ? (
                <small role="status">
                  {state === 'busy'
                    ? t('Requesting…')
                    : t(movie.downloaded ? 'Downloaded, adding soon' : 'Requested. It will appear in your library when downloaded.')}
                </small>
              ) : (
                <>
                  <button className="button" onClick={() => fetchMovie(movie)}>
                    {t('Fetch this movie')}
                  </button>
                  {state && <small role="alert">{state}</small>}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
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
