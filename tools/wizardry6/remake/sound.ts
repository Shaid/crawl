/**
 * Wizardry 6's sound in the shell: the game's sound calls (the engine's `sound` events, the message box's `~` codes, the row-18 lines, the door opening, the
 * combat and NPC scenes) go through the harness-verified player (../sound.ts: CODE+0xc86 / LAB_0186 / LAB_0174 / LAB_017E and the sample loaders) on an OS
 * model whose one audio.device request becomes a voice on the shell's audio service (tools/remake/audio.ts). The samples are the user's own SOUND<NN>.SND files
 * and scenario.dbs section 9, read at run time (nothing extracted or committed).
 *
 * Time: the request in flight ends `len * period / clock` after it starts (the clock of the session's region). The game's waits (record flag bit 0: LAB_0174
 * polls CheckIO, Delay(1) between polls) block the game; the remake does not block the engine or the view (engine choice), it starts the next request no
 * earlier than the end of the wait (`cursor`), so sounds that followed each other in the game still follow each other. A request with flag bit 1 is dropped
 * while one is in flight (CheckIO), as in the game.
 * Channel: the game's one IOAudio is allocated from the map {1, 2, 4, 8} at priority 1, which audio.device answers with the first free channel: channel 0
 * when no other program holds one (hyp), so every sound is on Paula channel 0 (hard left). `pan` overrides it for the shell (0 = centre) when asked.
 */
import { loadSample, loadTable, newDev, playSound, soundFile, waitSound, PERIOD_CLOCK, type Ptr, type W6Request, type W6SoundDev, type W6SoundOS } from '../sound';
import { paulaPan, type Voice } from '../../remake/audio';

/** where the player reads the user's files */
export interface W6SoundFiles {
  /** scenario.dbs section 9 record k (12 bytes) */
  record(k: number): Uint8Array;
  /** SOUND<NN>.SND by the game's name (undefined when the user's files do not hold it) */
  file(name: string): Uint8Array | undefined;
}

/** the subset of the shell's audio service the player uses */
export interface W6SoundOut { play(v: Voice): unknown; stop(ch?: number): void; rate(period: number): number }

/** one request the player started (debug: `__w6Shell.screen().sound`) */
export interface W6Played { n: number; atMs: number; delayMs: number; ms: number; len: number; period: number; vol: number; rate: number; tag: string }

/** the game's channel (hyp: audio.device's first free channel of the map {1, 2, 4, 8}) */
export const W6_CHANNEL = 0;
/** scenario.dbs section 9 (64 x 12 bytes from file offset 0x2df34) */
export const SEC9_OFF = 0x2df34;
/** the start-up load LAB_02B9(14) (CODE+0x4be4) */
export const STARTUP_COUNT = 14;
/** Delay(1) = one 50 Hz tick: LAB_0174's polls end on a tick */
const POLL_MS = 20;

export function sec9Files(scenario: Uint8Array, file: (name: string) => Uint8Array | undefined): W6SoundFiles {
  return { record: k => scenario.slice(SEC9_OFF + 12 * k, SEC9_OFF + 12 * k + 12), file };
}

export class W6SoundPlayer {
  readonly dev: W6SoundDev = newDev();
  /** the last 64 requests (newest last) */
  readonly played: W6Played[] = [];
  /** the error of the start-up load (a missing file): the player is then silent */
  error: string | null = null;
  /** the stereo position of the game's channel: the Paula channel's hard pan by default */
  pan: number = paulaPan(W6_CHANNEL);
  private bufs = new Map<Ptr, Uint8Array>();
  private allocs = 0;
  private fh = 5;
  private handles = new Map<number, string>();
  /** the end of the request in flight, and the earliest start of the next one (a wait in the game), in `now()` ms */
  private until = 0;
  private cursor = 0;
  private current = -1;
  /** the shell channel of the last voice: voices alternate between two shell channels so a voice scheduled after a wait does not cut the one still
   *  playing (the service stops a channel's voice when it schedules the next); the game's one-request rule is kept by the model (abort / CheckIO) */
  private ch = 3;
  private readonly os: W6SoundOS;

  private readonly files: W6SoundFiles;
  private readonly out: W6SoundOut | null;
  private readonly now: () => number;

