import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Card, type DownloadInfo } from './api.ts';
import { Icon } from './components.tsx';
import { size } from './format.ts';
import { useApi } from './hooks.ts';
import { t } from './i18n.ts';

/** The title drawn as official artwork when there is some, otherwise as text. */
export function TitleHeading({ card }: { card: Card }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!card.logo || failed === card.logo) return <h1>{card.title}</h1>;
  return (
    <h1 className="title-logo">
      <img src={card.logo} alt={card.title} onError={() => setFailed(card.logo)} />
    </h1>
  );
}

/** A window over the page. Escape and the close button dismiss it. */
export function Modal({ title, wide, close, children }: { title: string; wide?: boolean; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={wide ? 'modal wide' : 'modal'}
      aria-label={title}
      onClose={close}
      // A click on the dimmed surroundings closes the window too.
      onClick={(event) => event.target === dialog.current && close()}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="round" aria-label={t('Close')} onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

/** Plays the YouTube trailer. Nothing is loaded from YouTube until this is pressed. */
export function TrailerButton({ card }: { card: Card }) {
  const [open, setOpen] = useState(false);
  if (!card.trailer) return null;
  return (
    <>
      <button className="button" onClick={() => setOpen(true)}>
        <Icon name="film" /> {t('Trailer')}
      </button>
      {open && (
        <Modal title={`${card.title} · ${t('Trailer')}`} wide close={() => setOpen(false)}>
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(card.trailer)}?autoplay=1&rel=0`}
            title={t('Trailer')}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            // YouTube refuses to play without knowing which site embeds it.
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </Modal>
      )}
    </>
  );
}

function DownloadChoices({ id }: { id: number }) {
  const { data, error, reload } = useApi<DownloadInfo>(`/items/${id}/download`);
  const [problem, setProblem] = useState('');
  const status = data?.copy?.status;
  const working = status === 'waiting' || status === 'preparing';
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(reload, 1500);
    return () => clearInterval(timer);
  }, [working, reload]);

  if (!data) return <p className={error ? 'error' : 'muted'}>{error ?? t('Loading…')}</p>;
  if (!data.allowed) return <p className="error">{t('Downloads are turned off on this server.')}</p>;
  const change = (method: 'POST' | 'DELETE') => {
    setProblem('');
    api(`/items/${id}/download/copy`, { method, body: method === 'POST' ? {} : undefined }).then(
      reload,
      (e: Error) => setProblem(e.message),
    );
  };
  return (
    <>
      <p>
        <strong>{data.name}</strong>
      </p>
      <section>
        <h3>{t('Smaller copy for phones and tablets')}</h3>
        <p className="muted">{t('MP4, up to 720p. The server prepares it first.')}</p>
        {working ? (
          <div className="resume">
            <progress value={data.copy!.progress} max={1} />
            <small>
              {status === 'waiting' ? t('Waiting') : t('Preparing {n}%', { n: Math.round(data.copy!.progress * 100) })}
            </small>
            <button className="button small" onClick={() => change('DELETE')}>
              {t('Cancel')}
            </button>
          </div>
        ) : status === 'ready' ? (
          <div className="actions">
            <a className="button primary" href={`/api/items/${id}/download/copy/file`} download>
              <Icon name="download" /> {t('Save to this device')} ({size(data.copy!.size)})
            </a>
            <button className="button" onClick={() => change('DELETE')}>
              {t('Remove')}
            </button>
          </div>
        ) : (
          <>
            {status === 'failed' && <p className="error">{t('The copy could not be prepared.')}</p>}
            <button className="button primary" onClick={() => change('POST')}>
              {t('Prepare copy')}
            </button>
          </>
        )}
        {problem && <p className="error">{problem}</p>}
      </section>
      <section>
        <h3>{t('Original file')}</h3>
        <p className="muted">
          {data.container}
          {data.size !== null && ` · ${size(data.size)}`}. {t('Full quality. Some phones need an app such as VLC.')}
        </p>
        <a className="button" href={`/api/items/${id}/download/original`} download>
          <Icon name="download" /> {t('Download original')}
        </a>
      </section>
      {data.subtitles.length > 0 && (
        <section>
          <h3>{t('Subtitles')}</h3>
          <div className="actions">
            {data.subtitles.map((track) => (
              <a key={track.id} className="button small" href={`/api/subtitles/${id}/${track.id}?download=1`} download>
                {track.name}
              </a>
            ))}
          </div>
        </section>
      )}
      <p className="muted">{t('Saved files play in your device’s video player. Watch progress is not updated.')}</p>
    </>
  );
}

export function DownloadButton({ id, compact }: { id: number; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={compact ? 'round' : 'button'}
        aria-label={t('Download')}
        title={t('Download')}
        onClick={() => setOpen(true)}
      >
        <Icon name="download" /> {!compact && t('Download')}
      </button>
      {open && (
        <Modal title={t('Download')} close={() => setOpen(false)}>
          <DownloadChoices id={id} />
        </Modal>
      )}
    </>
  );
}
