/**
 * Abandoned Places 2 (Amiga) first-person view model: a port of the slot-table renderer in the
 * unpacked `main` (render entry 0x66CC; per-cell routine 0x67E8; pre-passes 0x6896 (decoration and
 * stairs openings), 0x76C0/0x7734/0x77A2). 4 depth rows x 5 lateral cells, painter order far->near.
 * Solid cells draw their niche items, then up to 4 entries of a 72-slot face table; open cells draw
 * pits, pressure plates, water, on-wall decorations, stairs, wall switches, floor items, monsters,
 * fire, chests, objects and gates. Projectile and spell lists (0x96BA/0x96BE/0x96C2) are run-time
 * only and not drawn; neither are the monster attack/dither states and the gate opening animation.
 * Verified against the game's own routine (tools/abandonedplaces2/amiga/oracle/view.py).
 * Spec: data-structure.md §6. Pure: no DOM, no fs.
 */
export const VIEW_W = 192;
export const VIEW_H = 135;

export interface ApRecord { w: number; h: number; pw: number; x: number; y: number; fw: number; fh: number; masked: boolean; pix: Uint8Array;
  /** Screen bits that a draw with the fill flag adds to every opaque pixel (0x7BDC d0=1 -> record word 9). */
  fill: number }
export type ApRes = (ApRecord | null)[];
export interface ApTables {
  viewOffsets: number[]; rot: number[]; faceSlots: number[]; faceTemplate: number[]; slotDest: number[];
  decorSlot: number[]; decorPair: number[]; pitA: number[]; pitB: number[]; pitADest: number[]; pitBDest: number[];
  gateFace: number[]; gateEdge: number[]; gateBars: number[]; gateFaceDest: number[]; gateEdgeDest: number[]; gateBarsDest: number[];
  gateOrient: number[]; levelTheme: number[]; themeSet: number[]; themeRows: number[][];
  /** Cell-feature tables: (kind,record) pairs per view cell, destinations x,y per view cell. */
  water: number[]; fireA: number[][]; fireB: number[][]; featureDest: number[]; fireDest: number[];
  objFamily: number[]; lever: number[][]; plate: number[][]; wallSwitch: number[][];
  /** Monster / item placement (0x6E98, 0x70BC, 0x7E4C). */
  quadRot: number[]; monFacingBase: number[]; monRow: number[]; itemRow: number[];
  monPairs: number[]; monOffsets: number[]; itemPairs: number[]; itemOffsets: number[]; entityDest: number[];
}
export interface ApLevel {
  id: number; theme: number; set: number; families: Record<string, string | null>;
  w: number; h: number; cells: Uint8Array;
  decor: { type: number; x: number; y: number; side: number }[];
  gates: { type: number; x: number; y: number; state: number; orient: number }[];
  stairs: { kind: number; x: number; y: number; dx: number; dy: number; level: number }[];
  /** List offs[6]: 1 = floor pit (cell byte4 bit3), 2 = hole above (bit2); destination and level. */
  pits: { type: number; x: number; y: number; dx: number; dy: number; level: number }[];
  /** List offs[1]: monsters. `type` 1/2 picks the theme's monster set. */
  monsters: { type: number; x: number; y: number; facing: number; quad: number; anim: number }[];
  /** List offs[2]: wall mechanisms (1 pressure plate, 2 wall switch, 3 gate lever, 5 reset at load). */
  mechs: { type: number; x: number; y: number; flags: number; tone: number; side: number; variant: number }[];
  /** Item chains of the cells (cell word 6 -> item instances): graphics row and floor quadrant. */
  items: { x: number; y: number; chain: { gfx: number; quad: number }[] }[];
}
export type Facing = 0 | 1 | 2 | 3; // 0 = north (-y), 1 = east, 2 = south, 3 = west (movement deltas 0x115CA)
export const DELTAS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

