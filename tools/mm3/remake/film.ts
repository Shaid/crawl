/**
 * The ending film on the remake's screen: `finale.ts` (equal to the program as a list of requests) carried out on two
 * 320x200 pages of colour indices, as the program draws it. The painting of the pictures is compared with the program's
 * two painters by pixels (`rules_oracle/rules24.py`). Ours, not compared: how long a redraw takes, the printer for the
 * captions and pages (only the codes these use), the fades' steps (read, not run) and the speech on a voice of its own.
 *
 * The file names, captions and every number of the film are read from the user's executable; the files come from
 * `film.json` (`npm run mm3:extract`). Nothing here touches the game's state or its dice.
 */
import { filmData, finale, type FilmClock, type FilmData, type Rect, type Request, type Shown } from '../finale.ts';
import { deathData, deathScene, type DeathRequest } from '../death.ts';
import { paintCell, prepare } from '../paint.ts';
import { codeHunks } from '../sound/tables.ts';
import { dataStrings } from './data-hunk.ts';
import { drawText, textWidth, type Font } from './font.ts';
import { printWindow, type PrintFont, type PrintWindow } from '../printer.ts';

export interface FilmSound {
  song(name: string): void;
  effect(n: number): void;
  note(note: number, instrument: number, length: number, velocity: number, side: number): void;
  speech(samples: Uint8Array, period: number, volume: number): void;
  /** the lost party's scene: silence, a song's instruments without the song, and the title's song named again */
  hush(): void;
  bank(name: string): void;
}
export interface FilmHost {
  exe: Uint8Array;
  /** the DATA hunk as stored */
  data: Uint8Array;
  files: ReadonlyMap<string, Uint8Array>;
  /** the program's size-reduction tables */
  tables: Uint8Array;
  /** the two disk fonts: nine and eight rows */
  large: Font; small: Font;
  score: number;
  /** play the scene of a lost party (`death.ts`) instead of the ending film */
  death?: boolean;
  sound?: FilmSound | null;
  random?: () => number;
  /** the picture on screen when the film starts, and its colours as 12-bit words */
  screen?: Uint8Array; palette?: readonly number[];
}

/** frames (1/50 s) the requests take here; the machine's own redraw times are not known */
const COST: Partial<Record<Request[0], number>> = { draw: 4, compose: 4, flip: 1, text: 2, idle: 1 };
const PAULA = 3546895;

export class FilmPlayer {
  done = false;
  /** whether this plays the lost party's scene, which takes no keys */
  get death(): boolean { return !!this.host.death; }
  /** the picture as the screen would show it, and its sixteen-level colours */
  get shown(): Uint8Array { return this.pages[1 - this.cur]!; }
  colours: number[];
  /** whether the film waits at the console, for the keys 1 to 6 */
  get console(): boolean { return !!this.clock.console; }
  readonly missing = new Set<string>();
  private readonly host: FilmHost;
  private readonly film: Generator<Request | DeathRequest, number | void, number>;
  private readonly clock: FilmClock = { ticks: 0 };
  private readonly data: FilmData;
  private readonly overlay: Uint8Array;
  private readonly pages = [new Uint8Array(64000), new Uint8Array(64000)] as const;
  private cur = 0;
  private kept: { w: number; h: number; pixels: Uint8Array } = { w: 0, h: 0, pixels: new Uint8Array(0) };
  private window: { x: number; y: number; w: number; h: number; pen: number } | null = null;
  private readonly pictures = new Map<number, Uint8Array>();
  private readonly samples = new Map<number, Uint8Array>();
  private readonly loaded: string[] = [];
  private fading: { step: number; mode: number; to: readonly number[] } | null = null;
  private black = false;
  private budget = 0;
  private frames = 0;
  private until = new Map<number, number>();
  private keys: number[] = [];
  private answer = 0;
  private pen = 0;

  constructor(host: FilmHost) {
    this.host = host;
    const full = new Uint8Array(0xf278);
    full.set(host.data);
    const overlays = codeHunks(host.exe).overlays;
    this.overlay = overlays[host.death ? 4 : 2]!;
    this.data = host.death ? null! : filmData(this.overlay, full);
    this.colours = host.palette?.slice(0, 32) ?? new Array<number>(32).fill(0);
    if (host.screen) for (const p of this.pages) p.set(host.screen);
    this.film = host.death ? deathScene(deathData(this.overlay, full)) : finale(this.data, host.score, this.clock);
  }

