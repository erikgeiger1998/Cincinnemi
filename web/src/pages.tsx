import { useEffect, useState } from 'react';
import { api, type Card, type Detail, type Home, type User } from './api.ts';
import { Art, Facts, Hero, Icon, Link, Notice, Row, Spinner, Tile } from './components.tsx';
import { episodeCode, length, progressOf } from './format.ts';
import { navigate, useApi } from './hooks.ts';

function Failed({ error, retry }: { error: string; retry: () => void }) {
  return (
    <Notice title="That did not load">
      <p>{error}</p>
      <button className="button primary" onClick={retry}>
        Try again
      </button>
    </Notice>
  );
}

export function HomePage({ user }: { user: User }) {
  const { data, error, reload } = useApi<Home>('/home');
  const empty = data !== undefined && !data.rows.length;
  useEffect(() => {
    if (!empty) return;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [empty, reload]);

  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;
  if (empty) {
    return (
      <Notice title="Your library is empty">
        <p>Titles appear here while the server scans your media folders.</p>
        {user.isAdmin && (
          <Link to="/settings" className="button primary">
            Check the scan status
          </Link>
        )}
      </Notice>
    );
  }
  return (
    <>
      <Hero items={data.hero} />
      <div className="rows">
        {data.rows.map((row) => (
          <Row key={row.title} title={row.title} items={row.items} wide={row.title === 'Continue watching'} />
        ))}
      </div>
    </>
  );
}

function Grid({ items }: { items: Card[] }) {
  return (
    <div className="grid">
      {items.map((card) => (
        <Tile key={card.id} card={card} />
      ))}
    </div>
  );
}

export function BrowsePage({ kind }: { kind: 'movies' | 'shows' }) {
  const { data, error, reload } = useApi<Card[]>(`/${kind}`);
  const [genre, setGenre] = useState('');
  const [sort, setSort] = useState('title');
  if (!data) return error ? <Failed error={error} retry={reload} /> : <Spinner />;

  const genres = [...new Set(data.flatMap((card) => card.genres))].sort();
  const items = data.filter((card) => !genre || card.genres.includes(genre));
  if (sort === 'year') items.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  if (sort === 'rating') items.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));

  return (
    <main className="page">
      <div className="page-head">
        <h1>{kind === 'movies' ? 'Movies' : 'TV shows'}</h1>
        {genres.length > 0 && (
          <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="Genre">
            <option value="">All genres</option>
            {genres.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
          <option value="title">A to Z</option>
          <option value="year">Newest year</option>
          <option value="rating">Highest rated</option>
        </select>
      </div>
      {items.length ? <Grid items={items} /> : <p className="muted">Nothing here yet.</p>}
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
        <h1>{settled ? `Results for “${settled}”` : 'Search your library'}</h1>
      </div>
      {!data ? <Spinner /> : data.length ? <Grid items={data} /> : settled && <p className="muted">No matches.</p>}
    </main>
  );
}

export function TitlePage({ id }: { id: string }) {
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
      <header className="hero detail">
        <div className="hero-art">
          <Art src={data.backdrop} title="" />
        </div>
        <div className="hero-text">
          <h1>{data.title}</h1>
          <Facts card={data} />
          {data.overview && <p className="overview">{data.overview}</p>}
          <div className="actions">
            {target && (
              <Link to={`/watch/${target.id}`} className="button primary">
                <Icon name="play" />
                {data.kind === 'show'
                  ? `${target.position ? 'Resume' : 'Play'} ${episodeCode(target)}`
                  : target.position
                    ? 'Resume'
                    : 'Play'}
              </Link>
            )}
            {data.kind === 'movie' && data.position > 0 && (
              <Link to={`/watch/${data.id}?t=0`} className="button">
                <Icon name="rewind" /> Start over
              </Link>
            )}
            <button className="button" onClick={() => mark(data.id, !watched)}>
              <Icon name="check" /> {watched ? 'Mark as unwatched' : 'Mark as watched'}
            </button>
          </div>
          {problem && <p className="error">{problem}</p>}
          {data.subtitles && data.subtitles.length > 0 && (
            <p className="muted">Subtitles: {data.subtitles.join(', ')}</p>
          )}
        </div>
      </header>

      {data.kind === 'show' && (
        <main className="page episodes">
          <div className="tabs">
            {seasons.map((number) => (
              <button key={number} aria-pressed={number === selected} onClick={() => setSeason(number)}>
                {number === 0 ? 'Specials' : `Season ${number}`}
              </button>
            ))}
          </div>
          <ol>
            {episodes
              .filter((e) => e.season === selected)
              .map((e) => (
                <li key={e.id}>
                  <Link to={`/watch/${e.id}`} className="episode">
                    <div className="frame">
                      <Art src={e.backdrop} title={`Episode ${e.episode}`} />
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
                      <small>{length(e.duration)}</small>
                      {e.overview && <p>{e.overview}</p>}
                    </div>
                  </Link>
                  <button
                    className={e.watched ? 'round on' : 'round'}
                    aria-pressed={e.watched}
                    aria-label={`Episode ${e.episode} watched`}
                    title={e.watched ? 'Mark as unwatched' : 'Mark as watched'}
                    onClick={() => mark(e.id, !e.watched)}
                  >
                    <Icon name="check" />
                  </button>
                </li>
              ))}
          </ol>
        </main>
      )}
    </>
  );
}
