/**
 * Picture scripts of Elvira, Elvira II and Waxworks (Amiga): the small programs in a zone's
 * first file that put a room's picture together from the pieces in its second file.
 *
 * Written from the games' own programs (`runit`) and data files only. Commands are named by
 * what their handler in the program does. Addresses and evidence: docs/horrorsoft-scripts.md.
 */
import { decodeImage, unpackIndices, type RGB } from './horrorsoft-vga.ts';
import type { Figure, HorrorsoftGame, SlotItem } from './horrorsoft-world.ts';

/** The scene window on the 320 x 200 screen. */
export const SCENE = { x: 48, y: 3, w: 224, h: 127 };
const SCREEN = { w: 320, h: 200 };

export interface PictureScript {
  /** Script number; its hundreds are the zone. */
  number: number;
  /** Colour that fills the window before the script runs (pictures only). */
  fill: number;
  /** Where the script starts in the file. */
  offset: number;
}

export interface PictureFile {
  game: HorrorsoftGame;
  bytes: Uint8Array;
  pictures: PictureScript[];
  /** Scripts of animated figures. */
  animations: PictureScript[];
}

export interface PictureCommand {
  offset: number;
  /** As stored; Elvira's numbers above 11 are one higher than the later games'. */
  command: number;
  /** Operand words, signed. */
  args: number[];
}

const u16 = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | u16(b, at + 2)) >>> 0;
const s16 = (v: number): number => (v << 16) >> 16;

/** Operand words a command, by the later games' numbers. */
const SIZES = [
  0, 3, 1, 5, 3, 2, 1, 1, 2, 2, 4, 1, 1, 1, 1, 1, 1, 1, 1, 0, 2, 1, 1, 1, 4, 0, 5, 0, 4, 0, 1, 1, 0, 0, 0, 2, 2, 2, 1, 2,
  2, 2, 2, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 2, 3, 3, 0, 0, 0, 0, 1, 1, 0, 0,
];
/** Elvira's own from 35 on; below that it has the later games' commands, moved up by one behind 11. */
const SIZES_ELVIRA = [0, 0, 1, 2, 1, 2, 2, 0, 0, 1, 1, 1, 2, 2, 0, 9, 1, 2, 2, 2, 0, 2];

/** Number of commands in each program's table. */
const COMMANDS = { elvira: 57, elvira2: 60, waxworks: 64 };

function size(game: HorrorsoftGame, command: number): number {
  if (command < 0 || command >= COMMANDS[game]) throw new Error(`picture script: unknown command ${command}`);
  if (game !== 'elvira') return SIZES[command];
  if (command === 12) return 0;
  if (command >= 35) return SIZES_ELVIRA[command - 35];
  return SIZES[command > 12 ? command - 1 : command];
}

/** What Elvira's numbers above 34 are in the later games; the rest do nothing to a picture. */
const FROM_ELVIRA = new Map([
  [35, 34], [38, 35], [40, 36], [41, 37], [51, 38], [52, 39], [53, 40], [54, 41], [56, 42],
]);

/** The later games' number for a stored command; 0 = nothing that shows. */
function common(game: HorrorsoftGame, command: number): number {
  if (game !== 'elvira' || command < 12) return command;
  if (command === 12) return 0;
  if (command < 35) return command - 1;
  return FROM_ELVIRA.get(command) ?? 0;
}

/**
 * Zone whose second file a zone uses: its own, or for the Waxworks zones that come without one
 * a shared set, which the program picks by number.
 */
export function secondFileZone(game: HorrorsoftGame, zone: number, hasOwn: boolean): number {
  if (hasOwn || game !== 'waxworks') return zone;
  return zone < 85 ? 18 : 94;
}

/** Tables of an unpacked first file. */
export function readPictureFile(game: HorrorsoftGame, first: Uint8Array): PictureFile {
  // Header entries of 20 bytes; the program uses the second.
  const header = u32(first, 8) + 20;
  if (header + 16 > first.length) throw new Error('picture file: no script header');
  const table = (count: number, at: number): PictureScript[] =>
    Array.from({ length: count }, (_, i) => {
      const row = at + 8 * i;
      if (row + 8 > first.length) throw new Error('picture file: table past the end');
      return { number: u16(first, row), fill: u16(first, row + 2), offset: u32(first, row + 4) };
    });
  return {
    game,
    bytes: first,
    pictures: table(u32(first, header), u32(first, header + 8)),
    animations: table(u32(first, header + 4), u32(first, header + 12)),
  };
}

