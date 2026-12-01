/**
 * A larger card that opens over a poster: under the mouse, or after a long press on a
 * touch screen. Remotes enlarge the poster in its row instead.
 */
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, type Card } from './api.ts';
import { length, progressOf, timeLeft } from './format.ts';
import { navigate } from './hooks.ts';
import { Icon } from './icons.tsx';
import { t } from './i18n.ts';
import { PreviewVideo, SoundButton, usePreview } from './preview.tsx';

const OPENED = 'cincinnemi:peek';
const WAIT = 450;

type Place = { box: DOMRect } | 'sheet';

export function usePeek(card: Card, opens: string) {
  const [place, setPlace] = useState<Place | null>(null);
  const timer = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swallow = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);

  const open = (next: Place) => {
    window.dispatchEvent(new Event(OPENED));
    setPlace(next);
  };
  const handlers = {
    onPointerEnter(event: PointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse' || document.documentElement.classList.contains('tv')) return;
      const element = event.currentTarget;
      cancel();
      timer.current = window.setTimeout(
        () => open({ box: element.querySelector('.frame')!.getBoundingClientRect() }),
        WAIT,
      );
    },
    onPointerDown(event: PointerEvent) {
      swallow.current = false;
      cancel();
      if (event.pointerType === 'mouse') return;
      touch.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        // Lifting the finger afterwards must not also open the title.
        swallow.current = true;
        open('sheet');
      }, WAIT);
    },
    onPointerMove(event: PointerEvent) {
      const from = touch.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClickCapture(event: MouseEvent) {
      cancel();
      if (!swallow.current) return;
      swallow.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu(event: MouseEvent) {
      if (touch.current) event.preventDefault();
    },
  };
  return {
    handlers,
    card: place ? <PeekCard card={card} opens={opens} place={place} close={() => setPlace(null)} /> : null,
  };
}

function position(box: DOMRect): CSSProperties {
  const { clientWidth, clientHeight } = document.documentElement;
  const width = Math.min(clientWidth - 16, Math.max(330, Math.min(430, box.width * 1.7)));
  const height = (width * 9) / 16 + 142;
  const within = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  const left = within(box.left + box.width / 2 - width / 2, 8, clientWidth - width - 8);
  const top = within(box.top + box.height / 2 - height / 2, 70, clientHeight - height - 8);
  // It grows out of the poster it belongs to.
  const origin = `${box.left + box.width / 2 - left}px ${box.top + box.height / 2 - top}px`;
  return { width, left, top, transformOrigin: origin };
}

function PeekCard({ card, opens, place, close }: { card: Card; opens: string; place: Place; close: () => void }) {
  const [listed, setListed] = useState(card.inList);
  const [liked, setLiked] = useState(card.reaction === 1);
  const preview = usePreview(card.id, 250);
  const episode = card.kind === 'episode';
  const about = `/title/${episode ? card.showId : card.id}`;
  const name = episode ? (card.showTitle ?? card.title) : card.title;
  const sheet = place === 'sheet';
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    const dismiss = () => latest.current();
    const key = (event: KeyboardEvent) => event.key === 'Escape' && dismiss();
    window.addEventListener(OPENED, dismiss);
    window.addEventListener('popstate', dismiss);
    window.addEventListener('keydown', key);
    if (!sheet) window.addEventListener('scroll', dismiss, { passive: true, capture: true });
    return () => {
      window.removeEventListener(OPENED, dismiss);
      window.removeEventListener('popstate', dismiss);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', dismiss, { capture: true });
    };
  }, [sheet]);

  const go = (to: string) => {
    close();
    navigate(to);
  };
  const round = (icon: Parameters<typeof Icon>[0]['name'], label: string, act: () => void, extra = '') => (
    <button className={`round ${extra}`} aria-label={label} title={label} onClick={act}>
      <Icon name={icon} />
    </button>
  );

  return createPortal(
    <>
      {sheet && <div className="sheet-shade" onClick={close} />}
      <div
        data-peek
        className={sheet ? 'peek sheet' : 'peek'}
        style={place === 'sheet' ? undefined : position(place.box)}
        role="group"
        aria-label={name}
        onPointerLeave={sheet ? undefined : close}
      >
        <div className="peek-media" onClick={() => go(opens)}>
          {(card.backdrop ?? card.poster) && <img src={(card.backdrop ?? card.poster)!} alt="" />}
          {preview && <PreviewVideo src={preview} />}
          <span className="shade">{card.logo ? <img src={card.logo} alt={name} /> : <b>{name}</b>}</span>
          {preview && <SoundButton />}
        </div>
        {progressOf(card) > 0 && (
          <div className="resume">
            <span className="progress">
              <span style={{ width: `${progressOf(card) * 100}%` }} />
            </span>
            <small>{timeLeft(card)}</small>
          </div>
        )}
        <div className="peek-body">
          <div className="peek-actions">
            {card.kind !== 'show' &&
              round('play', t(card.position ? 'Resume' : 'Play'), () => go(`/watch/${card.id}`), 'play')}
            {!episode &&
              round(listed ? 'check' : 'plus', t('My list'), () => {
                setListed(!listed);
                api(`/items/${card.id}/list`, { body: { listed: !listed } }).then(
                  () => (card.inList = !listed),
                  () => setListed(listed),
                );
              })}
            {!episode &&
              round('up', t('I like this'), () => {
                setLiked(!liked);
                api(`/items/${card.id}/reaction`, { body: { value: liked ? 0 : 1 } }).then(
                  () => (card.reaction = liked ? 0 : 1),
                  () => setLiked(liked),
                );
              }, liked ? 'on' : '')}
            {round('info', t(card.kind === 'show' ? 'See episodes' : 'More info'), () => go(about), 'last')}
          </div>
          <p className="facts">
            {card.rating ? <span className="rating">★ {card.rating.toFixed(1)}</span> : null}
            {card.year && <span>{card.year}</span>}
            {card.kind !== 'show' && card.duration ? <span>{length(card.duration)}</span> : null}
            {card.genres.slice(0, 3).map((genre) => (
              <span key={genre}>{genre}</span>
            ))}
          </p>
          {card.overview && <p className="blurb">{card.overview}</p>}
        </div>
      </div>
    </>,
    document.body,
  );
}
