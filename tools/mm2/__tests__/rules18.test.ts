/**
 * Pass 16 (game-rules 25.3): the battle's sounds. The rule ports were harnessed with the sound player CODE+0x6FB8 quiet, so their call points of the player are
 * checked here a second way: every vector of the battle units runs again as the game's own code on the remake's 68000 interpreter (`cpu.ts`, verified against
 * Unicorn in rules16.test.ts) with the oracle's stubs of that unit but the player logged, from the vector's read footprint (strict memory: the interpreter must
 * write exactly the vector's bytes), and the order of the sound ids it plays must equal what the port gives its `soundCall` sink (`sound-calls.ts`).
 * Null controls: a port without the sink's calls, and sound 9 in place of 8 at the monster's removal, disagree. Needs the user's `mm2`; without it the file skips.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem, g, type Mem } from '../rules-mem.ts';
import { Machine } from '../cpu.ts';
import { load } from './vectors.ts';
import { have, img } from './picvec.ts';
import { withSounds } from '../sound-calls.ts';
import { castCombat, castNonCombat } from '../rules4.ts';
import { castNonCombat2 } from '../rules5.ts';
import { monsterDies, monsterSpecial, damageMonster, resolvePartyHit } from '../rules3.ts';
import { xpAward } from '../rules.ts';

vi.setConfig({ testTimeout: 300000 });

const QUIET3 = [0x1119e, 0x132e6, 0x129cc, 0x05070, 0x05030, 0x22376, 0x22480, 0x218ea, 0x22108];
/** rules.py QUIET_UI without the sound player */
const QUIET_UI = [0x03266, 0x0316e, 0x042dc, 0x04032, 0x04088, 0x0425a, 0x05070, 0x054f2, 0x06798, 0x05080, 0x06da6, 0x044e0, 0x129cc, 0x12848,
  0x21624, 0x21b9a, 0x2206e, 0x22076, 0x22108, 0x218ea, 0x22480, 0x22376, 0x21c1e, 0x22958, 0x220be, 0x05030];

interface Unit {
  /** the routine and its arguments for a vector */
  entry: number; args?: (v: any) => number[];
  /** the oracle's quiet stubs for the unit (rules.py / rules4.py / rules5.py) */
  quiet: number[];
  /** the port, run with the vector's scripts */
  port(m: Mem, v: any): void;
}
const ESC = 0x1b;
const UNITS: Record<string, Unit> = {
  cbspell: { entry: 0xcfd0, args: v => [v.spell], quiet: [...QUIET3, 0x044e0, 0x06798], port: (m, v) => castCombat(m, v.spell, { keys: [...v.keys], picks: [...v.picks], kills: [...v.kills] }) },
  ncspell: { entry: 0xcd90, args: v => [v.spell], quiet: [...QUIET3, 0x044e0, 0x06798, 0x042dc], port: (m, v) => castNonCombat(m, v.spell, { keys: [], picks: [...v.picks], kills: [] }) },
  ncspell2: { entry: 0xcd90, args: v => [v.spell], quiet: [...QUIET3, 0x044e0, 0x06798, 0x042dc, 0x0223a],
    port: (m, v) => castNonCombat2(m, v.spell, { keys: [], picks: [...v.picks], kills: [], ikeys: [...v.ikeys] }) },
  mondeath: { entry: 0x10e5e, quiet: QUIET_UI, port: m => monsterDies(m) },
  mondamage: { entry: 0x10eac, quiet: QUIET_UI, port: m => damageMonster(m) },
  resolve: { entry: 0x11040, quiet: [...QUIET_UI, 0x132e6], port: m => resolvePartyHit(m) },
  monspecial2: { entry: 0x0fd8c, quiet: [...QUIET_UI, 0x132e6, 0x1119e], port: m => void monsterSpecial(m) },
  xpaward: { entry: 0x12430, quiet: [0x042dc, 0x22076, 0x22108, 0x218ea, 0x22376, 0x2249c, 0x06798, 0x1215a, 0x123b0], port: m => void xpAward(m) },
};

/** the game's routine on the interpreter: the sound ids in order, and whether its writes are the vector's */
function game(u: Unit, v: any): { sounds: number[]; writes: boolean } {
  const m = new StrictMem(v.init, v.wpre);
  const calls: [string, number[]][] = [];
  const keys = [...(v.keys ?? v.ikeys ?? [])], picks = [...(v.picks ?? [])], kills = [...(v.kills ?? [])];
  const key = () => (keys.length ? keys.shift()! : ESC);
  const mc = new Machine(img!, m, { key, calls, pages: null });
  for (const o of u.quiet) mc.stub(o, () => {});
  mc.stub(0x042aa, () => (picks.length ? picks.shift()! : ESC));
  if (v.kills) { mc.stub(0x10eac, () => { if (kills.shift()) m.w16(g(-3852), 0xffff); }); mc.stub(0x10e5e, () => {}); }
  mc.call(u.entry, u.args ? u.args(v) : [], 20_000_000);
  return { sounds: calls.filter(c => c[0] === 'sound').map(c => c[1][0]), writes: JSON.stringify(m.changes()) === JSON.stringify(v.fin) };
}
function port(u: Unit, v: any): number[] {
  const m = new StrictMem(v.init, v.wpre), out: number[] = [];
  withSounds(id => out.push(id), () => u.port(m, v));
  return out;
}
const avail = (u: string) => existsSync(resolve('tools/mm2/rules_oracle/generated', `${u}.json`)) || existsSync(resolve('tools/mm2/rules_oracle/vectors', `${u}.json.gz`));

describe.skipIf(!have)('the battle rules\' sound calls against the game\'s code on the 68000 interpreter (game-rules 25.3)', () => {
  for (const [name, u] of Object.entries(UNITS)) {
    it.skipIf(!avail(name))(`${name}: the interpreter writes the vector's bytes and plays the sounds the port's sink gets`, () => {
      const V = load(name);
      const bad: string[] = [];
      let sounded = 0;
      V.forEach((v: any, i: number) => {
        const r = game(u, v);
        if (!r.writes) { bad.push(`#${i}: interpreter writes`); return; }
        const p = port(u, v);
        if (r.sounds.length) sounded++;
        if (JSON.stringify(p) !== JSON.stringify(r.sounds)) bad.push(`#${i}${v.spell !== undefined ? ` spell ${v.spell}` : ''}: game ${r.sounds} port ${p}`);
      });
      expect(bad.slice(0, 5)).toEqual([]);
      expect(sounded).toBeGreaterThan(0);
    });
  }
  it.skipIf(!avail('mondeath') || !avail('cbspell'))('null controls: no sink calls, or sound 9 at the removal, disagree', () => {
    const md = load('mondeath').slice(0, 20);
    const withSink = md.filter((v: any) => JSON.stringify(game(UNITS.mondeath, v).sounds) !== JSON.stringify([])).length;
    expect(withSink).toBeGreaterThan(10);   // a port without the call (an empty list) disagrees with most deaths
    const nine = md.filter((v: any) => { const s = port(UNITS.mondeath, v).map(x => (x === 8 ? 9 : x)); return JSON.stringify(s) !== JSON.stringify(game(UNITS.mondeath, v).sounds); }).length;
    expect(nine).toBeGreaterThan(10);
  });
});
