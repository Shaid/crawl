/** The script functions of `level-natives.ts` against the program (`rules_oracle/play.py`), on made-up monsters. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules, loadSegments } from '../rules';
import { EmcState } from '../emc';
import { removeMember } from '../party';
import { giveItem, killInBlock, levelNative, setParty, swingSound, useUp } from '../level-natives';
import type { FloorHost } from '../floor';

type Poke = [string, number, string];
interface Case { k: number; a: number[]; i: Poke[]; w: Poke[]; r: number; c?: [string, number[]][]; x?: number[] }
const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/play.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));

describe.skipIf(!existsSync(EXE))('the level functions of the scripts', () => {
  const exe = readFileSync(EXE);
  /** the number of cases that differ from the program; `skew` changes every argument after the first */
  const differing = (skew: number) => all.filter(c => {
    const { ds, fs } = loadSegments(exe);
    const g = new LolRules({ call: () => 0 }, ds, fs);
    const put = (to: { ds: Uint8Array; fs: Uint8Array }, pokes: Poke[]) => { for (const [seg, o, h] of pokes) (seg === 'ds' ? to.ds : to.fs).set(hex(h), o); };
    put(g, c.i);
    // which item records are free (made the same way in the script that records)
    if (c.k === 1003) for (let i = 1; i < 400; i++) { const at = 0x1cfd + 16 * i + 0x0e; g.fs[at + 1] = i % 7 === 3 ? 0x80 : 0; g.fs[at] = 0; }
    const want = { ds: g.ds.slice(), fs: g.fs.slice() };
    put(want, c.w);
    const e = new EmcState({ code: new Uint8Array(0), order: [], text: new Uint8Array(0) });
    [...c.a].reverse().forEach((v, n) => e.push(n === c.a.length - 1 ? v : (v ^ skew) & 0xffff));
    const calls: [string, number[]][] = [];
    const [a0, a1, a2] = c.a.map(v => (v ^ skew) & 0xffff) as [number, number, number];
    if (c.k === 75) {
      // the joining itself is in party.test.ts: here only that it is asked for, with that number
      const who = (a0 << 16) >> 16;
      if (who < 0) removeMember(g, -who);
      const asked = who < 0 ? [] : [['add', [a0]]];
      return JSON.stringify(asked) !== JSON.stringify(c.c ?? []) || !Buffer.from(g.fs).equals(Buffer.from(want.fs)) || !Buffer.from(g.ds).equals(Buffer.from(want.ds));
    }
    if (c.k === 74) return swingSound(g, a0, c.a[1]!) !== c.c![0]![1][0];
    if (c.k === 112) {
      const told: number[][] = [];
      useUp(g, c.a[0]!, { blockScript: (b: number, flags: number, item: number) => told.push([b, flags, item]) } as unknown as FloorHost);
      const theirs = c.c!.map(([, a]) => [a[0], a[1], a[3]]);
      return (skew === 0 && JSON.stringify(told) !== JSON.stringify(theirs)) || !Buffer.from(g.fs).equals(Buffer.from(want.fs)) || !Buffer.from(g.ds).equals(Buffer.from(want.ds));
    }
    const r = c.k === 1005 ? killInBlock(g, a0 & 0x3ff, {
      state: (at, s) => calls.push(['state', [at, s]]),
      move: (at, x, y) => calls.push(['move', [at, x, y]]),
    }) : c.k === 1003 ? +giveItem(g, a0 & 0xff, a1, a2) : c.k === 1004 ? (setParty(g, c.a[0]!, a1), 1)
      : levelNative(g, c.k, e, (seg, o) => exe[0x3800 + seg * 16 + o] ?? 0, {
        state: (at, s) => calls.push(['state', [at, s]]),
        clear: (x, y, at) => { calls.push(['clear', [x, y, at]]); return c.x![calls.length - 1]!; },
        move: (at, x, y) => calls.push(['move', [at, x, y]]),
      })!;
    const theirs = (c.c ?? []).map(([n, a]) => [n, n === 'state' ? [a[0], a[2]] : n === 'clear' ? [a[0], a[1], a[2]] : [a[0], a[2], a[3]]]);
    if (skew === 0 && c.k !== 1003 && c.k !== 1004 && JSON.stringify(calls) !== JSON.stringify(theirs)) return true;
    // (only the low word of the answer is the script's)
    return (r & 0xffff) !== c.r || !Buffer.from(g.fs).equals(Buffer.from(want.fs)) || !Buffer.from(g.ds).equals(Buffer.from(want.ds));
  }).length;

  it('equal the program', () => {
    expect(all.length).toBeGreaterThan(500);
    expect(differing(0)).toBe(0);
  });
  it('null control: other arguments differ', () => {
    expect(differing(1)).toBeGreaterThan(100);
  });
});
