/**
 * Screen modes 2 (inventory, `+0x14DAC`) and 3 (spell book, `+0x1546C`) as draw operations (pure), beside `panel.ts`'s adventure screen. Positions: the S_2 region
 * records the draw code reads (mode-2 list A4-0x74BC by record index; looked up by id here) and the S_1 tables `scripts/extract_adventure_ui.py` reads into
 * `data/adventure-ui.json` `inv`; what is inferred is marked hyp below and in `SCREEN_COVERAGE`.
 */
import { iconFrame, shadowText, tile, type AdvUiData, type DrawOp, type PanelLayout, type PanelState } from './panel';
import type { BcView } from './engine';

/** the generated mode-2 layout (`data/adventure-ui.json` `inv`) */
export interface InvData {
  clear: { x: number; y: number; w: number; h: number; colour: number }[];
  fills: { x: number; y: number; w: number; h: number; colour: number }[];
  frames: { frame: string; x: number; y: number }[];
  crest: { base: string; x: number; y: number };
  face: { x: number; y: number };
  book: string;
  tabFrames: { frame: string; x: number; y: number }[];
  tabMark: { frame: string; x: number[]; y: number };
  page: string;
  silhouettes: [number, number, number][][];
  cells: { frame: string; x: number; y: number }[];
  ghost: [number, number][];
  vitals: { x: number; y: number; h: number; step: number; frames: string[]; empty: string };
  armourLut: number[];
  page2Icon: { x: number; y: number };
  chest: { x: number; y: number; frames: [string, string] };
}
export type AdvUiWithInv = AdvUiData & { inv?: InvData };

const frameAt = (base: string, n: number) => `d${(parseInt(base.slice(1), 16) + 28 * n).toString(16).toUpperCase().padStart(5, '0')}`;
const item = (n: number) => `item${String(n).padStart(3, '0')}`;
const GHOST = 'd23EB2';
/** item bank 1 (slot $D8, icons 175-179) holds the empty-hand and empty-container pictures: +0x2062C(n) draws bank-1 record n */
const BANK1 = 175;
/** the armour box (chest armour icons, slot $DC): (250, 33) is where `data-structure.md` matched record 0 against `default-3` RGB-exactly (screenshot, not code) */
const ARMOUR_AT = { x: 250, y: 33 };

