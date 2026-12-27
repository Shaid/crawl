/**
 * Draws the closing program's requests (`../finale.ts`) on eight pages of 320 x 200 palette numbers, and plays its
 * sounds through the shell's mixer. The requests are the program's (harness); so are its palette fades, the palette
 * that moves a step at a time, the cross fade (`../finale-fade.ts`, harness) and the animations' frames
 * (`../finale-anim.ts`, harness). The rest of what each request looks and sounds like is the remake's reading and is not
 * compared: the page pairs, the scaling, the sample volume, the straight line of the score's fade, and a tick of 1/60 s.
 *
 * With sounds made (`npm run lol:sound`) it runs as the program does with digital sound on: the lines are spoken, in
 * the time the script gives them, and most subtitles are not printed. Without them it runs with digital sound off.
 *
 * Escape leaves (the remake's own: the program has no way out before its last wait); any other key skips the
 * scrolling text, as in the program, and at the last picture starts the whole thing again, as in the program.
 */
import { drawShape, type BlitShape, type Window } from '../blit';
import { finale, type FinaleData, type Req } from '../finale';
import { decodeKyraBitmap } from '../kyra-bitmap';
import { drawText, packedString, parseFont, textWidth, type Font } from '../text';
import { decodeWsa, type Wsa } from '../wsa';
import { decodeShp } from './shp';
import { PageWsa } from '../finale-anim';
import { blendPage, fade, fadeRate, fadeStep } from '../finale-fade';
import type { FinaleSoundIndex, LolMixer } from './sound';

export interface FinaleJson {
  data: FinaleData; windows: number[][]; colours: { intro: number[]; credits: number[] };
  files: Record<string, string>; font: string;
}

/** the made clips and what plays them */
export interface FinaleSound { index: FinaleSoundIndex; mixer: Pick<LolMixer, 'tune' | 'fadeTune' | 'voice' | 'cue' | 'stopAll' | 'preload'> }

/** a tick of the program's clock. Hypothesis: 1/60 s (the spoken lines then fit the script's waits between them) */
const W = 320, H = 200, PAGE = W * H, TICK = 1000 / 60;
const s16 = (n: number) => (n << 16) >> 16;
/** the table the program hands its drawer for the figures (DS:306c): every colour itself, 255 nothing */
const FIGURE = Uint8Array.from({ length: 256 }, (_, i) => (i === 255 ? 0 : i));
const SPACING = { letter: 0, line: 0 };
const ALL: Window = { x: 0, y: 0, w: W / 8, h: H };
const bytes = (d: string) => Uint8Array.from(atob(d), c => c.charCodeAt(0));

export class FinalePlayer {
  done = false;
  private readonly json: FinaleJson;
  private readonly files = new Map<string, Uint8Array>();
  private readonly run: Generator<Req, void, number>;
  private readonly env;
  private readonly pages = Array.from({ length: 4 }, () => new Uint8Array(PAGE));
  /** the colours shown, and the ones the program calls the screen's and the work palette; 6 bits a gun */
  private readonly shown = new Uint8Array(768);
  private readonly palettes = { screen: new Uint8Array(768), work: new Uint8Array(768), black: new Uint8Array(768), zero: new Uint8Array(768) };
  private monsters = new Uint8Array(0);
  private readonly fonts: { intro: Font; credits: Font };
  private font: 'intro' | 'credits' = 'intro';
  private logic = 0;
  private readonly anims: (Wsa & { onPage: PageWsa | null })[] = [];
  private shapeFiles = new Map<string, BlitShape[]>();
  private saved: Uint8Array | null = null;
  /** ticks still to pass before the next request */
  private wait = 0;
  private spare = 0;
  private fading: Generator<number, void, void> | null = null;
  private table: Uint8Array | null = null;
  /** the sample file in each of the program's slots, and the piece now playing */
  private readonly slots = new Map<number, string>();
  private score = -1;
  private readonly sound: FinaleSound | undefined;
  private answer = 0;
  private asking = false;
  private pressed: number | null = null;

