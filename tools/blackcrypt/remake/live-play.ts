/**
 * Glue between the engine and the walker view: `createBcLive` builds the `BlackCryptLive` plug (live entity source, monster and effect overlay, hotspot -> command)
 * that both the browser shell and the headless renderer attach with `BlackCryptView.setLive`. UI-free; the only inputs are the engine state getter and the loaded banks.
 */
import { resolveFrameName, type PieceBankLookup, type Pose, type DrawItem, type EntityRecord } from '@seer-project/dungeon';
import type { DrawnHotspot } from './ui';
import type { BlackCryptLive } from '../../walker/games';
import { BcEngine, type BcState, type BcCmd } from './engine';
import { CELL, OBJ } from '../rules-spell9';
import { DIRS } from '../bc-sim';
import { MonsterSprites, EffectTracker, entityFromRaw, monsterItems, effectItems, type BcEventLike, type MonsterGroup, type FrameInfo } from './live-scene';
import { DoorSlide, parseDoorScript, leafFor, leafItems, withoutFrontLeaf, type DoorAnimTable } from './door-anim';
import { cropToViewport } from './live-scene';
import { floorItemsInView, singleWall, type FloorItemTables } from '../rules-flooritem';
import { monstersInView, type MonsterViewTables, type MonsterLevel, type MonsterDesc, type MonsterRec } from '../rules-monsterview';
import type { PieceBank, SlotTableFile } from '@seer-project/dungeon';
import { bossBackdrop, type MonsterFxTables } from '../rules-monsterfx';
import type { EffectsJson } from './feedback-view';
import { switchDraw, panelDraw, SWITCH_FRAMES, type WallPieceTables } from '../rules-wallpiece';

export interface BcLiveOptions {
  state: () => BcState;
  banks: PieceBankLookup;
  groups: MonsterGroup[];
  getPose: () => Pose;
  /** a click on a door / lever hotspot through the package's own pick (legacy path; the front ends now route clicks through ui.ts and leave this unset) */
  onCommand?: (c: BcCmd) => void;
  /** effect sprite frames (BCSPEED atlas names); defaults are a guess at "hit" and "cast" (hyp) */
  effectFrames?: { hit: string[]; cast: string[] };
  /** draw a flash over a monster hit by a swing (default off: the game draws nothing on the monster, only the splat and number in the hand box, game-rules 25) */
  hitFlash?: boolean;
  /** the door slide table (`data/door-anim.json`, generated from the user's S_1 by `door-anim-build.ts`); absent = doors switch state without a slide */
  doorAnim?: DoorAnimTable | null;
  /** the floor-item drawers' tables (rules-tables.json `floorItem`, from the user's S_1); absent = the package's own floor items (one anchor per square) stay */
  floorItems?: FloorItemTables | null;
  /** the view's mirror flag A5+0x48F (starts the scatter counters at 4); default off */
  mirror?: () => boolean;
  /** the monster drawer's tables (rules-tables.json `monsterView`: the S_1 tables and the 13 level tables of the user's bcdfb..bcdfn); absent = the old placement (hyp tiers) */
  monsterView?: MonsterViewData | null;
  /** the view's slot table (gfx 0xB9's wall pieces) */
  slots?: () => SlotTableFile | null;
  /** Estoroth's stage-4 backdrop (rules-tables.json `monsterFx` and the user's `bcspeed-effects.json`); absent = he is drawn plain at stage 4 */
  bossFx?: BossFx | null;
  /** wall switches, fountains and special panels; absent = not drawn, and so not clickable */
  wallPieces?: WallPieceArt | null;
}
/** `tables`: rules-tables.json `wallPiece`; `effects`: bcspeed-effects.json (the water); `panels`: special-panels.json (where each level's insets go) */
export interface WallPieceArt { tables: WallPieceTables; effects: EffectsJson | null; panels: SpecialPanels | null }
export interface SpecialPanels { levels: { level: number; descriptors: { k: number; src: number; x: number; y: number }[] }[] }
export interface BossFx { tables: MonsterFxTables; effects: EffectsJson | null }
export interface MonsterViewData { tables: MonsterViewTables | null; levels: (MonsterLevel | null)[] }
/** a dying monster the picture still shows (the death routine's first redraw, game-rules 34.4) */
export type MonsterGhost = MonsterRec & { x: number; y: number };

