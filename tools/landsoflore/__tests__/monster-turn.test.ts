/**
 * The monsters' turn against the program (`rules_oracle/turns.py`): whole timer runs, one after another on the same
 * memory, on made-up blocks, walls, kinds and monsters. The program's constant tables come from the user's executable.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules, loadSegments } from '../rules';
import { monsterTimer } from '../monster-turn';
import { changePoints, monsterBlow, partyLost, shockAll, timedTick, type BlowHost } from '../monster-blow';

type Out = [string, ...number[]];
type Poke = [string, number, string];
interface Step { h?: number[]; a: number; i: Poke[]; w: Poke[]; c: Out[]; lost?: number }
interface World { i: Poke[]; s: Step[] }
const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const read = (name: string) => JSON.parse(gunzipSync(readFileSync(join(__dirname, `../rules_oracle/vectors/${name}.json.gz`))).toString()) as World[];
const all = read('turns'), fights = read('fights');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const DS_PARTS: [number, number][] = [[0x1f3b + 16 * 13, 0x1f3b + 16 * 14], [0x20d3, 0x20d5], [0x247d, 0x2481], [0x3842, 0x3845],
  [0x3e0c, 0x3e10], [0x4004, 0x4060], [0x4a9c, 0x4ae4], [0x4d5e, 0x4d62], [0x4d84, 0x4dcc], [0x8203, 0x8203 + 0x2800]];

/** a world played through; the number of the first run that differs, or -1 */
function play(exe: Uint8Array, world: World, twist: (g: LolRules) => void = () => {}, fight = false): number {
  const { ds, fs } = loadSegments(exe);
  const g = new LolRules({ call: () => 0 }, ds, fs);
  const put = (to: { ds: Uint8Array; fs: Uint8Array }, pokes: Poke[]) => {
    for (const [seg, ofs, h] of pokes) (seg === 'ds' ? to.ds : to.fs).set(hex(h), ofs);
  };
  put(g, world.i);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  let calls: Out[] = [];
  const host: BlowHost = {
    kind: () => undefined, itemScript: () => {}, taken: () => {},
    blockScript: (b, f, i) => { calls.push(['script', b, f, i]); },
    sound: (id, b) => { calls.push(['sound', id, b]); },
    door: b => { calls.push(['door', b]); },
    cry: id => { calls.push(['cry', id]); },
    // in a fight the whole blow runs; else the program's to-hit is a stub that only says who struck
    blow: at => { if (fight) monsterBlow(g, at, host); else calls.push(['blow', (at - 0x15fa) / 0x2e]); },
    classWord: (m, o) => g.f16(g.f16(0x362d + 0x82 * m + 0x13) + o),
    memberItemScript: (m, item, event) => { calls.push(['itemScript', m, item, event]); },
    deleteItem: item => { calls.push(['delete', item]); },
    timedEnd: () => { calls.push(['timedEnd']); },
    shot: (_, code) => { calls.push(['shot', code & 0xc000 ? code & 0x3fff : code]); if (fight && code === 1) shockAll(g, host); },
  };
  const far = (seg: number, ofs: number) => exe[0x3800 + seg * 16 + ofs] ?? 0;
  for (const [n, step] of world.s.entries()) {
    put(g, step.i);
    put(want, step.i);
    twist(g);
    put(want, step.w);
    calls = [];
    if (step.a === 3) changePoints(g, step.h![0]!, !!step.h![1], step.h![2]!, step.h![3]!);
    else if (step.a === 2) timedTick(g, host);
    else monsterTimer(g, step.a, far, host);
    if (JSON.stringify(calls) !== JSON.stringify(step.c)) return n;
    if (DS_PARTS.some(([a, b]) => !Buffer.from(g.ds.subarray(a, b)).equals(Buffer.from(want.ds.subarray(a, b))))) return n;
    if (!Buffer.from(g.fs).equals(Buffer.from(want.fs))) return n;
    if (fight && (g.u16(0x20d1) !== (want.ds[0x20d1]! | (want.ds[0x20d2]! << 8)) || (step.a !== 3 && Number(partyLost(g)) !== (step.lost ? 1 : 0)))) return n;
  }
  return -1;
}

describe.skipIf(!existsSync(EXE))('the monsters\' turn', () => {
  const exe = () => readFileSync(EXE);
  const runs = all.reduce((n, w) => n + w.s.length, 0);

  it('equals the program run for run', () => {
    expect(runs).toBeGreaterThan(2000);
    const bad = all.map((w, i) => [i, play(exe(), w)]).filter(([, n]) => n! >= 0);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it.each([
    // doors and walls decide fewer of the runs than the party and the dice do
    ['the party one square off', (g: LolRules) => { g.ds[0x7fd0] ^= 1; g.ds[0x7fd3] ^= 1; }, 200],
    ['another generator word', (g: LolRules) => { g.ds[0x3842] ^= 0x10; }, 200],
    ['the doors all shut', (g: LolRules) => { for (let w = 1; w < 12; w++) g.ds[0x531e + w] = 3; }, 20],
  ] as const)('null control: %s differs', (_, twist, least) => {
    const bad = all.filter(w => play(exe(), w, twist) >= 0);
    expect(bad.length).toBeGreaterThan(least);
  });
});

describe.skipIf(!existsSync(EXE))('the monsters\' blows', () => {
  const exe = () => readFileSync(EXE);

  it('fights equal the program run for run, to the party lost', () => {
    expect(fights.reduce((n, w) => n + w.s.length, 0)).toBeGreaterThan(8000);
    expect(fights.filter(w => w.s.at(-1)!.lost).length).toBeGreaterThan(20);
    const bad = fights.map((w, i) => [i, play(exe(), w, undefined, true)]).filter(([, n]) => n! >= 0);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it.each([
    ['better armour', (g: LolRules) => { for (let m = 0; m < 4; m++) g.fs[0x362d + 0x82 * m + 0x37] ^= 0x40; }, 40],
    ['another difficulty', (g: LolRules) => { g.ds[0x7fda] ^= 0x10; }, 20],
    ['every member a point stronger', (g: LolRules) => { for (let m = 0; m < 4; m++) g.fs[0x362d + 0x82 * m + 0x39]! += 1; }, 100],
  ] as const)('null control: %s differs', (_, twist, least) => {
    expect(fights.filter(w => play(exe(), w, twist, true) >= 0).length).toBeGreaterThan(least);
  });
});
