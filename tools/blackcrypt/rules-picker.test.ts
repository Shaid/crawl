import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem, castSimple, type SpWorld } from './rules-spell';
import { BcRng, type RuleTables } from './rules';
import { pickerSetup, pickerEvent, pickerOpen, pickerClose, mapFrame, mapTiles, mapPickAt, mapClose, type PickerState } from './rules-picker';

// Harness: rules_oracle/vectors_picker.json.gz (make_vectors_picker.py: the real +0x100EA, +0x10852 with its event fetch hooked, CastSpell +0x7044 with the picker
// answering 4, the overview +0x3B94 with the mouse read hooked). game-rules 21.8.
const here = dirname(fileURLToPath(import.meta.url));
const T: RuleTables = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8')).tables;
const gen = resolve(here, 'rules_oracle/generated/vectors_picker.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_picker.json.gz'))).toString());
const hex = (r: BcRng) => (r as any).s.map((b: number) => b.toString(16).padStart(2, '0')).join('');
const CFG = 0x7000;
const build = (pokes: [string, number, number][]) => {
  const a = new A4Mem();
  for (const [k, o, v] of pokes) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
/** the bytes that differ from the poked image (the oracle's diff is the same: after the pokes, before vs after the call) */
const diffOf = (before: A4Mem, after: A4Mem) => {
  const out: Record<string, number> = {};
  for (const [o, v] of after.m) if (before.b(o) !== v) out[String(o)] = v;
  return out;
};
const pokeOf = (c: any, o: number) => (c.pokes as [string, number, number][]).filter(p => p[1] === o).map(p => p[2]).pop() ?? 0;
const stateOf = (c: any): PickerState => ({ states: [0, 1, 2, 3].map(k => pokeOf(c, 0x1a07 + k)), held: pokeOf(c, 0x1756), keyMode: pokeOf(c, 0x1a06), turnKeys: [pokeOf(c, CFG + 0x5c), pokeOf(c, CFG + 0x5d)] });

describe('the character picker +0x10852 and its set-up +0x100EA vs the real 68k', () => {
  it('set-up: states, words, flags and the living count byte for byte', () => {
    for (const c of V.setup) {
      const a = build(c.pokes), b = build(c.pokes);
      const n = pickerSetup(a);
      expect([n, diffOf(b, a)]).toEqual([c.out.d0, c.out.diff]);
    }
  });
  it('the loop: an event it ends on gives the oracle\'s pick, calls and image; any other event keeps it open with the oracle\'s calls for that pass', () => {
    let ended = 0, stayed = 0;
    for (const c of V.loop) {
      const r = pickerEvent(stateOf(c), { code: pokeOf(c, 0x1eb2), id: pokeOf(c, 0x1eb4) });
      const calls = r.calls.map(l => [l.off, l.w?.[0] ?? 0, 0]);
      if (c.out.ended) {
        ended++;
        const a = build(c.pokes), b = build(c.pokes);
        pickerOpen(a); const close = pickerClose(a, c.arg);
        expect(r.pick).toBe(c.out.d0);
        expect([...calls, ...close.map(l => [l.off, l.w?.[0] ?? 0, 0])].map(e => e[0])).toEqual(c.out.pass1.map((e: number[]) => e[0]));
        expect(diffOf(b, a)).toEqual(c.out.diff);
      } else {
        stayed++;
        expect(r.pick).toBeNull();
        expect(calls.map(e => e[0])).toEqual(c.out.pass1.map((e: number[]) => e[0]));
      }
    }
    expect(ended).toBeGreaterThan(10); expect(stayed).toBeGreaterThan(10);
  });
  it('null controls: picking without the state bit, or reading clicks while held, disagree', () => {
    let a = 0, b = 0;
    for (const c of V.loop) {
      const s = stateOf(c), ev = { code: pokeOf(c, 0x1eb2), id: pokeOf(c, 0x1eb4) };
      if (pickerEvent({ ...s, states: [3, 3, 3, 3] }, ev).pick !== (c.out.ended ? c.out.d0 : null)) a++;
      if (pickerEvent({ ...s, held: 0 }, ev).pick !== (c.out.ended ? c.out.d0 : null)) b++;
    }
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
  });
});

describe('the picker spells\' cancel through CastSpell (+0x7044, picker answering 4 or 0..3)', () => {
  it('pick 4: no effect, no charge (+0x4960); picks 0..3 as before', () => {
    let cancels = 0;
    for (const c of V.cancel) {
      const w: SpWorld = JSON.parse(JSON.stringify(c.world)); w.events = [];
      const rng = new BcRng(c.seed);
      const r = castSimple(w, c.spell, c.pick, T, rng);
      if (c.pick === 4) cancels++;
      expect([r.spent, r.failed]).toEqual([c.out.spent, c.out.failed]);
      w.chars.forEach((ch: any, i) => { for (const k of Object.keys(c.out.chars[i])) expect([c.spell, c.pick, i, k, ch[k]]).toEqual([c.spell, c.pick, i, k, c.out.chars[i][k]]); });
      expect(w.events.map(e => [e.type, e.due, e.a1, e.a2, e.a3])).toEqual(c.out.events);
      expect(hex(rng)).toBe(c.out.seed);
    }
    expect(cancels).toBeGreaterThan(5);
  });
});

describe('the overview map pick +0x3B94 vs the real 68k', () => {
  it('the frame, every tile drawn (row, tile, order) and the click\'s answer', () => {
    let hits = 0;
    for (const c of V.map) {
      const a = build(c.pokes), b = build(c.pokes);
      const f = mapFrame(a);
      expect(mapTiles(a, f).map(t => [t.row & 0xffff, t.tile])).toEqual(c.out.tiles.map((e: number[]) => [e[0] & 0xffff, e[1] & 0xff]));   // the draw reads the row and tile as words (MULU.W): the register's high half is not an argument
      const v = mapPickAt(f, c.v, c.v); if (v) hits++;
      expect(v).toBe(c.out.d0);
      mapClose(a);
      expect(diffOf(b, a)).toEqual(c.out.diff);
    }
    expect(hits).toBeGreaterThan(5);
  });
});
