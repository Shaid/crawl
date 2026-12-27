/**
 * The title on the remake's screen: `title.ts` (equal to the program as a list of requests) carried out on a 320x200
 * picture of colour indices, with the shell's saved games in place of the program's files. Picture, texts, buttons,
 * click areas, numbers and palette are read from the user's files.
 *
 * Ours, not compared: the windows' frames, the placing of lines inside a window (the program's row and tab codes), the
 * list a game is chosen from, the fade's pace, and that leaving the program only starts the title again.
 */
import { paintCell, prepare } from '../paint.ts';
import { printWindow, type PrintFont, type PrintWindow } from '../printer.ts';
import { constantAt, TABLES } from '../finale.ts';
import { codeHunks } from '../sound/tables.ts';
import { titleScreen, type TitleEnd, type TitleRequest } from '../title.ts';
import { dataHunkOf, dataStrings } from './data-hunk.ts';
import { drawText, textWidth, type Font } from './font.ts';
import type { Rect } from '../frame.ts';

/** the program's key code that leaves it; here Ctrl+Q */
const CANCEL = 0xffff;

export interface TitleHost {
  exe: Uint8Array;
  /** `control.raw` and `start.icn` */
  files: ReadonlyMap<string, Uint8Array>;
  tables: Uint8Array;
  large: Font; small: Font;
  /** the games that can be asked for */
  saves(): string[];
  /** a new game was named */
  create(name: string): void;
  load(name: string): void;
  song(name: string): void;
}

/** the title's words and numbers out of the user's executable */
export function titleData(exe: Uint8Array) {
  const overlay = codeHunks(exe).overlays[3]!;
  const data = dataHunkOf(exe), at = (disp: number) => 0x7ffe + disp;
  const word = (o: number) => ((data[o] ?? 0) << 8) | (data[o + 1] ?? 0);
  const cstr = (o: number) => { let s = ''; for (let i = o; overlay[i]; i++) s += String.fromCharCode(overlay[i]!); return s; };
  // the menu's two buttons: a draw list (handle word, address, then x, y, flags, frame until 0xFFFF)
  const buttons: { x: number; y: number; frame: number }[] = [];
  for (let o = at(-0x3adc) + 6; word(o) !== 0xffff && buttons.length < 8; o += 8) buttons.push({ x: word(o), y: word(o + 2), frame: word(o + 6) });
  const areas: Rect[] = [];
  for (let i = 0; i < 8 && word(at(-0x3ac0) + 2 * i) !== 0xffff; i++)
    areas.push([word(at(-0x3ac0) + 2 * i), data[at(-0x3aba) + i]!, data[at(-0x3ab8) + i]!, data[at(-0x3ab6) + i]!]);
  const palette = Array.from({ length: 32 }, (_, i) => word(at(TABLES.title) + 2 * i));
  const notice = dataStrings(exe, [at(-0x46ae)])[0]!;
  return { k: (place: number) => constantAt(overlay, place), cstr, buttons, areas, palette, notice };
}

interface Win { rect: PrintWindow; text: string }

export class TitleScreen {
  /** how the title ended; null while it runs */
  end: TitleEnd | null = null;
  /** what is typed of a new game's name */
  typed = '';
  private readonly host: TitleHost;
  private readonly data: ReturnType<typeof titleData>;
  private film!: Generator<TitleRequest, TitleEnd, number>;
  private waiting: 'key' | 'name' | 'pick' | null = null;
  private windows: Win[] = [];
  private picture = false;
  private menu = false;
  private pressed = -1;
  private name = '';
  private maxName = 0;
  private faded = 0;
  private dirty = true;

  constructor(host: TitleHost) {
    this.host = host;
    this.data = titleData(host.exe);
    this.start();
  }

  private start() {
    this.film = titleScreen(this.data.k);
    this.end = null;
    this.windows = [];
    this.menu = this.picture = false;
    this.step(0);
  }

