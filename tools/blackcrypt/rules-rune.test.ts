import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { glyphDrawer, effectGroup, renderBusy } from './rules-rune';
import { A4Mem, stepPos } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

// Harness: rules_oracle/vectors_rune.json.gz (make_vectors_rune.py: the structure drawer +0x224C on type-0x10 records and PlayEffect +0x2558C on the user's
// BCSPEED.EFF bank, run for real in oracle_spell with the calls hooked). The drawer checks run always (synthetic records); the group checks read the user's bcdfa
// and S_1 and skip without them. game-rules 27.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_rune.json.gz'))).toString()) as {
  drawer: { obj: number; a: number; c: number; kind: number; b7: number; depth: number; lat: number; busy: number; calls: [number, number, number][] }[];
  group: { effect: number; group: number; blits: [number, number, number, number][] }[] };
const S1 = resolve(root, 'build/cache/blackcrypt/bcdft_decompressed.bin'), BCDFA = resolve(root, 'data/blackcrypt/amiga/bcdfa');
const have = existsSync(S1) && existsSync(BCDFA);
const bank = have ? new Uint8Array(readFileSync(BCDFA)).subarray(0x15f8d, 0x15f8d + 20195) : null;
const s1 = have ? readFileSync(S1) : null;
const start = (k: number) => s1!.readUInt32BE(0x2598a + 4 * k);

describe('the structure drawer +0x224C on a glyph (harness)', () => {
  it('every case: the busy word A4+0x1A1A after the call (0xBEEF = untouched) and the calls', () => {
    for (const c of V.drawer) {
      const r = glyphDrawer({ c: c.c, kind: c.kind, b7: c.b7 }, c.obj, c.depth, c.lat);
      expect([r.busy ?? 0xbeef, r.calls], JSON.stringify(c)).toEqual([c.busy, c.calls]);
    }
    expect(V.drawer.filter(c => c.busy !== 0xbeef).length).toBeGreaterThan(20);
  });
  it('null control: writing the word at any depth / lateral disagrees', () => {
    const bad = V.drawer.filter(c => { const busy = (c.c & 0xffff) === 3 ? c.obj : 0xbeef; return busy !== c.busy; });
    expect(bad.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!have)('PlayEffect +0x2558C: one group of a BCSPEED.EFF effect (harness)', () => {
  it('every case: the blits (x, y, GFK record, frame) in order, groups past the effect\'s last included', () => {
    for (const c of V.group) expect(effectGroup(bank!, start(c.effect), c.group), `${c.effect}/${c.group}`).toEqual(c.blits);
  });
  it('null control: the group index taken as a record count (no 0xFF runs skipped) disagrees', () => {
    const c = V.group.find(g => g.group > 0 && g.blits.length)!;
    const p = start(c.effect) + 4 + 6 * c.group;
    const wrong: number[][] = []; for (let q = p; !(bank![q] & 0x80); q += 6) wrong.push([bank![q + 3], bank![q + 4], bank![q], bank![q + 1]]);
    expect(wrong).not.toEqual(c.blits);
  });
});

describe('the view redraw\'s busy word (code: +0x2D46 clears it, the builder hands a word-+0xC-3 glyph one square ahead to the drawer)', () => {
  const world = (facing: number, recs: { type: number; c: number; a?: number; kind?: number; monster?: boolean; cat?: number }[], at?: [number, number]) => {
    const a = new A4Mem(); a.setW(0x1742, 20); a.setW(0x1740, 20); a.setW(0x1744, facing);
    const [x, y] = at ?? stepPos(20, 20, facing);
    recs.forEach((r, i) => { const id = 10 + i, o = OBJ(id); a.setB(o, r.monster ? 0x80 : 0); a.setB(o + 4, r.cat ?? 0); a.setB(o + 5, r.type); a.setW(o + 0xa, r.a ?? 0); a.setW(o + 0xc, r.c); a.setW(o + 0x10, r.kind ?? 2); a.setW(o + 0x12, i + 1 < recs.length ? id + 1 : 0); });
    a.setW(CELL(x, y), 0x0ff0); a.setW(CELL(x, y) + 2, recs.length ? 10 : 0);
    return a;
  };
  it('a hidden glyph (word +0xC = 3) ahead, any facing: the word is its id and its rune is drawn (effect = kind, group = byte +7)', () => {
    for (let f = 0; f < 4; f++) expect(renderBusy(world(f, [{ type: 0x10, c: 3, kind: 4 }]))).toEqual({ busy: 10, runes: [{ obj: 10, effect: 4, group: 0 }] });
    expect(renderBusy(world(1, [{ type: 0x10, c: 1, monster: true }, { type: 0x10, c: 3, kind: 1 }])).busy).toBe(11);   // past a monster in the chain
  });
  it('null controls: a drawn glyph (+0xC = 2), an invisible one (+0xC = 1), word +0xA set, a glyph beside the square ahead: the word stays 0', () => {
    expect(renderBusy(world(0, [{ type: 0x10, c: 2 }])).busy).toBe(0);
    expect(renderBusy(world(0, [{ type: 0x10, c: 1 }])).busy).toBe(0);
    expect(renderBusy(world(0, [{ type: 0x10, c: 3, a: 1 }])).busy).toBe(0);
    expect(renderBusy(world(0, [{ type: 0x10, c: 3 }], [21, 21])).busy).toBe(0);
    expect(renderBusy(world(0, [])).busy).toBe(0);
  });
});