export const FLOOR_ITEM_BANK = 'dungeon-floor-items';
/**
 * The view list with the package's floor items (one anchor per square) replaced by the game's: `floorItemsInView` (game-rules 33: the corner drawer +0x21C84 and the
 * alcove item +0x218FA, harness; the builder's order, code) as draw items of their square's depth in drain order, clipped to the 208 x 140 view (hyp: the blit's clip
 * path +0x24D46). Their painter's order against the other props of the same depth follows the package's (walls, then props in list order; hyp).
 */
export function withFloorItems(base: DrawItem[], T: FloorItemTables, st: BcState, banks: PieceBankLookup, mirror: boolean, bank = FLOOR_ITEM_BANK): DrawItem[] {
  const b = banks[bank];
  const out = base.filter(it => it.propType !== 'floor-item');
  if (!b) return out;
  const a = st.sim.a, f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3], x0 = a.w(0x1742), y0 = a.w(0x1740);
  for (const d of floorItemsInView(T, a, mirror ? 4 : 0)) {
    const frame = `floor${String(d.group).padStart(2, '0')}-d${d.size}`;
    if (!b.hasFrame(frame)) continue;
    const c = cropToViewport(b.frame(frame), d.x, d.y); if (!c) continue;
    const cellX = x0 + d.depth * fx + d.lateral * rx, cellY = y0 + d.depth * fy + d.lateral * ry;
    const item: DrawItem = { kind: 'prop', depth: d.depth, lateral: d.lateral, propType: 'floor-item', cellX, cellY, bank, frame, blend: 'mask', ...c,
      entityHandle: `live:${st.map}:${cellY}:${cellX}:${d.obj}`,
      origin: `bcdft S_1+0x${d.alcove ? '218FA' : '21C84'} (object #${d.obj}, dir ${d.dir}, sprite floor${d.group}-d${d.size} at (${d.x}, ${d.y}))` };
    PRIO.set(item, d.prio); out.push(item);
  }
  return out;
}

/** the hotspot codes the alcove / plaque drawers write (game-rules 17.3) */
const WALL_PIECES: Record<number, { kind: 'alcove' | 'plaque'; code: number }> = { 0x16: { kind: 'alcove', code: 0x69 }, 0x20: { kind: 'plaque', code: 0x6a }, 0x21: { kind: 'plaque', code: 0x6f } };
/**
 * The alcoves and plaques on the walls they belong to. The kinds 8 / 9 handler `+0x2806` (game-rules 33.3, harness) takes dir = (wall bit - facing) & 3, 0 = the wall faced; the
 * package subtracts one more and so drew each on the wall to the left of its own, where neither the click rule (`+0x11BE6`: position nibble = 0x10 << facing) nor the items lying in
 * it (`+0x218FA`) agree with it. Here the package's are left out and the view's own slots (`prop:alcove:<lateral>:<depth>:<dir>`) are used with the game's dir, from the live chains.
 */
export function withWallPieces(base: DrawItem[], st: BcState, slots: SlotTableFile): DrawItem[] {
  const out = base.filter(it => it.propType !== 'alcove' && it.propType !== 'plaque');
  const a = st.sim.a, f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3], x0 = a.w(0x1742), y0 = a.w(0x1740);
  for (let depth = 2; depth >= 0; depth--) for (const lateral of [-1, 1, 0]) {
    const cellX = x0 + depth * fx + lateral * rx, cellY = y0 + depth * fy + lateral * ry;
    if (cellX < 0 || cellY < 0 || cellX > 63 || cellY > 63) continue;
    for (const id of st.sim.chain(cellX, cellY)) {
      const o = OBJ(id), b4 = a.b(o + 4), w = a.b(o) & 0x80 ? undefined : WALL_PIECES[a.b(o + 5)];
      if (!w || !singleWall(b4)) continue;
      const dir = (Math.log2((b4 & 0xf0) >> 4) - f) & 3;
      for (const draw of slots.slots[`prop:${w.kind}:${lateral}:${depth}:${dir}`]?.draws ?? [])
        out.push({ ...draw, kind: 'prop', depth, lateral, propType: w.kind, cellX, cellY, entityHandle: `live:${st.map}:${cellY}:${cellX}:${id}`, hotspot: { code: w.code }, origin: `bcdft S_1+0x2806 (${w.kind} #${id}, dir ${dir})` } as DrawItem);
    }
  }
  return out;
}

