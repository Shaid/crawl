/**
 * The music and effects of the remake: the ported player (`player.ts`), the four channels as audio.device and Paula
 * would play its requests (code grade, never compared with a machine), and when the program changes songs
 * (`docs/mm3/amiga/data-structure.md` "Sound in the remake"). A pull source for the shell's audio stream.
 *
 * Nothing here touches the game's state or its dice; nothing of it is saved.
 */
import { Player, type Device, type Request } from './player.ts';
import { soundTables, type ServiceSong, type SoundTables } from './tables.ts';
import type { StreamSource } from '../../remake/audio.ts';

/** the user's files: the executable and whichever song files are there */
export interface SoundSet { exe: Uint8Array; files: ReadonlyMap<string, Uint8Array> }
export const SONG_FILES = ['bank', 'cave', 'city', 'cyber2', 'cyber', 'eerie', 'fx', 'guild', 'honky', 'jaws', 'medieval', 'mm3theme', 'shop', 'temple', 'towninn', 'training'].map(n => `${n}.mx`);

/** where the party is, as far as the songs care */
export interface Scene { map: number; service: ServiceSong | null; dead: boolean }

const CLOCK = 3546895;   // PAL Paula (hyp: which machine)
const TICKS = 50;

interface Write { data: Uint8Array; period: number | null; volume: number; once: boolean }
interface Channel { queue: Write[]; now: Write | null; at: number; period: number; volume: number }

/** audio.device and Paula, as far as the player's requests use them */
export class Channels implements Device {
  readonly ch: Channel[] = [0, 1, 2, 3].map(() => ({ queue: [], now: null, at: 0, period: 428, volume: 0 }));
  private readonly memory: (at: number, length: number) => Uint8Array;
  constructor(memory: (at: number, length: number) => Uint8Array) { this.memory = memory; }
  private start(c: Channel, w: Write | undefined) {
    c.now = w ?? null;
    c.at = 0;
    if (w && w.period !== null) { c.period = w.period; c.volume = w.volume; }
  }
  send(r: Request) {
    if (r[0] === 'filter' || r[0] === 'read') return;   // the output filter is not modelled
    for (let i = 0; i < 4; i++) {
      if (!(r[1] & (1 << i))) continue;
      const c = this.ch[i]!;
      if (r[0] === 'flush') { c.queue = []; c.now = null; }
      else if (r[0] === 'pervol') { c.period = r[2]; c.volume = r[3]; }
      else {
        const [, , flags, at, length, period, volume, cycles] = r;
        const w: Write = { data: this.memory(at, length), period: flags & 0x10 ? period : null, volume, once: cycles !== 0 };
        if (c.now) c.queue.push(w); else this.start(c, w);
      }
    }
  }
  playing(i: number) { return this.ch[i]!.now !== null; }
  /** adds `n` samples at `rate` from `from` on; channels 0 and 3 left, 1 and 2 right */
  mix(left: Float32Array, right: Float32Array, from: number, n: number, rate: number, gain: number) {
    for (let k = 0; k < 4; k++) {
      const c = this.ch[k]!, out = k === 0 || k === 3 ? left : right;
      for (let i = from; i < from + n && c.now; i++) {
        const d = c.now.data;
        out[i] = out[i]! + ((d[c.at | 0]! << 24) >> 24) / 128 * Math.min(64, c.volume) / 64 * gain;
        // the hardware cannot fetch faster than about period 124 (hyp)
        c.at += CLOCK / Math.max(124, c.period) / rate;
        if (c.at < d.length) continue;
        if (c.now.once) this.start(c, c.queue.shift()); else c.at %= d.length;
      }
    }
  }
}

export class Mm3Sound implements StreamSource {
  readonly tables: SoundTables;
  readonly player: Player;
  readonly out: Channels;
  private readonly files: ReadonlyMap<string, Uint8Array>;
  private scene: Scene | null = null;
  /** the song the program has named */
  song = '';
  private music = true;
  private effects = true;
  /** a change of song under way: the volume still to step down through, then the file */
  private fade = 0;
  private due = false;
  private waiting: number[] = [];
  /** samples left in the current tick */
  private left = 0;
  /** each sample is scaled by this: two channels a side at full scale reach exactly 1 */
  readonly gain = 0.5;
  private dice: () => number;
  /** set when the player failed: from then on there is silence */
  broken: string | null = null;

  /** a sample played beside the four channels (the film's speech; the program's channel is not modelled) */
  private voice: { data: Uint8Array; at: number; period: number; volume: number } | null = null;

  constructor(set: SoundSet, o: { dice?: () => number; music?: boolean; effects?: boolean } = {}) {
    this.tables = soundTables(set.exe);
    this.files = set.files;
    this.out = new Channels((at, n) => this.player.m.bytes(at, n));
    this.player = new Player(this.tables.periods, this.out);
    this.dice = o.dice ?? Math.random;
    this.music = o.music ?? true;
    this.effects = o.effects ?? true;
  }

