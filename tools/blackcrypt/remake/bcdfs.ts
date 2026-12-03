/**
 * `bcdfs` map reader for the remake: all 13 maps, original TypeScript following the loader description in docs/blackcrypt/amiga/data-structure.md
 * ("bcdfs - Map / Dungeon Format", S_1 +0x188D0..+0x18CFE) and the verified Python walker scripts/bclib/bcdfs.py. Pure: bytes in, structure out.
 */
const REC = 20;
/** structure types whose record is followed by an action chain */
const ACTION_TYPES = new Set([0x0f, 0x16, 0x1d, 0x1e, 0x1f, 0x21]);
const CONTAINER_TYPES = new Set([0x13, 0x23]);
const MAP_COUNT = 13, OFFSET_TABLE = 52;

export interface EntityNode {
  rec: Uint8Array;                 // 20 bytes, verbatim
  second?: Uint8Array;             // a monster's stat-continuation record (20 bytes, verbatim)
  children: EntityNode[];          // monster loot / container contents, chain order
  actions: { id: number; bytes: Uint8Array }[];   // 8-byte action records (id = chain id on disk)
  /** the long after a top-level monster's second record when its byte +0x13 is set: the due time of its type-1 event, relative to the image's clock (game-rules 23) */
  due?: number;
}
export interface BcMap {
  index: number;                   // 1..13
  /** 64 x 64 square longwords (y * 64 + x), 0 = no square written */
  cells: Uint32Array;
  present: Uint8Array;
  /** top-level same-square chain per cell */
  chains: Map<number, EntityNode[]>;
  /** the image's last row byte (A4+0x1F12 after the load); absent = the last row with a square */
  lastRow?: number;
}
export const isMonster = (rec: Uint8Array) => (rec[0] & 0x80) !== 0;
const w = (r: Uint8Array, o: number) => (r[o] << 8) | r[o + 1];
const s8 = (v: number) => (v << 24) >> 24;

export function parseBcdfs(raw: Uint8Array): BcMap[] {
  const offsets = Array.from({ length: MAP_COUNT }, (_, i) => ((raw[4 * i] << 24) | (raw[4 * i + 1] << 16) | (raw[4 * i + 2] << 8) | raw[4 * i + 3]) >>> 0);
  const maps: BcMap[] = [];
  for (let m = 0; m < MAP_COUNT; m++) {
    let pos = offsets[m] + OFFSET_TABLE;
    const take = (n: number) => { if (pos + n > raw.length) throw new Error(`bcdfs: ran off the end at 0x${pos.toString(16)}`); const b = raw.subarray(pos, pos + n); pos += n; return b; };
    take(4);
    const lastRow = s8(take(1)[0]);
    const map: BcMap = { index: m + 1, cells: new Uint32Array(4096), present: new Uint8Array(4096), chains: new Map(), lastRow };
    const entity = (top = false): EntityNode => {
      const rec = take(REC), n: EntityNode = { rec, children: [], actions: [] };
      if (isMonster(rec)) { n.second = take(REC); if (top && n.second[0x13] !== 0) { const d = take(4); n.due = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0; } }
      return n;
    };
    const subChain = (parent: EntityNode, monster: boolean) => {
      if (w(parent.rec, monster ? 0x0a : 0x0c) === 0) return;
      for (;;) {
        const c = entity();
        parent.children.push(c);
        if (CONTAINER_TYPES.has(c.rec[5]) || isMonster(c.rec)) subChain(c, isMonster(c.rec));
        if (w(c.rec, 0x12) === 0) break;
      }
    };
    for (let row = 0; row <= lastRow; row++) {
      const first = s8(take(1)[0]), last = s8(take(1)[0]);
      for (let col = first; col <= last; col++) {
        const sq = take(4);
        if ((sq[0] & 0x0f) !== 0x0f || (sq[1] & 0xf0) !== 0xf0) throw new Error(`bcdfs map ${m + 1}: not a square at row ${row} col ${col}`);
        const v = ((sq[0] << 24) | (sq[1] << 16) | (sq[2] << 8) | sq[3]) >>> 0;
        if (col < 0 || col > 63 || row > 63) throw new Error(`bcdfs map ${m + 1}: square outside the 64x64 array (${col}, ${row})`);
        const i = row * 64 + col;
        map.cells[i] = v; map.present[i] = 1;
        if ((v & 0xfff) === 0) continue;
        const chain: EntityNode[] = [];
        for (;;) {
          const n = entity(true);
          chain.push(n);
          if (CONTAINER_TYPES.has(n.rec[5]) || isMonster(n.rec)) subChain(n, isMonster(n.rec));
          else if (ACTION_TYPES.has(n.rec[5])) {
            let id = n.rec[0x0d]; const first = id;
            while (id !== 0) { const b = take(8); n.actions.push({ id, bytes: b }); id = b[7]; if (id === first) break; }
          }
          if (w(n.rec, 0x12) === 0) break;
        }
        map.chains.set(i, chain);
      }
    }
    maps.push(map);
  }
  return maps;
}