export const PANEL_BANK = 'special-panels';
/**
 * The wall switches (type 0x1D), and the fountain or special panel one square ahead (type 0x1F), by the game's drawers (game-rules 37, harness), from the live chains. `tick` turns the
 * water: the game turns it in its own tick through the object's words +0x10 / +2 (`+0x121E`, a random shift every fourth step); here that is presentation only, so neither the
 * save nor the game's random numbers depend on what is on the screen.
 */
export function withSwitchesAndPanels(base: DrawItem[], W: WallPieceArt, st: BcState, banks: PieceBankLookup, tick: number): DrawItem[] {
  const a = st.sim.a, f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3], x0 = a.w(0x1742), y0 = a.w(0x1740), alt = (W.tables.tileset[st.map - 1] ?? 0) !== 0;
  const tiles = Object.keys(banks).find(b => b.startsWith('dungeon-bcdf')); if (!tiles) return base;
  const out = [...base];
  const put = (bank: string, frame: string, x: number, y: number, at: Pick<DrawItem, 'depth' | 'lateral' | 'propType' | 'cellX' | 'cellY' | 'entityHandle'>, code: number | null, origin: string) => {
    const b = banks[bank]; if (!b?.hasFrame(frame)) return;
    const c = cropToViewport(b.frame(frame), x, y); if (!c) return;
    out.push({ kind: 'prop', ...at, bank, frame, blend: 'mask', ...c, ...(code === null ? {} : { hotspot: { code } }), origin: `bcdft S_1+0x${origin}` } as DrawItem);
  };
  for (let depth = 3; depth >= 0; depth--) for (const lateral of [-1, 1, 0]) {
    const cellX = x0 + depth * fx + lateral * rx, cellY = y0 + depth * fy + lateral * ry;
    if (cellX < 0 || cellY < 0 || cellX > 63 || cellY > 63) continue;
    for (const id of st.sim.chain(cellX, cellY)) {
      const o = OBJ(id), type = a.b(o + 5), b4 = a.b(o + 4); if (a.b(o) & 0x80) continue;
      const at = { depth, lateral, propType: 'wall-switch', cellX, cellY, entityHandle: `live:${st.map}:${cellY}:${cellX}:${id}` };
      if (type === 0x1d && singleWall(b4) && !((a.b(o + 0xb) >> 1) & 1)) {
        const dir = (Math.log2((b4 & 0xf0) >> 4) - f) & 3;
        switchDraw(W.tables, a.w(o), depth, lateral, dir, a.w(o + 8), alt).forEach((b, i) => put(tiles, SWITCH_FRAMES[b.desc], b.x, b.y, at, i === 0 && depth === 0 && lateral === 0 && dir === 0 ? 0x6d : null, `2040E (switch #${id})`));
      } else if (type === 0x1f) {
        const d = panelDraw({ w2: a.w(o + 2), b7: a.b(o + 7), wE: a.w(o + 0xe), w10: a.w(o + 0x10) }, depth, lateral); if (!d) continue;
        const open = ((((a.w(CELL(x0, y0)) << 16) | a.w(CELL(x0, y0) + 2)) >>> 0) & (0x1000 << f)) === 0, p = { ...at, propType: 'panel' };   // behind a wall it is painted over, and not to be clicked
        put(tiles, 'panel-top', 64, 9, p, null, '25340');
        if (d.panel) put(PANEL_BANK, `m${st.map}_panel`, 64, 38, p, open ? 0x6e : null, '25340'); else put(tiles, 'fountain', 64, 38, p, open ? 0x6e : null, '25340');
        const desc = W.panels?.levels.find(l => l.level === st.map)?.descriptors ?? [];
        for (const k of d.insets) if (desc[k]) put(PANEL_BANK, `m${st.map}_inset${desc.findIndex(q => q.src === desc[k].src)}`, desc[k].x, desc[k].y, p, null, '253A6');
        const groups = d.water ? W.effects?.effects.find(e => e.index === d.water!.effect)?.groups ?? [] : [];
        if (groups.length) for (const q of groups[tick % groups.length]) put('bcspeed', `gfk${String(q.gfkRecord).padStart(2, '0')}_f${q.gfkFrame}`, (q.x & 0xff) - 10 + ((Math.floor(tick / groups.length) * 7) % 10), q.y & 0xff, p, null, '2558C (water)');
      }
    }
  }
  return out;
}

