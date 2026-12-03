import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { packMap, unpackMap, gridClear, bcdfsSlots, MAP13_READ, EMPTY_CELL } from './rules-mapstore';

// Harness: rules_oracle/vectors_mapstore.json.gz (make_vectors_mapstore.py: the real pack +0x1900E and unpack +0x18852 with their helpers, DOS calls hooked). game-rules 23.
const here = dirname(fileURLToPath(import.meta.url));
const gen = resolve(here, 'rules_oracle/generated/vectors_mapstore.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_mapstore.json.gz'))).toString());
const hex = (s: string) => Uint8Array.from((s.match(/../g) ?? []).map(h => parseInt(h, 16)));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const setL = (a: A4Mem, o: number, v: number) => { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); };
interface W { T: number; last: number; cells: [number, number][]; objs: Record<string, string>; acts: Record<string, string>; ev: Record<string, string>; evfree: number[]; free: number[] }
/** the same image the generator pokes (unset bytes read 0 in A4Mem): zero region A4-0x6E7A..A4+0x1760, the grid at 0x0FF00000 but the listed cells, records, action records, event nodes and free lists */
function build(w: W, map: number, offs: number[]): A4Mem {
  const a = new A4Mem();
  const cells = new Map(w.cells);
  for (let i = 0; i < 4096; i++) setL(a, -0x37ca + 4 * i, cells.get(i) ?? EMPTY_CELL);
  const put = (o: number, h: string) => hex(h).forEach((v, i) => a.setB(o + i, v));
  for (const [i, r] of Object.entries(w.objs)) put(-0x6e7a + 20 * +i, r);
  a.setW(-0x6e68, w.free[0] ?? 0);
  w.free.forEach((id, k) => a.setW(-0x6e7a + 20 * id + 0x12, w.free[k + 1] ?? 0));
  for (const [i, r] of Object.entries(w.acts)) put(0x836 + 8 * +i, r);
  w.evfree.forEach((n, k) => a.setB(0x1036 + 12 * n + 9, w.evfree[k + 1] ?? 0x96));
  for (const [i, r] of Object.entries(w.ev)) put(0x1036 + 12 * +i, r);
  const act = Object.keys(w.ev).map(Number);
  // the active head: the node no other active node points at
  const pointed = new Set(act.map(n => a.b(0x1036 + 12 * n + 9)));
  a.setB(0x173e, w.evfree[0] ?? 0x96); a.setB(0x173f, act.find(n => !pointed.has(n)) ?? 0x96);
  setL(a, 0x1750, w.T);
  a.setB(0x1f12, w.last); a.setW(0x1e5c, map);
  offs.forEach((o, i) => setL(a, 0x1ede + 4 * i, o));
  return a;
}
/** the harness diff without the buffer cursor A4+0x1EDA (the port has no buffer) */
const want = (out: Record<string, number>) => Object.fromEntries(Object.entries(out).filter(([k]) => +k < 0x1eda || +k > 0x1edd));
const diffOf = (before: A4Mem, after: A4Mem) => {
  const out: Record<string, number> = {};
  for (const [o, v] of after.m) if (before.b(o) !== v) out[String(o)] = v;
  return out;
};
/** an image with every runtime id replaced by 1 (0 stays 0) and the fields the unpack clears zeroed: walked like the loader walks it */
function canon(img: Uint8Array): number[] {
  const b = Array.from(img); let p = 5;
  const w = (o: number) => (b[o] << 8) | b[o + 1];
  const one = (o: number) => { const v = w(o) ? 1 : 0; b[o] = 0; b[o + 1] = v; };
  const ACTS = [0x0f, 0x16, 0x1d, 0x1e, 0x1f, 0x21];
  const rec = (top: boolean): number => {
    const r = p; p += 20;
    const mon = (b[r] & 0x80) !== 0, box = b[r + 5] === 0x13 || b[r + 5] === 0x23;
    let kids = 0, acts = 0;
    if (mon) { b[r + 0x10] = 0; b[r + 0x11] = 0; const s = p; p += 20; b[s + 0xa] = 0; if (!top) b[s + 0x13] = 0; if (top && b[s + 0x13]) p += 4; kids = w(r + 0xa); one(r + 0xa); }
    else if (box) { kids = w(r + 0xc); one(r + 0xc); }
    else if (top && ACTS.includes(b[r + 5])) { acts = b[r + 0xd]; if (w(r + 0xc)) one(r + 0xc); }
    if (kids) do { /* contents */ } while (rec(false));
    if (acts) { const first = acts; let id = acts; do { const q = p; p += 8; id = b[q + 7]; b[q + 7] = id === 0 ? 0 : id === first ? 2 : 1; } while (id && id !== first); }
    const more = w(r + 0x12) !== 0; one(r + 0x12);
    return more ? 1 : 0;
  };
  for (let row = 0; row <= ((b[4] << 24) >> 24); row++) {
    const f = (b[p] << 24) >> 24, l = (b[p + 1] << 24) >> 24; p += 2;
    for (let col = f; col <= l; col++) { const c = p; p += 4; const id = ((b[c + 2] & 0xf) << 8) | b[c + 3]; b[c + 2] &= 0xf0; b[c + 3] = id ? 1 : 0; if (id) while (rec(true)); }
  }
  const n = w(p); p += 2;
  for (let i = 0; i < n; i++) b[p + 12 * i + 9] = 0;
  return b.slice(0, p + 12 * n).slice(4);   // without the clock long
}
const DOS = V.dos as Record<string, number>;
const lvo = (e: number[]) => (e[0] + 0x80058) >>> 0;   // the hook offset back to the address

