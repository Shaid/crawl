/**
 * The screen at the game's own size (320 x 200, palette indices): its frame
 * (frame.ts, the game's routines), its 8 x 8 font and the places its own print
 * calls use. No DOM, so it is tested.
 *
 * From the game (harness: the frames; code: the font lookup and the text places):
 * the adventure frame with the view in cells 3..13, the party list from column
 * 17, row 2, with AC and HP right-aligned in columns 34 and 38, the place and
 * time line at column 17, row 15, the text window rows 17..22 in colour 10 on 0,
 * the gold menu bar with text in colour 4 on 1 at y = 188.
 * Ours: what stands on the character and camp pages, the menu bar's words and
 * their key letters, the prompts.
 */
import { frameOps, type FrameName } from '../frame.ts';
import type { Cmd, View } from './engine.ts';
import { choices, prompt, wrap } from './screen.ts';

export const SCREEN = { width: 320, height: 200 };
/** where the 3D view and a small picture stand (cells 3..13) */
export const WINDOW = { x: 24, y: 24, size: 88 };

export interface ScreenArt {
  /** 8x8 images of the frame set, 64 palette indices each, by image number */
  tiles: Uint8Array;
  /** 8 bytes a character from the space on */
  font: Uint8Array;
}

/** a clickable line of text and what it sends */
export interface Spot { x0: number; x1: number; y: number; pick: Cmd }

export interface Screen {
  pixels: Uint8Array;
  spots: Spot[];
  /** whether the 3D view (or the script's picture) belongs on this screen */
  window: boolean;
}

/** a fixed sequence for the frame's random pieces (the game picks new ones at every redraw) */
const picks = () => {
  let s = 1;
  return (n: number) => {
    s = (s * 75 + 74) % 65537;
    return s % n;
  };
};

export class Canvas8 {
  readonly pixels = new Uint8Array(SCREEN.width * SCREEN.height);
  private readonly art: ScreenArt;
  constructor(art: ScreenArt) { this.art = art; }

  fill(left: number, top: number, right: number, bottom: number, colour: number): void {
    for (let y = top; y < bottom; y++) this.pixels.fill(colour, y * SCREEN.width + left, y * SCREEN.width + right);
  }

  frame(name: FrameName): void {
    for (const o of frameOps(name, picks())) {
      if (o.kind === 'fill') this.fill(o.left, o.top, o.right, o.bottom, o.colour);
      else {
        const from = o.image * 64;
        for (let y = 0; y < 8; y++) this.pixels.set(this.art.tiles.subarray(from + 8 * y, from + 8 * y + 8), (o.row * 8 + y) * SCREEN.width + o.col * 8);
      }
    }
  }

  /** `x`, `y` in pixels; characters outside 32..126 show as a space */
  print(x: number, y: number, fg: number, bg: number, text: string): void {
    for (let i = 0; i < text.length; i++, x += 8) {
      if (x + 8 > SCREEN.width) return;
      const code = text.charCodeAt(i);
      const glyph = code >= 32 && code < 127 ? code - 32 : 0;
      for (let row = 0; row < 8; row++) {
        const bits = this.art.font[glyph * 8 + row];
        for (let bit = 0; bit < 8; bit++) this.pixels[(y + row) * SCREEN.width + x + bit] = bits & (0x80 >> bit) ? fg : bg;
      }
    }
  }

  text(col: number, row: number, fg: number, text: string, bg = 0): void {
    this.print(col * 8, row * 8, fg, bg, text);
  }
}

const FACING = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const MENU_Y = 188;
const WINDOW_ROWS = 6;
const COLUMNS = 38;

/** the choices on the gold bar, or in the text rows above it when they do not fit */
function menu(screen: Canvas8, v: View, spots: Spot[], lines: string[]): void {
  const list = choices(v.wait);
  const labels = list.map((c, i) => (c.label.toUpperCase().startsWith(c.key) ? c.label : `${i + 1} ${c.label}`));
  const across = labels.join(' ').length <= COLUMNS;
  let col = 1;
  labels.forEach((label, index) => {
    const pick: Cmd = { kind: 'choose', index };
    if (across) {
      const x = (col + 1) * 8;
      if (x + 8 * label.length > SCREEN.width) return;
      screen.print(x, MENU_Y, 4, 1, label);
      screen.print(x, MENU_Y, 19, 1, label.slice(0, 1));
      spots.push({ x0: x, x1: x + 8 * label.length, y: MENU_Y, pick });
      col += label.length + 1;
    } else lines.push(`${index + 1} ${list[index].label}`);
  });
}