/** The commands from `offset` up to the first end mark. Jumps are not followed. */
export function readPictureScript(f: PictureFile, offset: number): PictureCommand[] {
  const list: PictureCommand[] = [];
  for (let at = offset; ; ) {
    const command = commandAt(f, at);
    if (!command) return list;
    list.push(command);
    at += 2 + 2 * command.args.length;
  }
}

function commandAt({ game, bytes }: PictureFile, at: number): PictureCommand | null {
  if (at + 2 > bytes.length) throw new Error('picture script: past the end of the file');
  const command = u16(bytes, at);
  if (command === 0) return null;
  const count = size(game, command);
  if (at + 2 + 2 * count > bytes.length) throw new Error('picture script: past the end of the file');
  return { offset: at, command, args: Array.from({ length: count }, (_, i) => s16(u16(bytes, at + 2 + 2 * i))) };
}

export interface PictureEnv {
  zone(n: number): { first: PictureFile; second: Uint8Array } | undefined;
  vars?: Map<number, number>;
  bits?: Set<number>;
  /** Items the scripts ask about, and the room the party is in; as in a View. */
  slots?: Map<number, SlotItem>;
  room?: number;
  /** Figures started by the game script, as in a View. */
  figures?: Figure[];
  /** Also draw every figure as it first appears. */
  drawFigures?: boolean;
}

export interface Composed {
  w: number;
  h: number;
  indices: Uint8Array;
  /** 32 colours; `indices` use the upper 16 only when a script says so. */
  palette: RGB[];
  /** False when no script set colours: the game then keeps those it had, and we show the zone's first. */
  ownPalette: boolean;
  draws: number;
  /** What was met and not done, in words. */
  unmodelled: string[];
  /** Figures started, whether drawn or not. */
  figures: Figure[];
  /** What the scripts asked and the answer; runs with equal `reads` give the same picture. */
  reads: Map<string, number>;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Windows the programs start with: x and width in words of 16 pixels. */
const WINDOWS: Rect[] = [
  { x: 3, y: 0, w: 14, h: 136 },
  { x: 0, y: 0, w: 3, h: 136 },
  { x: 17, y: 0, w: 3, h: 136 },
  { x: 0, y: 0, w: 20, h: 200 },
  { x: 3, y: 3, w: 14, h: 127 },
];
const NO_WINDOW: Rect = { x: 0, y: 0, w: 0, h: 0 };
const SCENE_WINDOW = 4;
/** Colours 13 to 15 that Elvira puts into every palette unless told not to. */
const ELVIRA_FIXED = [0xa00, 0x664, 0xcca];
const STEP_LIMIT = 20000;

const rgb = (word: number): RGB => ({
  r: ((word >> 8) & 15) * 17, g: ((word >> 4) & 15) * 17, b: (word & 15) * 17,
});

const NOT_SHOWN = new Map([
  [1, 'fade'], [4, 'fade'], [28, 'sound'], [51, 'sound'], [52, 'sound'], [53, 'dissolve'], [56, 'full screen picture'],
  [57, 'palette of a full screen picture'], [58, 'variable set by the program'], [61, 'full screen picture'], [62, 'fade'],
]);

interface Piece {
  w: number;
  h: number;
  pixels: Uint8Array;
}
const PIECES = new WeakMap<Uint8Array, Map<number, Piece | null>>();

/** A piece of a second file, unpacked once; null when the file has none by that number. `packed` = whatever the table says. */
function readPiece(second: Uint8Array, number: number, packed: boolean): Piece | null {
  let known = PIECES.get(second);
  if (!known) PIECES.set(second, (known = new Map()));
  const key = 2 * number + (packed ? 1 : 0);
  let piece = known.get(key);
  if (piece !== undefined) return piece;
  piece = null;
  if (8 * number + 8 <= second.length) {
    const offset = u32(second, 8 * number);
    const height = u16(second, 8 * number + 4);
    const w = u16(second, 8 * number + 6) & 0xfff0;
    const h = height & 0xff;
    if (w === 0 || h === 0) piece = { w: 0, h: 0, pixels: new Uint8Array(0) };
    else if (offset < second.length) {
      piece = { w, h, pixels: unpackIndices(decodeImage(second.subarray(offset), w, h, packed || height >= 0x8000)) };
    }
  }
  known.set(key, piece);
  return piece;
}

/** One animated figure while its script runs. */
interface Actor extends Figure {
  picture: number;
  flags: number;
  priority: number;
}

class Composer {
  readonly env: PictureEnv;
  readonly screen = new Uint8Array(SCREEN.w * SCREEN.h);
  readonly palette: RGB[] = Array.from({ length: 32 }, () => rgb(0));
  readonly windows = WINDOWS.map((w) => ({ ...w }));
  readonly vars: Map<number, number>;
  readonly bits: Set<number>;
  readonly reads = new Map<string, number>();
  readonly unmodelled = new Set<string>();
  readonly figures: Figure[] = [];
  ownPalette = false;
  /** Fifth bitplane, which only the later games touch: 16 where the upper colours count. */
  readonly high = new Uint8Array(SCREEN.w * SCREEN.h);
  /** Window drawn into. */
  window = SCENE_WINDOW;
  draws = 0;
  steps = 0;

