/** A companion joining, the raising of the dead and what else changes the party against START.EXE (`rules_oracle/scenes.py`). */
import { readFileSync } from 'node:fs';
import { join as path } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { awardNextLevel } from '../member.ts';
import { ABORT, campDrop, choosable, choose, join, meeting, NOBODY, raise, raiseOffers } from '../scenes.ts';
import { Game2 } from '../remake/rules.ts';

type Kind = 'join' | 'raise' | 'second' | 'third' | 'full' | 'raisefull' | 'camp' | 'choose' | 'bless' | 'return';
type Vector = { mem: [number, number[]][]; kind: Kind; member?: number; answer: number; answers: number[]; menus: number[]; written: [number, number][] };
const KIND = { join: 0, full: 0, second: 1, third: 2 };
const load = (name: string) => JSON.parse(gunzipSync(readFileSync(path(import.meta.dirname, `../rules_oracle/vectors/${name}.json.gz`))).toString()) as { npcs: number[]; cases: Vector[] };
const first = load('scenes'), second = load('scenes-party');
const npcs = first.npcs, cases = [...first.cases, ...second.cases];
const far = (_segment: number, offset: number) => npcs[offset] ?? 0;

function play(v: Vector, spoil = false): string | null {
  const g = new Game2({ call: () => 0 });
  for (const [o, b] of v.mem) g.d.set(b, o);
  const before = g.d.slice();
  // whom to drop: the program's menu counts from 0, the seventh line turns the companion away
  const nth = v.kind === 'return' ? 0 : 1;                        // no question goes before it there
  const whom = () => (spoil ? (v.answers[nth]! + 1) % 7 : v.answers[nth]!);
  if (v.kind === 'join' || v.kind === 'full' || v.kind === 'second' || v.kind === 'third') {
    let asked = 0;
    meeting(g, far, KIND[v.kind], { ask: () => 1 + (v.answers[Math.min(asked++, v.answers.length - 1)]! ^ (spoil && v.kind !== 'full' ? 1 : 0)), show: () => {}, whom });
    if (v.kind !== 'full' && asked !== v.menus.length) return `menus ${asked} for ${v.menus.length}`;
  } else if (v.kind === 'raise' || v.kind === 'raisefull') {
    const offers = raiseOffers(g, far, 'ABORT');
    if (offers.length !== v.menus[0]) return `offers ${offers.length} for ${v.menus[0]}`;
    raise(g, far, spoil && v.kind === 'raise' ? ABORT : offers[v.answer]!.code, whom);
  } else if (v.kind === 'camp') campDrop(g, spoil ? (v.member! + 1) % 6 : v.member!);
  else if (v.kind === 'choose') {
    const places = choosable(g);
    if (places.length + 1 !== v.menus[0]) return `choices ${places.length} for ${v.menus[0]}`;
    choose(g, places[spoil ? (v.answer + 1) % (places.length + 1) : v.answer] ?? NOBODY);
  } else if (v.kind === 'bless') awardNextLevel(g, spoil ? (v.member! + 1) % 6 : v.member!);
  else if (!spoil) join(g, far, 4, whom);
  const written = new Map(v.written);
  for (let o = 0; o < 0x10000; o++) {
    // scratch of the program's own: the chosen line, drawing state, the portrait's buffer, far pointers it keeps
    if ((o === 0x6d7c && v.kind !== 'choose') || o === 0x62a5 || o === 0xe5c0 || o >= 0xf000 || (o >= 0x6592 && o < 0x6596) || (o >= 0xcbc4 && o < 0xcbc8)) continue;
    if (g.d[o] !== (written.get(o) ?? before[o]!)) return `byte ${o.toString(16)}: ${g.d[o]} for ${written.get(o) ?? before[o]}`;
  }
  return null;
}

describe('the scenes that change the party', () => {
  for (const kind of ['join', 'second', 'third', 'raise', 'full', 'raisefull', 'camp', 'choose', 'bless', 'return'] as const) {
    const these = cases.filter(v => v.kind === kind);
    it(`${kind}: ${these.length} made-up states equal the program`, () => {
      expect(these.length).toBeGreaterThanOrEqual(40);
      for (const [i, v] of these.entries()) expect(play(v), `case ${i}`).toBeNull();
    });
    it(`${kind}: the wrong choice does not pass`, () => {
      // the cases where the spoilt choice could change something, and how many of them must show it
      const chosen = these.filter(v => {
        if (kind === 'raise') return v.answer < v.menus[0]! - 1;
        if (kind === 'join') return v.answer === 0;
        if (kind === 'full') return v.answers[0] === 0;
        if (kind === 'raisefull') return v.menus.length > 1;
        return v.written.length > 0 || kind === 'second' || kind === 'third';
      });
      const share = { join: 0.9, second: 0.9, third: 0.7, raise: 0.9, full: 0.9, raisefull: 0.9, camp: 0.7, choose: 0.9, bless: 0.8, return: 0.9 }[kind];
      expect(chosen.length).toBeGreaterThan(15);
      expect(chosen.filter(v => play(v, true) !== null).length).toBeGreaterThan(chosen.length * share);
    });
  }
});