  constructor(json: FinaleJson, setup: { champion: number; difficulty: number }, sound?: FinaleSound) {
    this.json = json;
    this.sound = sound;
    if (sound) {
      const i = sound.index;
      sound.mixer.preload([...Object.values(i.samples), ...Object.values(i.score).map(x => x.clip), ...Object.values(i.effects)]);
    }
    for (const [n, d] of Object.entries(json.files)) this.files.set(n, bytes(d));
    this.fonts = { intro: parseFont(this.file(json.data.files.font)), credits: parseFont(bytes(json.font)) };
    const texts = () => this.file(json.data.files.texts);
    this.env = {
      champion: setup.champion, difficulty: setup.difficulty, digital: !!sound && Object.keys(sound.index.samples).length > 0, now: 0, data: json.data,
      exists: (n: string) => this.files.has(n.toUpperCase()),
      script: (n: string) => this.file(n), text: (n: string) => this.file(n),
      string: (n: number) => packedString(texts(), n) ?? new Uint8Array(0),
      fontHeight: () => this.fonts[this.font].height,
    };
    this.run = finale(this.env);
  }

  private file(name: string): Uint8Array {
    const f = this.files.get(name.toUpperCase());
    if (!f) throw new Error(`${name} is not among the closing program's files (run \`npm run lol:extract\`)`);
    return f;
  }

  private shapes(name: string): BlitShape[] {
    let s = this.shapeFiles.get(name);
    if (!s) this.shapeFiles.set(name, s = decodeShp(this.file(name)));
    return s;
  }

  /** a key: 27 leaves at once */
  key(code: number): void {
    if (code === 0x1b) this.leave();
    else this.pressed = code;
  }

  private leave(): void {
    this.done = true;
    this.sound?.mixer.stopAll();
  }

  /** runs the program for this much time */
  step(dtMs: number): void {
    this.spare = Math.min(this.spare + dtMs, 250);
    while (!this.done && this.spare >= TICK) {
      this.spare -= TICK;
      this.tick();
    }
  }

  private tick(): void {
    if (this.wait) {
      // a fade's waits are the program's clock running while it stands in the routine
      if (this.fading) this.env.now++;
      if (--this.wait) return;
    }
    if (this.fading) {
      for (let r = this.fading.next(); !r.done; r = this.fading.next()) if ((this.wait = r.value) > 0) return;
      this.fading = null;
    }
    // requests take no time of their own: run on until one waits
    for (let n = 0; n < 100_000 && !this.wait && !this.fading && !this.done; n++) {
      if (this.asking) {
        if (this.pressed === null) return;
        this.answer = this.pressed; this.pressed = null; this.asking = false;
      }
      const r = this.run.next(this.answer);
      if (r.done) { this.leave(); return; }
      this.answer = 0;
      this.apply(r.value);
    }
    // a fade starts in the tick that asks for it
    if (this.fading && !this.wait) this.tick();
  }

  private page(n: number): Uint8Array { return this.pages[n >> 1]!; }

  private copy(sx: number, sy: number, dx: number, dy: number, w: number, h: number, src: Uint8Array, dst: Uint8Array): void {
    const from = src === dst ? src.slice() : src;
    for (let y = 0; y < h; y++) {
      if (sy + y < 0 || sy + y >= H || dy + y < 0 || dy + y >= H) continue;
      for (let x = 0; x < w; x++) if (sx + x >= 0 && sx + x < W && dx + x >= 0 && dx + x < W) dst[(dy + y) * W + dx + x] = from[(sy + y) * W + sx + x]!;
    }
  }

  private show(colours: Uint8Array): void { this.shown.set(colours); }