/** the list priority of a draw item (game-rules 33.1 / 34.2): ours from the builder, the package's props by their kind's priority */
const PRIO = new WeakMap<DrawItem, number>();
/** the drain-loop priority of the package's prop kinds (the builder +0x2D46: plates kind 4 0x80, alcove / plaque kinds 8 / 9 0x5A, the door frame kind 11 0x3C, stairs 0x3B (kind 12,
 * hyp), the door lock / switch kinds 2 / 3 0x32; code) */
const PROP_PRIO: Record<string, number> = { 'floor-plate': 0x80, alcove: 0x5a, plaque: 0x5a, 'wall-switch': 0x59, panel: 0x3b, door: 0x3c, stairs: 0x3b, 'door-switch': 0x32, 'door-lock': 0x32 };
/**
 * The game's painter's order on the package's sort (depth far first, then side / front / prop, stable): the drain visits the squares of a depth as lateral -1, +1, 0, each
 * square's walls then its props by priority (game-rules 33.1, 34.2). The package draws a depth's walls before every prop of it, so a monster or item on a lateral square went
 * over the centre square's side wall; here a lateral square's pieces are moved half (-1) or a quarter (+1) of a depth back, and the props are put in priority order.
 */
export function inListOrder(items: DrawItem[]): DrawItem[] {
  const out = items.map(it => (it.lateral === -1 || it.lateral === 1) && Number.isInteger(it.depth) ? { ...it, depth: it.depth + (it.lateral === -1 ? 0.5 : 0.25) } : it);
  items.forEach((it, i) => { if (out[i] !== it && PRIO.has(it)) PRIO.set(out[i], PRIO.get(it)!); });
  const prio = (it: DrawItem) => PRIO.get(it) ?? PROP_PRIO[it.propType ?? ''] ?? 0x40;
  // the package's sort is stable on (depth, kind): the props only need to be in priority order among themselves (Array.sort is stable)
  return [...out.filter(it => it.kind !== 'prop'), ...out.filter(it => it.kind === 'prop').sort((p, q) => prio(q) - prio(p))];
}
/** the floor items' priorities for `inListOrder` */

/** a sprite's top-left (x, y) clipped to the 208 x 140 view (+0x24D46, the clip path of every monster and floor-item blit: flag bit 0 of the descriptor, game-rules 34.2); mirrored, the
 * source columns are taken from the other side */
export function cropMirrored(rect: { x: number; y: number; w: number; h: number }, dx: number, dy: number, mirror: boolean) {
  const c = cropToViewport(rect, dx, dy); if (!c || !mirror) return c;
  const left = c.destX - dx;
  return { ...c, srcX: rect.x + rect.w - left - c.srcW };
}
export const MONSTER_BANK = 'monsters', STONE_BANK = 'monsters-stone';
export const monsterFrame = (map: number, d: MonsterDesc) => `m${map}_off${d.src}_${d.w}x${d.h}`;
/**
 * The grey copy's bank (+0x22B8A / +0x27F5E: every colour index c drawn as T[c]): the monster bank with its indices remapped. The bank's indices are the tileset's EHB palette
 * (reindexed at load), taken as the game's colour numbers (hyp where two colours share one RGB: the reindex picked the lower). PieceBank has no public constructor for this,
 * so the copy is made on its prototype with the index plane replaced.
 */
export function stoneBank(b: PieceBank, T: number[]): PieceBank | null {
  if (b.palette.length < 64) return null;
  const index = Uint8Array.from(b.index, v => (v < 64 ? T[v] : v));
  return Object.assign(Object.create(Object.getPrototypeOf(b)) as PieceBank, b, { index });
}
/**
 * The game's monsters as draw items (game-rules 34: `monstersInView`, the kind-13 handler +0x25B0 and its drawers, harness): the level table's descriptor named as the
 * monster atlas frame `m<map>_off<src>_<w>x<h>`, mirrored with flag 0x0400, at the blit's top-left, clipped to the view; a hp <= 0 record (a dying monster's first redraw)
 * from the grey bank; gfx 0xB9's wall pieces from the view's slots.
 */