  constructor(env: PictureEnv) {
    this.env = env;
    this.vars = new Map(env.vars);
    this.bits = new Set(env.bits);
    this.figures.push(...(env.figures ?? []));
  }

  /** What the program does for "draw picture n in window w". */
  picture(number: number, window: number): void {
    const zone = this.zone(number);
    const row = zone?.first.pictures.find((p) => p.number === number);
    if (!zone || !row) {
      this.unmodelled.add(`no picture script ${number}`);
      return;
    }
    // The program leaves window 6 (Elvira) or the windows below 10 but 4 (later) unfilled.
    if (window === SCENE_WINDOW || (zone.first.game === 'elvira' ? window !== 6 : window >= 10)) this.fill(window, row.fill);
    this.window = window;
    this.run(zone, row.offset, null);
  }

  zone(number: number): { first: PictureFile; second: Uint8Array } | undefined {
    return this.env.zone(Math.trunc(number / 100));
  }

  read(n: number): number {
    const value = this.vars.get(n) ?? 0;
    this.note(`var ${n}`, value);
    return value;
  }

  /** Only what the caller gave matters, not what the script wrote itself. */
  note(key: string, value: number): void {
    if (!this.reads.has(key)) this.reads.set(key, value);
  }

  set(n: number, value: number): void {
    this.note(`var ${n}`, this.vars.get(n) ?? 0);
    this.vars.set(n, s16(value));
  }

  /** Slot tests: 6 and 7 same place as the party, 8 in another slot's item, 9 state. */
  slot(zone: { first: PictureFile }, test: number, a: number, b: number): boolean {
    const item = this.env.slots?.get(a);
    const other = test === 8 ? this.env.slots?.get(b) : item;
    let answer: boolean;
    if (!item || !other) {
      // Waxworks says yes to a question about an empty slot; the others read address 0.
      answer = zone.first.game === 'waxworks';
      if (!answer) this.unmodelled.add(`empty slot ${item ? b : a}`);
    } else if (test === 8) answer = item.parent === other.item;
    else if (test === 9) answer = s16(item.state) === b;
    else answer = item.parent === this.env.room;
    this.note(test === 8 ? `slot ${a} in ${b}` : test === 9 ? `slot ${a} state ${b}` : `slot ${a} here`, Number(answer));
    return answer;
  }

