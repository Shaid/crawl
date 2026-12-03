import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractMonsterViewTables, parseMonsterLevel, monsterDraw, monsterEnqueue, stoneRemap, mirrorRows, attackEvent, squareDraw, type MonsterViewTables, type MonsterLevel, type MonsterDraw } from './rules-monsterview';
import { A4Mem } from './rules-spell';
import { OBJ } from './rules-spell9';

// Harness: rules_oracle/vectors_monsterview.json.gz (make_vectors_monsterview.py: the kind-13 handler +0x25B0 with its three drawers run for real on synthetic level tables,
// the blits hooked; the grey copy with the mirror and the remap real on synthetic pixels; the enqueue +0x2C16; event 5 +0xB486). The drawer cases need the position tables
// from the user's S_1 and skip without it. game-rules 34.
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_monsterview.json.gz'))).toString()) as {
  levels: string[];
  dispatch: { level: number; gfx: number; hp: number; b0a: number; b0b: number; b0c: number; depth: number; lat: number; facing: number; w494: number; stage: number; cls: number; igfx: number; calls: number[][]; after: number[] }[];
  stone: { level: string; w: number; h: number; mirror: boolean; depth: number; lat: number; facing: number; px: string; calls: number[][]; out: string }[];
  enqueue: { b0b: number; facing: number; depth: number; lat: number; key: number; calls: number[][] }[];
  event5: { gfx: number; b0a: number; step: number; x: number; y: number; obj: number; after: number; calls: number[][] }[];
};
const s1Path = [resolve(here, '../../build/cache/blackcrypt/bcdft_decompressed.bin'), resolve(here, '../../data/blackcrypt/extracted/bcdft_decompressed.bin')].find(p => existsSync(p));
const T: MonsterViewTables | null = s1Path ? extractMonsterViewTables(new Uint8Array(readFileSync(s1Path))) : null;
const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)));
const levels = V.levels.map(h => parseMonsterLevel(hex(h))!);
const SQ = 0x24bf8, GEN = 0x24c6e, WALL = 0x22c78, BOSS = [0x214b4, 0x2558c];

/** the A4 image of a dispatch case (obj 7, second record 400, the active character 1 with its item 600) */
function image(c: (typeof V.dispatch)[number]): A4Mem {
  const a = new A4Mem();
  a.setW(OBJ(7), c.gfx); a.setW(OBJ(7) + 8, c.hp & 0xffff); a.setW(OBJ(7) + 0x10, 400);
  a.setB(OBJ(400) + 0xa, c.b0a); a.setB(OBJ(400) + 0xb, c.b0b); a.setB(OBJ(400) + 0xc, c.b0c);
  a.setW(0x1744, c.facing); a.setW(0x1a1e, c.stage); a.setW(0x1a24, 1);
  a.setW(0x1758 + 0xa8, c.cls); a.setW(0x1758 + 0xa8 + 0x36, 600); a.setW(OBJ(600), c.igfx);
  return a;
}
/** the port's calls in the oracle's shape */
function portCalls(d: MonsterDraw, L: MonsterLevel): number[][] {
  const out: number[][] = [];
  if (d.boss) out.push([BOSS[0]], [BOSS[1]]);
  for (const w of d.walls) out.push([WALL, w[0], w[1]]);
  for (const b of d.blits) out.push(b.kind === 'square' ? [SQ, b.x, b.y, b.desc] : [GEN, b.x, b.y, b.desc, ...(b.kind === 'stone' ? [0xac, 0, 0x2710] : [L.desc[b.desc].slot, L.desc[b.desc].src >>> 16, L.desc[b.desc].src & 0xffff])]);
  return out;
}
const run = (c: (typeof V.dispatch)[number], draw = monsterDraw) => {
  const L = levels[c.level], d = draw(T!, L, image(c), 7, c.depth, c.lat, c.w494);
  return { calls: portCalls(d, L), after: [d.clearA ? 0 : c.b0a, d.w494] };
};

