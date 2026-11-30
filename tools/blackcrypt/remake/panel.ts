/**
 * Black Crypt's adventure screen around the 208x140 viewport, as draw operations (pure: no DOM). `panel-canvas.ts` paints them on the shell's picture.
 *
 * Where each position comes from (docs/blackcrypt/remake-plan.md "Panels"):
 *  - **region records** (the user's S_2, rules-tables.json `inputRegions`): the game's own draw code reads its rectangles out of the mode-1 region list, by record
 *    index, so the panel does too (looked up by region id here; `panel.test.ts` checks id and record index agree): portrait = region 0x3C + slot (record 0x11 + slot,
 *    +0x14956), name bar = 0x0A + slot (record 4 + slot, +0x14B76), hand boxes 0x14 / 0x1E / 0x28 / 0x32 (+1) (record 9 + 2 slot + hand, +0x14A3A), spell lines 0x50-0x54
 *    (list A4-0x774E record 3 + i, +0xFF32), inventory and spell-book cells (modes 2 / 3);
 *  - **draw tables and immediates of S_1** (read by `scripts/extract_adventure_ui.py` into the generated `data/adventure-ui.json`, never committed): stone side panel
 *    (+0x25C76), the bottom strip list (+0x2333A), gem stone (+0x23D0C), skull (+0x23D3A), arrow pad / options (descriptor dest), active-character marker (+0x234F4),
 *    character tabs (+0x23530), spell book (0, 144);
 *  - **offsets in the draw code, cited here**: the text placement relative to a region (name centred at x + 28 - 2 * len, y + 1; LV at +15, +18 width 2; AC at +37, +18
 *    width 3: +0x14B64..+0x14C8E), the HP bar (x - 4, y + 1, 2 x 22, length hp * 100 / max * 21 / 100 + 1: +0x17100..+0x171B4), the right-hand name and spell lines
 *    (two shadow passes at +1 / +2 in colour 0x15, then the text one row lower in 0x17: +0xFE80..+0xFF94), the colours (0x13 names, 0x17 numbers, 0x1B HP).
 * Everything else is marked `hyp` in `PANEL_COVERAGE`.
 */
import type { RegionLists, RegionRect } from '../rules-input';
import type { BcView } from './engine';
import { inventoryOps, spellBookOps } from './panel-screens';

/** the generated layout file (data/adventure-ui.json) */
export interface AdvUiData {
  frames: Record<string, { slot: number; w: number; h: number; x: number; y: number; flags: number }>;
  stonePanel: Placed; spellBook: Placed; strip: Placed[]; gem: Placed; skull: Placed[]; arrows: Placed; options: Placed;
  marker: { off: string; on: string; pos: { x: number; y: number }[] };
  tabs: string[][];
  bookDivider: { y: number; h: number; rgb: [number, number, number] };
  iconLut: number[];
  faces: string[];
  status: { icons: string[]; bit6: string; empty: [string, string]; pos: [number, number][][] };
  /** screen mode 1's copper gradient (+0x1E33E): per row of the two bands, COLOR26 / COLOR27 (24 rows) and COLOR19 (first 6 rows), as 12-bit words */
  gradient: { line0: number; bands: { y: number; c26: number[]; c27: number[]; c19: number[] }[] };
}
/** the 12-bit colour word mode 1's copper puts in register `idx` on screen row `y`, or null when the static palette holds (only 19, 26, 27 change) */
export function gradientWord(ui: Pick<AdvUiData, 'gradient'>, idx: number, y: number): number | null {
  for (const b of ui.gradient.bands) {
    const i = y - b.y;
    if (i < 0 || i >= b.c26.length) continue;
    if (idx === 26) return b.c26[i];
    if (idx === 27) return b.c27[i];
    if (idx === 19 && i < b.c19.length) return b.c19[i];
  }
  return null;
}
export interface Placed { frame: string; x: number; y: number }

export type Atlas = 'ui' | 'portraits' | 'items' | 'armour' | 'automap';
export type DrawOp =
  | { k: 'sprite'; atlas: Atlas; frame: string; x: number; y: number; /** draw only this sub-rectangle of the frame (frame-relative) */ src?: { x: number; y: number; w: number; h: number }; /** scaled to this size (the overview's hires tiles) */ dw?: number; dh?: number }
  | { k: 'text'; text: string; x: number; y: number; colour: number }
  | { k: 'fill'; x: number; y: number; w: number; h: number; colour: number | [number, number, number] };

