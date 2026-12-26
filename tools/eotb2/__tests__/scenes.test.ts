/** A companion joining and the raising of the dead against START.EXE (`rules_oracle/scenes.py`). */
import { readFileSync } from 'node:fs';
import { join as path } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ABORT, join, raise, raiseOffers } from '../scenes.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { mem: [number, number[]][]; kind: 'join' | 'raise'; answer: number; menus: number[]; written: [number, number][] };
const { npcs, cases } = JSON.parse(gunzipSync(readFileSync(path(import.meta.dirname, '../rules_oracle/vectors/scenes.json.gz'))).toString()) as { npcs: number[]; cases: Vector[] };
const far = (_segment: number, offset: number) => npcs[offset] ?? 0;

function play(v: Vector, spoil = false): string | null {
  const g = new Game2({ call: (name: string) => { if (name === 'item.picked') return 0; return 0; } });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  if (v.kind === 'join') {
    // the first answer takes the companion in and marks the flag, the other changes nothing
    if (v.answer === (spoil ? 1 : 0)) { join(g, far, 0); g.w16(0x6e26, g.u16(0x6e26) | 0x40); }
  } else {
    const offers = raiseOffers(g, far, 'ABORT');
    if (offers.length !== v.menus[0]) return `offers ${offers.length} for ${v.menus[0]}`;
    raise(g, far, spoil ? ABORT : offers[v.answer]!.code);
  }
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    // scratch of the program's own: the chosen line, drawing state, the portrait's buffer, far pointers it keeps
    if (o === 0x6d7c || o === 0x62a5 || o === 0xe5c0 || o >= 0xf000 || (o >= 0x6592 && o < 0x6596)) continue;
    if (g.d[o] !== (written.get(o) ?? before[o]!)) return `byte ${o.toString(16)}: ${g.d[o]} for ${written.get(o) ?? before[o]}`;
  }
  return null;
}

describe('the scenes that change the party', () => {
  for (const kind of ['join', 'raise'] as const) {
    const these = cases.filter(v => v.kind === kind);
    it(`${kind}: ${these.length} made-up states equal the program`, () => {
      for (const [i, v] of these.entries()) expect(play(v), `case ${i}`).toBeNull();
    });
    it(`${kind}: the wrong choice does not pass`, () => {
      const chosen = these.filter(v => (kind === 'join' ? v.answer === 0 : v.answer < v.menus[0]! - 1));
      expect(chosen.length).toBeGreaterThan(20);
      expect(chosen.filter(v => play(v, true) !== null).length).toBeGreaterThan(chosen.length * 0.9);
    });
  }
});
