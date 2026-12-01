import Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Playback } from './api.ts';
import { Icon, Spinner } from './components.tsx';
import { clock, episodeCode } from './format.ts';
import { goBack, navigate, store } from './hooks.ts';

const capabilities = () => {
  const video = document.createElement('video');
  return {
    hevc: video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') !== '',
    av1: video.canPlayType('video/mp4; codecs="av01.0.08M.08"') !== '',
  };
};

interface Request {
  position?: number;
  audio?: number;
  compatible?: boolean;
}

export default function Player({ id, startAt }: { id: string; startAt: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<Playback | null>(null);
  const hls = useRef<Hls | null>(null);
  const produced = useRef(0);
  const started = useRef(false);
  const compatible = useRef(false);
  const retries = useRef(0);
  const ticket = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const seekTimer = useRef(0);
  const hideTimer = useRef(0);
  const pendingTime = useRef<number | null>(null);
  const requesting = useRef(false);

  const [playback, setPlayback] = useState<Playback | null>(null);
  const [time, setTime] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState('');
  const [controls, setControls] = useState(true);
  const [menu, setMenu] = useState<'audio' | 'subtitles' | null>(null);
  const [subtitle, setSubtitle] = useState<number | null>(null);
  const [volume, setVolume] = useState(() => Number(store.get('volume') ?? 1));
  const [muted, setMuted] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);

  /** Where the viewer is in the film, which differs from the stream's own clock. */
  const position = () => {
    if (pendingTime.current !== null) return pendingTime.current;
    return (stream.current?.start ?? 0) + (video.current?.currentTime ?? 0);
  };

  const report = useCallback(
    (keepalive = false, at?: number) => {
      // Reporting before playback begins would overwrite the saved position.
      if (!started.current || !stream.current || pendingTime.current !== null) return;
      api(`/progress/${id}`, {
        body: { position: at ?? position(), sessionId: stream.current.sessionId },
        keepalive,
      }).catch(() => {});
    },
    [id],
  );

  /** Asks the server for a stream. Requests run one at a time and only the newest wins. */
  const load = useCallback(
    (request: Request) => {
      const mine = ++ticket.current;
      pendingTime.current = request.position ?? null;
      requesting.current = true;
      // Stop fetching the stream that is about to be replaced.
      hls.current?.stopLoad();
      setWaiting(true);
      setError('');
      queue.current = queue.current.then(async () => {
        if (mine !== ticket.current) return;
        try {
          const result = await api<Playback>(`/play/${id}`, {
            body: {
              ...request,
              audio: request.audio ?? stream.current?.audioIndex,
              compatible: compatible.current || undefined,
              replaces: stream.current?.sessionId ?? undefined,
              caps: capabilities(),
            },
          });
          stream.current = result;
          if (mine !== ticket.current) return;
          requesting.current = false;
          setPlayback(result);
          setTime(result.position);
        } catch (e) {
          if (mine !== ticket.current) return;
          requesting.current = false;
          pendingTime.current = null;
          setWaiting(false);
          setError((e as Error).message);
        }
      });
    },
    [id],
  );

  // First load, and cleanup when leaving the player.
  useEffect(() => {
    load(startAt === null ? {} : { position: startAt });
    const leave = () => {
      report(true);
      const session = stream.current?.sessionId;
      if (session) api(`/sessions/${session}`, { method: 'DELETE', keepalive: true }).catch(() => {});
    };
    window.addEventListener('pagehide', leave);
    const heartbeat = setInterval(() => report(), 10_000);
    return () => {
      window.removeEventListener('pagehide', leave);
      clearInterval(heartbeat);
      clearTimeout(seekTimer.current);
      clearTimeout(hideTimer.current);
      leave();
      ticket.current++;
      // A stream still being prepared must be stopped once it arrives.
      void queue.current.then(() => {
        const session = stream.current?.sessionId;
        if (session) api(`/sessions/${session}`, { method: 'DELETE', keepalive: true }).catch(() => {});
      });
    };
  }, [load, report, startAt]);

  /** The browser could not play what it was given; try again more carefully. */
  const recover = useCallback(
    (reason: 'network' | 'media') => {
      // The old stream ends as soon as its replacement is requested; that is expected.
      if (requesting.current) return;
      const at = position();
      if (reason === 'media' && !compatible.current) {
        compatible.current = true;
        load({ position: at });
      } else if (reason === 'network' && retries.current++ < 2) {
        load({ position: at });
      } else {
        setWaiting(false);
        setError('This video could not be played.');
      }
    },
    [load],
  );

  // Attach each new stream to the video element.
  useEffect(() => {
    const element = video.current;
    if (!element || !playback) return;
    produced.current = 0;
    const begin = () => {
      pendingTime.current = null;
      element.play().catch(() => {
        // Autoplay was blocked; the play button remains.
        setWaiting(false);
        setControls(true);
      });
    };
    const direct = () => {
      element.currentTime = playback.position;
      begin();
    };

    if (playback.mode === 'direct') {
      element.addEventListener('loadedmetadata', direct, { once: true });
      element.src = playback.url;
    } else if (Hls.isSupported()) {
      const instance = new Hls({ startPosition: 0, maxBufferLength: 60, backBufferLength: 90 });
      let repaired = false;
      instance.on(Hls.Events.MANIFEST_PARSED, begin);
      instance.on(Hls.Events.LEVEL_UPDATED, (_, data) => (produced.current = data.details.totalduration));
      instance.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !repaired) {
          repaired = true;
          instance.recoverMediaError();
          return;
        }
        recover(data.type === Hls.ErrorTypes.NETWORK_ERROR ? 'network' : 'media');
      });
      instance.loadSource(playback.url);
      instance.attachMedia(element);
      hls.current = instance;
    } else {
      element.addEventListener('loadedmetadata', begin, { once: true });
      element.src = playback.url;
    }
    return () => {
      element.removeEventListener('loadedmetadata', direct);
      element.removeEventListener('loadedmetadata', begin);
      hls.current?.destroy();
      hls.current = null;
      element.removeAttribute('src');
      element.load();
    };
  }, [playback, recover]);

  const seek = useCallback(
    (to: number) => {
      const element = video.current;
      const current = stream.current;
      if (!element || !current) return;
      const target = Math.max(0, Math.min(to, current.duration - 1));
      setTime(target);
      setCountdown(null);
      clearTimeout(seekTimer.current);
      if (current.mode === 'direct') {
        element.currentTime = target;
        return;
      }
      const local = target - current.start;
      const seekable = element.seekable.length ? element.seekable.end(element.seekable.length - 1) : 0;
      const available = Math.max(produced.current, Number.isFinite(seekable) ? seekable : 0);
      if (pendingTime.current === null && local >= 0 && local < available - 2) {
        element.currentTime = local;
        return;
      }
      // Not converted yet: restart the conversion there, once the viewer stops seeking.
      pendingTime.current = target;
      element.pause();
      setWaiting(true);
      seekTimer.current = window.setTimeout(() => load({ position: target }), 350);
    },
    [load],
  );

  const toggle = useCallback(() => {
    const element = video.current;
    if (!element) return;
    if (element.paused) element.play().catch(() => {});
    else element.pause();
  }, []);

  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.current?.requestFullscreen) void box.current.requestFullscreen();
    // iPhones can only show the video element itself full screen.
    else (video.current as unknown as { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, []);

  const wake = useCallback(() => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 3200);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const onControl = event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement;
      if (onControl && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      const actions: Record<string, () => void> = {
        ' ': toggle,
        k: toggle,
        f: fullscreen,
        m: () => setMuted((value) => !value),
        ArrowLeft: () => seek(position() - 10),
        ArrowRight: () => seek(position() + 10),
        ArrowUp: () => setVolume((value) => Math.min(1, value + 0.1)),
        ArrowDown: () => setVolume((value) => Math.max(0, value - 0.1)),
        Escape: () => !document.fullscreenElement && goBack('/'),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      wake();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, fullscreen, seek, wake]);

  useEffect(() => {
    if (!video.current) return;
    video.current.volume = volume;
    video.current.muted = muted;
    store.set('volume', String(volume));
  }, [volume, muted, playback]);

  // Pick up the subtitle language chosen last time.
  const itemId = playback?.item.id;
  useEffect(() => {
    const wanted = store.get('subtitles');
    const match = wanted ? stream.current?.subtitles.find((t) => (t.language ?? t.label) === wanted) : undefined;
    setSubtitle(match?.id ?? null);
  }, [itemId]);

  const subtitleUrl =
    playback && subtitle !== null
      ? `/api/subtitles/${playback.item.id}/${subtitle}?offset=${playback.start.toFixed(3)}`
      : null;

  useEffect(() => {
    const tracks = video.current?.textTracks;
    if (!tracks) return;
    for (const track of Array.from(tracks)) track.mode = subtitleUrl ? 'showing' : 'disabled';
  }, [subtitleUrl, playback]);

  const next = playback?.next ?? null;
  useEffect(() => {
    if (countdown === null || !next) return;
    if (countdown <= 0) {
      navigate(`/watch/${next.id}`, true);
      return;
    }
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, next]);

  const duration = playback?.duration ?? 0;
  const shown = scrub ?? time;
  const visible = controls || paused || menu !== null || Boolean(error);
  const card = playback?.item;
  const commit = () => {
    if (scrub === null) return;
    seek(scrub);
    setScrub(null);
  };

  return (
    <div
      className={visible ? 'player' : 'player idle'}
      ref={box}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <video
        ref={video}
        playsInline
        onClick={(event) => {
          // A first tap on a touch screen only reveals the controls.
          if ((event.nativeEvent as PointerEvent).pointerType === 'touch') return wake();
          setMenu(null);
          toggle();
        }}
        onDoubleClick={fullscreen}
        onPlay={() => {
          setPaused(false);
          wake();
        }}
        onPause={() => {
          setPaused(true);
          report();
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => {
          started.current = true;
          retries.current = 0;
          setWaiting(false);
        }}
        onCanPlay={() => setWaiting(false)}
        onTimeUpdate={() => {
          if (pendingTime.current === null && video.current?.currentTime) setTime(position());
        }}
        onEnded={() => {
          // Counts as finished even when the file is shorter than it claims.
          report(false, duration);
          if (next) setCountdown(8);
        }}
        onError={() => {
          if (stream.current?.mode === 'direct' && video.current?.error) {
            recover(video.current.error.code === MediaError.MEDIA_ERR_NETWORK ? 'network' : 'media');
          } else if (!hls.current && video.current?.error) recover('media');
        }}
      >
        {subtitleUrl && <track key={subtitleUrl} kind="subtitles" src={subtitleUrl} default />}
      </video>

      {waiting && !error && <Spinner />}

      {error && (
        <div className="player-message" role="alert">
          <p>{error}</p>
          <button
            className="button primary"
            onClick={() => {
              retries.current = 0;
              load({ position: time });
            }}
          >
            Try again
          </button>
        </div>
      )}

      {countdown !== null && next && (
        <div className="player-message">
          <p>
            Next: {episodeCode(next)} · {next.title} in {countdown}
          </p>
          <div className="actions">
            <button className="button primary" onClick={() => setCountdown(0)}>
              Play now
            </button>
            <button className="button" onClick={() => setCountdown(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="player-top">
        <button aria-label="Back" onClick={() => goBack(card ? `/title/${card.showId ?? card.id}` : '/')}>
          <Icon name="back" />
        </button>
        {card && (
          <div>
            <strong>{card.showTitle ?? card.title}</strong>
            <small>
              {card.kind === 'episode' ? `${episodeCode(card)} · ${card.title}` : card.year}
              {playback.converting === 'video' && ' · Converting video'}
            </small>
          </div>
        )}
      </div>

      <div className="player-bottom">
        <div className="timeline">
          <span>{clock(shown)}</span>
          <input
            type="range"
            aria-label="Seek"
            aria-valuetext={clock(shown)}
            min={0}
            max={Math.max(1, Math.floor(duration))}
            step={1}
            value={Math.floor(shown)}
            style={{ '--filled': `${duration ? (shown / duration) * 100 : 0}%` } as React.CSSProperties}
            onChange={(e) => setScrub(Number(e.target.value))}
            onPointerUp={commit}
            onPointerCancel={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <span>{clock(duration)}</span>
        </div>

        <div className="buttons">
          <button aria-label={paused ? 'Play' : 'Pause'} onClick={toggle}>
            <Icon name={paused ? 'play' : 'pause'} />
          </button>
          <button aria-label="Back 10 seconds" onClick={() => seek(position() - 10)}>
            <Icon name="rewind" />
          </button>
          <button aria-label="Forward 10 seconds" onClick={() => seek(position() + 10)}>
            <Icon name="forward" />
          </button>
          <button aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(!muted)}>
            <Icon name={muted || volume === 0 ? 'muted' : 'volume'} />
          </button>
          <input
            className="volume"
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            style={{ '--filled': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              setMuted(false);
            }}
          />
          <span className="spacer" />
          {next && (
            <button aria-label="Next episode" onClick={() => navigate(`/watch/${next.id}`, true)}>
              <Icon name="next" />
            </button>
          )}
          {playback && playback.audio.length > 1 && (
            <button aria-label="Audio language" aria-expanded={menu === 'audio'} onClick={() => setMenu(menu === 'audio' ? null : 'audio')}>
              <Icon name="audio" />
            </button>
          )}
          {playback && playback.subtitles.length > 0 && (
            <button
              aria-label="Subtitles"
              aria-expanded={menu === 'subtitles'}
              className={subtitle !== null ? 'active' : ''}
              onClick={() => setMenu(menu === 'subtitles' ? null : 'subtitles')}
            >
              <Icon name="captions" />
            </button>
          )}
          <button aria-label="Full screen" onClick={fullscreen}>
            <Icon name="fullscreen" />
          </button>
        </div>

        {menu && playback && (
          <div className="menu">
            <h2>{menu === 'audio' ? 'Audio' : 'Subtitles'}</h2>
            {menu === 'audio' ? (
              playback.audio.map((track) => (
                <button
                  key={track.index}
                  aria-pressed={track.index === playback.audioIndex}
                  onClick={() => {
                    setMenu(null);
                    load({ position: position(), audio: track.index });
                  }}
                >
                  {track.title ?? track.language ?? `Track ${track.index + 1}`}
                  <small>
                    {track.codec.toUpperCase()} · {track.channels} channels
                  </small>
                </button>
              ))
            ) : (
              <>
                <button
                  aria-pressed={subtitle === null}
                  onClick={() => {
                    setSubtitle(null);
                    store.set('subtitles', '');
                    setMenu(null);
                  }}
                >
                  Off
                </button>
                {playback.subtitles.map((track) => (
                  <button
                    key={track.id}
                    aria-pressed={subtitle === track.id}
                    onClick={() => {
                      setSubtitle(track.id);
                      store.set('subtitles', track.language ?? track.label);
                      setMenu(null);
                    }}
                  >
                    {track.label}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
