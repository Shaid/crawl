/**
 * Pass 18 (game-rules 29, `rules_oracle/rules20.py`): `retreat` CODE+0x11646, the monster melee hit's application `applyHit` CODE+0xFF42 and the game-over routine
 * CODE+0x5376 -> 0x14106, each run whole in Unicorn. The ports (`rules16.ts`) run against a strict memory seeded with the vector's read footprint and must write
 * exactly its bytes (and play its sounds); the same vectors run again as the game's own code on the remake's 68000 interpreter (`cpu.ts`) with the oracle's stubs
 * (the game-over routine's pictures are checked in `rules16.test.ts` with the other `pic*` units). Null controls for each port.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem, g, type Mem } from '../rules-mem.ts';
import { Machine } from '../cpu.ts';
import { load } from './vectors.ts';
import { have, img, unruns } from './picvec.ts';
import { withSounds } from '../sound-calls.ts';
import { applyHit, gameOverEnd, gameOverKeys, gameOverStart, retreat, monsterVerbLeaf, VERB_LEAVES, type ApplyHitOpts, type VerbLeaf, type VerbLeafOpts } from '../rules16.ts';
import { monsterSpellVerb } from '../rules4.ts';

const avail = (u: string) => existsSync(resolve('tools/mm2/rules_oracle/generated', `${u}.json`)) || existsSync(resolve('tools/mm2/rules_oracle/vectors', `${u}.json.gz`));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const vec = (v: any) => ({ init: unruns(v.init), wpre: unruns(v.wpre), fin: unruns(v.fin) });

/** rules.py QUIET_UI without the sound player, and the routine's own UI helpers (rules20.py MHIT_QUIET) */
const MHIT_QUIET = [0x03266, 0x0316e, 0x042dc, 0x04032, 0x04088, 0x0425a, 0x05070, 0x054f2, 0x06798, 0x05080, 0x06da6, 0x044e0, 0x129cc, 0x12848,
  0x21624, 0x21b9a, 0x2206e, 0x22076, 0x22108, 0x218ea, 0x22480, 0x22376, 0x21c1e, 0x22958, 0x220be, 0x05030, 0x132e6, 0x1119e, 0x10f3e];

/** rules.py QUIET_UI | rules4.py QUIET3 without the sound player (rules20.py `mverb`, as rules6 `monleaf`) */
const MVERB_QUIET = [...new Set([...MHIT_QUIET.slice(0, -3), 0x1119e, 0x132e6, 0x129cc, 0x05070, 0x05030, 0x22376, 0x22480, 0x218ea, 0x22108])];
/** CODE+0x1FB4E(verb) as the engine runs it: the verb's bytes and dice (rules4), then its leaves */
function verbPort(m: Mem, verb: number, o: VerbLeafOpts = {}) {
  for (const [leaf] of monsterSpellVerb(m, verb)) {
    if (!(VERB_LEAVES as readonly string[]).includes(leaf)) throw new Error(`leaf ${leaf}`);
    monsterVerbLeaf(m, leaf as VerbLeaf, o);
  }
}

/** the port on the vector: does it write exactly the vector's bytes (and play its sounds) */
function portAgrees(v: any, f: (m: Mem) => void): string | null {
  const x = vec(v), m = new StrictMem(x.init, x.wpre), sounds: number[] = [];
  try { withSounds(id => sounds.push(id), () => f(m)); } catch (e) { return String(e); }
  if (!same(m.changes(), x.fin)) return 'writes';
  const want = v.calls.filter((c: any) => c[0] === 'sound').map((c: any) => c[1][0]);
  if (!same(sounds, want)) return `sounds ${sounds} != ${want}`;
  return null;
}
/** the game's routine on the interpreter with the oracle's stubs */
function gameAgrees(v: any, entry: number, quiet: number[], args: number[] = []): string | null {
  const x = vec(v), m = new StrictMem(x.init, x.wpre), calls: [string, number[]][] = [];
  const mc = new Machine(img!, m, { key: () => { throw new Error('no key expected'); }, calls, pages: null });
  for (const o of quiet) mc.stub(o, () => {});
  try { mc.call(entry, args, 5_000_000); } catch (e) { return String(e); }
  if (!same(m.changes(), x.fin)) return 'writes';
  if (!same(calls, v.calls)) return 'calls';
  return null;
}
const allAgree = (V: any[], f: (v: any) => string | null) => { const bad: string[] = []; V.forEach((v, i) => { const e = f(v); if (e) bad.push(`#${i}: ${e}`); }); return bad; };

