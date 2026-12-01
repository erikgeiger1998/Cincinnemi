import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { api, type Card } from './api.ts';
import { episodeCode, length, progressOf, quality, timeLeft } from './format.ts';
import { navigate } from './hooks.ts';
import { t } from './i18n.ts';
import { TitleHeading, TrailerButton } from './media.tsx';

const PATHS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
  left: 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4-4.6-4.6z',
  right: 'M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z',
  search: 'M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  rewind: 'M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  forward: 'M12 5V1l5 5-5 5V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z',
  next: 'M6 18l8.5-6L6 6zM16 6h2v12h-2z',
  volume: 'M3 9v6h4l5 5V4L7 9zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
  muted: 'M3 9v6h4l5 5V4L7 9zm18.6 0L20.2 7.600 17.800 10l-2.400-2.400L14 9l2.400 2.400L14 13.8l1.400 1.400 2.400-2.400 2.400 2.400 1.400-1.400-2.400-2.400z',
  captions: 'M19 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-8 7H9.500v-.500h-2v3h2V13H11v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1zm7 0h-1.500v-.500h-2v3h2V13H18v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1z',
  audio: 'M12 3v10.600A4 4 0 1 0 14 17V7h4V3z',
  fullscreen: 'M7 14H5v5h5v-2H7zm-2-4h2V7h3V5H5zm12 7h-3v2h5v-5h-2zM14 5v2h3v3h2V5z',
  close: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z',
  edit: 'M3 17.2V21h3.8L17.8 9.9l-3.7-3.7zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7z',
  lock: 'M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-9-2a3 3 0 0 1 6 0v2H9z',
  up: 'M2 21h4V9H2zm20-11a2 2 0 0 0-2-2h-6.3l1-4.6V3a1.500 1.500 0 0 0-.4-1l-1.100-1-6.6 6.6A2 2 0 0 0 8 9v10a2 2 0 0 0 2 2h9a2 2 0 0 0 1.800-1.200l3-7.100a2 2 0 0 0 .2-.7z',
  down: 'M22 3h-4v12h4zM2 14a2 2 0 0 0 2 2h6.3l-1 4.6v.4a1.500 1.500 0 0 0 .4 1l1.100 1 6.6-6.6a2 2 0 0 0 .6-1.400V5a2 2 0 0 0-2-2H7a2 2 0 0 0-1.800 1.200l-3 7.100a2 2 0 0 0-.2.7z',
  pip: 'M19 11h-8v6h8zm4 8V5a2 2 0 0 0-2-2H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2zm-2 0H3V5h18z',
  speed: 'M20.4 8.6l-1.2 1.8a8 8 0 0 1-.2 7.6H5.100A8 8 0 0 1 15.6 6.900l1.800-1.200A10 10 0 0 0 3.4 19a2 2 0 0 0 1.700 1h13.900a2 2 0 0 0 1.700-1 10 10 0 0 0-.3-10.4zM10.600 15.400a2 2 0 0 0 2.800 0l5.700-8.500-8.500 5.700a2 2 0 0 0 0 2.800z',
  download: 'M19 9h-4V3H9v6H5l7 7zM5 18v2h14v-2z',
  film: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4z',
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z',
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Link({ to, children, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

/** Artwork with a title card behind it for files that have no picture. */
export function Art({ src, title }: { src: string | null; title: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const hue = [...title].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);
  return (
    <div className="art" style={{ '--hue': hue } as React.CSSProperties}>
      {src && failed !== src ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} />
      ) : (
        <span>{title}</span>
      )}
    </div>
  );
}