/** the screen positions the panel draws at, resolved from the region lists (ids) and the generated layout */
export interface PanelLayout {
  ui: AdvUiData;
  portrait: Rect[]; nameBar: Rect[]; hands: [Rect, Rect][]; spellLines: Rect[];
  /** mode 2: equipment boxes 0x14-0x18, pack cells 0x1E-0x2D, character tabs 0-3, paperdoll / stats boxes */
  inv: { equip: Rect[]; pack: Rect[]; tabs: Rect[]; boxes: Record<number, Rect> } | null;
  /** mode 3: the four spell rows, page tabs, page arrows */
  book: { rows: Rect[]; tabs: Rect[]; arrows: Rect[] } | null;
}
export interface Rect { x: number; y: number; w: number; h: number }

const rectOf = (list: RegionRect[] | undefined, id: number): Rect => {
  const r = list?.find(q => q.id === id);
  if (!r) throw new Error(`region 0x${id.toString(16)} missing from the list`);
  return { x: r.x, y: r.y, w: r.w, h: r.h };
};

export function panelLayout(lists: RegionLists, ui: AdvUiData): PanelLayout {
  const m1 = lists.mode1;
  const slots = [0, 1, 2, 3];
  const HAND0 = [0x14, 0x1e, 0x28, 0x32];
  const inv = lists.mode2?.length ? {
    equip: [0x14, 0x15, 0x16, 0x17, 0x18].map(id => rectOf(lists.mode2, id)),
    pack: Array.from({ length: 16 }, (_, i) => rectOf(lists.mode2, 0x1e + i)),
    tabs: [0, 1, 2, 3].map(id => rectOf(lists.mode2, id)),
    boxes: Object.fromEntries([5, 6, 7, 0xa, 0xb, 0xc, 0xd, 0xe, 0xf, 0x10, 0x11].map(id => [id, rectOf(lists.mode2, id)])),
  } : null;
  const book = lists.mode3?.length ? {
    rows: [0, 1, 2, 3].map(id => rectOf(lists.mode3, id)),
    tabs: [0x1f, 0x20, 0x21, 0x22, 0x23].map(id => rectOf(lists.mode3, id)),
    arrows: [0x28, 0x29].map(id => rectOf(lists.mode3, id)),
  } : null;
  return {
    ui,
    portrait: slots.map(s => rectOf(m1, 0x3c + s)),
    nameBar: slots.map(s => rectOf(m1, 0x0a + s)),
    hands: slots.map(s => [rectOf(m1, HAND0[s]), rectOf(m1, HAND0[s] + 1)] as [Rect, Rect]),
    spellLines: [0, 1, 2, 3, 4].map(i => rectOf(m1, 0x50 + i)),
    inv, book,
  };
}

/** what the panel reads besides the engine View: the input state words the dispatcher owns (rules-input `InputState`) and per-frame UI flashes */
export interface PanelState {
  mode: number;
  /** A4+0x1E72: options panel (camp / game menu) instead of the arrow pad */
  options: number;
  /** A4+0x1A14: the spell-book character (1..3; 0 = none) */
  sel: number;
  /** A4+0x1A16: the current character (inventory / spell book) */
  cur: number;
  /** A4+0x1A24: the active character (the marker) */
  active: number;
  /** A4+0x1E74: screen slot -> character */
  order: number[];
  /** the arrow button being flashed (+0xDA6C: index into the six highlight descriptors), null = none */
  flash: number | null;
}