const ZERO_CELL = new Uint8Array(8);
export function cellAt(l: ApLevel, x: number, y: number): Uint8Array {
  if (x < 0 || y < 0 || x >= l.w || y >= l.h) return ZERO_CELL;
  return l.cells.subarray((y * l.w + x) * 8, (y * l.w + x) * 8 + 8);
}
/** 0x7980: wall (byte5 bit0) or illusory wall (bit1) unless the detect flag (0x49A6) is set. */
export function isSolidView(c: Uint8Array, seeIllusions = false): boolean {
  return (c[5] & 1) !== 0 || (!seeIllusions && (c[5] & 2) !== 0);
}
export function gateAt(l: ApLevel, x: number, y: number) {
  return l.gates.find((g) => g.x === x && g.y === y);
}
/** What a step onto (x,y) does, 0x9A12: blocked, a plain step, or stairs to another level. */
export type Move = { kind: 'blocked' } | { kind: 'step' } | { kind: 'stairs'; level: number; x: number; y: number };
export function moveInto(l: ApLevel, x: number, y: number): Move {
  const blocked: Move = { kind: 'blocked' };
  if (x < 0 || y < 0 || x >= l.w || y >= l.h) return blocked;
  const c = cellAt(l, x, y);
  if (c[5] & 0x81 || c[3] & 6 || c[1] & 1) return blocked; // wall, monster, chest/byte3 bit2, object
  if (c[4] & 0x30) {
    // bit 4 = stairs of kind 2, else bit 5 = kind 1; without a matching record the party stays
    const kind = c[4] & 0x10 ? 2 : 1;
    const s = l.stairs.find((q) => q.x === x && q.y === y && q.kind === kind);
    return s ? { kind: 'stairs', level: s.level, x: s.dx, y: s.dy } : blocked;
  }
  if (c[4] & 0x40) {
    const g = gateAt(l, x, y);
    return g && g.state & 1 ? { kind: 'step' } : blocked;
  }
  return { kind: 'step' };
}
export function canEnter(l: ApLevel, x: number, y: number): boolean {
  return moveInto(l, x, y).kind !== 'blocked';
}

export interface Theme { res: Record<string, ApRes | null> }

class Canvas {
  px = new Uint8Array(VIEW_W * VIEW_H);
  blit(r: ApRecord, flip: boolean, atX: number, atY: number, fill = 0): void {
    // dest (atX,atY) is the slot origin; the record adds its own x/y offset (0x5D3C). A flipped
    // draw mirrors inside the frame: x' = x - 2*xoff + frameW - paddedW (0x7DF8..0x7E0E).
    let x0 = atX, y0 = atY;
    if (flip) x0 = x0 - 2 * r.x + r.fw - r.pw;
    x0 += r.x; y0 += r.y;
    // 0x5D3C culls on the record's own width, not the padded one: a mirrored piece hanging off the
    // left edge can be dropped although its pixels would still show
    if (x0 + r.w <= 0 || x0 >= VIEW_W) return;
    for (let y = 0; y < r.h; y++) {
      const ty = y0 + y;
      if (ty < 0 || ty >= VIEW_H) continue;
      for (let x = 0; x < r.pw; x++) {
        const tx = x0 + x;
        if (tx < 0 || tx >= VIEW_W) continue;
        const v = r.pix[y * r.pw + (flip ? r.pw - 1 - x : x)];
        if (v !== 255) this.px[ty * VIEW_W + tx] = v | fill;
      }
    }
  }
}

export interface RenderOpts {
  seeIllusions?: boolean;
  /** Fire flicker: the game takes one pseudo-random bit per fire drawn (0x34C6). */
  rnd?: () => number;
}