export function withMonsters(base: DrawItem[], M: MonsterViewData, st: BcState, banks: PieceBankLookup, ghosts: MonsterGhost[] = [], slots: SlotTableFile | null = null, bossFx: BossFx | null = null, hidden: readonly number[] = []): DrawItem[] {
  const L = M.levels[st.map - 1], T = M.tables;
  if (!L || !T) return base;
  const out = [...base];
  const a = st.sim.a, f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3], x0 = a.w(0x1742), y0 = a.w(0x1740);
  if (!banks[STONE_BANK] && banks[MONSTER_BANK]) { const sb = stoneBank(banks[MONSTER_BANK], T.stone); if (sb) (banks as Record<string, PieceBank>)[STONE_BANK] = sb; }
  for (const m of monstersInView(T, L, a, ghosts, hidden)) {
    const cellX = x0 + m.depth * fx + m.lateral * rx, cellY = y0 + m.depth * fy + m.lateral * ry;
    // Estoroth at stage 4 on (1, 0): the kind-13 handler fills the rectangle and draws the vortex group right before his sprite, so they take his place in the list (game-rules
    // 35.2, harness; 35.6: what the list draws after him, the rest of his square by priority and the party's own square, goes over them)
    if (m.boss && bossFx) for (const it of bossBackdropItems(bossFx, a, banks, m.depth, m.lateral, cellX, cellY)) { PRIO.set(it, m.prio); out.push(it); }
    // gfx 0xB9 (map 7's wall monster) is drawn as wall pieces through +0x22C78 (d0 = lateral -1..1: the front-wall row, 3 / 4: the left / right side wall; d1 = depth), the
    // package's own `front:` / `side:` slots (the mirror toggle's overrides are not applied here: hyp); its attack pose is a sprite
    for (const [d0, d1] of m.walls) {
      const key = d0 === 3 ? `side:L:${d1}` : d0 === 4 ? `side:R:${d1}` : `front:${d0}:${d1}`, slot = slots?.slots[key];
      for (const draw of slot?.draws ?? []) out.push({ ...draw, kind: d0 >= 3 ? 'side' : 'front', depth: d1, lateral: d0 >= 3 ? 0 : d0, ...(d0 >= 3 ? { side: d0 === 3 ? 'L' as const : 'R' as const } : {}), cellX, cellY,
        origin: `bcdft S_1+0x220F0 (gfx 0xB9 monster #${m.obj}: wall piece ${key})` } as DrawItem);
    }
    for (const b of m.blits) {
    const bank = b.kind === 'stone' ? STONE_BANK : MONSTER_BANK, bk = banks[bank], d = L.desc[b.desc];
    const frame = monsterFrame(st.map, d);
    if (!bk || !bk.hasFrame(frame)) continue;
    const c = cropMirrored(bk.frame(frame), b.x, b.y, b.mirror); if (!c) continue;
    const item: DrawItem = { kind: 'prop', depth: m.depth, lateral: m.lateral, propType: 'monster', cellX, cellY,
      bank, frame, blend: 'mask', ...(b.mirror ? { mirrorX: true } : {}), ...c,
      origin: `bcdft S_1+0x${b.kind === 'square' ? '220F0' : b.kind === 'attack' ? '221C0' : '22B8A'} (${m.ghost ? 'dying ' : ''}monster #${m.obj}, descriptor ${b.desc} at (${b.x}, ${b.y}))` };
    PRIO.set(item, m.prio); out.push(item);
    }
  }
  return out;
}

export const FILL_BANK = 'bc-fill';
/** a bank of one frame `fill` (w x h, every pixel colour `colour` of the tileset palette, opaque): the fill +0x2139E as a draw item. PieceBank has no public constructor for
 *  this, so it is made on the template's prototype (as `stoneBank`) */
export function fillBank(tmpl: PieceBank, w: number, h: number, colour: number): PieceBank {
  return Object.assign(Object.create(Object.getPrototypeOf(tmpl)) as PieceBank, { width: w, height: h, index: new Uint8Array(w * h).fill(colour), mask: new Uint8Array(w * h).fill(1),
    palette: tmpl.palette, frames: new Map([['fill', { x: 0, y: 0, w, h }]]) });
}
/**
 * Estoroth's backdrop as draw items, in the handler's order: the rectangle +0x214B4(x, y, w, h, colour) and group A4+0x1A20 of BCSPEED.EFF effect 0x5D (+0x2558C), each
 * record a 16 x 16 GFK sprite at (x, y) (rules-rune.ts effectGroup's convention); none unless he stands on (1, 0) at stage 4 (`bossBackdrop`, harness).
 */