/** the game's colour numbers (palette indices) the panel uses */
export const COL = { name: 0x13, shadow: 0x15, text: 0x17, hp: 0x1b, black: 0 } as const;
/** an item's icon: the 236-byte LUT of +0x20674 by gfx number (item bank 0, slot $D4); the empty hand box draws bank-1 record 0 = icon 175 (+0x14ABE -> +0x2062C(0) reads slot $D8) */
export const iconFrame = (ui: AdvUiData, gfx: number) => `item${String(ui.iconLut[gfx & 0xff] ?? 0).padStart(3, '0')}`;
/** the number formatter +0x28012: right-aligned in `width` with spaces */
export const fmtNum = (v: number, width: number) => String(Math.max(0, v)).padStart(width, ' ');
/** +0x17100..+0x1714E: the HP bar length in pixels (1..22) */
export const hpBarLen = (hp: number, max: number) => (max > 0 ? Math.floor((Math.trunc((hp * 100) / max) * 21) / 100) + 1 : 1);

export const tile = (n: number) => `tile_${n}`;

/** the bottom strip and the right panel of screen mode 1 (the adventure screen) */
export function adventureOps(v: BcView, s: PanelState, L: PanelLayout, spellNames: readonly string[]): DrawOp[] {
  const ui = L.ui, ops: DrawOp[] = [];
  const sprite = (p: Placed, atlas: Atlas = 'ui') => ops.push({ k: 'sprite', atlas, frame: p.frame, x: p.x, y: p.y });
  sprite(ui.stonePanel);
  for (const p of ui.strip) sprite(p);
  // gem stone and its centre: the facing letter N / E / S / W with a compass (A4+0x1E28, +0x148F6 -> +0x23CF4(facing)), else the skull (state 4, hyp: initial A5+0x4A2)
  sprite(ui.gem); sprite(ui.skull[v.compass ? v.pose.facing & 3 : 4]);
  sprite(s.options ? ui.options : ui.arrows);
  if (s.flash !== null && !s.options) {
    const f = ui.frames[ARROW_FLASH[s.flash]]; if (f) ops.push({ k: 'sprite', atlas: 'ui', frame: ARROW_FLASH[s.flash], x: f.x, y: f.y });
  }
  const held = v.held > 0;
  for (let slot = 0; slot < 4; slot++) {
    const ch = s.order[slot] ?? slot, c = v.party[ch]; if (!c) continue;
    const pr = L.portrait[slot], nb = L.nameBar[slot];
    const name = c.name.slice(0, 13);
    if (c.alive) {
      ops.push({ k: 'sprite', atlas: 'portraits', frame: tile(c.portrait), x: pr.x, y: pr.y });
      const m = ui.marker.pos[slot]; ops.push({ k: 'sprite', atlas: 'ui', frame: ch === s.active ? ui.marker.on : ui.marker.off, x: m.x, y: m.y });
      for (let h = 0; h < 2; h++) {
        const box = L.hands[slot][h], gfx = c.handGfx[h], busyBit = 2 - h;
        if (c.hands[h]) ops.push({ k: 'sprite', atlas: 'items', frame: iconFrame(ui, gfx), x: box.x, y: box.y });
        else if (h === 1) ops.push({ k: 'sprite', atlas: 'items', frame: 'item175', x: box.x, y: box.y });
        if ((c.busy & busyBit) || held) ops.push({ k: 'sprite', atlas: 'ui', frame: GHOST, x: box.x, y: box.y });
      }
      ops.push({ k: 'text', text: name, x: nb.x + 0x1c - 2 * name.length, y: nb.y + 1, colour: COL.name });
      ops.push({ k: 'text', text: fmtNum(c.level, 2), x: nb.x + 0x0f, y: nb.y + 0x12, colour: COL.text });
      ops.push({ k: 'text', text: fmtNum(c.ac, 3), x: nb.x + 0x25, y: nb.y + 0x12, colour: COL.text });
      statusOps(ops, ui, slot, c.status);
      const len = hpBarLen(c.hp, c.maxHp), bx = nb.x - 4, by = nb.y + 1;
      ops.push({ k: 'fill', x: bx, y: by, w: 2, h: 22, colour: COL.black }, { k: 'fill', x: bx, y: by + 22 - len, w: 2, h: len, colour: COL.hp });
    } else {
      // dead (+0x14C9C): face record 7 at the portrait (the tombstone panel +0x233CC is not drawn: hyp gap), the name centred on the 40-px plate
      ops.push({ k: 'sprite', atlas: 'ui', frame: ui.faces[7], x: pr.x, y: pr.y });
      ops.push({ k: 'text', text: name, x: nb.x + 0x28 - 2 * name.length - 0x14, y: nb.y + 1, colour: COL.name });
    }
  }
  // right panel (+0xFDD8): the three caster tabs, then the spell-book character's name and memorised lines
  for (let c = 1; c <= 3; c++) {
    const st = !v.party[c]?.alive ? 2 : c === s.sel ? 1 : 0;
    const fr = ui.tabs[c - 1][st], f = ui.frames[fr]; if (f) ops.push({ k: 'sprite', atlas: 'ui', frame: fr, x: f.x, y: f.y });
  }
  const caster = s.sel ? v.party[s.sel] : undefined;
  if (caster) {
    shadowText(ops, caster.name.slice(0, 13), 222, 14);
    caster.slots.forEach((sp, i) => { if (sp !== 0xff && spellNames[sp]) shadowText(ops, spellNames[sp], L.spellLines[i].x, L.spellLines[i].y); });
  }
  return ops;
}
/** the status-icon bar +0x245E2(slot, mask) (called from +0xFD40): icon i where bit i is set, else the empty box; bit 6 over position 5 */
export function statusOps(ops: DrawOp[], ui: AdvUiData, slot: number, mask: number) {
  const pos = ui.status.pos[slot]; if (!pos) return;
  for (let i = 5; i >= 0; i--) ops.push({ k: 'sprite', atlas: 'ui', frame: mask & (1 << i) ? ui.status.icons[i] : ui.status.empty[slot === 4 ? 1 : 0], x: pos[i][0], y: pos[i][1] });
  if (mask & 0x40) ops.push({ k: 'sprite', atlas: 'ui', frame: ui.status.bit6, x: pos[5][0], y: pos[5][1] });
}
/** +0xFE80 / +0xFF54: two passes at (x+1, y), (x+2, y) in 0x15, then (x, y+1) in 0x17 */
export function shadowText(ops: DrawOp[], text: string, x: number, y: number) {
  ops.push({ k: 'text', text, x: x + 1, y, colour: COL.shadow }, { k: 'text', text, x: x + 2, y, colour: COL.shadow }, { k: 'text', text, x, y: y + 1, colour: COL.text });
}

