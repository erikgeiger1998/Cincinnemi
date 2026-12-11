import { Fragment, lazy, StrictMode, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, SIGNED_OUT, type Card, type Profile, type User } from './api.ts';
import { Icon, Link, Notice, Spinner } from './components.tsx';
import { navigate, useApi, useLocation } from './hooks.ts';
import { setLanguage, t } from './i18n.ts';
import { BrowsePage, CollectionPage, DiscoverPage, HomePage, MyListPage, RequestsPage, SearchPage, TitlePage } from './pages.tsx';
import { DiscoverMoviePage } from './discoverMovie.tsx';
import { setAutoplayPreviews } from './preview.tsx';
import { Rail } from './rail.tsx';
import { ProfileMenu, ProfilesPage, SignInPage } from './profiles.tsx';
import { SettingsPage } from './settings.tsx';
import { inStoreApp } from './store.ts';
import { useRequesting } from './requesting.ts';
import './styles.css';
import { enableTelevision, isTelevision, onTelevision } from './tv.ts';

// The player brings the streaming library with it, so it loads on first use.
const Player = lazy(() => import('./Player.tsx'));

interface Status {
  setupRequired: boolean;
  /** False on the computer the desktop app runs on, where the account is made without a code. */
  setupCodeNeeded?: boolean;
  user: User | null;
  profiles: Profile[];
  tmdb: boolean;
  downloads: boolean;
}

function Nav({ url, children }: { url: URL; children: ReactNode }) {
  const path = url.pathname;
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 20);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const requesting = useRequesting();
  const link = (to: string, label: string) => (
    <Link to={to} aria-current={path === to ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <nav className={solid ? 'nav solid' : 'nav'}>
      <Link to="/" className="logo">
        <img src="/mark.svg" alt="" />
        {/* One element, so the space beside the picture does not split the name. */}
        <b>
          Cinci<span>nnemi</span>
        </b>
      </Link>
      <div className="links">
        {link('/', t('Home'))}
        {link('/movies', t('Movies'))}
        {link('/shows', t('TV shows'))}
        {link('/my-list', t('My list'))}
        {requesting.movies && link('/discover', t('Discover'))}
        {requesting.any && link('/requests', t('Requests'))}
      </div>
      <button
        className="surprise"
        aria-label={t('Surprise me')}
        title={t('Surprise me')}
        // Opens a title picked at random, for evenings without a plan.
        onClick={() => api<Card>('/surprise').then((card) => navigate(`/title/${card.id}`), () => {})}
      >
        <Icon name="dice" />
      </button>
      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder={t('Search')}
          aria-label={t('Search')}
          value={path === '/search' ? (url.searchParams.get('q') ?? '') : ''}
          onChange={(e) => navigate(`/search?q=${encodeURIComponent(e.target.value)}`, path === '/search')}
        />
      </label>
      {children}
    </nav>
  );
}

/** Attribution that TMDB's API terms require wherever its data is used. */
function Credits() {
  return (
    <footer className="credit">
      <h2>{t('Credits')}</h2>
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
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    // Another tab may have switched profiles while this one was in the background.
    const visible = () => document.visibilityState === 'visible' && reload();
    window.addEventListener(SIGNED_OUT, reload);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener(SIGNED_OUT, reload);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [reload]);

  // Chosen before anything is drawn, so that every screen below uses it.
  const interfaceLanguage = setLanguage(data?.user?.preferences.appLanguage);
  setAutoplayPreviews(data?.user?.preferences.autoplayPreviews ?? true);

  if (!data) {
    if (!error) return <Spinner />;
    return (
      <Notice title={t('Cincinnemi is not answering')}>
        <p>{error}</p>
        <button className="button primary" onClick={reload}>
          {t('Try again')}
        </button>
      </Notice>
    );
  }
  const { user, profiles } = data;
  if (!user) {
    const done = () => {
      setAdding(false);
      reload();
    };
    return profiles.length && !adding && !data.setupRequired ? (
      <ProfilesPage profiles={profiles} onDone={done} onAdd={() => setAdding(true)} reload={reload} />
    ) : (
      <SignInPage
        setup={data.setupRequired}
        codeNeeded={data.setupCodeNeeded !== false}
        onDone={done}
        onBack={profiles.length ? () => setAdding(false) : undefined}
      />
    );
  }

  const [, section, id] = url.pathname.split('/');
  if (section === 'watch' && id && /^\d+$/.test(id)) {
    const t = url.searchParams.get('t');
    return (
      <Suspense fallback={<Spinner />}>
        <Player key={`${user.id}-${id}`} id={id} userId={user.id} startAt={t === null ? null : Number(t) || 0} />
      </Suspense>
    );
  }

  const tv = onTelevision();
  return (
    // Switching profiles or language starts every page afresh.
    <Fragment key={`${user.id}-${interfaceLanguage}`}>
      {tv ? (
        <Rail path={url.pathname} user={user} onChange={reload} />
      ) : (
        <Nav url={url}>
          <ProfileMenu user={user} profiles={profiles} onChange={reload} />
        </Nav>
      )}
      {/* Beside the menu on a television. */}
      <div className={tv ? 'with-rail' : undefined}>
      {!section ? (
        <HomePage user={user} />
      ) : section === 'movies' || section === 'shows' ? (
        <BrowsePage key={section} kind={section} />
      ) : section === 'my-list' ? (
        <MyListPage />
      ) : section === 'discover' && !inStoreApp() ? (
        id && /^\d+$/.test(id) ? <DiscoverMoviePage key={id} tmdbId={id} /> : <DiscoverPage />
      ) : section === 'requests' && !inStoreApp() ? (
        <RequestsPage />
      ) : section === 'search' ? (
        <SearchPage query={url.searchParams.get('q') ?? ''} />
      ) : section === 'title' && id && /^\d+$/.test(id) ? (
        // Saving files is of no use on a television.
        <TitlePage key={id} id={id} admin={user.isAdmin} downloads={data.downloads && !onTelevision()} />
      ) : section === 'collection' && id && /^\d+$/.test(id) ? (
        <CollectionPage key={id} id={id} />
      ) : section === 'settings' ? (
        <SettingsPage user={user} section={id ?? ''} onChange={reload} />
      ) : (
        <Notice title={t('Page not found')}>
          <Link to="/" className="button primary">
            {t('Go home')}
          </Link>
        </Notice>
      )}
      {data.tmdb && <Credits />}
      </div>
    </Fragment>
  );
}

if (isTelevision()) enableTelevision();

inStoreApp();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
