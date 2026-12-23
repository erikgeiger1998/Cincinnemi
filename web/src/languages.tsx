/** The languages a movie or a season can be heard in, and downloading further ones next to them. */
import { useEffect, useState } from 'react';
import { api, type LanguageOffer, type LanguageStatus } from './api.ts';
import { Icon } from './components.tsx';
import { languageName, size } from './format.ts';
import { useApi } from './hooks.ts';
import { t } from './i18n.ts';
import { inStoreApp } from './store.ts';
import { ConfirmButton } from './ui.tsx';

const REFRESH_MS = 5000;

function describe(request: LanguageStatus['requests'][number]): string {
  const name = languageName(request.language);
  switch (request.state) {
    case 'downloading': return t('{language}: downloading, {percent}%', { language: name, percent: request.percent ?? 0 });
    case 'importing':
    case 'downloaded': return t('{language}: downloaded, adding to your library…', { language: name });
    case 'problem': return `${name}: ${request.message ?? t('Problem')}`;
    case 'stopped': return t('{language}: the download has stopped. Cancel it, then try again.', { language: name });
    case 'mislabelled': return t('The download that arrived has no {language} sound, although it was listed so.', { language: name });
    case 'unknown': return `${name}: ${request.message ? t(request.message) : t('The progress is not known right now.')}`;
    default: return t('{language}: the download is starting…', { language: name });
  }
}

export function OtherLanguages({ id, season, episodes, onArrival }: {
  id: number;
  /** For a show: the season that is open, and how many episodes of it are here. */
  season?: number;
  episodes?: number;
  onArrival: () => void;
}) {
  const query = season === undefined ? '' : `?season=${season}`;
  const { data, reload } = useApi<LanguageStatus>(`/items/${id}/languages${query}`);
  const [offers, setOffers] = useState<LanguageOffer[] | null>(null);
  const [busy, setBusy] = useState<'check' | 'download' | null>(null);
  const [problem, setProblem] = useState('');
  const active = data?.requests.filter((r) => r.state !== 'mislabelled').length ?? 0;
  const [before, setBefore] = useState(0);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, reload]);
  // One less on its way: it arrived, and the page can show it.
  useEffect(() => {
    if (active < before) onArrival();
    setBefore(active);
  }, [active]);

  if (!data) return null;
  const spoken = data.spoken.map(({ language, episodes: has }) =>
    has === null || has === episodes ? languageName(language) : t('{language} ({n} of {count} episodes)', { language: languageName(language), n: has, count: episodes ?? 0 }),
  );
  const offered = data.enabled && !inStoreApp();
  if (!spoken.length && !offered) return null;

  const check = () => {
    setBusy('check');
    setProblem('');
    setOffers(null);
    api<{ offers: LanguageOffer[] }>(`/items/${id}/languages/check`, { body: { season } })
      .then((answer) => setOffers(answer.offers), (e: Error) => setProblem(e.message))
      .finally(() => setBusy(null));
  };
  const download = (language: string) => {
    setBusy('download');
    setProblem('');
    api(`/items/${id}/languages`, { body: { season, language } })
      .then(() => setOffers(null), (e: Error) => setProblem(e.message))
      .finally(() => {
        setBusy(null);
        reload();
      });
  };
  const cancel = (request: number) =>
    api(`/items/${id}/languages/${request}`, { method: 'DELETE' }).then(reload, (e: Error) => setProblem(e.message));

  return (
    <section className="languages" aria-label={t('Audio languages')}>
      {spoken.length > 0 && (
        <p>
          <span className="muted">{t('Audio languages')}:</span> {spoken.join(', ')}
        </p>
      )}
      {offered && data.requests.map((request) => (
        <div className="fetching" role="status" key={request.id}>
          <span>{describe(request)}</span>
          {request.state === 'downloading' && <progress max={100} value={request.percent ?? 0} />}
          {(request.state === 'importing' || request.state === 'downloaded') && <progress />}
          {request.canCancel && request.state !== 'downloaded' && (
            <span>
              <ConfirmButton label={t('Cancel request')} confirm={t('Cancel it?')} onConfirm={() => cancel(request.id)} />
            </span>
          )}
        </div>
      ))}
      {offered && !active && (
        <button className="button small" disabled={busy !== null} onClick={check}>
          <Icon name="audio" /> {busy === 'check' ? t('Checking… this can take a minute') : t('Check other languages')}
        </button>
      )}
      {offers && !active && (
        offers.length === 0 ? (
          <p className="muted" role="status">{t('No other languages were found.')}</p>
        ) : (
          <>
            <ul>
              {offers.map((offer) => (
                <li key={offer.language}>
                  <span>
                    <strong>{languageName(offer.language)}</strong>
                    <small>
                      {[
                        offer.quality,
                        offer.bytes ? size(offer.bytes) : null,
                        offer.episodes !== null ? t('{n} of {count} episodes', { n: offer.episodes, count: offer.of ?? 0 }) : null,
                      ].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  <button className="button small" disabled={busy !== null} onClick={() => download(offer.language)}>
                    <Icon name="download" /> {t('Download')}
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted">{t('It is kept next to what you have. Switch between them with the audio button in the player.')}</p>
          </>
        )
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