  /** whether a picture must be drawn again, and the colours to draw it with (fading in) */
  takeDirty(): boolean { const d = this.dirty || this.faded < 16; this.dirty = false; return d; }
  get colours(): [number, number, number][] {
    const step = Math.floor(this.faded);
    return this.data.palette.map(c => [Math.min(step, (c >> 8) & 15) * 17, Math.min(step, (c >> 4) & 15) * 17, Math.min(step, c & 15) * 17]);
  }
  /** let `frames` screen frames pass: the fade */
  advance(frames: number) { if (this.faded < 16) this.faded = Math.min(16, this.faded + frames / 3); }

  get stage(): 'picture' | 'notice' | 'menu' | 'name' | 'pick' | 'message' {
    if (this.waiting === 'name') return 'name';
    if (this.waiting === 'pick') return 'pick';
    if (!this.windows.length) return 'picture';
    if (this.menu && this.windows.length === 1) return 'menu';
    return this.menu ? 'message' : 'notice';
  }

  /** a key as the program's reader gives it */
  key(code: number) {
    if (this.waiting !== 'key') return;
    this.step(code);
  }

  /** a key of the keyboard; returns whether it was used */
  press(code: string, key: string | undefined): boolean {
    this.dirty = true;
    if (this.waiting === 'name') {
      if (code === 'Enter' || code === 'NumpadEnter') { if (this.typed.trim()) { this.name = this.typed.trim(); this.step(1); } }
      else if (code === 'Escape') this.step(0);
      else if (code === 'Backspace') this.typed = this.typed.slice(0, -1);
      else if (key?.length === 1 && key >= ' ' && key <= '~' && this.typed.length < this.maxName && textWidth(this.host.large, this.typed + key) < 160) this.typed += key;
      return true;
    }
    if (this.waiting === 'pick') {
      const n = Number(key) - 1;
      if (code === 'Escape') this.step(CANCEL);
      else if (n >= 0 && n < this.shownSaves().length) this.step(n);
      return true;
    }
    if (code === 'Enter' || code === 'NumpadEnter') this.key(13);
    else if (code === 'Escape') this.key(27);
    else if (code === 'Space') this.key(32);
    else if (key?.length === 1) this.key(key.toUpperCase().charCodeAt(0));
    return true;
  }

  /** a click on the picture: the menu's two buttons answer with their number */
  click(x: number, y: number) {
    this.dirty = true;
    const inside = ([l, t, w, h]: Rect) => x >= l && x < l + w && y >= t && y < t + h;
    if (this.waiting === 'pick') {
      const n = this.pickRects().findIndex(inside);
      if (n >= 0) this.step(n);
      return;
    }
    if (this.waiting === 'name') return;
    if (this.stage !== 'menu') { this.key(13); return; }
    const n = this.data.areas.findIndex(inside);
    if (n >= 0) { this.pressed = n; this.key(n); }
  }

  private shownSaves(): string[] { return this.host.saves().slice(0, 9); }
  private pickRects(): Rect[] {
    const w = this.windows[this.windows.length - 1]?.rect ?? { x: 0, y: 0, w: 320, h: 200, pen: 0 };
    return this.shownSaves().map((_, i): Rect => [w.x + 8, w.y + 8 + i * 9, w.w - 16, 9]);
  }

  /** carry out requests until one waits for the player */
  private step(answer: number) {
    let back = answer;
    this.waiting = null;
    this.dirty = true;
    for (let guard = 0; guard < 1000; guard++) {
      const next = this.film.next(back);
      back = 0;
      if (next.done) {
        this.end = next.value;
        // the program leaves; the remake has nowhere to leave to
        if (this.end === 'quit') this.start();
        return;
      }
      const r = next.value;
      switch (r[0]) {
        case 'screen': this.picture = true; break;
        case 'fade': this.faded = 0; break;
        case 'song': this.host.song('theme'); break;
        case 'key': this.waiting = 'key'; return;
        case 'window': {
          const [, x, y, w, h, , , , pen, text] = r;
          const words = text === 'notice' ? this.data.notice : this.data.cstr(text).replace('%s', '');
          this.windows.push({ rect: { x, y, w, h, pen }, text: words });
          break;
        }
        case 'print': {
          this.menu = true;
          const top = this.windows[this.windows.length - 1];
          if (top) top.text = this.data.cstr(0x656);
          break;
        }
        case 'close': this.windows.splice(Math.max(0, this.windows.length - Math.max(1, r[1]))); break;
        case 'saves': back = this.host.saves().length; break;
        case 'askName': this.typed = ''; this.maxName = r[1]; this.waiting = 'name'; return;
        case 'pick': this.waiting = 'pick'; return;
        case 'create': this.host.create(this.name); break;
        case 'loadGame': { const name = this.shownSaves()[r[1]]; if (name !== undefined) this.host.load(name); break; }
        default: break;                         // the program's own housekeeping
      }
    }
    throw new Error('MM3 title: the screen never waits');
  }

