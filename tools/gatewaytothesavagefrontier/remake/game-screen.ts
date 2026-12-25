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
import type { Ending } from '../amiga/ending.ts';
import { frameOps, type FrameName } from '../frame.ts';
import type { Cmd, View } from './engine.ts';
import { choices, prompt, wrap } from './screen.ts';

export const SCREEN = { width: 320, height: 200 };
/** where the 3D view and a small picture stand (cells 3..13) */
export const WINDOW = { x: 24, y: 24, size: 88 };

export interface ScreenArt {
  /** combat pictures, colour indices with 255 for nothing */
  combat?: Record<'ground' | 'monsters' | 'heads' | 'bodies', Record<string, { width: number; height: number; pixels: Uint8Array }>>;
  /** 8x8 images of the frame set, 64 palette indices each, by image number */
  tiles: Uint8Array;
  /** 8 bytes a character from the space on */
  font: Uint8Array;
  /** the closing pages and the large pictures they use */
  ending?: Ending;
  pictures?: Record<string, { width: number; height: number; pixels: Uint8Array }>;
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

/** a row of choices standing above the bar: its text and where each choice is in it */
interface ChoiceRow { text: string; parts: { from: number; length: number; index: number }[] }

/** the choices on the gold bar, or, when they do not fit, returned packed into rows for the text above it */
function menu(screen: Canvas8, v: View, spots: Spot[]): ChoiceRow[] {
  const list = choices(v.wait);
  const labels = list.map((c, i) => (c.label.toUpperCase().startsWith(c.key) ? c.label : `${i + 1} ${c.label}`));
  if (labels.join(' ').length <= COLUMNS) {
    let col = 1;
    labels.forEach((label, index) => {
      const x = (col + 1) * 8;
      if (x + 8 * label.length > SCREEN.width) return;
      screen.print(x, MENU_Y, 4, 1, label);
      screen.print(x, MENU_Y, 19, 1, label.slice(0, 1));
      spots.push({ x0: x, x1: x + 8 * label.length, y: MENU_Y, pick: { kind: 'choose', index } });
      col += label.length + 1;
    });
    return [];
  }
  const rows: ChoiceRow[] = [];
  list.forEach((c, index) => {
    const entry = `${index + 1} ${c.label}`.slice(0, COLUMNS);
    let row = rows[rows.length - 1];
    if (!row || row.text.length + 2 + entry.length > COLUMNS) rows.push((row = { text: '', parts: [] }));
    else row.text += '  ';
    row.parts.push({ from: row.text.length, length: entry.length, index });
    row.text += entry;
  });
  return rows;
}

/** rows of text and of choices from text row `top` down; the choices can be clicked */
function rows(screen: Canvas8, spots: Spot[], top: number, list: (string | ChoiceRow)[]): void {
  list.forEach((l, i) => {
    const y = (top + i) * 8;
    screen.print(8, y, 15, 0, typeof l === 'string' ? l : l.text);
    if (typeof l === 'string') return;
    for (const p of l.parts) spots.push({ x0: 8 + 8 * p.from, x1: 8 + 8 * (p.from + p.length), y, pick: { kind: 'choose', index: p.index } });
  });
}

/** text in the window at the foot */
function talk(screen: Canvas8, v: View, spots: Spot[], typed: string): void {
  const asked = menu(screen, v, spots);
  let own = prompt(v.wait, typed);
  // "Press Return" stands on the empty bar, so that a full page of text is seen whole
  if (v.wait && !v.wait.options?.length && own === 'Press Return') {
    screen.print(16, MENU_Y, 4, 1, own);
    own = '';
  }
  const tail = [...(own ? wrap(own, COLUMNS) : []), ...asked].slice(-WINDOW_ROWS);
  const room = WINDOW_ROWS - tail.length;
  const shown = room > 0 ? v.lines.flatMap((l) => wrap(l, COLUMNS)).slice(-room) : [];
  shown.forEach((l, i) => screen.text(1, 17 + i, 10, l));
  rows(screen, spots, 17 + shown.length, tail);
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
function page(screen: Canvas8, art: ScreenArt, v: View, spots: Spot[], typed: string): void {
  const s = v.sheet!;
  screen.frame('plain');
  screen.text(1, 1, 15, s.title.slice(0, COLUMNS));
  // the foot first: choices, then the note over them; the page has the rows above
  const asked = menu(screen, v, spots);
  const tail = [...wrap(prompt(v.wait, typed), COLUMNS).filter(Boolean), ...asked].slice(-6);
  const note = s.note ? wrap(s.note, COLUMNS).slice(0, 2) : [];
  const bottom = 23 - tail.length - note.length;
  let row = 3;
  for (const l of s.lines.flatMap((line) => wrap(line, COLUMNS))) if (row < bottom) screen.text(1, row++, 10, l);
  if (s.page !== 'sheet') {
    const room = Math.max(1, bottom - row);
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
  if (s.figure) {
    stamp(screen, art.combat?.bodies[s.figure.body], 272, 24, false, s.figure.colours);
    stamp(screen, art.combat?.heads[s.figure.head], 272, 24, false, s.figure.colours);
  }
  note.forEach((l, k) => screen.text(1, bottom + k, 14, l));
  rows(screen, spots, 23 - tail.length, tail);
}

/** a picture onto the screen; `left`: mirrored, as the game turns those facing west */
function stamp(screen: Canvas8, p: { width: number; height: number; pixels: Uint8Array } | undefined, x: number, y: number, left: boolean, colours: [number, number][] = []): void {
  if (!p) return;
  const map = new Map(colours);
  for (let row = 0; row < p.height; row++) {
    for (let col = 0; col < p.width; col++) {
      const v = p.pixels[row * p.width + (left ? p.width - 1 - col : col)];
      if (v === 0xff || x + col >= SCREEN.width || y + row >= SCREEN.height) continue;
      screen.pixels[(y + row) * SCREEN.width + x + col] = map.get(v) ?? v;
    }
  }
}

/** the fight: 7 x 7 squares of 24 from (8, 8) as the game has them; the side panel is laid out by us */
function battlefield(screen: Canvas8, art: ScreenArt, v: View, spots: Spot[]): void {
  const fight = v.fight!;
  screen.frame('plain');
  fight.ground.forEach((n, i) => stamp(screen, n < 0 ? undefined : art.combat?.ground[n], 8 + (i % 7) * 24, 8 + Math.floor(i / 7) * 24, false));
  for (const f of fight.figures) {
    const x = 8 + f.x * 24, y = 8 + f.y * 24;
    if (f.monster !== undefined) stamp(screen, art.combat?.monsters[f.monster], x, y, f.left);
    else {
      stamp(screen, art.combat?.bodies[f.body!], x, y, f.left, f.colours);
      stamp(screen, art.combat?.heads[f.head!], x, y, f.left, f.colours);
    }
  }
  const m = fight.mark;
  if (m && m.x >= 0 && m.y >= 0 && m.x < 7 && m.y < 7) {
    const x = 8 + m.x * 24, y = 8 + m.y * 24;
    screen.fill(x, y, x + 24, y + 1, 15);
    screen.fill(x, y + 23, x + 24, y + 24, 15);
    screen.fill(x, y, x + 1, y + 24, 15);
    screen.fill(x + 23, y, x + 24, y + 24, 15);
  }
  let row = 1;
  const panel = (text: string, colour: number) => {
    for (const l of wrap(text, 16)) if (row < 22) screen.text(23, row++, colour, l.slice(0, 16));
  };
  const p = fight.panel;
  if (p) {
    panel(p.name, 15);
    panel(`Hitpoints ${p.hp}`, 10);
    panel(`AC ${p.ac}`, 10);
    row++;
  }
  panel(fight.question, 14);
  row++;
  // a list of spells: a letter or a click takes one
  fight.list.forEach((name, index) => {
    if (row >= 22) return;
    screen.text(23, row, 15, name.slice(0, 16));
    spots.push({ x0: 184, x1: 184 + 8 * Math.min(16, name.length), y: row * 8, pick: { kind: 'choose', index } });
    row++;
  });
  const lines = (fight.list.length ? [] : fight.log).flatMap((l) => wrap(l, 16));
  for (const l of lines.slice(-Math.max(0, 22 - row))) panel(l, 10);
  if (!fight.list.length) menu(screen, v, spots);
  if (v.wait && !v.wait.options?.length) screen.print(8, MENU_Y, 15, 0, 'Press Return');
}

/**
 * A closing page: the pictures put up so far, each over the last, the page's
 * lines in rows 20 to 23 as the game prints them. The frame about them is ours.
 */
function ending(screen: Canvas8, pages: Ending, pictures: NonNullable<ScreenArt['pictures']>, page: number): void {
  screen.frame('plain');
  for (const p of pages.pages.slice(0, page + 1)) {
    const picture = pictures[p.picture];
    stamp(screen, picture, p.col * 8, p.row * 8, false);
  }
  screen.fill(8, 160, 312, 192, 0);
  pages.pages[page].lines.forEach((line, i) => screen.text(1, 20 + i, 10, line));
}

export function composeScreen(art: ScreenArt, v: View, typed: string): Screen {
  const screen = new Canvas8(art);
  const spots: Spot[] = [];
  if (v.wait?.kind === 'ending' && art.ending) {
    ending(screen, art.ending, art.pictures!, v.wait.page ?? 0);
    return { pixels: screen.pixels, spots, window: false };
  }
  if (v.sheet) {
    page(screen, art, v, spots, typed);
    return { pixels: screen.pixels, spots, window: false };
  }
  if (v.fight) {
    battlefield(screen, art, v, spots);
    return { pixels: screen.pixels, spots, window: false };
  }
  screen.frame('adventure');
  party(screen, v);
  screen.text(17, 15, 15, placeLine(v).slice(0, 22));
  talk(screen, v, spots, typed);
  // a lost game takes no key: say where to go from here
  if (v.over) screen.print(16, MENU_Y, 4, 1, 'Game over. Use New game or Load.');
  return { pixels: screen.pixels, spots, window: true };
}
