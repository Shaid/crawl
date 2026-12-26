/**
 * The monsters' turn against the program (`rules_oracle/turns.py`): whole timer runs, one after another on the same
 * memory, on made-up blocks, walls, kinds and monsters. The program's constant tables come from the user's executable.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LolRules, loadSegments } from '../rules';
import { monsterTimer, type TurnHost } from '../monster-turn';

type Out = [string, ...number[]];
type Poke = [string, number, string];
interface Step { a: number; i: Poke[]; w: Poke[]; c: Out[] }
interface World { i: Poke[]; s: Step[] }
const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/turns.json.gz'))).toString()) as World[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const DS_PARTS: [number, number][] = [[0x1f3b + 16 * 13, 0x1f3b + 16 * 14], [0x20d3, 0x20d5], [0x247d, 0x2481], [0x3842, 0x3845],
  [0x3e0c, 0x3e10], [0x4004, 0x4060], [0x4a9c, 0x4ae4], [0x4d5e, 0x4d62], [0x4d84, 0x4dcc], [0x8203, 0x8203 + 0x2800]];

/** a world played through; the number of the first run that differs, or -1 */
function play(exe: Uint8Array, world: World, twist: (g: LolRules) => void = () => {}): number {
  const { ds, fs } = loadSegments(exe);
  const g = new LolRules({ call: () => 0 }, ds, fs);
  const put = (to: { ds: Uint8Array; fs: Uint8Array }, pokes: Poke[]) => {
    for (const [seg, ofs, h] of pokes) (seg === 'ds' ? to.ds : to.fs).set(hex(h), ofs);
  };
  put(g, world.i);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  let calls: Out[] = [];
  const host: TurnHost = {
    kind: () => undefined, itemScript: () => {}, taken: () => {},
    blockScript: (b, f, i) => { calls.push(['script', b, f, i]); },
    sound: (id, b) => { calls.push(['sound', id, b]); },
    door: b => { calls.push(['door', b]); },
    cry: id => { calls.push(['cry', id]); },
    blow: at => { calls.push(['blow', (at - 0x15fa) / 0x2e]); },
    shot: (_, code) => { calls.push(['shot', code & 0xc000 ? code & 0x3fff : code]); },
  };
  const far = (seg: number, ofs: number) => exe[0x3800 + seg * 16 + ofs] ?? 0;
  for (const [n, step] of world.s.entries()) {
    put(g, step.i);
    put(want, step.i);
    twist(g);
    put(want, step.w);
    calls = [];
    monsterTimer(g, step.a, far, host);
    if (JSON.stringify(calls) !== JSON.stringify(step.c)) return n;
    if (DS_PARTS.some(([a, b]) => !Buffer.from(g.ds.subarray(a, b)).equals(Buffer.from(want.ds.subarray(a, b))))) return n;
    if (!Buffer.from(g.fs).equals(Buffer.from(want.fs))) return n;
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