  /** Run a script; with `actor` it is a figure's, up to the point where it first waits. */
  run(zone: { first: PictureFile; second: Uint8Array }, offset: number, actor: Actor | null): boolean {
    const file = zone.first;
    const { bytes, game } = file;
    const counters = new Map<number, number>();
    let at = offset;
    const skip = (): void => {
      const next = commandAt(file, at);
      at += 2 + 2 * (next?.args.length ?? 0);
    };
    for (;;) {
      if (++this.steps > STEP_LIMIT) {
        this.unmodelled.add('script without end');
        return false;
      }
      const next = commandAt(file, at);
      if (!next) return true;
      const start = at;
      const { command, args } = next;
      const [a = 0, b = 0, c = 0, d = 0, e = 0] = args;
      at += 2 + 2 * args.length;
      const op = common(game, command);
      switch (op) {
        case 2: {
          const other = this.scriptOf(zone, game === 'waxworks' && a < 0 ? this.read(-a) : a & 0xffff);
          if (other && !this.run(other.zone, other.offset, actor)) return false;
          break;
        }
        case 3:
          if (this.figures.some((f) => f.number === b)) {
            // Already there. Elvira and Elvira II then read the operands as commands.
            if (game !== 'waxworks') at = start + 2;
          } else this.figures.push({ number: b, window: a, x: c, y: d, palette: e });
          break;
        case 5:
          if (this.read(a) !== b) skip();
          break;
        case 6:
          if (!this.slot(zone, 6, a, 0)) skip();
          break;
        case 7:
          if (this.slot(zone, 7, a, 0)) skip();
          break;
        case 8:
        case 9:
          if (!this.slot(zone, op, a, b)) skip();
          break;
        case 10:
          // In Waxworks piece 0 leaves the pointer on the 0, which then ends the script.
          if (game === 'waxworks' && a === 0) return true;
          this.piece(zone, game !== 'elvira' && a < 0 ? this.read(-a) : a & 0xffff, b, c, d);
          this.draws++;
          break;
        case 12:
        case 16:
        case 17:
        case 42:
          if (op === 42 && this.read(a) === b) break;
          if (op === 17 && !this.figures.some((f) => f.number === a)) break;
          if (!actor) this.unmodelled.add('the rest comes later');
          return false;
        case 13:
          if (actor) actor.x += a;
          break;
        case 14:
          if (actor) actor.y += a;
          break;
        case 18:
          at += a;
          break;
        case 19:
          at = offset;
          break;
        case 20:
          counters.set(start, a);
          break;
        case 21: {
          // Back to behind the command 20 it names, as often as that says.
          const from = at + a;
          const left = counters.get(from) ?? s16(u16(bytes, from + 4));
          if (left !== 0) {
            counters.set(from, left - 1);
            at = from + 6;
          }
          break;
        }
        case 22:
          this.colours(file, a);
          break;
        case 23:
          if (actor) actor.priority = a;
          break;
        case 24:
          if (!actor) break;
          actor.picture = game === 'waxworks' && a < 0 ? this.read(-a) : a & 0xffff;
          actor.x += b;
          actor.y += c;
          actor.flags = d;
          break;
        case 25:
          if (!actor) break;
          actor.picture = 0;
          return false;
        case 26:
          this.windows[a] = { x: b, y: c, w: d, h: e };
          break;
        case 27:
          this.figures.length = 0;
          break;
        case 31:
          this.window = a;
          break;
        case 35:
          if (game === 'elvira' || a === SCENE_WINDOW || a >= 10) this.fill(a, b);
          break;
        case 36:
          this.picture(a & 0xffff, b);
          break;
        case 37:
          this.palette[a & 31] = rgb(b << 1);
          break;
        case 38:
          if (this.read(a) === 0) skip();
          break;
        case 39:
          this.set(a, b);
          break;
        case 40:
          this.set(a, this.read(a) + b);
          break;
        case 41:
          this.set(a, this.read(a) - b);
          break;
        case 43:
        case 44: {
          const on = this.bits.has(a);
          this.note(`bit ${a}`, Number(on));
          if (on !== (op === 43)) skip();
          break;
        }
        case 45:
          this.area(a, (from, to) => this.high.fill(b & 1 ? 16 : 0, from, to));
          break;
        case 46:
          this.bank(file, a & 0xffff, 16);
          break;
        case 49:
        case 50:
          this.note(`bit ${a}`, Number(this.bits.has(a)));
          if (op === 49) this.bits.add(a);
          else this.bits.delete(a);
          break;
        case 55:
          this.unmodelled.add('moves a piece when a click box is there');
          break;
        case 59:
          skip();
          break;
        case 60: {
          const gone = this.figures.findIndex((f) => f.number === a);
          if (gone >= 0) this.figures.splice(gone, 1);
          break;
        }
        default: {
          const what = NOT_SHOWN.get(op);
          if (what) this.unmodelled.add(what);
        }
      }
    }
  }

  scriptOf(
    zone: { first: PictureFile; second: Uint8Array }, number: number,
  ): { zone: { first: PictureFile; second: Uint8Array }; offset: number } | undefined {
    // Only Waxworks looks in other zones here.
    const where = zone.first.game === 'waxworks' ? this.zone(number) : zone;
    const row = where?.first.pictures.find((p) => p.number === number);
    if (!where || !row) this.unmodelled.add(`no picture script ${number}`);
    return where && row && { zone: where, offset: row.offset };
  }

  /** The rows of a window, as places in the screen. */
  area(window: number, row: (from: number, to: number) => void): void {
    const { x, y, w, h } = this.windows[window] ?? NO_WINDOW;
    for (let at = y; at < Math.min(y + h, SCREEN.h); at++) {
      row(at * SCREEN.w + x * 16, at * SCREEN.w + Math.min((x + w) * 16, SCREEN.w));
    }
  }