  get musicOn() { return this.music; }
  get effectsOn() { return this.effects; }
  /** the control panel's two switches (`OV4+0xB9F2`, `+0xBA14`): each names the song again */
  setSwitches(music: boolean, effects: boolean) {
    if (music === this.music && effects === this.effects) return;
    this.music = music;
    this.effects = effects;
    this.change();
  }

  private guard(f: () => void) {
    if (this.broken !== null) return;
    try { f(); } catch (e) { this.broken = (e as Error).message ?? String(e); for (const c of this.out.ch) { c.now = null; c.queue = []; } }
  }

  /** where the party is now; a song is changed when the program would change it */
  setScene(next: Scene) {
    const t = this.tables, was = this.scene;
    this.scene = { ...next };
    let name: string | null = null;
    if (next.dead) name = was?.dead ? null : t.theme;
    else if (!was || was.dead) name = next.service ? t.services[next.service] : t.mapSong(next.map);
    else if (next.service !== was.service) {
      if (next.service) name = t.services[next.service];
      // the training hall is left without stopping its song; every other service reloads the map and its own
      else if (was.service !== 'training') name = t.mapSong(next.map);
      else if (next.map !== was.map) name = t.mapSong(next.map);
    } else if (next.map !== was.map && !next.service && t.mapSong(next.map) !== this.song) name = t.mapSong(next.map);
    if (name === null) return;
    this.song = name;
    this.change();
  }

  /** the film's own requests: a song by name, a note of the song's instruments, a spoken sample */
  filmSong(name: string) {
    this.scene = null;                  // the map's song comes back after the film
    this.song = name.toLowerCase();
    this.change();
  }
  /** the lost party's scene (`OV4+0x7DDE..`): the song is faded out (here: cut), then a file is loaded and not started */
  filmHush() {
    this.scene = null;
    this.due = false;
    this.song = '';
    this.guard(() => this.player.close());
  }
  filmBank(name: string) {
    this.guard(() => {
      this.player.load(this.files.get(name.slice(name.indexOf(':') + 1).toLowerCase()) ?? null);
      this.player.setVolume(0x3f);
      this.player.stop();
    });
  }
  /** the title's song */
  title() { this.filmSong(this.tables.theme); }
  filmNote(note: number, instrument: number, length: number, velocity: number, side: number) {
    if (this.effects && !this.due) this.guard(() => this.player.effect(note, instrument, length, velocity, side));
  }
  speech(data: Uint8Array, period: number, volume: number) {
    if (this.effects) this.voice = { data, at: 0, period, volume };
  }
  private speak(left: Float32Array, right: Float32Array, rate: number) {
    const v = this.voice;
    if (!v) return;
    for (let i = 0; i < left.length && v.at < v.data.length; i++, v.at += CLOCK / Math.max(124, v.period) / rate) {
      const s = ((v.data[v.at | 0]! << 24) >> 24) / 128 * Math.min(64, v.volume) / 64 * this.gain;
      left[i] = left[i]! + s;
      right[i] = right[i]! + s;
    }
    if (v.at >= v.data.length) this.voice = null;
  }

  /** `R+0x6346`: fade out what is playing, then load */
  private change() {
    this.due = true;
    this.fade = this.player.opened ? this.player.volume : 0;
    if (!this.fade) this.guard(() => this.load());
  }

  private load() {
    this.due = false;
    const file = this.music ? this.files.get(this.song) : this.effects ? this.files.get(this.tables.effectsFile) : undefined;
    this.player.load(file ?? null);
    // the program starts whatever it loaded, also effects without music
    if (this.music && file) this.player.start(true);
    this.player.setVolume(0x3f);
    for (const n of this.waiting.splice(0)) this.play(n);
  }

  /** a sound number as the rules note it (`R+0x971C`) */
  effect(n: number) {
    if (!this.tables.allowed(n, this.effects, this.music)) return;
    // the program stands still while a song fades, so what it would sound next comes after the load
    if (this.due) { if (this.waiting.length < 8) this.waiting.push(n); return; }
    this.guard(() => this.play(n));
  }
  private play(n: number) {
    for (const e of this.tables.effect(n)) {
      const note = typeof e.note === 'number' ? e.note : e.note.from + Math.floor(this.dice() * (e.note.to - e.note.from + 1));
      this.player.effect(note, e.instrument, e.length, e.velocity, e.side);
    }
  }

  /** one screen frame */
  tick() {
    this.guard(() => {
      if (this.due) {
        if (this.fade > 0) this.player.setVolume(this.fade--);
        else this.load();
      }
      this.player.tick();
    });
  }

  render(left: Float32Array, right: Float32Array, rate: number) {
    left.fill(0);
    right.fill(0);
    for (let i = 0; i < left.length;) {
      if (this.left < 1) { this.tick(); this.left += rate / TICKS; }
      const n = Math.min(left.length - i, Math.floor(this.left));
      this.out.mix(left, right, i, n, rate, this.gain);
      this.left -= n;
      i += n;
    }
    this.speak(left, right, rate);
  }
}
