/**
 * Lines, messages and answer buttons for the engine: the program's script functions 94 (`0fbe:1cf7`), 111
 * (`0fbe:1fa0`), 69 (`0fbe:170f`) and 88 (`0fbe:177a`), its text window and printer (`../text.ts`). Which strings the
 * functions take and which window and colour they print in are read from the code; speech, portraits and the palette
 * change for a speaker are left out. The box keeps lines, so that a save holds what is on the screen.
 */
import type { EmcState } from '../emc.ts';
import type { LolRules } from '../rules.ts';
import { openPrinter, packedString, parseFont, printText, unpackString, type Font, type TextWindow } from '../text.ts';

export interface TextAssets { global: Uint8Array; levels: Record<number, Uint8Array>; font: Uint8Array; /** the play screen's 256 colours, VGA 6-bit */ palette: Uint8Array; /** the frozen swamp's colours 0 to 127, VGA 6-bit */ ice?: Uint8Array }

export interface BoxLine { t: number[]; x: number; y: number; fg: number; bg: number }
export interface Buttons { labels: number[][]; selected: number }
export interface Talk {
  /** the lines on the screen, earlier screenfuls still to be read before them, the printer's place */
  lines: BoxLine[]; pages: BoxLine[][]; x: number; line: number; window: number;
  /** what function 69 set up; `waiting` while function 88 waits for the reader */
  buttons: Buttons | null; waiting: boolean;
}
export const emptyTalk = (): Talk => ({ lines: [], pages: [], x: 0, line: 0, window: 3, buttons: null, waiting: false });

const word = (g: LolRules, at: number) => g.u16(at);
export const windowOf = (g: LolRules, n: number): TextWindow => {
  const v = Array.from({ length: 8 }, (_, i) => word(g, 0x1f3b + 16 * n + 2 * i));
  return { x: v[0]!, y: v[1]!, w: v[2]!, h: v[3]!, fg: v[4]!, bg: v[5]!, curX: v[6]!, curLine: v[7]! };
};

const fonts = new WeakMap<Uint8Array, Font>();
export const fontOf = (a: TextAssets): Font => fonts.get(a.font) ?? (fonts.set(a.font, parseFont(a.font)), fonts.get(a.font)!);

/** `0845:06f8`: a string by its number; with 0x4000 it is in the game's own file, else in the level's */
export function getString(g: LolRules, a: TextAssets, level: number, id: number): Uint8Array {
  if (id === 0xffff) return new Uint8Array(0);
  const file = id & 0x4000 ? a.global : a.levels[level];
  const raw = file && packedString(file, id & 0x3fff);
  if (!raw) return new Uint8Array(0);
  const at = 0x38b0;
  return unpackString(raw, g.ds.subarray(at, at + 16), g.ds.subarray(at + 16, at + 16 + 128));
}

/** prints into the text box in `colour` (the window's own when none is given) */
export function say(g: LolRules, a: TextAssets, t: Talk, text: Uint8Array, args: (number | Uint8Array)[] = [], colour?: number): void {
  const n = word(g, 0x7fd6) & 2 ? 4 : 3;
  if (n !== t.window) { t.window = n; t.lines = []; t.x = 0; t.line = 0; }
  const win = windowOf(g, n), font = fontOf(a);
  const sp = { letter: word(g, 0x3624), line: word(g, 0x3626) };
  const p = openPrinter({ ...win, fg: colour ?? win.fg, curX: t.x, curLine: t.line }, font, sp, word(g, 0x3644) !== 0);
  const height = font.height + sp.line;
  for (const op of printText(p, text, args)) {
    if (op.op === 'print') { if (op.text.length) t.lines.push({ t: [...op.text], x: op.x, y: op.y, fg: op.fg, bg: op.bg }); }
    else if (op.op === 'scroll') t.lines = t.lines.filter(l => l.y - height >= win.y).map(l => ({ ...l, y: l.y - height }));
    else if (op.op === 'more') t.pages.push(t.lines.map(l => ({ ...l })));
    else t.lines = [];
  }
  t.x = p.x; t.line = p.line;
}

/**
 * The four champions the program can start with, in the order of its command line's number (`2d2c` +0x1470: code):
 * template ids -9, -1, -8, -5, which are records 8, 0, 7 and 4 of the table at rel 2656:0 (0x82 bytes, name at +2).
 */
export function champions(exe: Uint8Array): Uint8Array[] {
  return [8, 0, 7, 4].map(i => {
    const at = 0x3800 + 0x2656 * 16 + i * 0x82 + 2, raw = exe.subarray(at, at + 12), end = raw.indexOf(0);
    return raw.slice(0, end < 0 ? 12 : end);
  });
}

/**
 * The program's own `%n` (`130a:07be`): the argument is a party member's place and the member's name is printed
 * (code). Turned here into `%s`, which the printer port knows; `%d` and `%s` take their argument as before.
 */
export function named(line: Uint8Array, args: number[], party: Uint8Array[]): { line: Uint8Array; args: (number | Uint8Array)[] } {
  const out = line.slice(), list: (number | Uint8Array)[] = [];
  for (let i = 0; i + 1 < out.length; i++) {
    if (out[i] !== 37 || ![100, 110, 115].includes(out[i + 1]!)) continue;
    const a = args[list.length] ?? 0;
    if (out[i + 1] === 110) { out[i + 1] = 115; list.push(party[a] ?? new Uint8Array(0)); }
    else list.push(a);
    i++;
  }
  return { line: out, args: list };
}

/** script functions 94, 111, 69 and 88; null for any other */
export function textNative(k: number, s: EmcState, g: LolRules, a: TextAssets, t: Talk, level: number, sound: (id: number) => void, party: Uint8Array[] = []): number | null {
  if (k === 111) {
    const type = s.arg(0), id = s.arg(1), after = s.sarg(2);
    const kind = type & 0x7fff & ~4;
    const m = named(getString(g, a, level, id), [3, 4, 5, 6, 7, 8, 9].map(i => s.arg(i)), party);
    say(g, a, t, m.line, m.args, g.u8(0x21db + kind));
    if (after > 0) sound(after);
    return 1;
  }
  if (k === 94) {
    // a spoken line; the program hands it no arguments, so a name in it is read as the first member's (hyp)
    const m = named(getString(g, a, level, s.arg(2)), [], party);
    say(g, a, t, m.line, m.args);
    // a line ends; the next one starts under it
    if (t.x) say(g, a, t, Uint8Array.of(13));
    return 1;
  }
  if (k === 69) {
    const count = Math.min(3, s.arg(0));
    t.buttons = count ? { labels: Array.from({ length: count }, (_, i) => [...getString(g, a, level, s.arg(1 + i))]), selected: 1 } : null;
    return 1;
  }
  if (k === 88) {
    t.waiting = true;                                    // the engine holds the script; the answer replaces this result
    return 0;
  }
  return null;
}

