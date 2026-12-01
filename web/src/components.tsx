import { memo, useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { api, type Card } from './api.ts';
import { episodeCode, length, progressOf, quality, timeLeft } from './format.ts';
import { navigate } from './hooks.ts';
import { t } from './i18n.ts';
import { Icon } from './icons.tsx';
import { TitleHeading, TrailerButton } from './media.tsx';
import { usePeek } from './peek.tsx';
import { PreviewVideo, useBackdropPreview, usePreview } from './preview.tsx';
import { onTelevision } from './tv.ts';

export { Icon };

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

/** One line about a title, for under a chosen poster. */
const summary = (card: Card) =>
  [
    card.count ? t('{n} films', { n: card.count }) : '',
    card.rating ? `★ ${card.rating.toFixed(1)}` : '',
    card.year,
    card.kind !== 'show' && card.duration ? length(card.duration) : '',
    ...card.genres.slice(0, 2),
  ]
    .filter(Boolean)
    .join('  ·  ');

/** Drawn again only when something about it changes, so moving along a row stays quick. */
export const Tile = memo(function Tile({
  card,
  wide = false,
  chosen = false,
  onRemove,
}: {
  card: Card;
  wide?: boolean;
  /** Selected with a remote or the keyboard: shown larger, with a moving preview. */
  chosen?: boolean;
  onRemove?: (card: Card) => void;
}) {
  const episode = card.kind === 'episode';
  const name = episode ? (card.showTitle ?? card.title) : card.title;
  const progress = progressOf(card);
  const detail = episode ? `${episodeCode(card)} · ${card.title}` : (card.year ?? ' ');
  const folder = card.kind === 'collection';
  const preview = usePreview(chosen ? (card.previewId ?? card.id) : null, onTelevision() ? 1600 : 900);
  const opens = folder
    ? `/collection/${card.id}`
    : wide && card.kind !== 'show'
      ? `/watch/${card.id}`
      : `/title/${episode ? card.showId : card.id}`;
  const peek = usePeek(card, opens);
  const tile = (
    <Link to={opens} className={wide ? 'tile wide' : 'tile'} {...(folder ? {} : peek.handlers)}>
      <div className="frame">
        <Art src={wide ? (card.thumb ?? card.poster) : (card.poster ?? card.thumb)} title={name} />
        {chosen && (
          <span className="expanded">
            <Art src={card.thumb ?? card.poster} title="" />
            {preview && <PreviewVideo src={preview} />}
            <span className="shade">
              {card.logo ? <img src={card.logo} alt="" /> : <b>{name}</b>}
            </span>
          </span>
        )}
        {card.isNew && !card.watched && !progress && <span className="new">{t('New')}</span>}
        {folder && <span className="count">{t('{n} films', { n: card.count! })}</span>}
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
      <small>{chosen && !episode ? summary(card) : detail}</small>
      {wide && <small className="left">{timeLeft(card) || (episode ? t('Next episode') : '')}</small>}
    </Link>
  );
  if (!onRemove) {
    return (
      <>
        {tile}
        {peek.card}
      </>
    );
  }
  return (
    <div className="removable">
      {tile}
      {peek.card}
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
});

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

/** Focus from a remote or the keyboard, as opposed to a click or a tap. */
function selectedWithoutPointer(element: Element): boolean {
  if (onTelevision()) return true;
  try {
    return element.matches(':focus-visible');
  } catch {
    return false;
  }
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
  const [chosen, setChosen] = useState<number | null>(null);
  const scroll = (direction: number) =>
    track.current?.scrollBy({ left: direction * track.current.clientWidth * 0.85, behavior: 'smooth' });

  // The chosen poster stays at the start of the row while the others slide past it.
  useEffect(() => {
    const row = track.current;
    const index = items.findIndex((card) => card.id === chosen);
    if (!row || index < 0) return;
    const reveal = () => {
      const cells = [...row.children] as HTMLElement[];
      const usual = cells.find((cell) => !cell.classList.contains('chosen'))?.offsetWidth ?? 0;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      row.scrollTo({ left: index * (usual + gap), behavior: 'smooth' });
    };
    reveal();
    // Again once the poster has grown, as the end of the row has only then moved far enough.
    // On a television it grows at once.
    const timer = setTimeout(reveal, onTelevision() ? 0 : 320);
    return () => clearTimeout(timer);
  }, [chosen, items]);

  const kind = ranked ? 'track charts' : wide || onRemove ? 'track wides' : 'track posters';
  return (
    <section className="row">
      <h2>{title}</h2>
      <div className="row-body">
        <button className="arrow left" aria-label={t('Scroll {title} back', { title })} onClick={() => scroll(-1)}>
          <Icon name="left" />
        </button>
        <div className={chosen === null ? kind : `${kind} choosing`} ref={track}>
          {items.map((card, index) => (
            <div
              key={card.id}
              className={`cell${ranked ? ' ranked' : ''}${chosen === card.id ? ' chosen' : ''}`}
              // The check on containment ignores the floating card, which lives elsewhere on the page.
              onFocus={(event) => {
                if (event.currentTarget.contains(event.target) && selectedWithoutPointer(event.target)) {
                  setChosen(card.id);
                }
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setChosen((now) => (now === card.id ? null : now));
                }
              }}
            >
              {ranked && <span aria-label={`#${index + 1}`}>{index + 1}</span>}
              <Tile card={card} wide={wide} chosen={chosen === card.id} onRemove={onRemove} />
            </div>
          ))}
        </div>
        <button className="arrow right" aria-label={t('Scroll {title} forward', { title })} onClick={() => scroll(1)}>
          <Icon name="right" />
        </button>
      </div>
    </section>
  );
}

export function Facts({ card, ends }: { card: Card; ends?: string }) {
  return (
    <p className="facts">
      {card.rating ? <span className="rating">★ {card.rating.toFixed(1)}</span> : null}
      {card.year && <span>{card.year}</span>}
      {card.kind !== 'show' && card.duration ? <span>{length(card.duration)}</span> : null}
      {card.height ? <span className="chip">{quality(card.height)}</span> : null}
      {card.genres.slice(0, 3).map((genre) => (
        <span key={genre}>{genre}</span>
      ))}
      {ends && <span className="ends">{ends}</span>}
    </p>
  );
}

export function Hero({ items }: { items: Card[] }) {
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const card = items[index % Math.max(1, items.length)];
  const holding = useRef(false);
  holding.current = held;
  const preview = useBackdropPreview(card?.id ?? 0, 1800, () => {
    if (items.length > 1 && !holding.current) setIndex((i) => i + 1);
  });
  useEffect(() => {
    if (held || preview.busy || !preview.watching || items.length < 2) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setTimeout(() => setIndex((i) => i + 1), 9000);
    return () => clearTimeout(timer);
  }, [held, preview.busy, preview.watching, items.length, index]);
  // Once the video has run for a while, the words step back to let it be seen.
  useEffect(() => {
    setQuiet(false);
    if (!preview.playing) return;
    const timer = setTimeout(() => setQuiet(true), 6000);
    return () => clearTimeout(timer);
  }, [preview.playing]);
  if (!card) return null;
  return (
    <header
      ref={preview.ref}
      className={`hero${preview.playing ? ' playing' : ''}${quiet ? ' quiet' : ''}`}
      onPointerEnter={(event) => event.pointerType === 'mouse' && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      // The picture does not change under someone who is choosing a button.
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div className="hero-art" key={card.id}>
        <Art src={card.backdrop} title="" />
        {preview.video}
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
      <div className="hero-corner">
        {preview.buttons}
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
      </div>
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