/** the six arrow-press highlights (+0x23230: descriptor +0x2325E + 28 n, drawn at their own dest) */
const ARROW_FLASH = ['d2325E', 'd2327A', 'd23296', 'd232B2', 'd232CE', 'd232EA'];
/** the stipple a busy or held hand box is covered with (+0x23E9C -> descriptor +0x23EB2, "Ghost") */
const GHOST = 'd23EB2';

/** the panel for the screen mode now (the viewport stays the walker's) */
export function panelOps(v: BcView, s: PanelState, L: PanelLayout, spellNames: readonly string[]): DrawOp[] {
  if (s.mode === 2) return inventoryOps(v, s, L);
  if (s.mode === 3) return spellBookOps(v, s, L, spellNames);
  return adventureOps(v, s, L, spellNames);
}

export const PANEL_COVERAGE = [
  { area: 'adventure screen art: stone panel, bottom strip, gem, skull, arrow pad / options, marker, caster tabs', grade: 'code', note: 'S_1 draw tables and descriptor dests (scripts/extract_adventure_ui.py)' },
  { area: 'portraits, hand boxes, names, LV / AC, spell lines positions', grade: 'code', note: 'region records the draw code reads (S_2), offsets cited in panel.ts' },
  { area: 'HP bar', grade: 'code', note: '+0x17100..+0x171B4; the per-line COLOR19/26/27 copper gradient of mode 1 is not reproduced (static palette)' },
  { area: 'dead character tombstone (+0x233CC), status icons (+0xFD40 / +0xA463A), damage splat in a hand box (+0x233B6), skull animation (A5+0x4A2), gem slide', grade: 'open' },
  { area: 'inventory screen (mode 2)', grade: 'hyp', note: 'cells at their region rects (S_2); background colours, the vitals columns and which pack word sits in which cell are hyp' },
  { area: 'spell book (mode 3)', grade: 'hyp', note: 'book art at (0, 144) and its palette (copper +0x1E4CE) code; row text placement, colours and the page-tab art choice hyp' },
] as const;