  /** the characters the console takes, from the program's own limits */
  get consoleKeys(): string[] {
    const lo = this.data.k(0x6be), hi = this.data.k(0x6c4);
    return Array.from({ length: hi - lo + 1 }, (_, i) => String.fromCharCode(lo + i));
  }

  /** a key as the program's reader gives it: a character code */
  key(code: number) { if (this.keys.length < 8) this.keys.push(code); }

  /** let `frames` screen frames pass */
  advance(frames: number) {
    this.budget = Math.min(this.budget + frames, 50);
    while (!this.done && this.budget > 0) {
      if (this.fading) { this.fadeStep(); this.pass(1); this.clock.ticks++; continue; }
      const next = this.film.next(this.answer);
      this.answer = 0;
      if (next.done) { this.done = true; break; }
      this.pass(this.run(next.value));
    }
  }

  private pass(n: number) {
    this.budget -= n;
    this.frames += n;
  }

  private cstring(at: number) {
    let s = '';
    for (let i = at; this.overlay[i]; i++) s += String.fromCharCode(this.overlay[i]!);
    return s;
  }
  private file(name: string): Uint8Array | null {
    const f = this.host.files.get(name.toLowerCase());
    if (!f) this.missing.add(name);
    return f ?? null;
  }
  /** a name made from a template of the DATA hunk, one character put in */
  private named(disp: number, at: number, code: number) {
    const [name] = dataStrings(this.host.exe, [0x7ffe + disp]);
    return name!.slice(0, at) + String.fromCharCode(code) + name!.slice(at + 1);
  }

  private fadeStep() {
    const f = this.fading!;
    // `R+0x6550`: sixteen steps, every part of a colour moves one level
    this.colours = this.colours.map((c, i) => {
      let out = 0;
      for (const shift of [8, 4, 0]) {
        const have = (c >> shift) & 15, want = f.mode ? ((f.to[i] ?? 0) >> shift) & 15 : 0;
        out |= (have < want ? have + 1 : !f.mode && have ? have - 1 : have) << shift;
      }
      return out;
    });
    if (++f.step >= 16) this.fading = null;
  }