export function bossBackdropItems(B: BossFx, a: BcState['sim']['a'], banks: PieceBankLookup, depth: number, lateral: number, cellX: number, cellY: number): DrawItem[] {
  const bd = bossBackdrop(B.tables, a, 0x80c5, depth, lateral), tmpl = banks[MONSTER_BANK];
  if (!bd || !tmpl) return [];
  const [x, y, w, h, colour] = bd.fill, key = `${FILL_BANK}:${w}x${h}:${colour}`;
  if (!banks[key]) (banks as Record<string, PieceBank>)[key] = fillBank(tmpl, w, h, colour);
  const at = { kind: 'prop' as const, depth, lateral, propType: 'monster', cellX, cellY, blend: 'mask' as const };
  const out: DrawItem[] = [];
  const c = cropToViewport({ x: 0, y: 0, w, h }, x, y);
  if (c) out.push({ ...at, bank: key, frame: 'fill', ...c, origin: `bcdft S_1+0x214B4 (Estoroth's backdrop: (${x}, ${y}) ${w} x ${h} in colour ${colour})` });
  const fxb = banks['bcspeed'], g = B.effects?.effects.find(e => e.index === bd.effect)?.groups[bd.group];
  if (fxb && g) for (const p of g) {
    const name = `gfk${String(p.gfkRecord).padStart(2, '0')}_f${p.gfkFrame}`;
    if (!fxb.hasFrame(name)) continue;
    const cc = cropToViewport(fxb.frame(name), p.x & 0xff, p.y & 0xff); if (!cc) continue;
    out.push({ ...at, bank: 'bcspeed', frame: name, ...cc, origin: `bcdft S_1+0x2558C (effect 0x${bd.effect.toString(16)}, group ${bd.group})` });
  }
  return out;
}

export interface BcLive extends BlackCryptLive {
  /** dying monsters the picture shows during the death routine's first wipe (set and cleared by the view) */
  ghosts: MonsterGhost[];
  /** monsters the picture leaves out while a wipe plays (VM op 0x0A's first wipe: the records are unlinked from both squares then; set and cleared by the view) */
  hidden: number[];
  /** feed one tick's engine events (spawns effects); call before `refresh` */
  feed(events: BcEventLike[]): void;
  /** advance the effect timers one tick */
  tick(): void;
  readonly effects: ReturnType<EffectTracker['tick']>;
  /** advance real time (the door slide runs one script step per PAL vblank); true when the picture changed and the view needs `refreshLive` */
  advance(dtMs: number): boolean;
  /** a door slide is playing: the game is inside the door click (blocked), the front ends hold input off meanwhile */
  readonly animating: boolean;
  /** the slide in progress (tests, debug) */
  readonly slide: DoorSlide | null;
}

/** the party's square bits under which the click skips the slide (`+0x1124C`: bit 29 dark; `+0x11258`: level 5 or the water re-tint, `+0x2D8E` sets it from bit 31 except on level 3; hyp for the level numbering) */
export function slideSkipped(cell: number, map: number): boolean {
  if ((cell >>> 29) & 1) return true;
  if (map === 5) return true;
  return map !== 3 && ((cell >>> 31) & 1) === 1;
}

/**
 * The hotspots the view builder drew this frame (`DrawItem.hotspot`, the package's per-piece codes) with each piece's destination rectangle, resolved the way the
 * package's own `pickHotspot` sizes it (srcW/srcH, else the bank frame). Input for `ui.ts` `frameHotspots`, which picks the game's three per-frame slots.
 */
export function drawnHotspots(items: readonly DrawItem[], banks: PieceBankLookup, tick: number): DrawnHotspot[] {
  const out: DrawnHotspot[] = [];
  for (const it of items) {
    if (!it.hotspot) continue;
    const bank = banks[it.bank]; if (!bank) continue;
    let name: string;
    try { name = resolveFrameName(it.frame, tick, it.cellX !== undefined && it.cellY !== undefined ? { x: it.cellX, y: it.cellY } : undefined); } catch { continue; }
    if (!bank.hasFrame(name)) continue;
    const f = bank.frame(name);
    out.push({ code: it.hotspot.code, depth: it.depth, lateral: it.lateral, x: it.destX, y: it.destY, w: it.srcW ?? f.w, h: it.srcH ?? f.h });
  }
  return out;
}