export function renderView(level: ApLevel, t: ApTables, theme: Theme, px: number, py: number, facing: Facing, opts: RenderOpts = {}): Uint8Array {
  const cv = new Canvas();
  const rnd = opts.rnd ?? (() => 0);
  const res = (fam: string): ApRes | null => (level.families[fam] ? theme.res[level.families[fam]!] ?? null : null);
  const rec = (fam: string, i: number): ApRecord | null => res(fam)?.[i] ?? null;
  // background (0x7280): parity = (x ^ y ^ facing) & 1 selects the floor/ceiling image
  const bg = rec('fl', (px ^ py ^ facing) & 1);
  if (bg) cv.blit(bg, false, 0, 0);

  const cells: { x: number; y: number; inside: boolean }[] = [];
  for (let r = 0; r < 4; r++) for (let l = 0; l < 5; l++) {
    const o = (r * 5 + l) * 8 + facing * 2;
    const x = px + t.viewOffsets[o], y = py + t.viewOffsets[o + 1];
    cells.push({ x, y, inside: x >= 0 && y >= 0 && x < level.w && y < level.h });
  }
  const face = Uint8Array.from(t.faceTemplate); // 72 x (kind,id1,id2)
  const rotOf = (side: number) => t.rot[facing * 4 + (side & 3)];
  const here = <T extends { x: number; y: number }>(list: T[], c: { x: number; y: number }, max = 30) =>
    list.filter((q) => q.x === c.x && q.y === c.y).slice(0, max);
  const decorFam = (type: number) => (type === 1 ? 'onwl1' : type === 2 ? 'onwl2' : null);
  const stairFam = (kind: number) => (kind === 1 ? 'strd' : kind === 2 ? 'stru' : null);

  // 0x78A8 / 0x7810 -> 0x7932: a decoration or stairway removes the wall face of its slot
  const open = (idx: number, side: number, fam: string) => {
    const slot = t.decorSlot[idx * 4 + side];
    if (slot < 0) return;
    if (t.decorPair[slot * 2] !== 0 && rec(fam, t.decorPair[slot * 2 + 1])) face[slot * 3] = 0;
  };
  cells.forEach((c, idx) => {
    if (!c.inside) return;
    const cell = cellAt(level, c.x, c.y);
    if (cell[3] & 8) for (const d of here(level.decor, c, 4)) {
      const fam = decorFam(d.type);
      if (fam) open(idx, rotOf(d.side), fam);
    }
    if (cell[4] & 0x30) for (const s of here(level.stairs, c, 4)) {
      const fam = stairFam(s.kind);
      if (fam) open(idx, rotOf(facing ^ 2), fam);
    }
  });
  // occlusion pre-passes 0x76C0 / 0x7734 / 0x77A2: a solid cell one row nearer hides the row behind it
  const solid = (i: number) => isSolidView(cellAt(level, cells[i].x, cells[i].y), opts.seeIllusions);
  const passes: [number, number[]][] = [[0, [0, 32, 8]], [1, [16, 56]], [3, [24, 64]]];
  for (const [lat, clears] of passes) {
    let prev = false;
    for (let r = 0; r < 4; r++) {
      const s = solid(r * 5 + lat);
      if (prev) for (const base of clears) face[(base + r) * 3] = 0;
      prev = s;
    }
  }

  // (kind,record) pair table + destination table, one entry per view cell (0x7BDC)
  const cellDraw = (fam: string, pairs: number[], dest: number[], idx: number, filled = false) => {
    const kind = pairs[idx * 2], r = rec(fam, pairs[idx * 2 + 1]);
    if (!r || (kind !== 1 && kind !== 2)) return;
    cv.blit(r, kind === 2, dest[idx * 2], dest[idx * 2 + 1], filled ? r.fill : 0);
  };
  // side-oriented wall piece (0x7C6E)
  const wallDraw = (fam: string, pairs: number[], idx: number, side: number, parity: number) => {
    const slot = t.decorSlot[idx * 4 + side];
    if (slot < 0) return;
    const kind = pairs[slot * 2], r = rec(fam, pairs[slot * 2 + 1]);
    if (!r || kind === 0) return;
    cv.blit(r, kind === 2 || (kind === 3 && parity === 0), t.slotDest[slot * 2], t.slotDest[slot * 2 + 1]);
  };
  // monsters and floor items (0x7E4C): record = per-cell base + graphic, placed by view quadrant
  const entity = (fam: string, pairs: number[], offsets: number[], idx: number, gfx: number, quad: number, filled = false) => {
    if (!pairs[idx * 2]) return;
    const r = rec(fam, pairs[idx * 2 + 1] + gfx);
    if (!r) return;
    let x = t.entityDest[idx * 2], y = t.entityDest[idx * 2 + 1];
    if (quad !== 4) {
      const k = idx * 8 + t.quadRot[facing * 4 + quad] * 2;
      x += offsets[k]; y += offsets[k + 1];
    }
    cv.blit(r, false, x, y, filled ? r.fill : 0);
  };
  const inPass = (quad: number, pass: number) => (t.quadRot[facing * 4 + quad] >> 1) === pass;

  for (let row = 3; row >= 0; row--) for (let lat = 4; lat >= 0; lat--) {
    const idx = row * 5 + lat;
    const c = cells[idx];
    const cell = cellAt(level, c.x, c.y);
    const parity = (c.x ^ c.y) & 1;
    // item chain (0x7AC2): one ring of 20 per quadrant, the latest 20 kept
    const piles: number[][] = [[], [], [], []];
    if (c.inside) for (const i of level.items.find((q) => q.x === c.x && q.y === c.y)?.chain ?? []) piles[i.quad & 3].push(i.gfx);
    const itemsPass = (pass: number) => {
      const d = t.itemRow[row * 2 + (pass ^ 1)];
      if (d < 0) return;
      for (let q = 0; q < 4; q++) {
        if (!inPass(q, pass)) continue;
        for (const gfx of piles[q].slice(-20)) entity('items', t.itemPairs, t.itemOffsets, idx, gfx * 3 + d, q, true);
      }
    };
    if (c.inside && isSolidView(cell, opts.seeIllusions)) {
      itemsPass(0);
      itemsPass(1);
      for (let k = 0; k < 4; k++) {
        const slot = t.faceSlots[idx * 4 + k];
        if (slot === 255) continue;
        const kind = face[slot * 3];
        if (kind !== 1 && kind !== 2) continue;
        const mirrored = kind === 2 && parity !== 0;
        const r = rec('wl', face[slot * 3 + (mirrored ? 2 : 1)]);
        if (r) cv.blit(r, mirrored, t.slotDest[slot * 2], t.slotDest[slot * 2 + 1]);
      }
      continue;
    }
    // outside the map the game reads an empty cell, which draws nothing
    if (!c.inside) continue;
    const monsters = cell[5] & 0x80 ? here(level.monsters, c) : [];
    const mechs = cell[5] & 0x40 ? here(level.mechs, c) : [];
    const monsterPass = (pass: number) => {
      const d = t.monRow[row * 2 + (pass ^ 1)];
      for (const m of monsters) {
        if (!inPass(m.quad, pass) || d < 0) continue;
        let gfx = t.monFacingBase[t.rot[facing * 4 + (m.facing & 3)]] + d;
        const anim = m.anim & 0xff;
        if (gfx === 0 && (anim === 1 || anim === 2)) gfx = anim + 11;
        entity(m.type === 1 ? 'mon1' : 'mon2', t.monPairs, t.monOffsets, idx, gfx, m.quad);
      }
    };
    const fire = (tables: number[][]) => { if (cell[0] & 1) cellDraw('fire', tables[rnd() & 1], t.fireDest, idx, true); };

    if (cell[4] & 8) cellDraw('pit', t.pitA, t.pitADest, idx);
    for (const m of mechs) if (m.type === 1 && m.variant === 1) cellDraw('swp', t.plate[m.flags >> 8 & 1], t.pitADest, idx);
    if (cell[4] & 4) cellDraw('pit', t.pitB, t.pitBDest, idx);
    if (cell[0] & 2) cellDraw('water', t.water, t.pitADest, idx, true);
    if (cell[3] & 8) for (const d of here(level.decor, c, 4)) {
      const fam = decorFam(d.type);
      if (fam) wallDraw(fam, t.decorPair, idx, rotOf(d.side), parity);
    }
    if (cell[4] & 0x30) for (const s of here(level.stairs, c, 4)) {
      const fam = stairFam(s.kind);
      if (fam) wallDraw(fam, t.decorPair, idx, rotOf(facing ^ 2), parity);
    }
    for (const m of mechs) if (m.type === 2) wallDraw('sww', t.wallSwitch[(m.variant * 2) | (m.flags >> 8 & 1)], idx, rotOf(m.side), parity);
    itemsPass(0);
    monsterPass(0);
    fire(t.fireA);
    if (cell[3] & 2) cellDraw('chest', t.pitA, t.featureDest, idx, true);
    if (cell[1] & 1) {
      const k = (cell[1] >> 1) & 7;
      cellDraw(`obj${t.objFamily[k]}`, t.pitA, t.featureDest, idx);
    }
    // gates (0x6B04): face-on = frame, bars while closed, lever; edge-on = the side piece
    if (cell[4] & 0x40) for (const g of here(level.gates, c)) {
      if (g.type !== 1) continue;
      if (!t.gateOrient[(g.orient & 1) * 4 + facing]) { cellDraw('gt', t.gateEdge, t.gateEdgeDest, idx); continue; }
      cellDraw('gt', t.gateFace, t.gateFaceDest, idx);
      if ((g.state & 0xff00) === 0 && (g.state & 0xf) < 1) cellDraw('gt', t.gateBars, t.gateBarsDest, idx);
      for (const m of mechs) if (m.type === 3) cellDraw('swg', t.lever[m.tone & 0x10 ? 0 : m.flags & 0x100 ? 2 : 1], t.gateFaceDest, idx);
    }
    itemsPass(1);
    monsterPass(1);
    fire(t.fireB);
  }
  return cv.px;
}

