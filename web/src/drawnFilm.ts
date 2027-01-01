/**
 * A film drawn by the page, with its sound played by the page, for LG televisions. They show either
 * a video or an HDMI input, never both; but what a page draws and plays itself goes beside HDMI.
 * It behaves like the parts of a video element that the player uses.
 */
const RATE = 48_000;
const CHUNK = RATE / 2;
/** Seconds of sound and picture to have ready. */
const AHEAD = 10;

/** What the television app asks for: null plays as usual, "hdmi" draws in silence, "film" has sound. */
export type Beside = 'hdmi' | 'film' | null;
export const BESIDE_EVENT = 'cincinnemi:sound';
type Asked = { cincinnemiSound?: Beside };
/** The page around the frame knows it first, while this page is still loading. */
export const wantedBeside = (): Beside =>
  (window as Asked).cincinnemiSound ?? (window.parent as Asked).cincinnemiSound ?? null;
export const canDraw = (): boolean => 'VideoDecoder' in window && 'AudioContext' in window;

export interface Packet {
  /** Seconds since the start of the stream. */
  at: number;
  key: boolean;
  /** Set for the packet that only tells the decoder what is coming. */
  config: boolean;
  data: Uint8Array;
}

/** Takes an FLV stream apart as it arrives, in pieces of any size. */
export class FlvReader {
  #rest = new Uint8Array(0);
  #header = true;

