/** Short videos that play behind a title and inside the poster someone is looking at. */
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { store } from './hooks.ts';
import { t } from './i18n.ts';
import { wantedBeside } from './drawnFilm.ts';
import { onTelevision } from './tv.ts';

let wanted = true;
/** The profile's choice. */
export const setAutoplayPreviews = (value: boolean) => {
  wanted = value;
};

/** Previews stay off for people who asked for less motion or to save data. */
export function mayAutoplay(): boolean {
  const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
  return wanted && !connection?.saveData && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface State {
  status: 'ready' | 'preparing' | 'unavailable';
  url: string | null;
}

/** The address of a title's preview, once the viewer has stayed on it for a moment. */
export function usePreview(id: number | null, delay: number): string | null {
  const [found, setFound] = useState<{ id: number; url: string } | null>(null);
  useEffect(() => {
    setFound(null);
    // Any video would take the place of the HDMI picture on a television.
    if (id === null || !mayAutoplay() || wantedBeside()) return;
    let current = true;
    let tries = 0;
    let timer = 0;
    const ask = () =>
      api<State>(`/items/${id}/preview`).then(
        (state) => {
          if (!current) return;
          if (state.url) setFound({ id, url: state.url });
          // The server is still preparing it.
          else if (state.status === 'preparing' && ++tries < 40) timer = window.setTimeout(ask, 3000);
        },
        () => {},
      );
    timer = window.setTimeout(ask, delay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, delay]);
  return found && found.id === id ? found.url : null;
}

const SOUND = 'cincinnemi:sound';
let sound = store.get('preview-sound') === '1';

/** Previews start silent. Turning the sound on is remembered on this device. */
export function useSound(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener(SOUND, listener);
      return () => window.removeEventListener(SOUND, listener);
    },
    () => sound,
  );
}

export function SoundButton() {
  const on = useSound();
  const label = t(on ? 'Turn sound off' : 'Turn sound on');
  return (
    <button
      className="round glass"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        sound = !on;
        store.set('preview-sound', sound ? '1' : '0');
        window.dispatchEvent(new Event(SOUND));
      }}
    >
      <Icon name={on ? 'volume' : 'muted'} />
    </button>
  );
}

export function PreviewVideo({
  src,
  playing = true,
  onStart,
  onEnd,
}: {
  src: string;
  playing?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const audible = useSound();
  useEffect(() => {
    const element = video.current!;
    element.muted = !audible;
    if (!playing) {
      element.pause();
      return;
    }
    if (element.ended) return;
    element.play()?.catch(() => {
      // Browsers refuse sound before the first click; the picture can still play.
      element.muted = true;
      element.play()?.catch(() => {});
    });
  }, [src, playing, audible]);
  return (
    <video
      ref={video}
      className={started ? 'preview on' : 'preview'}
      src={src}
      muted={!audible}
      playsInline
      preload="auto"
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
      onPlaying={() => {
        setStarted(true);
        onStart?.();
      }}
      onEnded={() => {
        setStarted(false);
        onEnd?.();
      }}
      onError={onEnd}
    />
  );
}

/** Covers that should silence the large picture: windows, open cards and chosen posters. */
const COVERS = 'dialog[open], [data-peek], .cell.chosen';

/** True while an element is mostly on screen and nothing else asks for attention. */
function useWatching(ref: RefObject<Element | null>): boolean {
  const [watching, setWatching] = useState(true);
  useEffect(() => {
    let visible = true;
    const update = () => setWatching(visible && !document.hidden && !document.querySelector(COVERS));
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry!.intersectionRatio >= 0.4;
        update();
      },
      { threshold: [0, 0.4, 1] },
    );
    if (ref.current) observer.observe(ref.current);
    const changes = new MutationObserver(update);
    changes.observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'class'],
    });
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      observer.disconnect();
      changes.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [ref]);
  return watching;
}

/**
 * The preview behind a title's large picture. `ref` goes on the section holding it; the
 * video belongs above the picture and the buttons above everything.
 */
export function useBackdropPreview(id: number, delay: number, onEnded?: () => void) {
  const ref = useRef<HTMLElement>(null);
  const watching = useWatching(ref);
  const url = usePreview(id, delay);
  const [state, setState] = useState({ id, round: 0, playing: false, done: false });
  const now = state.id === id ? state : { id, round: 0, playing: false, done: false };
  // Many televisions can decode only one video at a time, so a covered one is removed.
  const only = onTelevision();
  const video =
    url && !now.done && (watching || !only) ? (
      <PreviewVideo
        key={`${url}-${now.round}`}
        src={url}
        playing={watching}
        onStart={() => setState({ ...now, playing: true })}
        onEnd={() => {
          setState({ ...now, playing: false, done: true });
          onEnded?.();
        }}
      />
    ) : null;
  const buttons = now.playing ? (
    <SoundButton />
  ) : now.done && url ? (
    <button
      className="round glass"
      aria-label={t('Play again')}
      title={t('Play again')}
      onClick={() => setState({ id, round: now.round + 1, playing: false, done: false })}
    >
      <Icon name="rewind" />
    </button>
  ) : null;
  return {
    ref,
    video,
    buttons,
    playing: now.playing && (watching || !only),
    /** A video is on its way or running, so the picture should not be changed. */
    busy: Boolean(url) && !now.done,
    watching,
  };
}