describe('monsters in the view (+0x25B0 and its drawers), game-rules 34', () => {
  it('the vectors are numbers only, every path present', () => {
    expect(V.dispatch.length).toBe(800); expect(V.stone.length).toBe(60); expect(V.enqueue.length).toBe(200); expect(V.event5.length).toBe(200);
    const has = (off: number) => V.dispatch.filter(c => c.calls.some(k => k[0] === off)).length;
    expect(has(SQ)).toBeGreaterThan(150); expect(has(GEN)).toBeGreaterThan(150); expect(has(WALL)).toBeGreaterThan(20); expect(has(BOSS[0])).toBeGreaterThan(5);
    expect(V.dispatch.filter(c => c.calls.length === 0).length).toBeGreaterThan(100);
  });
  it.skipIf(!T)('every dispatch case: the calls (blit kind, x, y, descriptor), S.b0A and A5+0x494 after are the routine\'s', () => {
    for (const c of V.dispatch) {
      const r = run(c);
      expect(r, JSON.stringify({ ...c, calls: undefined })).toEqual({ calls: c.calls, after: c.after });
    }
  });
  it.skipIf(!T)('null controls: no scatter, the corner not rebased, the registration ignored, the attack pose at any depth: each disagrees', () => {
    const ok = (draw: typeof monsterDraw) => V.dispatch.every(c => JSON.stringify(run(c, draw)) === JSON.stringify({ calls: c.calls, after: c.after }));
    expect(ok(monsterDraw)).toBe(true);
    expect(ok((t, L, a, o, d, l, w) => { const r = monsterDraw(t, L, a, o, d, l, w); for (const b of r.blits) if (b.kind === 'square') { b.x -= t.scatter[r.w494 >> 1]; b.y -= t.scatter[(r.w494 >> 1) + 1]; } return r; })).toBe(false);
    expect(ok((t, L, a, o, d, l, w) => { const S = OBJ(a.w(OBJ(o) + 0x10)); const f = a.w(0x1744); a.setW(0x1744, 0); const c = a.b(S + 0xc); a.setB(S + 0xc, (c + 4 - f) & 3); const r = monsterDraw(t, L, a, o, d, l, w); a.setW(0x1744, f); a.setB(S + 0xc, c); return r; })).toBe(false);
    expect(ok((t, L, a, o, d, l, w) => monsterDraw(t, { ...L, reg: L.reg.map(() => 0) }, a, o, d, l, w))).toBe(false);
    expect(ok((t, L, a, o, d, l, w) => { const r = monsterDraw(t, L, a, o, d, l, w); if (a.b(OBJ(a.w(OBJ(o) + 0x10)) + 0xa) > 0 && d > 1) { r.blits = []; } return r; })).toBe(false);
  });
  it.skipIf(!T)('the grey copy: the sprite copied (mirrored when flagged, one row past the end) and every colour pixel remapped through +0x27FCE, as the routine leaves the buffer', () => {
    for (const c of V.stone) {
      const L = parseMonsterLevel(hex(c.level))!, bpp = (c.w / 8) * c.h, px = hex(c.px);
      const buf = new Uint8Array(7 * bpp + c.w / 8);
      if (c.mirror) buf.set(mirrorRows(px, c.w, c.h * 7 + 1)); else buf.set(px.subarray(0, 7 * bpp));
      stoneRemap(T!.stone, buf, bpp, bpp);
      expect(Buffer.from(buf).toString('hex')).toBe(c.out);
      const r = squareDraw(T!, L, 0x80f0, c.depth, c.lat, 4, c.facing, 0, true);
      expect([[GEN, r.blit!.x, r.blit!.y, r.blit!.desc, 0xac, 0, 0x2710]]).toEqual(c.calls);
      // null controls: no remap, or a remap without the pixel of lag, differ
      const raw = new Uint8Array(buf.length); if (c.mirror) raw.set(mirrorRows(px, c.w, c.h * 7 + 1)); else raw.set(px.subarray(0, 7 * bpp));
      expect(Buffer.from(raw).toString('hex')).not.toBe(c.out);
    }
  });
  it('the enqueue: kind 13, the key, priority 0x3D far corners / 0x14 near / 0x1E centre, the depth', () => {
    for (const c of V.enqueue) {
      const e = monsterEnqueue(c.b0b, c.facing);
      expect([[13, c.key, e.prio, c.depth]]).toEqual(c.calls);
    }
    // null control: the corner taken unrebased
    expect(V.enqueue.every(c => monsterEnqueue(c.b0b, 0).prio === c.calls[0][2])).toBe(false);
  });
  it('event 5: S.b0A after and the next step (0x80B3 1 -> 2 -> 1 -> 0, 0x80C5 1 -> 2 -> 0, others 0); the redraw test whenever S.b0A was set', () => {
    for (const c of V.event5) {
      const a = new A4Mem(); a.setW(OBJ(c.obj), c.gfx); a.setW(OBJ(c.obj) + 0x10, 400); a.setB(OBJ(400) + 0xa, c.b0a);
      const r = attackEvent(a, c.obj, c.step);
      expect(a.b(OBJ(400) + 0xa), JSON.stringify(c)).toBe(c.after);
      const sched = c.calls.find(k => k[0] === 0x5ea);
      expect(r.next).toBe(sched ? sched[6] >> 8 : null);
      if (sched) expect([sched[1] >> 8, sched[3], sched[4] >> 8, sched[5] >> 8, sched[7], sched[8]]).toEqual([5, 1002, c.x, c.y, 0, c.obj]);
      expect(c.calls.some(k => k[0] === 0x8388)).toBe(c.b0a !== 0);
    }
    // null control: every gfx cleared at once
    expect(V.event5.every(c => c.after === 0)).toBe(false);
  });
});
