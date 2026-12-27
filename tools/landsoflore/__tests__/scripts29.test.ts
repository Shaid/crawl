/** The later levels' script functions and the breath against the program (`rules_oracle/scripts29.py`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { EmcState, EMC } from '../emc';
import { LolRules } from '../rules';
import { breath, scriptNative, type ScriptHost } from '../script-natives';

const FILE = join(__dirname, '../rules_oracle/vectors/scripts29.json.gz');
type Call = [string, number[]];
interface Vec { fn: number | 'breath'; args: number[]; pokes: [string, number, number[]][]; calls: Call[]; r: number; die?: number; after: [string, number, number[]][] }

describe.skipIf(!existsSync(FILE))('Lands of Lore: script functions of the later levels', () => {
  const all = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as Vec[];
  const state = (v: Vec) => {
    const g = new LolRules({ call: () => 0 });
    for (const [seg, at, data] of v.pokes) data.forEach((b, i) => {
      if (seg === 'fs') g.fw8(at + i, b);
      else if (seg === 'ds') g.w8(at + i, b);
    });
    return g;
  };
  /** the kind table of function 50 stands in the scratch segment */
  const kindByte = (v: Vec) => (kind: number, at: number) => v.pokes.find(p => p[0] === 'buf' && p[1] === 0x2000 + 13 * kind + at)?.[2][0] ?? 0;

  function run(v: Vec, args = v.args) {
    const g = state(v), calls: Call[] = [];
    const h: ScriptHost = {
      sound: id => calls.push(['sound', [id]]), soundAt: (id, b) => calls.push(['soundAt', [id, b]]),
      unlink: (i, b) => calls.push(['unlink', [i, b]]), crush: b => calls.push(['crush', [b]]),
      setWall: (b, s, w) => calls.push(['wall', [b, s, w]]),
      // the stand-in for the experience routine raises the level by what the program's run was given
      experience: (m, skill, amount) => {
        calls.push(['experience', [m, skill, amount & 0xffff, (amount >>> 16) & 0xffff]]);
        const grown = v.pokes.filter(p => p[0] === 'fs' && p[1] === 0x362d + 0x82 * m + 0x66 + skill);
        if (grown.length) g.fw8(0x362d + 0x82 * m + 0x66 + skill, grown[grown.length - 1]![2][0]!);
      },
      kindByte: kindByte(v), message: () => {}, finale: () => {},
      turn: d => calls.push([d, []]),
    };
    // function 175's vectors hold the level twice: before, and as the stood-in routine leaves it
    if (v.fn === 175) {
      const [m, skill] = v.args, at = 0x362d + 0x82 * m! + 0x66 + skill!;
      g.fw8(at, v.pokes.find(p => p[1] === at)![2][0]!);
    }
    const e = new EmcState({ code: new Uint8Array(0), order: [], text: new Uint8Array(0) });
    e.set(EMC.sp, 2);
    args.forEach((a, i) => e.set(EMC.stack + 4 + 2 * i, a));
    const r = scriptNative(g, v.fn as number, e, h);
    return { g, r, calls };
  }
  const bytes = (g: LolRules, after: Vec['after']) => after.map(([seg, at, data]) => [seg, at, data.map((_, i) => (seg === 'fs' ? g.f8(at + i) : g.u8(at + i)))]);
  /** what the program's run called, in the port's terms */
  const expected = (v: Vec): Call[] => v.calls.filter(c => c[0] !== 'shake' && c[0] !== 'row').map(c => (c[0] === 'sound' ? ['sound', [c[1][0]!]] : c[0] === 'left' || c[0] === 'right' ? [c[0], []] : c));
  const matches = (v: Vec, out: ReturnType<typeof run>) => {
    const fn = v.fn as number;
    const answered = [140, 141, 57, 58, 166].includes(fn) ? true : out.r === v.r;
    // of the scene functions only the words the scripts can see are ported: the panels' places are drawing
    return answered && JSON.stringify(out.calls) === JSON.stringify(expected(v)) && JSON.stringify(bytes(out.g, v.after)) === JSON.stringify(v.after);
  };

  it('answers, writes and calls as the program does', () => {
    const vectors = all().filter(v => v.fn !== 'breath');
    expect(vectors.length).toBeGreaterThan(1600);
    const different: string[] = [];
    for (const v of vectors) {
      const out = run(v);
      if (!matches(v, out)) different.push(`${v.fn} ${JSON.stringify(v.args)}: ${out.r} for ${v.r} ${JSON.stringify(out.calls)} for ${JSON.stringify(v.calls)}`);
    }
    expect(different.slice(0, 5)).toEqual([]);
    expect(different.length).toBe(0);
  });

  it('can fail: with the first argument changed, each function that takes one disagrees somewhere', () => {
    const vectors = all().filter(v => v.fn !== 'breath' && v.args.length);
    for (const fn of new Set(vectors.map(v => v.fn))) {
      // functions whose result does not hang on the first argument alone are controlled by another one
      const which = fn === 175 ? 1 : fn === 165 ? 2 : fn === 132 ? 2 : fn === 96 ? 1 : 0;
      const changed = (v: Vec) => v.args.map((a, i) => (i !== which ? a : fn === 4 ? 10 + ((a - 9) & 3) : fn === 186 ? +(a !== 1)
        : [57, 58, 166].includes(fn as number) ? a : fn === 140 || fn === 141 ? +!a : (a + 1) & 0xffff));
      const own = vectors.filter(v => v.fn === fn);
      expect(own.some(v => !matches(v, run(v, changed(v)))), `function ${fn}`).toBe(true);
    }
  });

  it('breathes on the members the program breathes on', () => {
    const vectors = all().filter(v => v.fn === 'breath');
    expect(vectors.length).toBeGreaterThan(100);
    const play = (v: Vec, die: number) => {
      const calls: Call[] = [];
      breath(state(v), {
        roll: (t, s) => { calls.push(['roll', [t, s]]); return die; }, sound: id => calls.push(['sound', [id]]),
        hurt: (...a) => calls.push(['hurt', a]),
      });
      return JSON.stringify(calls);
    };
    for (const v of vectors) expect(play(v, v.die!)).toBe(JSON.stringify(v.calls));
    expect(vectors.filter(v => play(v, (v.die! % 4) + 1) !== JSON.stringify(v.calls)).length).toBeGreaterThan(20);
  });
});