  /** the whole picture: the title, then the windows that are open */
  paint(screen: Uint8Array) {
    screen.fill(0);
    const raw = this.host.files.get('control.raw');
    if (raw && this.picture) for (let i = 0; i < 64000; i++) {
      let v = 0;
      for (let p = 0; p < 5; p++) if ((raw[p * 8000 + (i >> 3)] ?? 0) & (0x80 >> (i & 7))) v |= 1 << p;
      screen[i] = v;
    }
    const colour = (r: number, g: number, b: number) => this.data.palette
      .map((c, i) => [(((c >> 8) & 15) - r) ** 2 + (((c >> 4) & 15) - g) ** 2 + ((c & 15) - b) ** 2, i])
      .sort((a, b2) => a[0]! - b2[0]!)[0]![1]!;
    const light = colour(15, 15, 15), dark = colour(0, 0, 2), edge = colour(9, 9, 11);
    const box = (x: number, y: number, w: number, h: number, ink: number) => { for (let row = y; row < y + h && row < 200; row++) screen.fill(ink, row * 320 + x, row * 320 + Math.min(320, x + w)); };
    const top = this.windows[this.windows.length - 1];
    if (!top) return;
    const { x, y, w, h } = top.rect;
    box(x, y, w, h, edge);
    box(x + 2, y + 2, w - 4, h - 4, dark);
    if (this.waiting === 'pick') {
      this.shownSaves().forEach((name, i) => drawText(screen, this.host.large, x + 10, y + 8 + i * 9, `${i + 1}  ${name.slice(0, 20)}`, light));
      return;
    }
    this.print(screen, top);
    if (this.waiting === 'name') drawText(screen, this.host.large, x + 10, y + 24, `> ${this.typed}-`, light);
    if (this.menu && this.windows.length === 1) {
      const sheet = this.host.files.get('start.icn');
      if (sheet) for (const [i, b] of this.data.buttons.entries()) {
        const cell = prepare(sheet, b.frame + (i === this.pressed ? 1 : 0), 0, this.host.tables);
        if (cell) paintCell(screen, cell, x + 8 + b.x, y + 8 + b.y, 0);
      }
    }
  }

  /** `printer.ts` with the two codes it does not take placed here: row (11) and the draw list (5) */
  private print(screen: Uint8Array, win: Win) {
    const fonts = { 1: this.host.large, 2: this.host.small };
    const face = (f: Font): PrintFont => ({ height: f.ysize, baseline: f.baseline, width: s => textWidth(f, s) });
    // eslint-disable-next-line no-control-regex -- the program's own control codes
    const text = win.text.replace(/\x05%8x/g, '').replace(/\t\d{3}/g, '').replace(/\r/g, '');
    // eslint-disable-next-line no-control-regex -- the program's own control codes
    const parts = text.split(/\x0b(\d{3})/);
    let font: 1 | 2 = 1, set = '';
    for (let i = 0; i < parts.length; i += 2) {
      const row = i ? Number(parts[i - 1]) : 0, part = set + parts[i]!;
      const at: PrintWindow = { ...win.rect, y: win.rect.y + row, h: win.rect.h - row };
      for (const [px, py, which, pen, run] of printWindow(part, at, { 1: face(fonts[1]), 2: face(fonts[2]) }, font, false)) drawText(screen, fonts[which], px, py - fonts[which].baseline, run, pen);
      /* eslint-disable no-control-regex -- the program's own control codes */
      const last = part.match(/[\x01\x02]/g)?.pop();
      if (last) font = last.charCodeAt(0) as 1 | 2;
      set = part.match(/\x03[clr]/g)?.pop() ?? '';
      /* eslint-enable no-control-regex */
    }
  }
}
