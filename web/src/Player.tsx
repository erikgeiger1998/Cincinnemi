import Hls from 'hls.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Playback, type SubtitleChoice, type TimelinePictures } from './api.ts';
import { Icon, Spinner } from './components.tsx';
import { clock, episodeCode, scrubStep } from './format.ts';
import { goBack, navigate, store, trackSave } from './hooks.ts';
import { t } from './i18n.ts';
import { captionStyle } from './subtitleLook.ts';
import { BESIDE_EVENT, canDraw, DrawnFilm, wantedBeside } from './drawnFilm.ts';
import { BACK_KEY, isHeld, MEDIA_KEYS, onTelevision } from './tv.ts';

const capabilities = () => {
  const video = document.createElement('video');
  // LG televisions open MKV files and Dolby sound by themselves.
  if (/web0s|webos/i.test(navigator.userAgent)) return { hevc: true, mkv: true, ac3: true, av1: false };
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

export default function Player({ id, userId, startAt }: { id: string; userId: number; startAt: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  /** What plays the film: the video element, or beside an HDMI input the page itself. */
  const video = useRef<HTMLVideoElement | null>(null);
  const element = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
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
  const playButton = useRef<HTMLButtonElement>(null);
  /** The button last used, so the controls come back with the same one selected. */
  const lastControl = useRef<HTMLElement | null>(null);
  /** Where a held arrow has wound to, before the film jumps there. */
  const winding = useRef<{ to: number; steps: number; at: number } | null>(null);
  /** A television has its own volume keys and always fills the screen. */
  const tv = onTelevision();
  const requesting = useRef(false);
  /** Where the words of the chosen subtitles are drawn. */
  const captions = useRef<HTMLDivElement>(null);
  /** The last known place in the film. It outlives the video element. */
  const latest = useRef(0);
  /** The furthest point reached in the current stream. */
  const furthest = useRef(0);

  const [playback, setPlayback] = useState<Playback | null>(null);
  const [time, setTime] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState('');
  const [controls, setControls] = useState(true);
  const [menu, setMenu] = useState<'audio' | 'subtitles' | 'speed' | 'quality' | null>(null);
  /** Seconds the subtitles are shown later (or earlier, when negative) than the file says. */
  const [delay, setDelay] = useState(0);
  /** The quality chosen on this device; Auto plays the original whenever it can. */
  const quality = useRef(store.get('quality') ?? 'auto');
  const [pictures, setPictures] = useState<TimelinePictures | null>(null);
  /** The place the mouse points at on the timeline. */
  const [hover, setHover] = useState<number | null>(null);
  /** The list of languages to download subtitles in, inside the subtitle menu. */
  const [choosing, setChoosing] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [subtitle, setSubtitle] = useState<number | null>(null);
  const [tracks, setTracks] = useState<SubtitleChoice[]>([]);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  /** Set once the viewer picks subtitles, so a late download does not override them. */
  const picked = useRef(false);
  const fetched = useRef(0);
  const [volume, setVolume] = useState(() => Number(store.get('volume') ?? 1));
  const [muted, setMuted] = useState(false);
  const [beside, setBeside] = useState(wantedBeside);
  const drawn = tv && beside !== null && canDraw();
  const drawing = useRef(drawn);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);

  // Before the other effects, which all use what is set here.
  const events = useRef<Record<string, () => void>>({});
  useLayoutEffect(() => {
    drawing.current = drawn;
    if (!drawn) {
      video.current = element.current;
      return () => void (video.current = null);
    }
    const film = new DrawnFilm(canvas.current!);
    for (const type of ['play', 'pause', 'waiting', 'playing', 'canplay', 'timeupdate', 'seeked', 'ended', 'error']) {
      film.addEventListener(type, () => events.current[type]?.());
    }
    // It offers everything of a video element that is used here.
    video.current = film as unknown as HTMLVideoElement;
    return () => {
      film.close();
      video.current = null;
    };
  }, [drawn]);

  /** Where the viewer is in the film, which differs from the stream's own clock. */
  const position = () => {
    if (pendingTime.current !== null) latest.current = pendingTime.current;
    // On the way out the video element is already gone, so keep the last value.
    else if (video.current && video.current.readyState > 0) {
      latest.current = (stream.current?.start ?? 0) + video.current.currentTime;
    }
    return latest.current;
  };

  const report = useCallback(
    (keepalive = false, at?: number) => {
      // Reporting before playback begins would overwrite the saved position.
      if (!started.current || !stream.current) return;
      const place = at ?? position();
      trackSave(
        api(`/progress/${id}`, {
          body: { position: place, sessionId: stream.current.sessionId, userId },
          keepalive,
        }).catch(() => {}),
      );
    },
    [id, userId],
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
              quality: quality.current === 'auto' ? undefined : quality.current,
              replaces: stream.current?.sessionId ?? undefined,
              drawn: drawing.current || undefined,
              caps: capabilities(),
            },
          });
          stream.current = result;
          if (mine !== ticket.current) return;
          requesting.current = false;
          latest.current = result.position;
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
    // Phones often suspend a hidden page without ever closing it.
    const hidden = () => document.visibilityState === 'hidden' && report(true);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hidden);
    const heartbeat = setInterval(() => report(), 10_000);
    return () => {
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hidden);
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
        setError(t('This video could not be played.'));
      }
    },
    [load],
  );

  // Attach each new stream to the video element.
  useEffect(() => {
    const element = video.current;
    if (!element || !playback) return;
    produced.current = 0;
    furthest.current = 0;
    setEnded(false);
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

    if (element instanceof DrawnFilm) {
      const player = Math.random().toString(36).slice(2);
      pendingTime.current = null;
      element.start(
        (what, at) => `/api/${what}/${id}?audio=${playback.audioIndex}&at=${at.toFixed(3)}&player=${player}`,
        playback.position,
      );
      return () => element.clear();
    }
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
  }, [playback, recover, id]);

  const seek = useCallback(
    (to: number) => {
      const element = video.current;
      const current = stream.current;
      if (!element || !current) return;
      const target = Math.max(0, Math.min(to, current.duration - 1));
      setTime(target);
      setCountdown(null);
      setEnded(false);
      clearTimeout(seekTimer.current);
      started.current = true;
      latest.current = target;
      if (current.mode === 'direct') {
        element.currentTime = target;
        return;
      }
      const local = target - current.start;
      const seekable = element.seekable.length ? element.seekable.end(element.seekable.length - 1) : 0;
      const available = Math.max(produced.current, Number.isFinite(seekable) ? seekable : 0);
      const buffered = Array.from({ length: element.buffered.length }, (_, i) => i).some(
        (i) => local >= element.buffered.start(i) && local < element.buffered.end(i) - 1,
      );
      // The server deletes converted video well behind the viewer to save disk space.
      const kept = local >= furthest.current - 90 && local < available - 2;
      if (pendingTime.current === null && local >= 0 && (buffered || kept)) {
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
    if (onTelevision()) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.current?.requestFullscreen) void box.current.requestFullscreen();
    // iPhones can only show the video element itself full screen.
    else (video.current as unknown as { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, []);

  const wake = useCallback(() => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setControls(false);
      // On a television the hidden controls must give up the focus, so arrows seek again.
      // A paused film or an open menu keeps its controls, and so the selection.
      const keep = video.current?.paused || box.current?.querySelector('.menu');
      if (onTelevision() && !keep) (document.activeElement as HTMLElement | null)?.blur();
    }, 3000);
  }, []);

  /** Jumps to where a held arrow wound to. */
  const land = useCallback(() => {
    const held = winding.current;
    if (!held) return;
    winding.current = null;
    setScrub(null);
    seek(held.to);
  }, [seek]);

  useEffect(() => {
    const reach = () =>
      setTimeout(() => {
        const last = lastControl.current;
        (last?.isConnected ? last : playButton.current)?.focus();
      }, 0);
    const wind = (direction: number) => {
      const now = Date.now();
      const held = winding.current ?? { to: position(), steps: 0, at: 0 };
      // Held keys repeat faster than anyone can follow.
      if (now - held.at < 180) return;
      const length = stream.current?.duration ?? 0;
      const to = Math.max(0, Math.min(held.to + direction * scrubStep(held.steps), Math.max(0, length - 1)));
      winding.current = { to, steps: held.steps + 1, at: now };
      // The timeline shows the place; the film follows once the key is let go.
      setScrub(to);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      wake();
      const onControl = event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement;
      const sideways = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (sideways && !box.current?.querySelector('.menu')) {
        const timeline = event.target instanceof HTMLInputElement && event.target.type === 'range' && !event.target.classList.contains('volume');
        if (isHeld(event) || !onControl || timeline) {
          event.preventDefault();
          if (isHeld(event)) wind(sideways);
          else seek(position() + sideways * 10);
          return;
        }
      }
      if (onControl && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      const actions: Record<string, () => void> = {
        ' ': toggle,
        k: toggle,
        f: fullscreen,
        m: () => setMuted((value) => !value),
        // On a television, up and down lead to the buttons instead of changing the volume.
        ArrowUp: () => (tv ? reach() : setVolume((value) => Math.min(1, value + 0.1))),
        ArrowDown: () => (tv ? reach() : setVolume((value) => Math.max(0, value - 0.1))),
        Escape: () => !document.fullscreenElement && goBack('/'),
      };
      const remote: Record<number, () => void> = {
        [MEDIA_KEYS.play]: () => void video.current?.play().catch(() => {}),
        [MEDIA_KEYS.pause]: () => video.current?.pause(),
        [MEDIA_KEYS.forward]: () => seek(position() + 30),
        [MEDIA_KEYS.rewind]: () => seek(position() - 30),
      };
      const enter = () => {
        toggle();
        if (tv) reach();
      };
      const action = remote[event.keyCode] ?? actions[event.key] ?? (event.key === 'Enter' ? enter : undefined);
      if (!action) return;
      event.preventDefault();
      action();
    };
    const onRelease = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') land();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onRelease);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onRelease);
    };
  }, [tv, toggle, fullscreen, seek, wake, land]);

  // On a television an open menu takes the focus, and Back closes it before leaving.
  useEffect(() => {
    if (!tv || !menu) return;
    const opener = lastControl.current;
    const list = box.current?.querySelector('.menu');
    (list?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? list?.querySelector('button'))?.focus();
    const back = (event: KeyboardEvent) => {
      if (event.keyCode !== BACK_KEY) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMenu(null);
    };
    // Ahead of the general Back handling, which would leave the film.
    window.addEventListener('keydown', back, true);
    return () => {
      window.removeEventListener('keydown', back, true);
      (opener?.isConnected ? opener : playButton.current)?.focus();
    };
  }, [tv, menu]);

  useEffect(() => {
    if (!video.current) return;
    // The TV's remote sets how loud it is; a level saved earlier must not quieten it.
    video.current.volume = tv ? 1 : volume;
    video.current.muted = tv ? beside === 'hdmi' : muted;
    if (!tv) store.set('volume', String(volume));
  }, [tv, volume, muted, playback, beside]);

  // Beside an HDMI input a television cannot show a video, so the page draws the film itself.
  useEffect(() => {
    const change = () => setBeside(wantedBeside());
    window.addEventListener(BESIDE_EVENT, change);
    return () => window.removeEventListener(BESIDE_EVENT, change);
  }, []);
  const before = useRef(drawn);
  useEffect(() => {
    if (before.current === drawn) return;
    before.current = drawn;
    load({ position: latest.current });
  }, [drawn, load]);

  // A new stream starts at normal speed, so apply the chosen one again.
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.defaultPlaybackRate = speed;
    element.playbackRate = speed;
  }, [speed, playback]);

  // Start with the subtitle language saved in the profile.
  const itemId = playback?.item.id;
  useEffect(() => {
    picked.current = false;
    setSubtitle(stream.current?.preferredSubtitle ?? null);
    setNote('');
    setDelay(0);
    setPictures(null);
  }, [itemId]);

  // Small pictures for the timeline are made the first time a film is played; ask until they are.
  useEffect(() => {
    if (!itemId) return;
    let live = true;
    let tries = 0;
    let timer: number | undefined;
    const ask = async () => {
      try {
        const found = await api<TimelinePictures | { pending: true }>(`/items/${itemId}/thumbnails`);
        if (!live) return;
        if ('pending' in found) {
          if (++tries < 40) timer = window.setTimeout(ask, 15_000);
        } else setPictures(found);
      } catch {
        // The timeline works without pictures.
      }
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [itemId]);

  useEffect(() => {
    if (playback) setTracks(playback.subtitles);
  }, [playback]);

  useEffect(() => {
    setChoosing(false);
    setNote('');
  }, [menu]);

  const findSubtitles = useCallback(
    async (again: boolean) => {
      setSearching(true);
      setNote('');
      try {
        const result = await api<{ added: number; message: string; subtitles: SubtitleChoice[]; preferredSubtitle: number | null }>(
          `/items/${id}/subtitles`,
          { body: { again } },
        );
        setTracks(result.subtitles);
        setNote(
          result.added ? t('Downloaded subtitles: {n}', { n: result.added }) : t(result.message),
        );
        if (!picked.current && result.preferredSubtitle !== null) {
          setSubtitle((current) => current ?? result.preferredSubtitle);
        }
      } catch (e) {
        setNote((e as Error).message);
      } finally {
        setSearching(false);
      }
    },
    [id],
  );

  // Fetch the viewer's missing languages once, as they start watching.
  useEffect(() => {
    const current = stream.current;
    if (!itemId || !current?.fetchSubtitles || fetched.current === itemId) return;
    fetched.current = itemId;
    void findSubtitles(false);
  }, [itemId, findSubtitles]);

  /** Downloads the best subtitles in one language for this title, and switches to them. */
  const downloadSubtitles = async (language: string) => {
    setSearching(true);
    setNote('');
    try {
      const result = await api<{
        message: string;
        selected: number | null;
        subtitles: SubtitleChoice[];
      }>(`/items/${id}/subtitles`, { body: { language } });
      setTracks(result.subtitles);
      if (result.selected === null) {
        setNote(t(result.message));
      } else {
        picked.current = true;
        setSubtitle(result.selected);
        const code = result.subtitles.find((track) => track.id === result.selected)?.code;
        if (code) rememberSubtitles(code);
        setMenu(null);
      }
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const rememberSubtitles = (subtitleLanguage: string) => {
    api('/me', { method: 'PATCH', body: { preferences: { subtitleLanguage } } }).catch(() => {
      // A language the profile cannot store simply is not remembered.
    });
  };

  const subtitleUrl =
    playback && subtitle !== null
      ? `/api/subtitles/${playback.item.id}/${subtitle}?offset=${(playback.start - delay).toFixed(3)}`
      : null;

  // The page draws the words itself, so that they are large and sit where they read well.
  useEffect(() => {
    const box = captions.current;
    const tracks = element.current?.textTracks;
    if (!box || !tracks) return;
    const draw = (cues: TextTrackCue[]) => {
      const line = document.createElement('span');
      line.className = 'caption-text';
      for (const cue of cues) line.append((cue as VTTCue).getCueAsHTML());
      box.replaceChildren(...(line.childNodes.length ? [line] : []));
    };
    const shown = Array.from(tracks);
    for (const track of shown) {
      track.mode = subtitleUrl ? 'hidden' : 'disabled';
      if (!drawn) track.oncuechange = () => draw(Array.from(track.activeCues ?? []));
    }
    box.replaceChildren();
    // The video element stands still while the page draws the film, so its cues are followed here.
    let last = '';
    const follow = () => {
      const now = video.current?.currentTime ?? 0;
      const cues = shown.flatMap((track) => Array.from(track.cues ?? [])).filter((cue) => cue.startTime <= now && now < cue.endTime);
      const key = cues.map((cue) => `${cue.startTime} ${(cue as VTTCue).text}`).join();
      if (key !== last) draw(cues);
      last = key;
    };
    const timer = drawn && subtitleUrl ? window.setInterval(follow, 150) : 0;
    return () => {
      clearInterval(timer);
      for (const track of shown) track.oncuechange = null;
      box.replaceChildren();
    };
  }, [subtitleUrl, playback, drawn]);

  // The following episode, or the following film of a collection.
  const next = playback?.next ?? playback?.nextFilm ?? null;
  const nextLabel = next?.kind === 'movie' ? t('Next film') : t('Next episode');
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
  const marker = playback?.markers.find((m) => time >= m.start && time < m.end - 1);
  const commit = () => {
    if (scrub === null) return;
    seek(scrub);
    setScrub(null);
  };

  events.current = {
    play: () => {
      setPaused(false);
      wake();
    },
    pause: () => {
      setPaused(true);
      report();
    },
    waiting: () => setWaiting(true),
    playing: () => {
      started.current = true;
      retries.current = 0;
      setWaiting(false);
    },
    canplay: () => setWaiting(false),
    timeupdate: () => {
      if (pendingTime.current === null && video.current?.currentTime) {
        furthest.current = Math.max(furthest.current, video.current.currentTime);
        setTime(position());
      }
    },
    seeked: () => pendingTime.current === null && report(),
    ended: () => {
      // Counts as finished even when the file is shorter than it claims.
      latest.current = duration;
      report(false, duration);
      setEnded(true);
      if (next && playback?.autoplayNext) setCountdown(next.kind === 'episode' ? 8 : 15);
    },
    error: () => {
      if (stream.current?.mode === 'direct' && video.current?.error) {
        recover(video.current.error.code === MediaError.MEDIA_ERR_NETWORK ? 'network' : 'media');
      } else if (!hls.current && video.current?.error) recover('media');
    },
  };

  return (
    <div
      className={visible ? 'player' : 'player idle'}
      ref={box}
      onPointerMove={wake}
      onPointerDown={wake}
      // Moving between buttons counts as using them, so they stay while someone chooses.
      onFocus={(event) => {
        const control = event.target as HTMLElement;
        if (control.closest('.player-top, .player-bottom') && !control.closest('.menu')) lastControl.current = control;
        wake();
      }}
    >
      {drawn && <canvas ref={canvas} />}
      <video
        ref={element}
        hidden={drawn}
        playsInline
        onClick={(event) => {
          // A first tap on a touch screen only reveals the controls.
          if ((event.nativeEvent as PointerEvent).pointerType === 'touch') return wake();
          setMenu(null);
          toggle();
        }}
        onDoubleClick={fullscreen}
        onPlay={() => events.current.play!()}
        onPause={() => events.current.pause!()}
        onWaiting={() => events.current.waiting!()}
        onPlaying={() => events.current.playing!()}
        onCanPlay={() => events.current.canplay!()}
        onTimeUpdate={() => events.current.timeupdate!()}
        onSeeked={() => events.current.seeked!()}
        onEnded={() => events.current.ended!()}
        onError={() => events.current.error!()}
      >
        {subtitleUrl && <track key={subtitleUrl} kind="subtitles" src={subtitleUrl} />}
      </video>
      <div
        className="captions"
        ref={captions}
        aria-hidden="true"
        style={captionStyle(playback?.subtitleStyle ?? { size: 'medium', height: 'normal', color: 'white' })}
      />

      {waiting && !error && <Spinner />}

      {marker && !ended && !error && (
        <button
          className="button skip"
          onClick={() => {
            // Skipping the credits of an episode goes straight to the next one.
            if (marker.kind === 'credits' && next) {
              report(false, duration);
              started.current = false;
              navigate(`/watch/${next.id}`, true);
            } else seek(marker.end);
          }}
        >
          {marker.kind === 'intro' ? t('Skip intro') : next ? nextLabel : t('Skip credits')}
        </button>
      )}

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
            {t('Try again')}
          </button>
        </div>
      )}

      {ended && next && (
        <div className="player-message">
          <p>
            {t('Next: {title}', { title: next.kind === 'episode' ? `${episodeCode(next)} · ${next.title}` : next.title })}
            {countdown !== null && ` ${t('in {n}', { n: countdown })}`}
          </p>
          <div className="actions">
            <button className="button primary" onClick={() => navigate(`/watch/${next.id}`, true)}>
              {t('Play now')}
            </button>
            <button
              className="button"
              onClick={() => {
                setCountdown(null);
                setEnded(false);
              }}
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="player-top">
        <button aria-label={t('Back')} onClick={() => goBack(card ? `/title/${card.showId ?? card.id}` : '/')}>
          <Icon name="back" />
        </button>
        {card && (
          <div>
            <strong>{card.showTitle ?? card.title}</strong>
            <small>
              {card.kind === 'episode' ? `${episodeCode(card)} · ${card.title}` : card.year}
              {playback.converting === 'video' &&
                ` · ${t(playback.accelerated ? 'Converting on the graphics card' : 'Converting video')}`}
            </small>
          </div>
        )}
      </div>

      <div className="player-bottom">
        <div className="timeline">
          <span>{clock(shown)}</span>
          <div className="seek">
            {pictures && duration > 0 && (scrub !== null || hover !== null) && (
              <TimelinePreview
                pictures={pictures}
                itemId={playback!.item.id}
                time={scrub ?? hover ?? 0}
                duration={duration}
                scale={tv ? 1.6 : 1}
              />
            )}
            <input
              type="range"
              aria-label={t('Seek')}
              aria-valuetext={clock(shown)}
              min={0}
              max={Math.max(1, Math.floor(duration))}
              step={1}
              value={Math.floor(shown)}
              style={{ '--filled': `${duration ? (shown / duration) * 100 : 0}%` } as React.CSSProperties}
              onChange={(e) => setScrub(Number(e.target.value))}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                const box = e.currentTarget.getBoundingClientRect();
                setHover(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * duration);
              }}
              onPointerLeave={() => setHover(null)}
              onPointerUp={commit}
              onPointerCancel={commit}
              onKeyUp={commit}
              onBlur={commit}
            />
          </div>
          <span>{clock(duration)}</span>
        </div>

        <div className="buttons">
          <button ref={playButton} aria-label={t(paused ? 'Play' : 'Pause')} onClick={toggle}>
            <Icon name={paused ? 'play' : 'pause'} />
          </button>
          <button aria-label={t('Back 10 seconds')} onClick={() => seek(position() - 10)}>
            <Icon name="rewind" />
          </button>
          <button aria-label={t('Forward 10 seconds')} onClick={() => seek(position() + 10)}>
            <Icon name="forward" />
          </button>
          {!tv && (
            <>
              <button aria-label={t(muted ? 'Unmute' : 'Mute')} onClick={() => setMuted(!muted)}>
                <Icon name={muted || volume === 0 ? 'muted' : 'volume'} />
              </button>
              <input
                className="volume"
                type="range"
                aria-label={t('Volume')}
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
            </>
          )}
          <span className="spacer" />
          {next && (
            <button aria-label={nextLabel} onClick={() => navigate(`/watch/${next.id}`, true)}>
              <Icon name="next" />
            </button>
          )}
          {playback && playback.audio.length > 1 && (
            <button aria-label={t('Audio language')} aria-expanded={menu === 'audio'} onClick={() => setMenu(menu === 'audio' ? null : 'audio')}>
              <Icon name="audio" />
            </button>
          )}
          {playback && (tracks.length > 0 || playback.subtitleDownloads) && (
            <button
              aria-label={t('Subtitles')}
              aria-expanded={menu === 'subtitles'}
              className={subtitle !== null ? 'active' : ''}
              onClick={() => setMenu(menu === 'subtitles' ? null : 'subtitles')}
            >
              <Icon name="captions" />
            </button>
          )}
          {playback && playback.qualities.length > 1 && (
            <button
              aria-label={t('Quality')}
              aria-expanded={menu === 'quality'}
              className={playback.quality !== 'auto' ? 'active' : ''}
              onClick={() => setMenu(menu === 'quality' ? null : 'quality')}
            >
              <Icon name="settings" />
            </button>
          )}
          <button
            aria-label={t('Playback speed')}
            aria-expanded={menu === 'speed'}
            className={speed !== 1 ? 'active' : ''}
            onClick={() => setMenu(menu === 'speed' ? null : 'speed')}
          >
            <Icon name="speed" />
          </button>
          {!tv && document.pictureInPictureEnabled && (
            <button
              aria-label={t('Picture in picture')}
              onClick={() => {
                if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
                else void video.current?.requestPictureInPicture().catch(() => {});
              }}
            >
              <Icon name="pip" />
            </button>
          )}
          {!tv && (
            <button aria-label={t('Full screen')} onClick={fullscreen}>
              <Icon name="fullscreen" />
            </button>
          )}
        </div>

        {menu && playback && (
          <div className="menu">
            <h2>
              {menu === 'speed'
                ? t('Playback speed')
                : menu === 'quality'
                  ? t('Quality')
                  : menu === 'audio'
                    ? t('Audio')
                    : t(choosing ? 'Download subtitles' : 'Subtitles')}
            </h2>
            {menu === 'quality' ? (
              playback.qualities.map((choice) => (
                <button
                  key={choice}
                  aria-pressed={choice === playback.quality}
                  onClick={() => {
                    quality.current = choice;
                    store.set('quality', choice);
                    setMenu(null);
                    load({ position: position() });
                  }}
                >
                  {choice === 'auto' ? t('Auto') : `${choice}p`}
                  {choice === 'auto' && <small>{t('The original quality, whenever the device can play it')}</small>}
                </button>
              ))
            ) : menu === 'speed' ? (
              [0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <button
                  key={rate}
                  aria-pressed={rate === speed}
                  onClick={() => {
                    setSpeed(rate);
                    setMenu(null);
                  }}
                >
                  {rate}×
                </button>
              ))
            ) : menu === 'audio' ? (
              playback.audio.map((track) => (
                <button
                  key={track.index}
                  aria-pressed={track.index === playback.audioIndex}
                  onClick={() => {
                    setMenu(null);
                    load({ position: position(), audio: track.index });
                  }}
                >
                  {track.title ?? track.language ?? t('Track {n}', { n: track.index + 1 })}
                  <small>
                    {track.codec.toUpperCase()} · {t('{n} channels', { n: track.channels })}
                  </small>
                </button>
              ))
            ) : choosing ? (
              <>
                <button disabled={searching} onClick={() => setChoosing(false)}>
                  {t('Back')}
                </button>
                {playback.subtitleLanguages.map((language, i) => (
                  <button
                    key={language.code}
                    autoFocus={i === 0}
                    disabled={searching}
                    onClick={() => void downloadSubtitles(language.code)}
                  >
                    {language.name}
                  </button>
                ))}
                <div className="more">
                  <small role="status">{searching ? t('Searching…') : note}</small>
                  <small>
                    Subtitles provided by{' '}
                    <a href="https://opensubtitles.com" target="_blank" rel="noreferrer">
                      OpenSubtitles.com
                    </a>
                  </small>
                </div>
              </>
            ) : (
              <>
                <button
                  aria-pressed={subtitle === null}
                  onClick={() => {
                    picked.current = true;
                    setSubtitle(null);
                    rememberSubtitles('');
                    setMenu(null);
                  }}
                >
                  {t('Off')}
                </button>
                {tracks.map((track) => (
                  <button
                    key={track.id}
                    aria-pressed={subtitle === track.id}
                    onClick={() => {
                      picked.current = true;
                      setSubtitle(track.id);
                      if (track.code && !track.forced) rememberSubtitles(track.code);
                      setMenu(null);
                    }}
                  >
                    {track.name}
                  </button>
                ))}
                {subtitle !== null && (
                  <div className="delay">
                    <span>{t('Delay')}</span>
                    <button aria-label={t('Show subtitles earlier')} onClick={() => setDelay(Math.max(-60, delay - 0.5))}>
                      −
                    </button>
                    <output>{`${delay > 0 ? '+' : ''}${delay.toFixed(1)} s`}</output>
                    <button aria-label={t('Show subtitles later')} onClick={() => setDelay(Math.min(60, delay + 0.5))}>
                      +
                    </button>
                    {delay !== 0 && (
                      <button aria-label={t('Reset')} onClick={() => setDelay(0)}>
                        ↺
                      </button>
                    )}
                  </div>
                )}
                {playback.subtitleDownloads && (
                  <div className="more">
                    <button onClick={() => setChoosing(true)}>{t('More…')}</button>
                    {note && <small role="status">{note}</small>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The small picture of the film at a place on the timeline, cut out of its sheet. */
function TimelinePreview({
  pictures, itemId, time, duration, scale,
}: {
  pictures: TimelinePictures;
  itemId: number;
  time: number;
  duration: number;
  scale: number;
}) {
  const { interval, width, height, columns, rows, count, version } = pictures;
  const index = Math.max(0, Math.min(count - 1, Math.floor(time / interval)));
  const perSheet = columns * rows;
  const within = index % perSheet;
  const [w, h] = [width * scale, height * scale];
  return (
    <div
      className="timeline-preview"
      style={{ left: `clamp(${w / 2}px, ${(time / duration) * 100}%, calc(100% - ${w / 2}px))` }}
      aria-hidden="true"
    >
      <div
        style={{
          width: w,
          height: h,
          backgroundImage: `url(/api/items/${itemId}/thumbnails/${Math.floor(index / perSheet)}.jpg?v=${version})`,
          backgroundSize: `${columns * w}px ${rows * h}px`,
          backgroundPosition: `-${(within % columns) * w}px -${Math.floor(within / columns) * h}px`,
        }}
      />
      <span>{clock(time)}</span>
    </div>
  );
}