describe('retreat CODE+0x11646 (rules20 `retreat`, game-rules 29.1)', () => {
  it.skipIf(!avail('retreat'))('the port writes every vector\'s bytes (entry square, found buffer, counters, the members left behind)', () => {
    const V = load('retreat');
    expect(allAgree(V, v => portAgrees(v, m => retreat(m))).slice(0, 5)).toEqual([]);
    expect(V.length).toBeGreaterThan(10);
    // the vectors hold both sides of A4-1315 and members killed
    const killed = (v: any) => Object.keys(unruns(v.fin)).some(k => { const d = Number(k) - g(-10814); return d >= 0 && d < 48 * 130 && d % 130 === 38; });
    expect(V.some(killed)).toBe(true);
    expect(V.some((v: any) => !killed(v) && v.size > 0)).toBe(true);
  });
  it.skipIf(!avail('retreat'))('null controls: nobody killed, the found buffer kept, the line at 0x40 each disagree', () => {
    const V = load('retreat');
    for (const o of [{ noKill: true }, { keepFound: true }, { cond: 0x40 }]) expect(V.filter((v: any) => portAgrees(v, m => retreat(m, o)) !== null).length, JSON.stringify(o)).toBeGreaterThan(0);
  });
  it.skipIf(!have || !avail('retreat'))('the game\'s code on the 68000 interpreter writes every vector\'s bytes', () => {
    const V = load('retreat');
    expect(allAgree(V, v => gameAgrees(v, 0x11646, [])).slice(0, 5)).toEqual([]);
  });
});

describe('applyHit CODE+0xFF42 (rules20 `mhit`, game-rules 29.2)', () => {
  it.skipIf(!avail('mhit'))('the port writes every vector\'s bytes and plays its sounds', () => {
    const V = load('mhit');
    expect(allAgree(V, v => portAgrees(v, m => applyHit(m))).slice(0, 5)).toEqual([]);
    expect(V.length).toBeGreaterThan(10);
  });
  it.skipIf(!avail('mhit'))('null controls: no halving, A4-1270 kept, the verb drawn for a ranged hit, the hits as the gate, the save flags in A4 globals', () => {
    const V = load('mhit');
    for (const o of [{ noHalve: true }, { noClear: true }, { verbAlways: true }, { byHits: true }, { globalFlags: true }] as ApplyHitOpts[]) {
      expect(V.filter((v: any) => portAgrees(v, m => applyHit(m, o)) !== null).length, JSON.stringify(o)).toBeGreaterThan(0);
    }
  });
  it.skipIf(!have || !avail('mhit'))('the game\'s code on the 68000 interpreter writes every vector\'s bytes and logs its sounds', () => {
    const V = load('mhit');
    expect(allAgree(V, v => gameAgrees(v, 0x0ff42, MHIT_QUIET)).slice(0, 5)).toEqual([]);
  });
});