  private restore(x: number, y: number, w: number, h: number) {
    const page = this.pages[this.cur]!, k = this.kept;
    for (let row = 0; row < Math.min(h, k.h); row++) {
      if (y + row < 0 || y + row >= 200) continue;
      for (let col = 0; col < Math.min(w, k.w); col++) if (x + col >= 0 && x + col < 320) page[(y + row) * 320 + x + col] = k.pixels[row * k.w + col]!;
    }
  }
  private keep(src: 'page' | 'other' | 'view', [x, y, w, h]: Rect) {
    const page = src === 'page' ? this.pages[this.cur]! : this.shown, pixels = new Uint8Array(Math.max(0, w) * Math.max(0, h));
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) pixels[row * w + col] = page[(y + row) * 320 + x + col] ?? 0;
    this.kept = { w, h, pixels };
  }
  private layers(list: Shown[]) {
    for (const [picture, x, y, flags, frame] of list) {
      const sheet = this.pictures.get(picture);
      if (!sheet) continue;
      const cell = prepare(sheet, frame, flags, this.host.tables);
      if (cell) paintCell(this.pages[this.cur]!, cell, x, y, flags);
    }
  }
  private flip() { this.cur ^= 1; }
  private copy() { this.pages[this.cur]!.set(this.shown); }

  /** the program's printer (`printer.ts`); the captions' places (9, 11) are set here, outside its comparison */
  private print(text: string, tight: boolean) {
    const page = this.pages[this.cur]!, fonts = { 1: this.host.large, 2: this.host.small };
    const face = (f: Font): PrintFont => ({ height: f.ysize, baseline: f.baseline, width: s => textWidth(f, s) });
    const draw = (win: PrintWindow, part: string) => {
      for (const [x, y, which, pen, run] of printWindow(part, win, { 1: face(fonts[1]), 2: face(fonts[2]) }, 1, tight)) drawText(page, fonts[which], x, y - fonts[which].baseline, run, pen);
    };
    const win = this.window ?? { x: 0, y: 0, w: 320, h: 200, pen: 25 };
    // a caption is one line: font, centring, colour, then tab and line, which place it
    // eslint-disable-next-line no-control-regex -- the program's own control codes
    const at = /^([\x01\x02])\x03c\x0c(\d\d)\t(\d{3})\x0b(\d{3}) ?([^]*)$/.exec(text);
    if (!at) { draw(win, text); return; }
    const [, which, pen, tab, row, words] = at, f = fonts[which!.charCodeAt(0) as 1 | 2];
    drawText(page, f, Number(tab) - (textWidth(f, words!) >> 1), Number(row), words!, Number(pen));
  }
  private words(id: string): string {
    const format = this.cstring(0x140);
    if (id[0] === 'p') return this.loaded[Number(id.slice(1))] ?? '';
    const caption = id[0] === 'o' ? this.cstring(parseInt(id.slice(1), 16)) : dataStrings(this.host.exe, [0x7ffe - 0x3732 + 4 * Number(id.slice(1))])[0]!;
    return format.replace('%s', () => caption);
  }

  /** carry out one request; returns the frames it takes */
  private run(r: Request | DeathRequest): number {
    const sound = this.host.sound;
    let cost = (COST as Record<string, number>)[r[0]] ?? 0;
    switch (r[0]) {
      case 'screen': {
        const raw = this.file(this.cstring(r[1]));
        if (!raw) break;
        const page = this.pages[this.cur]!;
        for (let i = 0; i < 64000; i++) {
          let v = 0;
          for (let p = 0; p < 5; p++) if ((raw[p * 8000 + (i >> 3)] ?? 0) & (0x80 >> (i & 7))) v |= 1 << p;
          page[i] = v;
        }
        break;
      }
      case 'load': { const f = this.file(this.cstring(r[1])); if (f) this.pictures.set(r[1], f); break; }
      case 'draw': this.layers(r[1]); this.flip(); this.copy(); break;
      case 'compose': this.restore(r[1], r[2], r[3], r[4]); this.layers(r[5]); this.flip(); break;
      case 'flip': this.flip(); break;
      case 'copy': this.copy(); break;
      case 'save': this.keep(r[1], [r[2], r[3], r[4], r[5]]); break;
      case 'restore': this.restore(r[1], r[2], r[3], r[4]); break;
      case 'fill': for (let y = Math.max(0, r[2]); y <= Math.min(199, r[4]); y++) this.pages[this.cur]!.fill(this.pen, y * 320 + r[1], y * 320 + r[3] + 1); break;
      case 'pen': this.pen = r[1]; break;
      case 'text': this.print(this.words(r[1]), !!r[2]); this.flip(); this.copy(); break;
      case 'window': this.window = { x: r[1], y: r[2], w: r[3], h: r[4], pen: r[5] }; break;
      case 'close': this.window = null; break;
      case 'fade': {
        const mode = r[1];
        // the program keeps whether the screen is dark: a second fade the same way does nothing
        if (mode ? this.black : !this.black) {
          this.black = !mode;
          if (mode) this.colours = new Array<number>(32).fill(0);
          this.fading = { step: 0, mode, to: this.clock.palette ?? this.colours };
        }
        break;
      }
      case 'song': sound?.song(this.cstring(r[1])); break;
      case 'sound': sound?.effect(r[1]); break;
      case 'note': sound?.note(r[1], r[2], r[3], r[4], r[5]); break;
      case 'loadSample': {
        const name = typeof r[1] === 'string' ? this.cstring(parseInt(r[1].slice(1), 16)) : this.named(-0x35c2, 1, r[1]);
        const f = this.file(name);
        if (f) this.samples.set(0x20000 + (r[2] < 0 ? 0xff : r[2]), f);
        break;
      }
      case 'sample': {
        const [, handle, length, volume, period] = r;
        const s = this.samples.get(handle);
        if (s) {
          sound?.speech(s.subarray(0, length), period, volume);
          this.until.set(handle, this.frames + Math.ceil(Math.min(length, s.length) * period / PAULA * 50));
        }
        break;
      }
      case 'playing': this.answer = Number(this.frames < (this.until.get(r[1]) ?? 0)); break;
      case 'rand': this.answer = r[1] + Math.floor((this.host.random ?? Math.random)() * (r[2] - r[1] + 1)); break;
      case 'key': this.answer = this.keys.shift() ?? 0; if (!this.answer) cost = 1; break;
      case 'delay': cost = r[1]; break;
      case 'flush': this.keys = []; break;
      case 'loadText': {
        const f = this.file(this.named(-0x35be, 4, r[1]));
        let s = '';
        for (const c of f ?? []) { if (!c) break; s += String.fromCharCode(c); }
        this.loaded.push(s);
        break;
      }
      case 'hush': sound?.hush(); break;
      case 'bank': sound?.bank(this.cstring(r[1])); break;
      case 'disk': case 'free': case 'idle': case 'stop': case 'settle': case 'noAreas': case 'theme': break;
    }
    // the frame interrupt counts whatever the program is doing
    this.clock.ticks += cost;
    return cost;
  }
}