  private apply(r: Req): void {
    const [op, ...a] = r;
    const n = (i: number) => a[i] as number, name = (i: number) => a[i] as string;
    const pal = (i: number) => this.palettes[name(i) as keyof FinalePlayer['palettes']];
    switch (op) {
      case 'tick': this.wait = 1; break;
      case 'delay': this.wait = n(0); break;
      case 'fade': this.fading = fade(this.shown, pal(0).slice(), n(1)); break;
      case 'palette': this.show(pal(0)); break;
      case 'loadPalette': this.palettes.screen.set(this.file(name(0)).subarray(0, 768)); break;
      case 'blackScreenPalette': this.palettes.screen.fill(0); break;
      case 'lastColourBlack': this.palettes.screen.fill(0, 0x2fc, 0x2ff); break;
      case 'copyPalette': this.palettes.screen.set(this.monsters.subarray(3 * n(0), 3 * (n(0) + n(2))), 3 * n(1)); break;
      case 'load': if (name(0) === this.json.data.files.palette) this.monsters = this.file(name(0)).slice(); break;
      case 'bumpRate': {
        const rate = fadeRate(this.shown, pal(0), n(1));
        this.answer = rate.step | (rate.time << 16);
        break;
      }
      case 'bump': this.answer = fadeStep(this.shown, this.palettes.screen, n(0)) ? 1 : 0; break;
      case 'readTable': {
        const t = this.files.get(name(0).toUpperCase());
        this.table = t && t.length >= 0x10000 ? t : null;
        break;
      }
      // the picture waiting on page 4 is mixed into page 2, which the next request shows
      case 'blend': if (this.table) blendPage(this.page(4), this.page(2), this.table); break;
      case 'loadScore': this.score = -1; this.sound?.mixer.tune(null); this.sound?.mixer.cue(null); break;
      case 'playScore': {
        const piece = this.sound?.index.score[n(0)];
        this.score = n(0);
        this.sound?.mixer.tune(piece?.clip ?? null, piece?.loop ?? null);
        break;
      }
      case 'stopScore': this.score = -1; this.sound?.mixer.tune(null); break;
      // how long the driver takes; without that number the piece ends at once
      case 'fadeScore': this.sound?.mixer.fadeTune(this.sound.index.score[this.score]?.fade ?? 0); break;
      case 'effect': case 'playSound': this.sound?.mixer.cue(this.sound.index.effects[n(0)] ?? null); break;
      case 'stopEffect': this.sound?.mixer.cue(null); break;
      case 'loadSample': this.slots.set(n(0), name(1).toUpperCase()); break;
      case 'freeSample': this.slots.delete(n(0)); break;
      case 'playSample': this.sound?.mixer.voice(this.sound.index.samples[this.slots.get(n(0)) ?? ''] ?? null, Math.min(1, n(2) / 255)); break;
      case 'stopSample': case 'stopSpeech': this.sound?.mixer.voice(null); break;
      case 'clearPage': this.page(n(0)).fill(0); break;
      case 'copyPage': this.copy(n(0) * 8, n(1), n(2) * 8, n(3), n(4) * 8, n(5), this.page(n(6)), this.page(n(7))); break;
      case 'copyRect': this.copy(s16(n(0)), s16(n(1)), s16(n(2)), s16(n(3)), n(4), n(5), this.page(n(6)), this.page(n(7))); break;
      case 'show': {
        const win = this.json.windows[2]!;
        const narrow = a[3] === 'window';
        this.copy(narrow ? win[0]! * 8 : 0, n(0), narrow ? win[0]! * 8 : 0, n(0), narrow ? win[2]! * 8 : W, n(1), this.page(n(2)), this.page(0));
        break;
      }
      case 'blit': this.copy(n(1), n(2), n(1), n(2), n(3), n(4), this.page(n(0)), this.page(0)); break;
      case 'scale': {
        const [sx, sy, dx, dy, sw, sh, dw, dh] = [0, 1, 2, 3, 4, 5, 6, 7].map(i => s16(n(i))) as [number, number, number, number, number, number, number, number];
        const from = this.page(n(8)), to = this.page(n(9));
        for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
          const tx = dx + x, ty = dy + y;
          if (tx >= 0 && tx < W && ty >= 0 && ty < H) to[ty * W + tx] = from[(sy + Math.trunc(y * sh / dh)) * W + sx + Math.trunc(x * sw / dw)]!;
        }
        break;
      }
      case 'picture': {
        const f = this.file(name(0));
        this.page(n(2)).set(decodeKyraBitmap(f).subarray(0, PAGE));
        if ((f[8]! | f[9]!) && (a[3] === 'screen' || a[3] === 'work')) pal(3).set(f.subarray(10, 10 + 768));
        break;
      }
      case 'openAnim': {
        const w = decodeWsa(this.file(name(0)));
        // how 2: without a picture of its own, the differences go straight onto the page (the only way this program opens them)
        this.anims.push({ ...w, onPage: n(2) === 2 ? new PageWsa(this.file(name(0))) : null });
        if (n(1) && w.palette) this.palettes.screen.set(w.palette);
        this.answer = this.anims.length;
        break;
      }
      case 'animW': this.answer = this.anims[n(0) - 1]?.width ?? 0; break;
      case 'animH': this.answer = this.anims[n(0) - 1]?.height ?? 0; break;
      case 'animX': this.answer = this.anims[n(0) - 1]?.x ?? 0; break;
      case 'animY': this.answer = this.anims[n(0) - 1]?.y ?? 0; break;
      case 'animFrame': {
        const w = this.anims[n(0) - 1];
        if (w?.onPage) { w.onPage.frame(this.page(n(4)), n(1), s16(n(2)), s16(n(3))); break; }
        const frame = w?.frames[n(1) % Math.max(1, w.frames.length)];
        if (!w || !frame) break;
        const to = this.page(n(4)), x0 = s16(n(2)) + w.x, y0 = s16(n(3)) + w.y;
        for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) {
          const c = frame[y * w.width + x]!, tx = x0 + x, ty = y0 + y;
          if (c && tx >= 0 && tx < W && ty >= 0 && ty < H) to[ty * W + tx] = c;
        }
        break;
      }
      case 'setFont': this.font = name(0) as 'intro' | 'credits'; break;
      case 'textWidth': this.answer = textWidth(this.fonts[this.font], a[0] as number[], SPACING); break;
      case 'print': {
        const to = this.page(this.logic);
        drawText(to, this.fonts[this.font], a[0] as number[], s16(n(1)), s16(n(2)), n(3), n(4), SPACING, this.json.colours[this.font]);
        break;
      }
      case 'logicPage': this.logic = n(0); break;
      case 'saveTop': this.saved = this.page(0).slice(0, 40 * W); break;
      case 'restoreTop': if (this.saved) this.page(0).set(this.saved); break;
      case 'window': {
        const [x, y, w, h] = this.json.windows[n(0)] as [number, number, number, number];
        this.answer = x | y << 8 | w << 16 | h << 24;
        break;
      }
      case 'shapes': this.shapes(name(0)); break;
      // flag 0x10: placed from the window's corner (ours, from where the pieces then lie)
      case 'drawDoor': this.draw(n(0), this.shapes(this.json.data.files.door)[0], s16(n(1)), s16(n(2)), n(3), n(4)); break;
      case 'drawFigure': {
        const figure = n(2) < 8 ? n(2) : n(2) + 4;
        this.draw(n(0), this.shapes(name(1))[figure], s16(n(3)), s16(n(4)), 0, n(5), n(6), n(7), FIGURE);
        break;
      }
      case 'key': this.pressed = null; this.asking = true; break;
      case 'checkKey': this.answer = this.pressed === null ? 0 : 1; this.pressed = null; break;
      case 'clearKeys': this.pressed = null; break;
    }
  }

  private draw(page: number, shape: BlitShape | undefined, x: number, y: number, window: number, flags: number, sw = 0x100, sh = 0x100, table: Uint8Array | null = null): void {
    if (!shape) return;
    const [wx, wy, ww, wh] = this.json.windows[window] as [number, number, number, number];
    const win: Window = window ? { x: wx, y: wy, w: ww, h: wh } : ALL;
    if (flags & 0x10) { x += win.x * 8; y += win.y; }
    drawShape(this.page(page), shape, x, y, win, (flags & 1) !== 0, table, flags & 4 ? sw : 0x100, flags & 4 ? sh : 0x100);
  }

  /** the screen as 320 x 200 true colour */
  paint(rgba: Uint8ClampedArray): void {
    const screen = this.pages[0]!;
    for (let i = 0; i < PAGE; i++) {
      const c = 3 * screen[i]!;
      for (let k = 0; k < 3; k++) { const v = this.shown[c + k]! & 63; rgba[4 * i + k] = (v << 2) | (v >> 4); }
      rgba[4 * i + 3] = 255;
    }
  }
}
