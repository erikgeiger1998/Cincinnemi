/**
 * Plays the sound of a film apart from its picture, for LG televisions. Beside an HDMI input the
 * television only shows a film that is silent, but it does mix in sound made by the page itself.
 */
const RATE = 48_000;
const CHUNK = RATE / 2;
const AHEAD = 10;

/** What the television app asks for: null plays as usual, "hdmi" is silent, "film" plays apart. */
export type Apart = 'hdmi' | 'film' | null;
export const APART_EVENT = 'cincinnemi:sound';
type Asked = { cincinnemiSound?: Apart };
/** The page around the frame knows it first, while this page is still loading. */
export const wantedApart = (): Apart => (window as Asked).cincinnemiSound ?? (window.parent as Asked).cincinnemiSound ?? null;

/**
 * Estimates where the film is from readings that lag behind by varying amounts, as televisions only
 * now and then update the time of a video. The reading that is furthest ahead is the least late.
 */
export class FilmClock {
  #leads: number[] = [];

  read(film: number, now: number, speed: number): void {
    const lead = film - now * speed;
    const last = this.#leads.at(-1);
    // A jump in the film: what was measured before no longer counts.
    if (last !== undefined && Math.abs(lead - last) > 1.5) this.#leads = [];
    this.#leads.push(lead);
    if (this.#leads.length > 12) this.#leads.shift();
  }

  reset(): void {
    this.#leads = [];
  }

  /** The place in the film at this moment, or null before there are enough readings. */
  at(now: number, speed: number): number | null {
    return this.#leads.length < 4 ? null : Math.max(...this.#leads) + now * speed;
  }
}

interface Chunk {
  at: number;
  buffer: AudioBuffer;
}

export class SeparateSound {
  #context = new AudioContext({ sampleRate: RATE });
  #clock = new FilmClock();
  #chunks: Chunk[] = [];
  #playing = new Map<Chunk, AudioBufferSourceNode>();
  #request: AbortController | null = null;
  #ended = false;
  #retryAt = 0;
  /** A place in the film and the moment, on the clock of the sound, that it is heard. */
  #anchor: { film: number; time: number; speed: number } | null = null;
  #wake: (() => void) | null = null;
  #timer: number;
  #url: (at: number) => string;
  #film: () => { at: number; speed: number } | null;

  /** `film` gives the place in the film while it is really moving, and null otherwise. */
  constructor(url: (at: number) => string, film: () => { at: number; speed: number } | null) {
    this.#url = url;
    this.#film = film;
    this.#timer = window.setInterval(() => this.#tick(), 200);
  }

  close(): void {
    clearInterval(this.#timer);
    this.#request?.abort();
    this.#wake?.();
    this.#silence();
    void this.#context.close().catch(() => {});
  }

  #silence(): void {
    for (const source of this.#playing.values()) source.stop();
    this.#playing.clear();
    this.#anchor = null;
  }

  #tick(): void {
    const film = this.#film();
    if (!film) {
      this.#clock.reset();
      this.#silence();
      return;
    }
    if (this.#context.state === 'suspended') void this.#context.resume().catch(() => {});
    const now = performance.now() / 1000;
    this.#clock.read(film.at, now, film.speed);
    const place = this.#clock.at(now, film.speed);
    if (place === null) return;

    const first = this.#chunks[0];
    const end = first ? this.#chunks.at(-1)!.at + CHUNK / RATE : 0;
    const have = first && place >= first.at - 0.05 && place <= end + 3;
    if (!have && !(this.#ended && first && place > end)) {
      if (!this.#request || (first && !have)) this.#fetch(place);
      return;
    }

    const time = this.#context.currentTime;
    if (this.#anchor) {
      const heard = this.#anchor.film + (time - this.#anchor.time) * this.#anchor.speed;
      if (this.#anchor.speed !== film.speed || Math.abs(heard - place - this.#latency() * film.speed) > 0.12) this.#silence();
    }
    this.#anchor ??= { film: place + this.#latency() * film.speed, time, speed: film.speed };

    for (const chunk of this.#chunks) {
      const starts = this.#anchor.time + (chunk.at - this.#anchor.film) / film.speed;
      const length = CHUNK / RATE / film.speed;
      if (this.#playing.has(chunk) || starts + length <= time + 0.02 || starts > time + 1.5) continue;
      const source = this.#context.createBufferSource();
      source.buffer = chunk.buffer;
      source.playbackRate.value = film.speed;
      source.connect(this.#context.destination);
      const late = Math.max(0, time + 0.02 - starts);
      source.start(starts + late, late * film.speed);
      this.#playing.set(chunk, source);
    }
    // What was heard a while ago is not needed again.
    while (this.#chunks.length && this.#chunks[0]!.at < place - 3) this.#playing.delete(this.#chunks.shift()!);
    this.#wake?.();
  }

  #latency(): number {
    return this.#context.outputLatency || 0;
  }

  #fetch(at: number): void {
    const now = performance.now();
    if (now < this.#retryAt) return;
    this.#retryAt = now + 1500;
    this.#request?.abort();
    this.#wake?.();
    this.#silence();
    this.#chunks = [];
    this.#ended = false;
    const request = new AbortController();
    this.#request = request;
    // The film moves on while the sound is on its way; what comes too early is skipped.
    void this.#read(Math.max(0, at), request)
      .then(() => { if (this.#request === request) this.#ended = true; })
      .catch(() => { if (this.#request === request) this.#request = null; });
  }

  async #read(at: number, request: AbortController): Promise<void> {
    const answer = await fetch(this.#url(at), { signal: request.signal });
    if (!answer.ok || !answer.body) throw new Error('No sound.');
    const reader = answer.body.getReader();
    const block = new Uint8Array(CHUNK * 4);
    let filled = 0;
    let count = 0;
    const finish = () => {
      if (request.signal.aborted) return;
      const samples = new Int16Array(block.buffer);
      const buffer = this.#context.createBuffer(2, CHUNK, RATE);
      for (const side of [0, 1]) {
        const channel = buffer.getChannelData(side);
        for (let i = 0; i < CHUNK; i++) channel[i] = samples[i * 2 + side]! / 32768;
      }
      this.#chunks.push({ at: at + (count++ * CHUNK) / RATE, buffer });
      block.fill(0);
      filled = 0;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let from = 0; from < value.length; ) {
        const part = value.subarray(from, from + block.length - filled);
        block.set(part, filled);
        filled += part.length;
        from += part.length;
        if (filled === block.length) finish();
      }
      // Enough for now: not reading makes the server wait too.
      while (this.#chunks.length > (AHEAD + 3) * 2 && !request.signal.aborted) {
        await new Promise<void>((resolve) => (this.#wake = resolve));
      }
      if (request.signal.aborted) throw new Error('Stopped.');
    }
    if (filled) finish();
  }
}