export function Tile({
  card,
  wide = false,
  onRemove,
}: {
  card: Card;
  wide?: boolean;
  onRemove?: (card: Card) => void;
}) {
  const episode = card.kind === 'episode';
  const name = episode ? (card.showTitle ?? card.title) : card.title;
  const progress = progressOf(card);
  const detail = episode ? `${episodeCode(card)} · ${card.title}` : (card.year ?? '\u00a0');
  const tile = (
    <Link
      to={wide && card.kind !== 'show' ? `/watch/${card.id}` : `/title/${episode ? card.showId : card.id}`}
      className={wide ? 'tile wide' : 'tile'}
    >
      <div className="frame">
        <Art src={wide ? (card.backdrop ?? card.poster) : (card.poster ?? card.backdrop)} title={name} />
        {card.watched && !progress && (
          <span className="badge" title={t('Watched')}>
            <Icon name="check" />
          </span>
        )}
        {progress > 0 && (
          <span className="progress">
            <span style={{ width: `${progress * 100}%` }} />
          </span>
        )}
      </div>
      <strong>{name}</strong>
      <small>{detail}</small>
      {wide && <small className="left">{timeLeft(card) || (episode ? t('Next episode') : '')}</small>}
    </Link>
  );
  if (!onRemove) return tile;
  return (
    <div className="removable">
      {tile}
      <button
        className="remove"
        aria-label={t('Remove {title} from Continue watching', { title: name })}
        title={t('Remove from Continue watching')}
        onClick={() => onRemove(card)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/** Adds a movie or show to the viewer's list, or takes it out. */
export function ListButton({ card, onChange }: { card: Card; onChange?: () => void }) {
  const [listed, setListed] = useState(card.inList);
  useEffect(() => setListed(card.inList), [card.id, card.inList]);
  return (
    <button
      className="button"
      aria-pressed={listed}
      onClick={() => {
        setListed(!listed);
        api(`/items/${card.id}/list`, { body: { listed: !listed } }).then(onChange, () => setListed(listed));
      }}
    >
      <Icon name={listed ? 'check' : 'plus'} /> {t('My list')}
    </button>
  );
}

export function Row({
  title,
  items,
  wide,
  ranked,
  onRemove,
}: {
  title: string;
  items: Card[];
  wide?: boolean;
  /** Numbers the titles, for a chart. */
  ranked?: boolean;
  onRemove?: (card: Card) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const scroll = (direction: number) =>
    track.current?.scrollBy({ left: direction * track.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="row">
      <h2>{title}</h2>
      <div className="row-body">
        <button className="arrow left" aria-label={t('Scroll {title} back', { title })} onClick={() => scroll(-1)}>
          <Icon name="left" />
        </button>
        <div className="track" ref={track}>
          {items.map((card, index) =>
            ranked ? (
              <div className="ranked" key={card.id}>
                <span aria-label={`#${index + 1}`}>{index + 1}</span>
                <Tile card={card} />
              </div>
            ) : (
              <Tile key={card.id} card={card} wide={wide} onRemove={onRemove} />
            ),
          )}
        </div>
        <button className="arrow right" aria-label={t('Scroll {title} forward', { title })} onClick={() => scroll(1)}>
          <Icon name="right" />
        </button>
      </div>
    </section>
  );
}

export function Facts({ card }: { card: Card }) {
  return (
    <p className="facts">
      {card.rating ? <span className="rating">★ {card.rating.toFixed(1)}</span> : null}
      {card.year && <span>{card.year}</span>}
      {card.kind !== 'show' && card.duration ? <span>{length(card.duration)}</span> : null}
      {card.height ? <span className="chip">{quality(card.height)}</span> : null}
      {card.genres.slice(0, 3).map((genre) => (
        <span key={genre}>{genre}</span>
      ))}
    </p>
  );
}

export function Hero({ items }: { items: Card[] }) {
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || items.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // The picture stays while a window is open over it.
    const timer = setInterval(() => !document.querySelector('dialog[open]') && setIndex((i) => i + 1), 9000);
    return () => clearInterval(timer);
  }, [held, items.length]);
  const card = items[index % items.length];
  if (!card) return null;
  return (
    <header
      className="hero"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div className="hero-art" key={card.id}>
        <Art src={card.backdrop} title="" />
      </div>
      <div className="hero-text">
        <span className="eyebrow">{t(card.kind === 'show' ? 'TV show' : 'Movie')}</span>
        <TitleHeading card={card} />
        <Facts card={card} />
        {card.overview && <p className="overview">{card.overview}</p>}
        <div className="actions">
          {card.kind === 'movie' && (
            <Link to={`/watch/${card.id}`} className="button primary">
              <Icon name="play" /> {t(card.position ? 'Resume' : 'Play')}
            </Link>
          )}
          <Link to={`/title/${card.id}`} className={card.kind === 'movie' ? 'button' : 'button primary'}>
            <Icon name="info" /> {t(card.kind === 'show' ? 'See episodes' : 'More info')}
          </Link>
          <TrailerButton key={`trailer-${card.id}`} card={card} />
          <ListButton key={card.id} card={card} />
        </div>
      </div>
      {items.length > 1 && (
        <div className="dots">
          {items.map((item, i) => (
            <button
              key={item.id}
              aria-label={t('Show {title}', { title: item.title })}
              aria-current={i === index % items.length}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      )}
    </header>
  );
}

export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="notice">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

export const Spinner = () => <div className="spinner" role="status" aria-label={t('Loading')} />;
