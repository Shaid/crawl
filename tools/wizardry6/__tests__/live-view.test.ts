/**
 * The 3D view on live memory (game-rules 21): the remake's view (planes rebuilt from the maze block in memory, the torch and door-opening frames)
 * equals the game's view renderer LAB_0554 run under Unicorn on the same memory (`oracle.py live`). Committed vectors hold the oracle's viewport
 * hashes only (`oracle/liveview-vectors.json`, written by `oracle/live-view-gen.ts`); entity cases are recomputed from the engine. Needs the user's
 * files and the generated assets (skips without them); the live oracle sample also needs a Python with unicorn.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { blockField, livePlanes, setBlockField, BLOCK_FIELDS, type BlockField } from '../live-planes';

const VEC = JSON.parse(readFileSync(resolve('tools/wizardry6/oracle/liveview-vectors.json'), 'utf8')) as { vectors: Array<Record<string, unknown> & { cls: string; hash: string }> };

describe('live planes (no data)', () => {
  it('SetBitField / GetBitField round trip at every width and bit position, neighbours untouched', () => {
    const b = new Uint8Array(1346);
    for (let k = 0; k < b.length; k++) b[k] = (k * 37 + 11) & 0xff;
    for (const f of Object.keys(BLOCK_FIELDS) as BlockField[]) {
      const bits = BLOCK_FIELDS[f].bits;
      for (const cell of [0, 1, 3, 5, 7, 100, 767]) {
        const before = [cell - 1, cell + 1].filter(c => c >= 0 && c < 768).map(c => blockField(o => b[o]!, f, c));
        for (let v = 0; v < 1 << bits; v++) { setBlockField(b, f, cell, v); expect(blockField(o => b[o]!, f, cell)).toBe(v); }
        expect([cell - 1, cell + 1].filter(c => c >= 0 && c < 768).map(c => blockField(o => b[o]!, f, c))).toEqual(before);
      }
    }
  });
  it('a dense cell reads its region\'s cell at the origin the block holds; off-map cells keep the file fill', () => {
    const b = new Uint8Array(1346);
    b[0x1e0 + 2] = 20; b[0x1ec + 2] = 30;             // region 2 at (20, 30)
    setBlockField(b, 'wallA', 2 * 64 + 1 * 8 + 3, 3);   // local (3, 1)
    setBlockField(b, 'feature', 2 * 64 + 1 * 8 + 3, 9);
    const W = 4, H = 4, region = new Array(W * H).fill(-1);
    region[1 * W + 2] = 2;                               // dense (2, 1) = absolute (2 + 21, 1 + 30) = local (3, 1)
    const p = livePlanes({ width: W, height: H, level: 0, region, wallA: new Array(16).fill(2), wallB: new Array(16).fill(2) }, { x: 21, y: 30 }, o => b[o]!);
    expect(p.wallA[1 * W + 2]).toBe(3);
    expect(p.feature[1 * W + 2]).toBe(9);
    expect(p.wallA[0]).toBe(2);
    expect(p.feature[0]).toBe(0);
  });
});

const live = await import('../oracle/live-view').catch(() => null);
const have = !!live?.haveLiveData();

describe.skipIf(!have)('the 3D view on live memory vs the game (committed oracle hashes)', async () => {
  const L = live!;
  const { loadIndexedBank, loadSlots } = await import('../render-through-dungeon');
  const slots = loadSlots(), bank = loadIndexedBank();
  const visits = new Map(L.entityVisits().map(v => [`${v.level}:${v.slot}`, v]));
  const caseOf = (v: (typeof VEC.vectors)[number]) => {
    const c = { ...v } as unknown as import('../oracle/live-view').LiveCase & { hash: string };
    if (c.cls === 'entity') c.edits = visits.get(`${c.level}:${c.slot}`)?.edits;
    return c;
  };

  it('every committed vector renders the game\'s viewport', () => {
    const bad: string[] = [];
    const n: Record<string, number> = {};
    for (const v of VEC.vectors) {
      const c = caseOf(v);
      n[c.cls] = (n[c.cls] ?? 0) + 1;
      if (c.cls === 'entity' && !c.edits) { bad.push(`entity L${c.level} slot ${c.slot}: the handler made no edit`); continue; }
      if (L.hashView(L.renderCase(c, slots, bank)) !== c.hash) bad.push(`${c.cls} L${c.level} (${c.x},${c.y}) f${c.f}`);
    }
    expect(bad).toEqual([]);
    expect(n.synth).toBeGreaterThan(100); expect(n.door).toBeGreaterThan(20); expect(n.torch).toBeGreaterThan(20); expect(n.entity).toBeGreaterThan(200);
  }, 600_000);

  it('null controls: the level files\' planes miss the edits, frame 0 misses the torch and the door frames', () => {
    let staticDiff = 0, edited = 0, frameDiff = 0, framed = 0;
    for (const v of VEC.vectors) {
      const c = caseOf(v);
      if (c.cls === 'synth' || c.cls === 'entity') { edited++; if (L.hashView(L.renderCase(c, slots, bank, { planes: L.levelBase(c.level).planes })) !== c.hash) staticDiff++; }
      if (c.cls === 'door' || c.cls === 'torch') { framed++; if (L.hashView(L.renderCase(c, slots, bank, { torch: 0, door: 0 })) !== c.hash) frameDiff++; }
    }
    expect(staticDiff / edited).toBeGreaterThan(0.3);
    expect(frameDiff / framed).toBeGreaterThan(0.9);
  }, 600_000);

  it('the engine\'s view planes after a map-editing handler are the block-derived planes the oracle rendered', () => {
    let n = 0;
    for (const v of visits.values()) {
      expect(JSON.stringify(L.engineViewPlanes(v))).toBe(JSON.stringify(L.casePlanes({ cls: 'entity', level: v.level, x: 0, y: 0, f: 0 }, v.edits)));
      n++;
    }
    expect(n).toBeGreaterThan(100);
  }, 600_000);

  it('a fresh synthetic sample through the oracle itself (when a Python with unicorn is there)', async () => {
    const { findPython, runLive } = await import('../oracle/live-view-gen');
    const py = findPython();
    if (!py) return;
    const cases = L.synthCases(0x51ab, 30);
    const g = runLive(py, cases);
    const bad = cases.filter((c, i) => L.hashView(L.renderCase(c, slots, bank)) !== L.hashView(g.subarray(i * L.VIEW_BYTES, (i + 1) * L.VIEW_BYTES)));
    expect(bad).toEqual([]);
  }, 600_000);
});