export function entrancePose(level: ApLevel): { x: number; y: number; facing: Facing } {
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
    if (!canEnter(level, x, y)) continue;
    for (let f = 0; f < 4; f++) {
      const [dx, dy] = DELTAS[f];
      if (canEnter(level, x + dx, y + dy)) return { x, y, facing: f as Facing };
    }
  }
  return { x: 0, y: 0, facing: 0 };
}

// ── JSON decoding (shared by the browser loader and the node tests) ──────────────────────────
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Item instances (`item.dat`, 10 bytes: description, -, next, quadrant) and descriptions (76 bytes: graphic). */
export function itemChain(inst: Uint8Array, desc: Uint8Array, head: number): { gfx: number; quad: number }[] {
  const a = new DataView(inst.buffer, inst.byteOffset, inst.byteLength);
  const b = new DataView(desc.buffer, desc.byteOffset, desc.byteLength);
  const out: { gfx: number; quad: number }[] = [];
  for (let i = head; i && out.length < 64 && i * 10 + 10 <= inst.length; i = a.getUint16(i * 10 + 4)) {
    const d = a.getUint16(i * 10);
    out.push({ gfx: d * 76 + 2 <= desc.length ? b.getUint16(d * 76) : 0, quad: a.getUint16(i * 10 + 6) & 3 });
  }
  return out;
}

export function decodeRes(j: { recs: ({ w: number; h: number; pw: number; x: number; y: number; fw: number; fh: number; masked: boolean; fill: number; pix: string } | null)[] }): ApRes {
  return j.recs.map((r) => (r ? { ...r, pix: unb64(r.pix) } : null));
}
export function decodeLevel(j: Omit<ApLevel, 'cells'> & { cells: string }): ApLevel {
  return { ...j, cells: unb64(j.cells) };
}
export function resNamesFor(level: ApLevel): string[] {
  return Object.values(level.families).filter((v): v is string => !!v);
}
