import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SettingsPage, SignInPage } from './account.tsx';
import { api, SIGNED_OUT, type User } from './api.ts';
import { Icon, Link, Notice, Spinner } from './components.tsx';
import { navigate, useApi, useLocation } from './hooks.ts';
import { BrowsePage, HomePage, SearchPage, TitlePage } from './pages.tsx';
import './styles.css';

// The player brings the streaming library with it, so it loads on first use.
const Player = lazy(() => import('./Player.tsx'));

interface Status {
  setupRequired: boolean;
  user: User | null;
  tmdb: boolean;
}

function Nav({ url }: { url: URL }) {
  const path = url.pathname;
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 20);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const link = (to: string, label: string) => (
    <Link to={to} aria-current={path === to ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <nav className={solid ? 'nav solid' : 'nav'}>
      <Link to="/" className="logo">
        Cinci<span>nnemi</span>
      </Link>
      <div className="links">
        {link('/', 'Home')}
        {link('/movies', 'Movies')}
        {link('/shows', 'TV shows')}
      </div>
      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search"
          aria-label="Search"
          value={path === '/search' ? (url.searchParams.get('q') ?? '') : ''}
          onChange={(e) => navigate(`/search?q=${encodeURIComponent(e.target.value)}`, path === '/search')}
        />
      </label>
      {link('/settings', 'Settings')}
    </nav>
  );
}

/** Attribution that TMDB's API terms require wherever its data is used. */
function Credits() {
  return (
    <footer className="credit">
      <h2>Credits</h2>
      <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
        <img src="/tmdb-logo.svg" alt="TMDB" width="108" height="14" />
      </a>
      <p>This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
    </footer>
  );
}

function App() {
  const { data, error, reload } = useApi<Status>('/status');
  const url = useLocation();

  useEffect(() => {
    window.addEventListener(SIGNED_OUT, reload);
    return () => window.removeEventListener(SIGNED_OUT, reload);
  }, [reload]);

  if (!data) {
    if (!error) return <Spinner />;
    return (
      <Notice title="Cincinnemi is not answering">
        <p>{error}</p>
        <button className="button primary" onClick={reload}>
          Try again
        </button>
      </Notice>
    );
  }
  const { user } = data;
  if (!user) return <SignInPage setup={data.setupRequired} onDone={reload} />;

  const [, section, id] = url.pathname.split('/');
  if (section === 'watch' && id && /^\d+$/.test(id)) {
    const t = url.searchParams.get('t');
    return (
      <Suspense fallback={<Spinner />}>
        <Player key={id} id={id} startAt={t === null ? null : Number(t) || 0} />
      </Suspense>
    );
  }

  return (
    <>
      <Nav url={url} />
      {!section ? (
        <HomePage user={user} />
      ) : section === 'movies' || section === 'shows' ? (
        <BrowsePage key={section} kind={section} />
      ) : section === 'search' ? (
        <SearchPage query={url.searchParams.get('q') ?? ''} />
      ) : section === 'title' && id && /^\d+$/.test(id) ? (
        <TitlePage key={id} id={id} />
      ) : section === 'settings' ? (
        <SettingsPage
          user={user}
          onSignedOut={() => {
            navigate('/', true);
            reload();
          }}
        />
      ) : (
        <Notice title="Page not found">
          <Link to="/" className="button primary">
            Go home
          </Link>
        </Notice>
      )}
      {data.tmdb && <Credits />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