describe('the TempDungeons map store vs the real 68k', { timeout: 900_000 }, () => {
  it('pack +0x1900E(flag): the image byte for byte and the complete A4 diff (frees, event cancels), every case', () => {
    let freed = 0, mon = 0, acts = 0, evs = 0;
    for (const c of V.pack) {
      const a = build(c.world, c.map, c.offs), b = build(c.world, c.map, c.offs);
      const img = packMap(a, c.flag === 1);
      expect(toHex(img)).toBe(c.image);
      expect(diffOf(b, a)).toEqual(want(c.out));
      if (c.flag && Object.keys(want(c.out)).length) freed++;
      if (Object.values(c.world.objs as Record<string, string>).some(r => parseInt(r.slice(0, 2), 16) & 0x80)) mon++;
      if (Object.keys(c.world.acts).length) acts++;
      if (Object.values(c.world.ev as Record<string, string>).some(r => [0x22, 0x28, 0x29].includes(parseInt(r.slice(8, 10), 16)))) evs++;
      // the I/O: Open MODE_OLDFILE, Seek to the map's offset (OFFSET_BEGINNING), Write the image, Close
      const io = c.io.filter((e: number[]) => Object.values(DOS).includes(lvo(e)));
      expect(io.map((e: number[]) => lvo(e))).toEqual([DOS.open, DOS.seek, DOS.write, DOS.close]);
      expect(io[0][2]).toBe(1005);
      expect(io[1][2] >>> 0).toBe(c.offs[c.map - 1] >>> 0);
      expect(io[2][3]).toBe(img.length);
    }
    expect([freed, mon, acts, evs].every(n => n > 3)).toBe(true);
  });
  it('unpack +0x18852: the complete A4 diff from a packed image, every case (re-allocated ids, action chains, monster and saved events, frozen timers)', () => {
    let sched = 0;
    for (const c of V.unpack) {
      const a = build(c.world, c.map, c.offs), b = build(c.world, c.map, c.offs);
      unpackMap(a, hex(V.pack[c.src].image), c.d6, c.read !== 0);
      const d = diffOf(b, a);
      expect(d).toEqual(want(c.out));
      if (Object.keys(d).some(k => +k >= 0x1036 && +k < 0x173e)) sched++;
      const io = c.io.filter((e: number[]) => Object.values(DOS).includes(lvo(e)));
      expect(io.map((e: number[]) => lvo(e))).toEqual([DOS.open, DOS.seek, DOS.read, DOS.close]);
      expect(io[1][2] >>> 0).toBe(c.offs[c.map - 1] >>> 0);
      expect(io[2][3]).toBe(c.map === 13 ? MAP13_READ : (c.offs[c.map] - c.offs[c.map - 1]) >>> 0);
    }
    expect(sched).toBeGreaterThan(V.unpack.length / 4);
  });
  it('round trip: pack (flag 1), unpack, pack again gives the same map up to the runtime ids', () => {
    let n = 0;
    // the one quirk that breaks it (kept, it is the game's): an action-type record (0x0F 0x16 0x1D 0x1E 0x1F 0x21) with no action chain (byte +0xD = 0) but a non-zero high byte at +0xC
    // has its word +0xC set to the action free head by +0x18764, so it gains a chain on the next pack. The shipped maps have none (retail test below).
    const quirk = (c: { world: W }) => Object.values(c.world.objs).some(r => [0x0f, 0x16, 0x1d, 0x1e, 0x1f, 0x21].includes(parseInt(r.slice(10, 12), 16)) && r.slice(26, 28) === '00' && r.slice(24, 26) !== '00');
    for (const c of V.pack.filter((p: { flag: number; world: W }) => p.flag === 1 && !quirk(p))) {
      const a = build(c.world, c.map, c.offs);
      const img = packMap(a, true);
      unpackMap(a, img);
      expect(canon(packMap(a, false))).toEqual(canon(img));
      n++;
    }
    expect(n).toBeGreaterThan(10);
    // ... and a quirk record on the map does change the next pack (not every quirk record of the table is on the map)
    expect(V.pack.filter((p: { flag: number; world: W }) => p.flag === 1 && quirk(p)).some((q: any) => { const a = build(q.world, q.map, q.offs); const img = packMap(a, true); unpackMap(a, img); return JSON.stringify(canon(packMap(a, false))) !== JSON.stringify(canon(img)); })).toBe(true);
  });
  it('null controls: a pack that skips the second record, or an unpack that keeps the action ids, fails the vectors', () => {
    const packFails = (f: (a: A4Mem, flag: boolean) => Uint8Array) => V.pack.some((c: any) => toHex(f(build(c.world, c.map, c.offs), c.flag === 1)) !== c.image);
    expect(packFails((a, fl) => { const img = packMap(a, fl); return img.length > 30 ? img.slice(0, img.length - 12) : img; })).toBe(true);
    expect(packFails((a, fl) => { for (let id = 1; id < 700; id++) a.setB(-0x6e7a + 20 * id, a.b(-0x6e7a + 20 * id) & 0x7f); return packMap(a, fl); })).toBe(true);
    const unpackFails = (f: (a: A4Mem, img: Uint8Array, c: any) => void) => V.unpack.some((c: any) => { const a = build(c.world, c.map, c.offs), b = build(c.world, c.map, c.offs); f(a, hex(V.pack[c.src].image), c); return JSON.stringify(diffOf(b, a)) !== JSON.stringify(want(c.out)); });
    expect(unpackFails((a, img, c) => { unpackMap(a, img, c.d6, c.read !== 0); for (let i = 0; i < 256; i++) a.setB(0x836 + 8 * i + 7, (i + 1) & 0xff); })).toBe(true);
    expect(unpackFails((a, img, c) => unpackMap(a, img, 0, c.read !== 0))).toBe(true);   // the elapsed time is not the caller's D6
  });
  it('the grid clear +0x1E4(1) rebuilds the free list 1..699 in order', () => {
    const a = new A4Mem(); gridClear(a, true);
    expect(a.w(-0x6e68)).toBe(1); expect(a.w(-0x6e7a + 20 * 698 + 0x12)).toBe(699); expect(a.w(-0x6e7a + 20 * 699 + 0x12)).toBe(0);
    expect(a.b(0x83d)).toBe(1); expect(a.b(0x1035)).toBe(0);
  });
});

// Retail cross-check (skips without the user's files): every bcdfs map slot unpacks and packs back to its own bytes (the loader and the packer are inverses on the shipped data).
const BCDFS = resolve(here, '../../data/blackcrypt/amiga/bcdfs');
describe.skipIf(!existsSync(BCDFS))('bcdfs slots (retail, not committed)', () => {
  it('unpack then pack (flag 0) reproduces each of the 13 slots up to its event count word', () => {
    const slots = bcdfsSlots(new Uint8Array(readFileSync(BCDFS)));
    expect(slots).toHaveLength(13);
    slots.forEach(img => {
      const a = new A4Mem(); gridClear(a, true); a.setB(0x173e, 0); a.setB(0x173f, 0x96);
      for (let n = 0; n < 150; n++) a.setB(0x1036 + 12 * n + 9, n + 1 < 150 ? n + 1 : 0x96);
      unpackMap(a, img);
      // the monster longs come back as the due times just scheduled at long + 0; ids and the fields the loader clears are normalised
      expect(canon(packMap(a, false))).toEqual(canon(img));
    });
  });
});