  push(piece: Uint8Array): Packet[] {
    const all = new Uint8Array(this.#rest.length + piece.length);
    all.set(this.#rest);
    all.set(piece, this.#rest.length);
    const view = new DataView(all.buffer);
    const packets: Packet[] = [];
    let from = 0;
    if (this.#header) {
      // The file header, and the size of the tag before the first, which is none.
      if (all.length < 13) return (this.#rest = all), packets;
      from = view.getUint32(5) + 4;
      this.#header = false;
    }
    while (all.length - from >= 11) {
      const size = view.getUint32(from) & 0xffffff;
      if (all.length - from < 11 + size + 4) break;
      const data = all.subarray(from + 11, from + 11 + size);
      if (all[from] === 9 && size > 5 && (data[0]! & 15) === 7 && data[1]! < 2) {
        const ms = (view.getUint32(from + 4) >>> 8) + all[from + 7]! * 0x1000000;
        const shift = ((data[2]! << 24) | (data[3]! << 16) | (data[4]! << 8)) >> 8;
        packets.push({ at: (ms + shift) / 1000, key: data[0]! >> 4 === 1, config: data[1] === 0, data: data.slice(5) });
      }
      from += 11 + size + 4;
    }
    this.#rest = all.slice(from);
    return packets;
  }
}

interface Sound {
  at: number;
  buffer: AudioBuffer;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DrawnFilm extends EventTarget {
  readonly seekable = { length: 0 };
  readonly buffered = { length: 0 };
  error: { code: number } | null = null;
  ended = false;
  seeking = false;
  volume = 1;
  defaultPlaybackRate = 1;

  #canvas: HTMLCanvasElement;
  #context = new AudioContext({ sampleRate: RATE });
  #gain = this.#context.createGain();
  #address: ((what: 'picture' | 'sound', at: number) => string) | null = null;
  #paused = true;
  #rate = 1;
  /** Where the film stands while it is not moving. */
  #place = 0;
  /** A place in the film and the moment on the clock of the sound that belongs to it, while moving. */
  #anchor: { film: number; time: number } | null = null;
  #request: AbortController | null = null;
  #opening = 0;
  #tries = 0;
  #sounds: Sound[] = [];
  #soundEnd = 0;
  #soundDone = false;
  #playing = new Map<Sound, AudioBufferSourceNode>();
  #packets: Packet[] = [];
  #pictureEnd = 0;
  #pictureDone = false;
  #decoder: VideoDecoder | null = null;
  #config: VideoDecoderConfig | null = null;
  #frames: VideoFrame[] = [];
  #base = 0;
  #drawn = false;
  #told = 0;
  #timer: number;
  #frame = 0;

  constructor(canvas: HTMLCanvasElement) {
    super();
    this.#canvas = canvas;
    this.#gain.connect(this.#context.destination);
    this.#timer = window.setInterval(() => this.#tick(), 100);
    const draw = () => {
      this.#frame = requestAnimationFrame(draw);
      this.#draw();
    };
    this.#frame = requestAnimationFrame(draw);
    document.addEventListener('visibilitychange', this.#hide);
  }

  // ---- What a video element offers ----

  get paused(): boolean {
    return this.#paused;
  }
  get readyState(): number {
    return !this.#address ? 0 : this.#anchor || (this.#drawn && this.#paused) ? 4 : 2;
  }
  get muted(): boolean {
    return this.#gain.gain.value === 0;
  }
  set muted(value: boolean) {
    this.#gain.gain.value = value ? 0 : 1;
  }
  get playbackRate(): number {
    return this.#rate;
  }
  set playbackRate(value: number) {
    if (value === this.#rate) return;
    this.#hold();
    this.#rate = value;
  }
  get currentTime(): number {
    if (!this.#anchor) return this.#place;
    return Math.max(this.#place, this.#anchor.film + (this.#context.currentTime - this.#anchor.time) * this.#rate);
  }
  set currentTime(to: number) {
    this.#hold();
    this.#place = Math.max(0, to);
    this.ended = false;
    this.seeking = true;
    this.#tries = 0;
    this.#tell('waiting');
    this.#stop();
    // Held or repeated arrows ask for many places in a row; only the last one is fetched.
    clearTimeout(this.#opening);
    this.#opening = window.setTimeout(() => this.#open(), 200);
  }

  async play(): Promise<void> {
    if (!this.#paused) return;
    this.#paused = false;
    if (this.ended) this.currentTime = 0;
    void this.#context.resume().catch(() => {});
    this.#tell('play');
  }

  pause(): void {
    if (this.#paused) return;
    this.#hold();
    this.#paused = true;
    this.#tell('pause');
  }

  /** Starts a film, or another sound track of it. */
  start(address: (what: 'picture' | 'sound', at: number) => string, at: number): void {
    this.#address = address;
    this.error = null;
    this.currentTime = at;
    void this.play();
  }

  /** Ends the current film; another may follow. */
  clear(): void {
    this.#hold();
    this.#paused = true;
    clearTimeout(this.#opening);
    this.#stop();
    this.#address = null;
  }

  close(): void {
    this.clear();
    clearInterval(this.#timer);
    cancelAnimationFrame(this.#frame);
    document.removeEventListener('visibilitychange', this.#hide);
    void this.#context.close().catch(() => {});
  }

  // ---- Inside ----

  #tell(type: string): void {
    this.dispatchEvent(new Event(type));
  }

  #hide = () => {
    if (document.hidden) this.pause();
  };

  /** Stops the clock where it is. */
  #hold(): void {
    this.#place = this.currentTime;
    this.#anchor = null;
    for (const source of this.#playing.values()) source.stop();
    this.#playing.clear();
  }

  #stop(): void {
    this.#request?.abort();
    this.#request = null;
    if (this.#decoder && this.#decoder.state !== 'closed') this.#decoder.close();
    this.#decoder = null;
    for (const frame of this.#frames) frame.close();
    this.#frames = [];
    this.#packets = [];
    this.#sounds = [];
    this.#soundDone = this.#pictureDone = this.#drawn = false;
  }

  #open(): void {
    if (!this.#address) return;
    this.#stop();
    const request = new AbortController();
    this.#request = request;
    this.#base = this.#soundEnd = this.#pictureEnd = this.#place;
    const live = () => this.#request === request;
    this.#readPicture(this.#address('picture', this.#base), request).then(
      () => { if (live()) this.#pictureDone = true; },
      () => { if (live()) this.#fail(); },
    );
    this.#readSound(this.#address('sound', this.#base), request).then(
      () => { if (live()) this.#soundDone = true; },
      () => { if (live()) this.#fail(); },
    );
  }

  /** The connection or the decoder gave up: carry on from here, a few times. */
  #fail(): void {
    this.#hold();
    this.#stop();
    if (this.#tries++ < 3) {
      this.#tell('waiting');
      clearTimeout(this.#opening);
      this.#opening = window.setTimeout(() => this.#open(), 1000);
      return;
    }
    this.error = { code: 2 };
    this.#tell('error');
  }

  async #read(url: string, request: AbortController, take: (piece: Uint8Array) => void, ahead: () => number) {
    const answer = await fetch(url, { signal: request.signal });
    // A film without sound is played in silence.
    if (answer.status === 404 && url.includes('/sound/')) return;
    if (!answer.ok || !answer.body) throw new Error(`Status ${answer.status}`);
    const reader = answer.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || request.signal.aborted) return;
      take(value);
      // Enough for now: not reading makes the server wait too.
      while (ahead() > AHEAD && !request.signal.aborted) await pause(200);
    }
  }

  #readPicture(url: string, request: AbortController): Promise<void> {
    const reader = new FlvReader();
    return this.#read(url, request, (piece) => {
      for (const packet of reader.push(piece)) {
        if (packet.config) {
          const hex = [...packet.data.subarray(1, 4)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
          // The television's own decoder belongs to HDMI now.
          this.#config = {
            codec: `avc1.${hex}`, description: packet.data, hardwareAcceleration: 'prefer-software', optimizeForLatency: true,
          };
          continue;
        }
        packet.at += this.#base;
        this.#pictureEnd = packet.at;
        this.#packets.push(packet);
      }
    }, () => this.#pictureEnd - this.currentTime);
  }

  async #readSound(url: string, request: AbortController): Promise<void> {
    const block = new Uint8Array(CHUNK * 4);
    let filled = 0;
    const finish = () => {
      const samples = new Int16Array(block.buffer);
      const buffer = this.#context.createBuffer(2, CHUNK, RATE);
      for (const side of [0, 1]) {
        const channel = buffer.getChannelData(side);
        for (let i = 0; i < CHUNK; i++) channel[i] = samples[i * 2 + side]! / 32768;
      }
      this.#sounds.push({ at: this.#soundEnd, buffer });
      this.#soundEnd += CHUNK / RATE;
      block.fill(0);
      filled = 0;
    };
    await this.#read(url, request, (piece) => {
      for (let from = 0; from < piece.length; ) {
        const part = piece.subarray(from, from + block.length - filled);
        block.set(part, filled);
        filled += part.length;
        from += part.length;
        if (filled === block.length) finish();
      }
    }, () => this.#soundEnd - this.currentTime);
    if (filled && !request.signal.aborted) finish();
  }

  #feed(): void {
    if (!this.#config || !this.#packets.length) return;
    if (!this.#decoder) {
      const decoder = new VideoDecoder({
        output: (frame) => {
          if (this.#decoder === decoder) this.#frames.push(frame);
          else frame.close();
        },
        error: () => { if (this.#decoder === decoder) this.#fail(); },
      });
      this.#decoder = decoder;
      decoder.configure(this.#config);
    }
    // Too slow to keep up: go on from the last complete picture that is already due.
    const now = this.currentTime;
    if (this.#packets[0]!.at < now - 0.5) {
      let key = 0;
      this.#packets.forEach((packet, i) => { if (packet.key && packet.at <= now) key = i; });
      if (key > 0) this.#packets.splice(0, key);
    }
    while (this.#packets.length && this.#frames.length + this.#decoder.decodeQueueSize < 8) {
      const packet = this.#packets.shift()!;
      this.#decoder.decode(new EncodedVideoChunk({
        type: packet.key ? 'key' : 'delta', timestamp: Math.round(packet.at * 1e6), data: packet.data,
      }));
    }
  }

  #draw(): void {
    this.#feed();
    // What is heard now left the page a moment ago.
    const now = this.currentTime - (this.#anchor ? (this.#context.outputLatency || 0) * this.#rate : 0);
    let due: VideoFrame | undefined;
    while (this.#frames.length && (this.#frames[0]!.timestamp / 1e6 <= now || !this.#drawn)) {
      due?.close();
      due = this.#frames.shift()!;
      this.#drawn = true;
    }
    if (!due) return;
    if (this.#canvas.width !== due.displayWidth || this.#canvas.height !== due.displayHeight) {
      this.#canvas.width = due.displayWidth;
      this.#canvas.height = due.displayHeight;
    }
    this.#canvas.getContext('2d', { alpha: false })!.drawImage(due, 0, 0);
    due.close();
  }

  #tick(): void {
    if (!this.#address || !this.#request) return;
    const now = this.currentTime;
    const soundReady = this.#soundDone || this.#soundEnd - now > (this.#anchor ? 0.05 : 1);
    const pictureReady = this.#drawn && (this.#pictureDone || this.#pictureEnd - now > (this.#anchor ? 0.05 : 1));
    if (this.#soundDone && this.#pictureDone && now >= Math.max(this.#soundEnd - 0.5, this.#pictureEnd)) {
      if (this.ended || this.#paused) return;
      this.#hold();
      this.#paused = true;
      this.ended = true;
      this.#tell('ended');
      return;
    }
    if (soundReady && pictureReady && this.seeking) {
      this.seeking = false;
      this.#tell('canplay');
      this.#tell('seeked');
    }
    if (this.#paused) return;
    if (!soundReady || !pictureReady) {
      if (this.#anchor) {
        this.#hold();
        this.#tell('waiting');
      }
      return;
    }
    if (!this.#anchor) {
      // A suspended clock stands still: nothing would move.
      if (this.#context.state !== 'running') return void this.#context.resume().catch(() => {});
      this.#anchor = { film: this.#place, time: this.#context.currentTime + 0.05 };
      this.#tell('playing');
    }
    if (this.#packets.length > 24) this.#tries = 0;
    this.#schedule();
    if (performance.now() - this.#told > 240) {
      this.#told = performance.now();
      this.#tell('timeupdate');
    }
  }

  #schedule(): void {
    const time = this.#context.currentTime;
    const { film, time: zero } = this.#anchor!;
    for (const sound of this.#sounds) {
      const starts = zero + (sound.at - film) / this.#rate;
      if (starts > time + 1.5) break;
      if (this.#playing.has(sound) || starts + CHUNK / RATE / this.#rate <= time + 0.01) continue;
      const source = this.#context.createBufferSource();
      source.buffer = sound.buffer;
      source.playbackRate.value = this.#rate;
      source.connect(this.#gain);
      const late = Math.max(0, time + 0.01 - starts, zero - starts);
      source.start(starts + late, late * this.#rate);
      this.#playing.set(sound, source);
    }
    while (this.#sounds.length && this.#sounds[0]!.at < this.currentTime - 2) this.#playing.delete(this.#sounds.shift()!);
  }
}
