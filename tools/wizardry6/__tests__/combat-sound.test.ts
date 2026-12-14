/**
 * The combat round's sound and delay calls (game-rules 28, w6-sound-combat-calls): the committed combat vectors re-run under Unicorn with the sound player
 * JT -32634 and the delays LAB_0E21 / LAB_0E27 stubbed and logged, the missile animation LAB_0EE1 / LAB_0D9F and the status line LAB_0E31 run for real,
 * the scene steps stubbed (oracle/combat_sound.py -> oracle/sound-combat-<family>-vectors.json). The ports run under `withPresentation`; the sink must
 * hold the game's whole call stream (sounds, delays and the ports' own logged calls, in order), with bytes written and the generator unchanged.
 */
import { describe, expect, it } from 'vitest';
import { Mem, resolveAttack, weaponProc, setStatus, spellDamage, type Effect } from '../combat.ts';
import { runRound } from '../round.ts';
import { W6Rng } from '../rules.ts';
import { withPresentation, soundTimes } from '../sound-calls.ts';
import { loadVectors, isText } from './vec-util.ts';

const FAMS = ['attack', 'full', 'proc', 'setstatus', 'spelldmg', 'round'] as const;
type Fam = typeof FAMS[number];
const V: Record<Fam, any[]> = Object.fromEntries(FAMS.map((f) => [f, loadVectors(`W6_SOUND_${f.toUpperCase()}_VECTORS`, `sound-combat-${f}-vectors.json`)])) as any;
/** presentation words the harness gave the scene (animation cells, the animation flags, the status line word): not compared */
const PRES: [number, number][] = [[-10478, -10456], [-11734, -11732], [-15132, -15130], [-10488, -10486]];
const pres = (a: number, a4: number): boolean => isText(a, a4) || PRES.some(([lo, hi]) => a - a4 >= lo && a - a4 < hi);

function run(f: Fam, v: any, tweak?: (m: Mem, r: W6Rng) => void, sink = true): { out: Effect[]; ok: boolean } {
  const mem = new Mem(v.foot);
  const rng = new W6Rng(v.seed);
  tweak?.(mem, rng);
  const out: Effect[] = [];
  const body = (): void => {
    if (f === 'attack' || f === 'full') {
      resolveAttack(mem, rng, { a4: v.a4, attacker: v.T, hand: v.hand, kind: v.kind, exec: f === 'full', itemCastWord: (id) => v.items[id] });
    } else if (f === 'proc') weaponProc(mem, rng, v.a4, v.T, v.blk, v.tg, v.ti);
    else if (f === 'setstatus') setStatus(mem, rng, v.a4, v.args);
    else if (f === 'spelldmg') spellDamage(mem, rng, v.a4, ...(v.args as [number, number, number, number, number, number, number]));
    else runRound({ m: mem, rng, a4: v.a4 }, v.ret);
  };
  try {
    if (sink) withPresentation(out, body); else body();
  } catch { return { out, ok: false }; }
  const sort = (o: [number, number][]) => JSON.stringify(o.filter(([a]) => !pres(a, v.a4)).sort((x, y) => x[0] - y[0]));
  const ok = sort([...mem.wrote]) === sort(Object.entries<number>(v.diff).map(([a, b]) => [+a, b]))
    && JSON.stringify(out) === JSON.stringify(v.effects) && JSON.stringify([...rng.s]) === JSON.stringify(v.rng);
  return { out, ok };
}
const bad = (f: Fam, tweak?: (m: Mem, r: W6Rng) => void, sink = true): number => V[f].filter((v) => !run(f, v, tweak, sink).ok).length;

describe.each(FAMS)('combat sound calls: %s', (f) => {
  it.skipIf(V[f].length === 0)('the sink holds the game\'s call stream; bytes written and the generator as the game', () => {
    expect(bad(f)).toBe(0);
  }, 120_000);
});

describe.skipIf(V.attack.length === 0)('combat sound calls: coverage and null controls', () => {
  const sounds = new Set(FAMS.flatMap((f) => V[f].flatMap((v) => v.effects.filter((e: Effect) => e[0] === 'jt-32634').map((e: Effect) => parseInt(e[1], 16)))));
  it('covers the strike, the dodge / hit, the hurt cry, the fight sample, the death cries and the self-target sound', () => {
    for (const n of [0, 2, 6, 7, 8, 9, 10, 11, 12, 14]) expect(sounds.has(n)).toBe(true);
    expect(V.round.some((v) => v.effects.some((e: Effect) => e[0] === 'LAB_0E21' && e[1] === '0008'))).toBe(true);
  });
  it('null control: without a sink the stream is empty (and the vectors with calls fail)', () => {
    expect(bad('attack', undefined, false)).toBe(V.attack.filter((v) => v.effects.length > 0).length);
  });
  it('null control: another delay word changes the stream', () => {
    expect(bad('attack', (m, _r) => { const a = V.attack[0].a4 - 18602; m.b.set(a + 1, (m.u8(a + 1) + 4) & 0xff); })).toBeGreaterThan(V.attack.length / 2);
  });
  it('null control: another animation sound word changes the stream where an animation plays', () => {
    const n = bad('attack', (m) => { const a = V.attack[0].a4 - 10486; if (m.b.has(a + 1)) m.b.set(a + 1, (m.u8(a + 1) + 1) & 0xff); });
    expect(n).toBeGreaterThan(0);
  });
  it('null control: another seed disagrees', () => {
    expect(bad('full', (_m, r) => { r.s[0] = (r.s[0] + 3) % 30000 || 1; })).toBeGreaterThan(V.full.length / 4);
  });
  it('soundTimes: a sound after LAB_0E21(n) is n x 10 steps later', () => {
    expect(soundTimes([['LAB_0E21', '0002'], ['jt-32634', '0007'], ['LAB_0E27', '0004'], ['jt-32634', '0002']], 20))
      .toEqual([{ n: 7, atMs: 400 }, { n: 2, atMs: 600 }]);
  });
});
