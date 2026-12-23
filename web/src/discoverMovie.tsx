/** The page of a movie that is not in the library yet: like any title, with Download where Play would be. */
import { useEffect, useRef, useState } from 'react';
import { api, type Card, type MovieDetails, type MovieStatus } from './api.ts';
import { Art, Facts, Link, Spinner } from './components.tsx';
import { Icon } from './icons.tsx';
import { languageName } from './format.ts';
import { navigate, useApi } from './hooks.ts';
import { t } from './i18n.ts';
import { TitleHeading, TrailerButton } from './media.tsx';
import { AvailableVersions, searchingText } from './matches.tsx';
import { ConfirmButton } from './ui.tsx';

const EVERY = 4000;

export function DiscoverMoviePage({ tmdbId }: { tmdbId: string }) {
  const { data, error, reload } = useApi<MovieDetails>(`/discover/movie/${tmdbId}`);
  const status = useApi<MovieStatus>(`/discover/movie/${tmdbId}/status`);
  const [language, setLanguage] = useState('');
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState('');
  /** Whether the movie was missing when the page opened. */
  const missing = useRef(false);
  const { reload: reloadStatus } = status;
  const itemId = status.data?.itemId;

  useEffect(() => {
    if (!status.data) return;
    if (!status.data.itemId) missing.current = true;
    // A movie that was already there has its own page.
    else if (!missing.current) navigate(`/title/${status.data.itemId}`, true);
  }, [status.data]);

  useEffect(() => {
    if (itemId) return;
    const timer = setInterval(reloadStatus, EVERY);
    return () => clearInterval(timer);
  }, [itemId, reloadStatus]);

  if (!data) {
    if (!error) return <Spinner />;
    return (
      <main className="page">
        <p className="error">{error}</p>
        <button className="button" onClick={reload}>
          {t('Try again')}
        </button>
      </main>
    );
  }

  const progress = status.data?.progress;
  // The shared parts of a title's page only look at these.
  const card = { ...data, kind: 'movie', height: null } as unknown as Card;

  const download = () => {
    setAsking(true);
    setProblem('');
    api('/radarr/add', {
      body: {
        tmdbId: data.tmdbId, title: data.title, year: data.year, poster: data.poster,
        language: language || data.languages[0] || '',
      },
    })
      .then(reloadStatus, (e: Error) => setProblem(e.message))
      .finally(() => setAsking(false));
  };
  const cancel = () => {
    setProblem('');
    api(`/radarr/requests/${data.tmdbId}`, { method: 'DELETE' }).then(reloadStatus, (e: Error) => setProblem(e.message));
  };

  const describe = (): string => {
    switch (progress?.state) {
      case 'downloading':
        return `${t('Downloading')} ${progress.percent ?? 0}%${progress.timeLeft ? ` · ${progress.timeLeft}` : ''}`;
      case 'importing': return t('Download finished. Radarr is moving it into place…');
      case 'downloaded': return t('Downloaded, adding to your library…');
      case 'problem': return `${t('Problem')}: ${progress.message ?? ''}`;
      default: return searchingText(progress ?? {});
    }
  };

  return (
    <header className="hero detail">
      <div className="hero-art">
        <Art src={data.backdrop} title="" />
      </div>
      <div className="hero-text">
        <TitleHeading card={card} />
        <Facts card={card} />
        {data.overview && <p className="overview">{data.overview}</p>}
        {progress && !itemId && (
          <div className="fetching" role="status">
            <span>{describe()}</span>
            {progress.state === 'downloading' && <progress max={100} value={progress.percent ?? 0} />}
            {(progress.state === 'importing' || progress.state === 'downloaded') && <progress />}
            {progress.state === 'downloaded' && progress.folder && (
              <small>
                {t('If it does not appear soon, make sure {folder} is inside one of your movie libraries.', {
                  folder: progress.folder,
                })}
              </small>
            )}
          </div>
        )}
        <div className="actions">
          {itemId ? (
            <Link to={`/watch/${itemId}`} className="button primary">
              <Icon name="play" /> {t('Play')}
            </Link>
          ) : !status.data ? null : !progress ? (
            <>
              <button className="button primary" disabled={asking} onClick={download}>
                <Icon name="download" /> {asking ? t('Requesting…') : t('Download')}
              </button>
              {data.languages.length > 0 && (
                <select
                  aria-label={t('Language to download')}
                  value={language || data.languages[0]}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {data.languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code)}
                    </option>
                  ))}
                </select>
              )}
            </>
          ) : (
            <>
              {(progress.state === 'problem' || (progress.matches?.count === 0 && status.data.canCancel)) && (
                <button className="button primary" disabled={asking} onClick={download}>
                  {t('Request again')}
                </button>
              )}
              {status.data.canCancel && progress.state !== 'downloaded' && (
                <ConfirmButton label={t('Cancel request')} confirm={t('Cancel it?')} onConfirm={cancel} />
              )}
            </>
          )}
          {itemId && (
            <Link to={`/title/${itemId}`} className="button">
              {t('More info')}
            </Link>
          )}
          <TrailerButton card={card} />
        </div>
        {!itemId && status.data?.canCancel && progress?.state === 'searching' && !progress.starting && (
          <AvailableVersions service="radarr" id={data.tmdbId} summary={progress.matches} onChosen={reloadStatus} />
        )}
        {(problem || status.data?.problem) && <p className="error">{problem || status.data?.problem}</p>}
        {status.error && <p className="error">{status.error}</p>}
        {data.cast.length > 0 && (
          <p className="people-line">
            <span className="muted">{t('Cast')}:</span> {data.cast.slice(0, 6).join(', ')}
          </p>
        )}
        {data.directors.length > 0 && (
          <p className="people-line">
            <span className="muted">{t('Director')}:</span> {data.directors.join(', ')}
          </p>
        )}
      </div>
    </header>
  );
}