  fill(window: number, colour: number): void {
    this.area(window, (from, to) => this.screen.fill(colour & 15, from, to));
  }

  colours(file: PictureFile, arg: number): void {
    if (file.game === 'waxworks') {
      this.bank(file, arg & 0xffff, 0);
      return;
    }
    let bank = arg & 0xffff;
    const fixed = file.game === 'elvira' && bank < 1000;
    if (file.game === 'elvira' && !fixed) bank -= 1000;
    // Bit 7: a second set that only the fades and the pulsing of colours use.
    if (bank & 0x80) return;
    this.bank(file, bank & 0x7f, 0);
    if (fixed) ELVIRA_FIXED.forEach((word, i) => (this.palette[13 + i] = rgb(word)));
  }

  bank(file: PictureFile, bank: number, to: number): void {
    const from = u32(file.bytes, 4) + 32 * bank;
    if (from + 32 > file.bytes.length) return;
    for (let i = 0; i < 16; i++) this.palette[to + i] = rgb(u16(file.bytes, from + 2 * i) << 1);
    this.ownPalette = true;
  }

  /**
   * x counts 8 pixels. Flags: 1 mirrored, 2 colour 0 is drawn too, 8 packed, 16 packed and mirrored.
   * The program sets the last two itself from the table, but a few scripts give them.
   */
  piece(zone: { second: Uint8Array }, number: number, x: number, y: number, flags: number): void {
    const piece = readPiece(zone.second, number, (flags & 24) !== 0);
    if (!piece) {
      this.unmodelled.add(`no piece ${number}`);
      return;
    }
    const area = this.windows[this.window] ?? NO_WINDOW;
    for (let row = 0; row < piece.h; row++) {
      const py = y + row;
      if (py < 0 || py >= area.h || area.y + py >= SCREEN.h) continue;
      for (let column = 0; column < piece.w; column++) {
        const px = 8 * x + column;
        if (px < 0 || px >= 16 * area.w) continue;
        const colour = piece.pixels[row * piece.w + (flags & 17 ? piece.w - 1 - column : column)];
        if (colour !== 0 || flags & 2) this.screen[(area.y + py) * SCREEN.w + 16 * area.x + px] = colour;
      }
    }
  }

  /** Draw every figure as it first appears, by priority. */
  drawFigures(): void {
    const actors: { actor: Actor; zone: { first: PictureFile; second: Uint8Array } }[] = [];
    for (const figure of [...this.figures]) {
      const zone = this.zone(figure.number);
      const row = zone?.first.animations.find((p) => p.number === figure.number);
      if (!zone || !row) {
        this.unmodelled.add(`no figure script ${figure.number}`);
        continue;
      }
      const actor: Actor = { ...figure, picture: 0, flags: 0, priority: 0 };
      this.window = figure.window;
      this.run(zone, row.offset, actor);
      actors.push({ actor, zone });
    }
    actors.sort((a, b) => a.actor.priority - b.actor.priority);
    for (const { actor, zone } of actors) {
      this.window = actor.window;
      if (actor.picture !== 0) this.piece(zone, actor.picture, actor.x, actor.y, actor.flags);
    }
  }
}

/** The scene as the program leaves it when it has run picture script `script` for that window. */
export function composePicture(script: number, env: PictureEnv): Composed {
  const c = new Composer(env);
  const zone = c.zone(script);
  if (zone) {
    // Colours nobody sets stay what they were; the zone's first ones are the best guess.
    c.bank(zone.first, 0, 0);
    if (zone.first.game === 'elvira') c.colours(zone.first, 0);
    c.ownPalette = false;
  }
  c.picture(script, SCENE_WINDOW);
  if (env.drawFigures) c.drawFigures();
  const indices = new Uint8Array(SCENE.w * SCENE.h);
  for (let y = 0; y < SCENE.h; y++) {
    const from = (SCENE.y + y) * SCREEN.w + SCENE.x;
    for (let x = 0; x < SCENE.w; x++) indices[y * SCENE.w + x] = c.screen[from + x] | c.high[from + x];
  }
  return {
    w: SCENE.w, h: SCENE.h, indices, palette: c.palette, ownPalette: c.ownPalette, draws: c.draws,
    unmodelled: [...c.unmodelled], figures: c.figures, reads: c.reads,
  };
}