/**
 * The pulled door chain. The game draws a door switch (structure type 0x0F) from its own record word +2 (S_1 `+0x2ACC`..`+0x2B2A`): 0 = the hanging chain at
 * depths 1-3 (`+0x25F9E`, descriptors `+0x26000` records 0-2), 1 = the long pulled chain `pull-chain-0` (16x38, `+0x26100`, record 3) drawn ONLY for the
 * switch directly in front (depth 1, lateral 0), at the same top-left as the hanging one on the reachable side ((158, 50), `+0x26136`). The party door click
 * `+0x1110A` (harness, `rules-action.ts doorClick`) sets +2 = 1, redraws the viewport (`+0x2D46`) and flips, changes the door, plays the slide (`door-anim.ts`),
 * then clears +2 (`+0x114DC`) and redraws + flips again (`+0x114E0` / `+0x114EA`, code). So the pulled chain is on screen for the click's first flip and the whole
 * slide, and the hanging chain is back on the click's last redraw. (Correction: an earlier reading had no redraw after the clear and latched the pulled chain
 * until the pose changed; the `JSR $82D9E.l` at `+0x114E4` is that redraw.)
 */
export interface PulledChain { map: number; x: number; y: number; px: number; py: number; facing: number }

/** the static view list with the pulled chain in place of the hanging one (same piece, same destination, frame `pull-chain-0`) */
export function withPulledChain(base: DrawItem[], latch: PulledChain | null, pose: { map: number; x: number; y: number; facing: number }): DrawItem[] {
  if (!latch || latch.map !== pose.map || latch.px !== pose.x || latch.py !== pose.y || latch.facing !== pose.facing) return base;
  let hit = false;
  const out = base.map(it => {
    if (it.propType !== 'door-switch' || it.depth !== 1 || it.lateral !== 0 || it.cellX !== latch.x || it.cellY !== latch.y) return it;
    hit = true;
    const { srcX: _x, srcY: _y, srcW: _w, srcH: _h, ...rest } = it;
    return { ...rest, frame: 'pull-chain-0', origin: 'bcdft S_1+0x26100 (pulled door chain, descriptor record 3 at +0x26054; position +0x26136)' };
  });
  return hit ? out : base;
}