export function inventoryOps(v: BcView, s: PanelState, L: PanelLayout): DrawOp[] {
  const ops: DrawOp[] = [], ui = L.ui as AdvUiWithInv, inv = ui.inv, R = L.inv;
  if (!inv || !R) return ops;
  const cur = s.cur, c = v.party[cur]; if (!c) return ops;
  const spr = (frame: string, x: number, y: number, atlas: 'ui' | 'items' | 'portraits' | 'armour' = 'ui') => ops.push({ k: 'sprite', atlas, frame, x, y } as DrawOp);
  const own = (frame: string) => { const f = ui.frames[frame]; if (f) spr(frame, f.x, f.y); };
  // +0x23F5C: clear the right panel and the bottom to colour 0x36 (+0x24ADE / +0x24B2E), bevel fills, box frames, crest, face, book, tabs, page crest, silhouettes, cells
  for (const r of inv.clear) ops.push({ k: 'fill', x: r.x, y: r.y, w: r.w, h: r.h, colour: r.colour });
  for (const r of inv.fills) ops.push({ k: 'fill', x: r.x, y: r.y, w: r.w, h: r.h, colour: r.colour });
  for (const f of inv.frames) spr(f.frame, f.x, f.y);
  spr(frameAt(inv.crest.base, cur), inv.crest.x, inv.crest.y);
  spr(tile(c.portrait), inv.face.x, inv.face.y, 'portraits');   // the game blits its face record `cur` here (+0x241DE); the face is bcdfo's (hyp, as on the strip)
  if (cur !== 0) own(inv.book);                                   // the Fighter's book corner is painted over (+0x241F8)
  for (const f of inv.tabFrames) spr(f.frame, f.x, f.y);
  spr(inv.tabMark.frame, inv.tabMark.x[cur] ?? inv.tabMark.x[0], inv.tabMark.y);
  const page = Math.min(2, c.invPage);
  own(frameAt(inv.page, page));
  for (const [n, x, y] of inv.silhouettes[page === 2 ? 1 : 0]) spr(item(n), x, y, 'items');
  if (page !== 0) { spr('d209BE', 253, 89); spr(GHOST, 254, 92); }   // +0x243B4..+0x243CC: box 0xA greyed on pages 1 / 2
  for (const f of inv.cells) spr(f.frame, f.x, f.y);
  // party tabs (+0x14E1C): the face of each character (7 = dead) at (x - 4, y - 1) of its tab region, cut by a narrower stencil (hyp: the stencil swap at +0x240AA)
  R.tabs.forEach((r, k) => { const p = v.party[k]; if (!p) return;
    if (p.alive) ops.push({ k: 'sprite', atlas: 'portraits', frame: tile(p.portrait), x: r.x, y: r.y, src: { x: 4, y: 1, w: r.w, h: r.h } });
    else ops.push({ k: 'sprite', atlas: 'ui', frame: ui.faces[7], x: r.x, y: r.y, src: { x: 4, y: 1, w: r.w, h: r.h } }); });
  // the vitals bars (+0x170A8 mode-2 branch -> +0x240F4): HP %, energy / 100, (food + water) / 100; length v * 2 / 5 rows of 40, filled from the bottom
  const vit = [Math.trunc((c.hp * 100) / Math.max(1, c.maxHp)), Math.trunc(c.energy / 100), Math.trunc((c.food + c.water) / 100)];
  vit.forEach((val, b) => {
    if (val < 0) return;
    const len = Math.floor((2 * val) / 5);
    for (let r = 0; r < inv.vitals.h; r++) spr(inv.vitals.h - 1 - r < len ? inv.vitals.frames[b] : inv.vitals.empty, inv.vitals.x + inv.vitals.step * b, inv.vitals.y + r);
  });
  // the page's five boxes (+0x14F2C): word 6 page + i of the 18 at +0x16 in box 0xA + i; page 0 box 2 empty = the empty hand, a busy hand is greyed
  for (let i = 0; i < 5; i++) {
    const w = c.pack[6 * page + i], g = c.packGfx[6 * page + i], r = R.boxes[0xa + i]; if (!r) continue;
    if (w) spr(iconFrame(ui, g), r.x, r.y, 'items');
    else if (page === 0 && i === 2) spr(item(BANK1), r.x, r.y, 'items');
    if (page === 0 && (i === 2 || i === 3) && ((i - 1) & c.busy)) spr(GHOST, r.x, r.y);
  }
  // word 5 of the page: chest armour (+0x2080A, LUT +0x270CA, 0 = the empty silhouette) on pages 0 / 1, the item icon at (254, 35) on page 2 (+0x20718)
  const w5 = c.pack[6 * page + 5], g5 = c.packGfx[6 * page + 5];
  if (page !== 2) spr(`armour${String(w5 ? inv.armourLut[g5] ?? 0 : 0).padStart(2, '0')}`, ARMOUR_AT.x, ARMOUR_AT.y, 'armour');
  else if (w5) spr(iconFrame(ui, g5), inv.page2Icon.x, inv.page2Icon.y, 'items');
  // containers (+0x15102): boxes 0x14-0x17 framed in 0x1A when open (else 0), the container or the empty picture of bank 1 (n + 1); box 0x18 is the chest
  for (let i = 0; i < 4; i++) {
    const r = R.equip[i]; if (!r) continue;
    ops.push({ k: 'fill', x: r.x - 1, y: r.y - 1, w: 26, h: 26, colour: c.openBox === i ? 0x1a : 0 });
    spr(c.boxes[i] ? iconFrame(ui, c.boxGfx[i]) : item(BANK1 + i + 1), r.x, r.y, 'items');
  }
  const r4 = R.equip[4];
  if (r4) { ops.push({ k: 'fill', x: r4.x - 1, y: r4.y - 1, w: 56, h: 26, colour: c.openBox === 4 ? 0x1a : 0 }); spr(inv.chest.frames[c.boxes[4] ? 1 : 0], inv.chest.x, inv.chest.y); }
  // the open container's cells (+0x11FDC): 16 - capacity cells stippled from the far end, the contents at their cell (byte +6)
  const open = c.openBox < 5 && c.boxes[c.openBox];
  const ghosts = open ? Math.max(0, 16 - c.boxCap) : 16;
  for (let i = 0; i < ghosts; i++) spr(GHOST, inv.ghost[i][0], inv.ghost[i][1]);
  if (open) for (const it of c.boxItems) { const r = R.pack[it.cell]; if (r) spr(iconFrame(ui, it.gfx), r.x, r.y, 'items'); }
  return ops;
}