/** A floor square with an open square ahead (a corridor view): the data-derived entrance used when nothing names the party's start. Same rule as the walker's `bcEntrancePose`. */
export function entrancePose(map: BcMap): { x: number; y: number; facing: number } {
  const floor = (i: number) => map.present[i] === 1 && ((map.cells[i] >>> 28) & 1) === 0;
  const D: [number, number, number][] = [[0, 1, 0], [1, 0, 1], [0, -1, 2], [-1, 0, 3]];
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    if (!floor(y * 64 + x)) continue;
    for (const [dx, dy, f] of D) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < 64 && ny < 64 && floor(ny * 64 + nx)) return { x, y, facing: f }; }
  }
  return { x: 0, y: 0, facing: 0 };
}

/**
 * The inverse of `parseBcdfs` for one map: the per-map image the game's loader `+0x18852` reads (rules-mapstore.ts, game-rules 23), so a parsed or synthetic map can enter the
 * TempDungeons store. Clock 0, the last row, per row the first / last written column and the squares between (a gap inside a row is written as the empty square 0x0FF00000), the
 * chains depth first, no saved events. Link words are made consistent with the structure (a non-zero `+0x12` / child head / cell id where something follows); records are otherwise
 * verbatim. On the shipped bcdfs this reproduces every slot (retail test).
 */
/** the last row byte the loader leaves in A4+0x1F12: the image's own, else the last row with a square */
export function lastRowOf(map: BcMap): number {
  if (map.lastRow !== undefined) return map.lastRow;
  let last = -1;
  for (let i = 0; i < 4096; i++) if (map.present[i]) last = i >> 6;
  return last;
}
export function serializeMap(map: BcMap): Uint8Array {
  const out: number[] = [];
  const long = (v: number) => out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  const link = (r: Uint8Array, o: number, more: boolean) => { const c = Uint8Array.from(r); if (more && w(c, o) === 0) c[o + 1] = 1; if (!more) { c[o] = 0; c[o + 1] = 0; } return c; };
  const ent = (n: EntityNode, more: boolean, top: boolean) => {
    const mon = isMonster(n.rec), box = CONTAINER_TYPES.has(n.rec[5]);
    let r = link(n.rec, 0x12, more);
    if (mon) r = link(r, 0x0a, n.children.length > 0); else if (box) r = link(r, 0x0c, n.children.length > 0);
    out.push(...r);
    if (mon) { out.push(...(n.second ?? new Uint8Array(20))); if (top && (n.second?.[0x13] ?? 0) !== 0) long(n.due ?? 0); }
    if (mon || box) n.children.forEach((c, i) => ent(c, i + 1 < n.children.length, false));
    else if (top && ACTION_TYPES.has(n.rec[5])) for (const a of n.actions) out.push(...a.bytes);
  };
  const last = lastRowOf(map);
  long(0); out.push(last & 0xff);
  for (let row = 0; row <= last; row++) {
    let f = 0x40, l = -1;
    for (let c = 0; c < 64; c++) if (map.present[row * 64 + c]) { if (c < f) f = c; l = c; }
    out.push(f & 0xff, l & 0xff);
    for (let c = f; c <= l; c++) {
      const i = row * 64 + c, chain = map.chains.get(i) ?? [];
      let v = map.present[i] ? map.cells[i] : 0x0ff00000;
      if (chain.length && (v & 0xfff) === 0) v = (v | 1) >>> 0;
      if (!chain.length) v = (v & ~0xfff) >>> 0;
      long(v);
      chain.forEach((n, k) => ent(n, k + 1 < chain.length, true));
    }
  }
  out.push(0, 0);
  return Uint8Array.from(out);
}