/** text in the window at the foot; numbered choice lines are clickable */
function talk(screen: Canvas8, v: View, spots: Spot[], typed: string): void {
  const asked: string[] = [];
  menu(screen, v, spots, asked);
  const own = prompt(v.wait, typed);
  const tail = [...wrap(own, COLUMNS), ...asked].slice(-WINDOW_ROWS);
  const room = WINDOW_ROWS - tail.length;
  const shown = room > 0 ? v.lines.flatMap((l) => wrap(l, COLUMNS)).slice(-room) : [];
  shown.forEach((l, i) => screen.text(1, 17 + i, 10, l));
  tail.forEach((l, i) => {
    const y = (17 + shown.length + i) * 8;
    screen.print(8, y, 15, 0, l);
    const n = asked.includes(l) ? parseInt(l, 10) : 0;
    if (n) spots.push({ x0: 8, x1: 8 + 8 * l.length, y, pick: { kind: 'choose', index: n - 1 } });
  });
}

function party(screen: Canvas8, v: View): void {
  screen.text(17, 2, 15, 'Name');
  screen.text(33, 2, 15, 'AC  HP');
  v.party.forEach((m, i) => {
    const row = 4 + i;
    screen.text(17, row, i === v.current ? 15 : m.state === 'out' ? 4 : m.state === 'other' ? 14 : 10, m.name.slice(0, 15));
    const ac = String(m.ac), hp = String(m.hp);
    screen.text(35 - ac.length, row, 10, ac);
    screen.text(39 - hp.length, row, m.hp < m.max ? 14 : 10, hp);
  });
}

function placeLine(v: View): string {
  const time = `${String(v.hour).padStart(2, '0')}:${String(v.minute).padStart(2, '0')}`;
  const where = v.map === null ? '' : `${v.x},${v.y} ${FACING[v.facing]} `;
  return `${where}${time}${v.searching ? ' search' : ''}`;
}

/** a page of the character or camp screen in the game's plain frame */
function page(screen: Canvas8, v: View, spots: Spot[], typed: string): void {
  const s = v.sheet!;
  screen.frame('plain');
  screen.text(1, 1, 15, s.title.slice(0, COLUMNS));
  let row = 3;
  for (const l of s.lines.flatMap((line) => wrap(line, COLUMNS))) if (row < 21) screen.text(1, row++, 10, l);
  if (s.page !== 'sheet') {
    const room = Math.max(1, 21 - row);
    // a window of rows around the chosen one
    const first = Math.max(0, Math.min(s.selected - (room >> 1), s.items.length - room));
    s.items.slice(first, first + room).forEach((name, i) => {
      const index = first + i;
      const label = name.slice(0, COLUMNS);
      screen.text(1, row, index === s.selected ? 15 : 10, label);
      spots.push({ x0: 8, x1: 8 + 8 * label.length, y: row * 8, pick: { kind: 'select', index } });
      row++;
    });
  }
  screen.text(1, 21, 14, s.note.slice(0, COLUMNS));
  const asked: string[] = [];
  menu(screen, v, spots, asked);
  // choices too long for the bar stand in the rows above it
  const tail = [...wrap(prompt(v.wait, typed), COLUMNS), ...asked].filter(Boolean).slice(-6);
  if (tail.length) screen.fill(8, (22 - tail.length + 1) * 8, 312, 184, 0);
  tail.forEach((l, i) => {
    const y = (23 - tail.length + i) * 8;
    screen.print(8, y, 15, 0, l);
    const n = asked.includes(l) ? parseInt(l, 10) : 0;
    if (n) spots.push({ x0: 8, x1: 8 + 8 * l.length, y, pick: { kind: 'choose', index: n - 1 } });
  });
}

export function composeScreen(art: ScreenArt, v: View, typed: string): Screen {
  const screen = new Canvas8(art);
  const spots: Spot[] = [];
  if (v.sheet) {
    page(screen, v, spots, typed);
    return { pixels: screen.pixels, spots, window: false };
  }
  screen.frame('adventure');
  party(screen, v);
  screen.text(17, 15, 15, placeLine(v).slice(0, 22));
  talk(screen, v, spots, typed);
  return { pixels: screen.pixels, spots, window: true };
}
