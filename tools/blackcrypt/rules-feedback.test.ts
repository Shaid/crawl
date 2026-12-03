import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFeedbackTables, flightSteps, gemSlide, flight, tombstone, splatBlit, faceBlit, stripCalls, hurtCalls, fmt28012, type FxCall, type StripCall, type StripChar } from './rules-feedback';

// Harness: rules_oracle/vectors_feedback.json.gz (make_vectors_feedback.py: the real draw routines in musashi, every primitive hooked and logged). game-rules 25.
// The port walks tables of the user's S_1 (build/cache/blackcrypt), so the call-by-call checks skip without it; the formatter checks run always.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const S1 = resolve(root, 'build/cache/blackcrypt/bcdft_decompressed.bin'), S2 = resolve(root, 'build/cache/blackcrypt/bcdft_s2_data.bin');
const have = existsSync(S1) && existsSync(S2);
const gen = resolve(here, 'rules_oracle/generated/vectors_feedback.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_feedback.json.gz'))).toString());
const T = have ? extractFeedbackTables(readFileSync(S1)) : null;
const s2 = have ? readFileSync(S2) : null;
/** mode-1 region record i (A4-0x7652 + 14 i): x, y */
const rect = (i: number) => { const o = 0x7ffe - 0x7652 + 14 * i; return { x: (s2![o] << 8 | s2![o + 1]) << 16 >> 16, y: (s2![o + 2] << 8 | s2![o + 3]) << 16 >> 16 }; };

/** the generator's reduced form of a blit-routine trace */
const fx = (c: FxCall) => c.f === 'blit' || c.f === 'floor' ? [c.d, c.x, c.y] : c.f === 'present' ? ['p'] : c.f === 'copy' ? ['c'] : ['f', c.x, c.y, c.w, c.h, c.c];
const sc = (c: StripCall): unknown[] => {
  switch (c.f) {
    case 'text': return ['text', c.text, c.x, c.y, c.c];
    case 'face': return ['face', c.x, c.y, c.k];
    case 'splat': case 'ghost': return [c.f, c.x, c.y];
    case 'tomb': return ['tomb', c.slot];
    case 'marker': return ['marker', c.slot, 1];
    case 'icon': return [c.busy ? 'busyicon' : 'icon', c.item, c.x, c.y];
    case 'empty': return ['empty', 0, c.x, c.y];
    case 'dead': return ['dead', c.slot, c.v];
    case 'status': return ['status', c.ch, c.slot];
    case 'hp': return ['hp', c.ch, 0];
  }
};
interface VChar { name: string; hp: number; hands: [number, number]; busy: number; hurt: number; kind: number; dmg: number; hits: [number, number]; level: number; ac: number }
const asChar = (c: VChar): StripChar => ({ ...c });

describe('the number formatter +0x28012', () => {
  it('drops leading zeros, keeps the last place, right-aligns in the width, and shows the low places of a sign-extended negative', () => {
    expect(fmt28012(0, 0)).toBe('0');
    expect(fmt28012(0, 1207)).toBe('1207');
    expect(fmt28012(2, 7)).toBe(' 7');
    expect(fmt28012(3, 5)).toBe('  5');
    expect(fmt28012(3, 1234)).toBe('234');
    expect(fmt28012(3, -1)).toBe('295');
  });
});

describe.skipIf(!have)('feedback draw routines (harness)', () => {
  it('reads its tables at the instructions it cites', () => {
    const s = flightSteps(readFileSync(S1));
    expect(s.other).toEqual([0, 4, 12]); expect(s.arrow).toEqual([2, 2, 6]);
    expect(T!.gem.panels.map(p => [p.row, p.rows])).toEqual([[25, 6], [25, 6]]);
  });
  it('the gem slide +0x23D4E: every blit, flip and copy, both directions, every skull state', () => {
    expect(V.gem.length).toBe(10);
    for (const c of V.gem) expect(gemSlide(T!, c.arg, c.skull).map(fx), `arg ${c.arg} skull ${c.skull}`).toEqual(c.calls);
  });
  it('the flight +0x21A78 / +0x219B6: every blit and flip, all depths and sides, random items', () => {
    for (const c of V.flight) {
      const item = c.kind !== undefined ? { kind: c.kind as 0 | 1 } : { gfx: c.gfx as number };
      expect(flight(T!, item, c.depth, c.side).map(fx), JSON.stringify({ ...c, calls: undefined })).toEqual(c.calls);
    }
  });
  it('the tombstone, the splat and the face records', () => {
    for (const c of V.prims) {
      const got = c.routine === 'tomb' ? tombstone(T!, c.slot) : c.routine === 'splat' ? [splatBlit(T!, c.x, c.y)] : [faceBlit(T!, c.x, c.y, c.k)];
      expect(got.map(fx), JSON.stringify({ ...c, calls: undefined })).toEqual(c.calls);
    }
  });
  it(`the adventure-screen redraw +0x148C8: the strip's calls for ${V.strip.length} random parties`, () => {
    for (const c of V.strip) {
      const want = c.calls.filter((e: unknown[]) => e[0] !== 'top');
      const got = stripCalls(c.chars.map(asChar), c.order, c.active, c.held > 0, rect).map(sc);
      expect(got, JSON.stringify({ ...c, calls: undefined })).toEqual(want);
    }
  });
  it('DamageCharacter +0x17686 in screen mode 1: what it draws at once, survivable and fatal', () => {
    for (const c of V.hurt) {
      const want = c.calls.filter((e: unknown[]) => e[0] !== 'sched' && e[0] !== 'sfx');
      const slotOf = (ch: number) => c.order.indexOf(ch);
      // the active character as the death leaves it (rules-death.ts): itself when it was not the one, else the first living formation slot scanning 3 down to 0 (the last one found wins: the lowest living slot)
      let act = c.active;
      if (c.fatal && act === c.ch) { act = 4; for (let s = 3; s >= 0; s--) if (c.order[s] !== c.ch && c.chars[c.order[s]].hp !== 0) act = c.order[s]; }
      const got = hurtCalls(asChar(c.chars[c.ch]), c.ch, slotOf(c.ch), c.kind, c.dmg, c.fatal, rect, slotOf(act)).map(sc);
      expect(got, JSON.stringify({ ...c, calls: undefined })).toEqual(want);
    }
  });
  it('null controls: a different kind, damage, hit word or slot changes the calls', () => {
    const c0 = V.strip.find((c: { chars: VChar[] }) => c.chars.every(ch => ch.hp !== 0 && ch.hurt === 0))!;
    const base = stripCalls(c0.chars.map(asChar), c0.order, c0.active, false, rect).map(sc);
    const hurt = c0.chars.map((ch: VChar, i: number) => asChar(i === c0.order[0] ? { ...ch, hurt: 1, kind: 5, dmg: 9 } : ch));
    expect(stripCalls(hurt, c0.order, c0.active, false, rect).map(sc)).not.toEqual(base);
    const hit = c0.chars.map((ch: VChar, i: number) => asChar(i === c0.order[1] ? { ...ch, hits: [3, 0] } : ch));
    expect(stripCalls(hit, c0.order, c0.active, false, rect).map(sc)).not.toEqual(base);
    expect(tombstone(T!, 0).map(fx)).not.toEqual(V.prims[1].calls);
    expect(gemSlide(T!, 0, 4).map(fx)).not.toEqual(V.gem.find((c: { arg: number; skull: number }) => c.arg === 1 && c.skull === 4).calls);
    expect(flight(T!, { kind: 0 }, 3, 0).map(fx)).not.toEqual(flight(T!, { kind: 0 }, 3, 1).map(fx));
  });
});
