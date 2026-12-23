/**
 * Every sound and delay call of the combat round, with the round's scene clock (game-rules 45, w6-sound-combat-calls-2): the combat vectors re-run under
 * Unicorn with the delays, the scene step and the vanish / burst animation as the game's code, only the drawing stubbed (oracle/combat_sound2.py ->
 * oracle/sound-clock-<family>-vectors.json). The ports run under `withPresentation` with a `SceneClock`; compared are the whole call stream, the scene
 * step every sound falls on, the steps of the whole call, the bytes written (the scene's words included), the return value and the generator.
 * W6_SOUND_CLOCK_DIR points at a directory with larger generated sets (<family>.json).
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Mem, resolveAttack, weaponProc, setStatus, spellDamage, type Effect } from '../combat.ts';
import { areaDamage, areaStatus, areaStatus2, groupAll, groupDrain, groupPrismic, groupWeak } from '../engines.ts';
import { breath } from '../breath.ts';
import { summon } from '../encounter.ts';
import { hide, run as runAway } from '../flee.ts';
import { swapParty, useItem } from '../itemuse.ts';
import { runRound } from '../round.ts';
import { W6Rng } from '../rules.ts';
import { castEffect, castSpell } from '../spells.ts';
import { SceneClock, note, withPresentation } from '../sound-calls.ts';
import { loadVectors, isText } from './vec-util.ts';

const FAMS = ['attack', 'full', 'proc', 'setstatus', 'spelldmg', 'round', 'spells', 'engines', 'cast', 'breath', 'flee', 'swap', 'useitem', 'summon'] as const;
type Fam = typeof FAMS[number];
const dir = process.env.W6_SOUND_CLOCK_DIR;
const V: Record<Fam, any[]> = Object.fromEntries(FAMS.map((f) => [f, loadVectors('-', dir ? resolve(dir, `${f}.json`) : `sound-clock-${f}-vectors.json`)])) as any;
const h16 = (v: number) => (v & 0xffff).toString(16).padStart(4, '0'), h32 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
const ENG: Record<string, (c: any, w: number[], fx: Effect[]) => void> = {
  area_dmg: areaDamage, area_stat: areaStatus, area_stat2: areaStatus2, grp_drain: groupDrain, grp_all: groupAll, grp_weak: groupWeak, grp_pm: groupPrismic,
};
/** A4-10480, 'a delay ran', is a flag of sound-calls.ts here; A4-10488 the port writes as the game */
const skip = (a: number, a4: number) => isText(a, a4) || (a - a4 >= -10480 && a - a4 < -10478);
/** the harness runs these for real where the port only records them; the panel redraws LAB_0DFE are logged by the engines in another list (engines.test.ts) */
const QUIET: Partial<Record<Fam, string[]>> = { round: ['cloud_msg', 'equip'], engines: ['psync'], breath: ['psync'], spelldmg: ['psync'] };
const own = (e: Effect) => ['jt-32634', 'LAB_0E21', 'LAB_0E27', 'LAB_0E1F'].includes(e[0]);
const rec = (v: any, key: string) => { const h: string | undefined = v.recs?.[key]; if (!h) throw new Error(`record ${key} not in the vector`); return Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)); };

function body(f: Fam, v: any, mem: Mem, rng: W6Rng): number | void {
  const c = { m: mem, rng, a4: v.a4 }, fx: Effect[] = [], A = v.A;
  switch (f) {
    case 'attack': case 'full': resolveAttack(mem, rng, { a4: v.a4, attacker: v.T, hand: v.hand, kind: v.kind, exec: f === 'full', itemCastWord: (id) => v.items[id] }); return;
    case 'proc': weaponProc(mem, rng, v.a4, v.T, v.blk, v.tg, v.ti); return;
    case 'setstatus': setStatus(mem, rng, v.a4, v.args); return;
    case 'spelldmg': spellDamage(mem, rng, v.a4, ...(v.args as [number, number, number, number, number, number, number])); return;
    case 'round': runRound(c, v.ret); return;
    case 'spells': castEffect(c, A, v.spell, v.power, { call(name, w) { note([name, w.map(h16).join('')]); return v.ret[name] ?? 0; } }); return;
    case 'engines': ENG[v.eng]!(c, v.w.map((x: number) => (x < 0 ? x & 0xffff : x)), fx); return;
    case 'cast': return castSpell(c, A, (a, spell, power) => note(['spell_effect', h32(a) + h16(spell) + h16(power)]));
    case 'breath': return breath(c, A, fx);
    case 'flee': (v.what === 'hide' ? hide : runAway)(c, A); return;
    case 'swap': swapParty(c, v.a, v.b, fx); return;
    case 'useitem': useItem(c, A, (id) => { const r = rec(v, `1:${id}`); return { w28: (r[28]! << 8) | r[29]!, b60: r[60]!, b69: r[69]! }; }, fx); return;
    case 'summon': summon(c, { loadMonster: (id, dest) => rec(v, `4:${id}`).forEach((b, k) => mem.w8(dest + k, b)), formation: () => 0, picture: () => undefined }, v.ids, v.n); return;
  }
}

