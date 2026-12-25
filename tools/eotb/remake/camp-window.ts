/**
 * The camp's window drawn by the game's own calls (`../camp-draw.ts`), where to click in it, and the calls carried
 * out on the play screen. The mark for the keys is the game's own colour 6 where it has words to colour.
 */
import * as draw from '../camp-draw.ts';
import * as camp from '../camp.ts';
import { words } from './create-render.ts';
import type { Image, WallSet } from './draw.ts';
import type { CampScreen } from './camp-screen.ts';
import type { EotbState } from './engine.ts';

/** a place to click: a line of the window (as the camp's commands number them) or a level of the memorising window */
export interface CampHit { x: number; y: number; w: number; h: number; line?: number; level?: number }
export interface CampWindow { ops: draw.CampOp[]; hits: CampHit[]; /** members whose names are greyed */ dim: number[] }

const JOBS = { memorize: 0x17, pray: 0x1a, scribe: 0x31 } as const;
const chr = (n: number) => 0xf580 + 0xf3 * n;

/** null when the data was extracted without the camp's buttons or its font */
export function campWindow(st: EotbState, s: CampScreen, cursor: number, restTitle: string): CampWindow | null {
  const gfx = st.world.gfx;
  if (!gfx?.camp || !gfx.font8) return null;
  const g = st.g, said = (id: number) => gfx.text.messages[id] ?? '';
  // the preference lines are written over their messages before the menu is drawn
  const c = draw.campContext(g, gfx.camp, id => (s.at === 'prefs' && id >= 17 && id <= 20 ? draw.preference(g, id, said) : said(id)), draw.VGA_COLOURS);
  const hits: CampHit[] = [], dim: number[] = [];
  const hit = (b: draw.Button | undefined, what: { line?: number; level?: number }) => { if (b) hits.push({ x: b.x, y: b.y, w: b.w, h: b.h, ...what }); };
  const mark = (b: draw.Button | undefined) => { if (b) draw.button(c, b, false, true, true); };
  const row = (i: number, line: number) => hits.push({ x: 6, y: 0x32 + 9 * i, w: 0xa3, h: 9, line });

  // 62a9:1acd names a menu by its place: the main one 'Camp:', the others after themselves
  const listed = (n: number, title: number, note?: number) => {
    const b = draw.menu(c, n, title);
    b.forEach((k, line) => hit(k, { line }));
    mark(b[cursor]);
    if (note) draw.message(c, note);
  };
  if (s.at === 'menu') listed(0, 56, s.note);
  else if (s.at === 'options') listed(1, 58, s.note);
  else if (s.at === 'prefs') listed(2, 57);
  else if (s.at === 'confirm') {
    draw.menu(c, 1, 58);                                      // the question stands over the menu it was asked from
    draw.ask(c, s.id, cursor === 1 ? 1 : 0).forEach((k, line) => hit(k, { line }));
  } else if (s.at === 'drop') {
    const b = draw.who(c, 0x35, n => !!(g.u8(chr(n) + 1) & 1));
    s.members.forEach((n, line) => hit(b.find(k => k.index === 18 + n), { line }));
    const exit = b.find(k => k.index === 17);
    hit(exit, { line: s.members.length });
    const k = b.find(x => x.index === 18 + (s.members[cursor] ?? -99));
    if (k) c.ops.push(['box', 0, k.x, k.y, k.x + k.w - 1, k.y + k.h - 1, 6, 6, -1]); else mark(exit);
  } else if (s.at === 'who') {
    const b = draw.menu(c, 3, JOBS[s.job]);
    const out = draw.whoStrangers(g, JOBS[s.job]);
    // the game covers the names of those who cannot with a shape of its own; the remake draws those names at half strength
    for (const n of out) if (g.u8(chr(n) + 1) & 1) dim.push(n);
    s.members.forEach((n, line) => hit(b.find(k => k.index === 18 + n), { line }));
    const exit = b.find(k => k.index === 17);
    hit(exit, { line: s.members.length });
    const at = s.members[cursor];
    if (at !== undefined) {
      const k = b.find(x => x.index === 18 + at);
      if (k) c.ops.push(['box', 0, k.x, k.y, k.x + k.w - 1, k.y + k.h - 1, 6, 6, -1]);
    } else mark(exit);
  } else if (s.at === 'ask') {
    const b = draw.ask(c, s.id, cursor === 1 ? 1 : 0);
    b.forEach((k, line) => hit(k, { line }));
  } else if (s.at === 'memorise') {
    const w = s.w, lines = camp.windowLines(g, w.level);
    const b = draw.memorise(c, w.level, w.cleric, w.have[w.level]!, cursor >= 1 && cursor <= lines.length ? cursor - 1 : 0);
    lines.forEach((_, i) => row(i, i + 1));
    for (let level = 0; level < 5; level++) hit(b.find(k => k.index === 26 + level), { level });
    const clear = b.find(k => k.index === 24), exit = b.find(k => k.index === 25);
    hit(clear, { line: lines.length + 1 });
    hit(exit, { line: lines.length + 2 });
    if (cursor === lines.length + 1) mark(clear);
    if (cursor === lines.length + 2) mark(exit);
  } else if (s.at === 'scribe') {
    const b = draw.scribe(c, s.w.lines.map(l => l.spell), cursor);
    s.w.lines.forEach((_, i) => row(i, i));
    const exit = b.find(k => k.index === 34);
    hit(exit, { line: s.w.lines.length });
    if (cursor === s.w.lines.length) mark(exit);
  } else {
    draw.menu(c, 0, 56);                                      // the hours' line in a box over the camp's window is the remake's
    draw.box(c, 8, 16, 168, 24, false, false);
    c.ops.push(['text', 0, restTitle, 13, 25, 15, 0]);
  }
  return { ops: c.ops, hits, dim };
}

export const campHitAt = (w: CampWindow, x: number, y: number): CampHit | undefined =>
  w.hits.find(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h);

/** carry the calls out over the play screen; page copies are not needed, every window being composed whole */
export function paintCamp(out: Image, set: WallSet, font: Uint8Array, ops: draw.CampOp[]): void {
  const page = new Uint8Array(320 * 200).fill(255);          // 255: nothing drawn here
  const fill = (x1: number, y1: number, x2: number, y2: number, c: number) => {
    for (let y = Math.max(0, y1); y <= y2 && y < 200; y++) for (let x = Math.max(0, x1); x <= x2 && x < 320; x++) page[y * 320 + x] = c;
  };
  for (const op of ops) {
    if (op[0] === 'fill') fill(op[2], op[3], op[4], op[5], op[6]);
    else if (op[0] === 'box') {                              // 182c:09d5
      const [, , x1, y1, x2, y2, c1, c2, inside] = op;
      if (inside !== -1) fill(x1 + 1, y1 + 1, x2 - 1, y2 - 1, inside);
      fill(x1 + 1, y1, x2, y1, c1); fill(x2, y1, x2, y2 - 1, c1); fill(x1, y1, x1, y2, c2); fill(x1, y2, x2, y2, c2);
    } else if (op[0] === 'text' || op[0] === 'plain') {
      const [kind, , s, x, y, fg, bg] = op;
      words(page, font, s, x, y, fg, bg, kind === 'text');
    }
  }
  for (let i = 0; i < page.length; i++) if (page[i] !== 255) out.data.set([...(set.palette[page[i]!] ?? [0, 0, 0]), 255], i * 4);
}