describe('the game-over routine CODE+0x5376 -> 0x14106 (rules20 `gameover`, game-rules 29.3)', () => {
  it.skipIf(!avail('gameover'))('the state half: death counter + 1, sound 7, keys up to Enter, the home town, then the roster read back and the inn', () => {
    const V = load('gameover');
    const bad: string[] = [];
    V.forEach((v: any, i: number) => {
      const x = vec(v), m = new StrictMem(x.init, x.wpre), sounds: number[] = [];
      withSounds(id => sounds.push(id), () => { gameOverStart(m); gameOverEnd(m); });
      const ch = m.changes() as Record<string, number>;
      for (const [k, val] of Object.entries(ch)) if (x.fin[k] !== val) bad.push(`#${i}: ${Number(k) - g(0)}`);
      // every other byte the routine writes is the text layer's window pool (CODE+0x21624 opens the window there, A4-914 .. -880)
      for (const k of Object.keys(x.fin)) if (!(k in ch) && !(Number(k) - g(0) >= -914 && Number(k) - g(0) < -880)) bad.push(`#${i}: also ${Number(k) - g(0)}`);
      if (!same(v.calls.map((c: any) => c[0]), ['sound', 'rload', 'roster']) || !same(sounds, [7])) bad.push(`#${i}: calls`);
      if (gameOverKeys(v.keys) !== v.keys.length) bad.push(`#${i}: keys`);
    });
    expect(bad.slice(0, 5)).toEqual([]);
    expect(V.some((v: any) => v.keys.length > 1)).toBe(true);
  });
  it.skipIf(!avail('gameover'))('null controls: a wait that ends on any key takes fewer keys; a port without the counter writes other bytes', () => {
    const V = load('gameover');
    const anyKey = (keys: number[]) => (keys.length ? 1 : -1);
    expect(V.filter((v: any) => anyKey(v.keys) !== v.keys.length).length).toBeGreaterThan(0);   // the game read and dropped them
    expect(V.filter((v: any) => { const x = vec(v), m = new StrictMem(x.init, x.wpre); gameOverEnd(m); return !('' + (g(-31090) + 1) in m.changes()) && (String(g(-31090) + 1) in x.fin); }).length).toBeGreaterThan(0);
  });
});

describe('monster spell verbs 9, 11-14, 29 (rules20 `mverb`, game-rules 29.4)', () => {
  it.skipIf(!avail('mverb'))('CODE+0x1FB4E with the six leaves: the port writes every vector\'s bytes', () => {
    const V = load('mverb');
    expect(allAgree(V, v => portAgrees(v, m => verbPort(m, v.verb))).slice(0, 5)).toEqual([]);
    for (const verb of [9, 11, 12, 13, 14, 29]) expect(V.some((v: any) => v.verb === verb), String(verb)).toBe(true);
  });
  it.skipIf(!avail('mverb'))('null controls: the caster kept alive, gold taken from hirelings too, no swaps, the damage sum started at 0', () => {
    const V = load('mverb');
    for (const o of [{ noDie: true }, { allGold: true }, { noSwap: true }, { clearSum: true }] as VerbLeafOpts[]) {
      expect(V.filter((v: any) => portAgrees(v, m => verbPort(m, v.verb, o)) !== null).length, JSON.stringify(o)).toBeGreaterThan(0);
    }
  });
  it.skipIf(!have || !avail('mverb'))('the game\'s code on the 68000 interpreter writes every vector\'s bytes', () => {
    const V = load('mverb');
    expect(allAgree(V, v => gameAgrees(v, 0x1fb4e, MVERB_QUIET, [v.verb])).slice(0, 5)).toEqual([]);
  });
});

describe('the monster turn\'s `special` leaf CODE+0x1042C (rules20 `mspecial`, game-rules 29.5)', () => {
  it.skipIf(!avail('mspecial'))('it writes nothing and plays sound 9 (a message and a timed wait otherwise): the engine\'s sound and no effect are the routine', () => {
    const V = load('mspecial');
    expect(V.filter((v: any) => Object.keys(unruns(v.fin)).length || !same(v.calls, [['sound', [9]]])).length).toBe(0);
    expect(V.length).toBeGreaterThan(10);
  });
  it.skipIf(!have || !avail('mspecial'))('the game\'s code on the 68000 interpreter agrees', () => {
    const V = load('mspecial');
    expect(allAgree(V, v => gameAgrees(v, 0x1042c, MHIT_QUIET)).slice(0, 5)).toEqual([]);
  });
});