interface Tweak { mem?: (m: Mem, v: any) => void; rng?: (r: W6Rng) => void; noClock?: boolean }
function check(f: Fam, v: any, t: Tweak = {}): string {
  const mem = new Mem(v.foot), rng = new W6Rng(v.seed);
  t.mem?.(mem, v); t.rng?.(rng);
  const out: Effect[] = [], clock = new SceneClock(mem, v.a4);
  let ret: number | void;
  try { ret = withPresentation(out, () => body(f, v, mem, rng), t.noClock ? null : clock); } catch (e) { return (e as Error).message; }
  const quiet = (l: Effect[]) => JSON.stringify(l.filter((e) => !(QUIET[f] ?? []).includes(e[0])));
  if (quiet(out) !== quiet(v.effects)) return 'calls';
  if (JSON.stringify(clock.sounds.map((s) => [s.n, s.step])) !== JSON.stringify(v.steps) || clock.steps !== v.total) return 'steps';
  const sort = (l: [number, number][]) => JSON.stringify(l.filter(([a]) => !skip(a, v.a4)).sort((x, y) => x[0] - y[0]));
  if (sort([...mem.wrote]) !== sort(Object.entries<number>(v.diff).map(([a, b]) => [+a, b]))) return 'bytes';
  if (JSON.stringify([...rng.s]) !== JSON.stringify(v.rng)) return 'rng';
  if (typeof v.ret === 'number' && (f === 'cast' || f === 'breath') && (ret! & 0xffff) !== v.ret) return 'ret';
  return '';
}
const bad = (f: Fam, t?: Tweak): string[] => V[f].map((v, k) => [k, check(f, v, t)] as const).filter(([, e]) => e).map(([k, e]) => `${k}: ${e}`);

describe.each(FAMS)('combat round clock: %s', (f) => {
  it.skipIf(V[f].length === 0)('calls, scene steps, bytes and generator as the game', () => { expect(bad(f)).toEqual([]); }, 120_000);
});

describe.skipIf(V.spells.length === 0)('combat round clock: coverage and null controls', () => {
  const heard = (f: Fam) => new Set(V[f].flatMap((v) => v.steps.map((s: number[]) => s[0])));
  it('covers all 82 spells, both kinds of animation, the vanish sound, the breaths', () => {
    expect(new Set(V.spells.map((v) => v.spell)).size).toBe(82);
    expect(V.spells.some((v) => v.effects[0]?.[0] === 'LAB_0E1F')).toBe(true);
    for (const n of [5, 6, 14]) expect(heard('spells').has(n)).toBe(true);
    expect(heard('breath').has(14)).toBe(true);
    for (const f of ['full', 'engines', 'setstatus'] as Fam[]) expect(heard(f).has(5)).toBe(true);
  });
  it('null control: no clock, another delay word, another animation word, another seed', () => {
    expect(bad('spells', { noClock: true }).length).toBeGreaterThan(V.spells.length / 2);
    const byte = (d: number, add: number) => ({ mem: (m: Mem, v: any) => { const a = v.a4 + d + 1; if (m.b.has(a)) m.b.set(a, (m.u8(a) + add) & 0xff); } });
    for (const f of ['flee', 'useitem', 'cast', 'spells', 'swap', 'summon', 'breath'] as Fam[]) expect(bad(f, byte(-18602, 4)).length).toBeGreaterThan(0);
    expect(bad('breath', byte(-15132, 1)).length).toBeGreaterThan(0);
    expect(bad('spells', byte(-10486, 1)).length).toBeGreaterThan(5);
    expect(bad('spells', byte(-11734, 1)).length).toBeGreaterThan(5);
    expect(bad('engines', { rng: (r) => { r.s[1] = (r.s[1]! + 1) % 30000 || 1; } }).length).toBeGreaterThan(V.engines.length / 4);
  });
  it('null control: a spell run as its neighbour', () => {
    expect(V.spells.filter((v) => check('spells', { ...v, spell: (v.spell + 1) % 82 }) !== '').length).toBeGreaterThan(V.spells.length / 2);
  });
  it('only the sounds, delays and scene frames are new in the stream', () => {
    expect(V.flee.every((v) => v.effects.every(own))).toBe(true);
  });
});