export function createBcLive(o: BcLiveOptions): BcLive {
  const frameOf = (b: string) => (name: string): FrameInfo | undefined => { try { const r = o.banks[b].frame(name); return { name, x: r.x, y: r.y, w: r.w, h: r.h }; } catch { return undefined; } };
  const sprites = new MonsterSprites(o.groups, frameOf('monsters'));
  const fx = new EffectTracker(o.effectFrames ?? { hit: ['gfk03_f1'], cast: ['gfk02_f2'] }, 4, o.hitFlash ?? false);
  const wallAt = (st: BcState, x: number, y: number, d: number) => x >= 0 && y >= 0 && x < 64 && y < 64 && ((((st.sim.a.w(CELL(x, y)) << 16) | st.sim.a.w(CELL(x, y) + 2)) >>> 0) & (0x1000 << d)) !== 0;
  let slide: DoorSlide | null = null, ticks = 0;
  const cellAt = (st: BcState, x: number, y: number) => (((st.sim.a.w(CELL(x, y)) << 16) | st.sim.a.w(CELL(x, y) + 2)) >>> 0);
  const poseNow = () => { const st = o.state(), p = BcEngine.view(st).pose; return { map: st.map, x: p.x, y: p.y, facing: p.facing }; };
  const doorMoved = (e: BcEventLike) => e.what === 'door open' || e.what === 'door close' || (e.what === 'use-key' && e.used === true && frontDoorOpen());
  const frontDoorOpen = () => {
    const st = o.state(), p = poseNow(), [dx, dy] = DIRS[p.facing & 3];
    return BcEngine.entitiesAt(st, p.x + dx, p.y + dy).some(e => e.raw[5] === 0x11 && ((e.raw[0xe] << 8) | e.raw[0xf]) === 1);
  };
  const live: BcLive = {
    ghosts: [],
    hidden: [],
    rewrite(base0) {
      const s = slide, pose = poseNow();
      const table = o.slots?.() ?? null, own = table ? withWallPieces(base0, o.state(), table) : base0, walls = o.wallPieces ? withSwitchesAndPanels(own, o.wallPieces, o.state(), o.banks, ticks) : own;
      const items = o.floorItems ? withFloorItems(walls, o.floorItems, o.state(), o.banks, o.mirror?.() ?? false) : walls;
      const base = o.monsterView?.tables ? inListOrder(withMonsters(items, o.monsterView, o.state(), o.banks, live.ghosts, o.slots?.() ?? null, o.bossFx ?? null, live.hidden)) : items;
      if (!s || s.done) return base;
      const w = s.where;
      if (w.map !== pose.map || w.px !== pose.x || w.py !== pose.y || w.facing !== pose.facing) return base;
      // the saved background is the open view with the pulled chain (module comment of door-anim.ts); the step's leaf goes on top of it
      const piece = base.find(it => it.propType === 'door' && it.depth === 1 && it.lateral === 0 && it.cellX === w.x && it.cellY === w.y);
      const b = withPulledChain(withoutFrontLeaf(base, w), { map: w.map, x: w.x, y: w.y, px: w.px, py: w.py, facing: w.facing }, pose);
      const t = o.doorAnim; if (!piece || !t) return b;
      const leaf = leafFor(t, w.gfx), bank = o.banks[piece.bank];
      if (!bank || !bank.hasFrame(leaf.frame)) return b;
      const f = bank.frame(leaf.frame), tileset = piece.bank.replace(/^dungeon-/, '');
      return [...b, ...leafItems({ bank: piece.bank, frame: f, frameName: leaf.frame, rows: s.rows, destX: leaf.destX, destY: leaf.destY, stencil: t.stencils[tileset] ?? null, stencilRow0: t.stencilRow0, stencilRows: t.stencilRows })];
    },
    source: {
      entities(x, y) {
        const st = o.state();
        return BcEngine.entitiesAt(st, x, y).map(e => ({ handle: `live:${st.map}:${y}:${x}:${e.id}`, entity: entityFromRaw(e) }));
      },
    },
    overlay(pose: Pose, _base: DrawItem[]): DrawItem[] {
      const st = o.state(), v = BcEngine.view(st);
      const side = (depth: number, s: -1 | 1) => {
        const c = v.scene.find(k => k.depth === depth && k.lateral === 0);
        return !!c && wallAt(st, c.x, c.y, (pose.facing + (s === 1 ? 1 : 3)) & 3);
      };
      const mons = o.monsterView?.tables && o.monsterView.levels[st.map - 1] ? [] : monsterItems(v.scene, st.map, sprites, 'monsters', side);
      return [...mons, ...effectItems(fx.effects, 'bcspeed', n => { const f = frameOf('bcspeed')(n); return f; })];
    },
    onHotspot(_h: { code: number }, entity: EntityRecord | null, _handle: string | null) {
      // the package's door-lock / door-switch hotspots: a door frame in front is opened by the engine's own command
      if (entity && entity.type === 0x11) o.onCommand?.({ kind: 'openDoor' });
    },
    feed(events) {
      const t = o.doorAnim;
      for (const e of events) {
        if (!t || !doorMoved(e)) continue;
        const st = o.state(), p = poseNow(), [dx, dy] = DIRS[p.facing & 3], fx2 = p.x + dx, fy2 = p.y + dy;
        if (slideSkipped(cellAt(st, p.x, p.y), p.map)) { slide = null; continue; }
        const door = BcEngine.entitiesAt(st, fx2, fy2).find(d => d.raw[5] === 0x11);
        const dir = e.what === 'door close' ? 'close' : 'open';
        slide = new DoorSlide(dir, parseDoorScript(dir === 'open' ? t.open : t.close), t.msPerStep, { map: p.map, x: fx2, y: fy2, px: p.x, py: p.y, facing: p.facing, gfx: door ? (door.raw[0] << 8) | door.raw[1] : 0x35 });
      }
      const st = o.state(), v = BcEngine.view(st);
      fx.feed(events, id => { const c = v.scene.find(k => k.monsters.some(m => m.id === id)); return c ? { depth: c.depth, lateral: c.lateral } : null; });
    },
    tick() { fx.tick(); ticks++; },
    advance(dtMs) {
      const s = slide; if (!s) return false;
      const p = poseNow(), w = s.where;
      if (w.map !== p.map || w.px !== p.x || w.py !== p.y || w.facing !== p.facing) { slide = null; return true; }
      const changed = s.advance(dtMs);
      if (s.done) slide = null;
      return changed;
    },
    get animating() { return !!slide && !slide.done; },
    get slide() { return slide; },
    get effects() { return fx.effects; },
  };
  return live;
}