/**
 * Screen mode 3 (the spell book of the spell-book character; `+0x1546C`): the right panel keeps the stone, caster tabs, name and memorised lines; the bottom 56 rows
 * are the book (0, 144) under mode 3's own copper colours, with a two-row divider in COLOR01 above it (+0x1E4CE). The book's text (the open page's spells in the four
 * rows) is placed inside the row regions (S_2) at +2, +2 in colour 1 (hyp: +0x152D8 not traced), the page strip (+0x20F36 at (222, 123)) and the open page's numeral
 * (+0x20F52 + 28 n) at their descriptors' dest (code), the page arrows are part of the stone panel art.
 */
export function spellBookOps(v: BcView, s: PanelState, L: PanelLayout, spellNames: readonly string[]): DrawOp[] {
  const ops: DrawOp[] = [], ui = L.ui;
  const spr = (frame: string, x: number, y: number) => ops.push({ k: 'sprite', atlas: 'ui', frame, x, y });
  const own = (frame: string) => { const f = ui.frames[frame]; if (f) spr(frame, f.x, f.y); };
  spr(ui.stonePanel.frame, ui.stonePanel.x, ui.stonePanel.y);
  for (let k = 1; k <= 3; k++) { const st = !v.party[k]?.alive ? 2 : k === s.sel ? 1 : 0; own(ui.tabs[k - 1][st]); }
  const c = v.party[s.sel];
  if (c) {
    shadowText(ops, c.name.slice(0, 13), 222, 14);
    c.slots.forEach((sp, i) => { if (sp !== 0xff && spellNames[sp]) shadowText(ops, spellNames[sp], L.spellLines[i].x, L.spellLines[i].y); });
  }
  own('d20F36');
  if (c) own(['d20F52', 'd20F6E', 'd20F8A', 'd20FA6', 'd20FC2'][c.page % 5]);
  ops.push({ k: 'fill', x: 0, y: ui.bookDivider.y, w: 320, h: ui.bookDivider.h, colour: ui.bookDivider.rgb });
  spr(ui.spellBook.frame, ui.spellBook.x, ui.spellBook.y);
  const page = c && v.book?.pages[c.page];
  if (page && page.owned && L.book) page.spells.slice(0, 4).forEach((sp, i) => {
    const r = L.book!.rows[i]; if (!r) return;
    ops.push({ k: 'text', text: spellNames[sp.id] ?? `SPELL ${sp.id}`, x: r.x + 2, y: r.y + 2, colour: BOOK_INK }, { k: 'text', text: `${sp.level}`, x: r.x + r.w - 8, y: r.y + 2, colour: BOOK_INK });
  });
  return ops;
}
/** palette index of the book's text: mode 3 loads COLOR00-15 from +0x1E560, 1 = 0x333 (hyp: the text routine of +0x152D8 is not traced) */
const BOOK_INK = 1;

export const SCREEN_COVERAGE = [
  { area: 'inventory: clear colour and areas, bevel fills, box frames, crest, face position, book corner, tab frames / mark, page crest, silhouettes, cell frames, stipple positions, vitals bars, chest', grade: 'code', note: 'S_1 +0x23F5C / +0x241BC / +0x24272 / +0x24340 / +0x240F4 / +0x23EFC tables' },
  { area: 'inventory: equipment words per page (+0x16 + 12 page + 2 i) in boxes 0xA-0xE, chest armour LUT, containers +0x3A, open container +0x44, contents by cell byte +6, capacity +0x10', grade: 'code' },
  { area: 'inventory: armour box at (250, 33) (screenshot-matched, not code), tab faces cut at (x - 4, y - 1), icon variants by item type (+0x3EBE switch)', grade: 'hyp' },
  { area: 'spell book: book art, its palette and divider, page strip and numeral', grade: 'code' },
  { area: 'spell book: row text placement, ink colour, level column', grade: 'hyp', note: '+0x152D8 not traced' },
] as const;