  constructor(files: W6SoundFiles, out: W6SoundOut | null, now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
    this.files = files; this.out = out; this.now = now;
    const self = this;
    this.os = {
      abortIO: () => { self.out?.stop(self.ch); self.until = Math.min(self.until, self.start()); },
      waitIO: () => {},
      // the request is done once its time has passed (at the time the call would run: after any earlier wait)
      checkIO: () => self.start() >= self.until,
      getMsg: () => {},
      // a poll of LAB_0174's wait loop: the game sleeps until the request ends, rounded up to a 20 ms tick
      delay: () => { const s = self.start(); self.cursor = s + Math.max(POLL_MS, Math.ceil((self.until - s) / POLL_MS) * POLL_MS); },
      beginIO: r => self.begin(r),
      allocMem: (size: number) => { const p = `b${self.allocs++}`; self.bufs.set(p, new Uint8Array(Math.max(1, size))); return p; },
      freeMem: (p: Ptr) => { self.bufs.delete(p); },
      createPort: () => 'port',
      deletePort: () => {},
      openDevice: () => 0,
      readRecord: k => self.files.record(k),
      open: name => { if (!self.files.file(name)) return 0xffff; const h = ++self.fh; self.handles.set(h, name); return h; },
      seek: () => {},
      read: (h, buf, n) => { const d = self.files.file(self.handles.get(h) ?? ''); if (d) self.bufs.get(buf)?.set(d.subarray(0, Math.min(n, self.bufs.get(buf)!.length))); },
      close: h => { self.handles.delete(h); },
      buffer: p => self.bufs.get(p),
    };
  }

  private start(): number { return Math.max(this.now(), this.cursor); }

  /** the start-up: LAB_0174 opens the device, LAB_02B9(14) loads sounds 0..13 (CODE+0x4be4) */
  init(): this {
    try { waitSound(this.dev, this.os); loadTable(this.dev, STARTUP_COUNT, this.os); } catch (e) { this.error = (e as Error).message; }
    return this;
  }

  /** the setting byte A4-29902 (the options' sound line; the engine's memory holds it) */
  setMode(mode: number): void { this.dev.mode = mode & 0xff; }

  /** JT -32634(n) */
  play(n: number): void {
    if (this.error) return;
    this.current = n;
    try { playSound(this.dev, n & 0xffff, this.os); } catch (e) { this.error = (e as Error).message; }
  }

  /** a sample loader (LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9)(n): record n and SOUND<n or its alias>.SND into slot 14 */
  load(n: number): void {
    if (this.error) return;
    if (!this.files.file(soundFile(n)) && !this.files.file(soundFile(this.aliasOf(n)))) return;   // the game would take its fatal exit: stay silent
    try { loadSample(this.dev, n & 0xffff, this.os); } catch { /* a missing file: slot 14 keeps what it had */ }
  }

  private aliasOf(n: number): number { const r = this.files.record(n); return (r[2]! << 8) | r[3]!; }

  private begin(r: W6Request): void {
    const t = this.start(), now = this.now();
    const pcmAll = this.bufs.get(r.data);
    const len = Math.min(r.len, pcmAll?.length ?? 0);
    const rate = this.out ? this.out.rate(r.period) : PERIOD_CLOCK / r.period;
    const ms = rate > 0 ? (1000 * len) / rate : 0;
    this.until = t + ms;
    const p: W6Played = { n: this.current, atMs: t, delayMs: t - now, ms, len, period: r.period, vol: r.vol, rate, tag: `w6 sound ${this.current}` };
    this.played.push(p); if (this.played.length > 64) this.played.shift();
    if (!this.out || !pcmAll || !len) return;
    const pcm = new Int8Array(pcmAll.buffer, pcmAll.byteOffset, len);
    this.ch = this.ch === W6_CHANNEL ? 3 : W6_CHANNEL;
    this.out.play({ channel: this.ch, pcm, rate, volume: Math.min(64, r.vol) / 64, pan: this.pan, delayMs: Math.max(0, t - now), tag: p.tag });
  }
}

/** the sound of LAB_07A9's row-18 lines (CODE+0x11786-0x11818): a bump with message 0x7e4 ("ouch") plays sound 2, another bump message 0; locked doors and the other arms 2 */
export function stripSound(what: string, message: number): number { return what === 'bump' && message !== 0x7e4 ? 0 : 2; }
/** TryMove's door opening (CODE+0x11736-0x1174e): sound 4, frame 1, sound 13, then the two 200 ms frames */
export const DOOR_SOUNDS = [4, 13] as const;
