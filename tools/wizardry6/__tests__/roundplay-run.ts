/**
 * Whole combat rounds with their pictures (game-rules section 46), for the comparison with the game (oracle/roundplay.py). A case is only numbers
 * (seed, monster, the party's orders); the engine and the user's files give the rest, so nothing retail is stored.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { haveLevels, haveRetail, loadAssets, retailFiles, RETAIL_DIR } from '../remake/node-files';
import { adopt, doRound, itemRec, makeEngine, type RoundSnapshot, type W6State, type W6World } from '../remake/engine';
import { takeRoundSnapshot } from '../remake/engine';
import { recordRound } from '../remake/round-view';
import { diffRuns } from '../remake/image';
import { W6Rng } from '../rules';
import type { PartyPlan } from '../combat-sim';
import { SUMMON } from '../spells';
import { SEC1, SEC2 } from '../remake/image';

/** item records in the scenario's section 1 */
const ITEM_COUNT = Math.floor((SEC2.off - SEC1.off) / SEC1.size);

export const have = haveRetail() && haveLevels();
const A4 = 0x160000 + 0x7ffe, A4_18602 = A4 - 18602, A4_29901 = A4 - 29901;
export interface PlayCase { seed: number; monster: number; rounds: number; plans: (PartyPlan | null)[][]; view: number; items?: number[]; equip?: number[];
  /** before the first round: lingering clouds [group, kind, duration, tick] and a shield strength written into every shield byte of those groups */
  clouds?: [number, number, number, number][]; shields?: number }

/** the case list: a fixed pseudo-random choice of monsters and orders */
export function cases(n: number, seed = 46): PlayCase[] {
  const r = new W6Rng([seed, 7 * seed + 1, 13 * seed + 5]);
  const pick = (k: number): number => r.random(k);
  return Array.from({ length: n }, (_, c) => {
    const rounds = 1 + pick(4);
    const mix = c % 3;   // 0: swords, 1: mostly spells, 2: everything
    const plan = (): PartyPlan | null => {
      const k = mix === 0 ? 0 : mix === 1 ? (pick(4) ? 1 : 0) : pick(7);
      if (k === 1) return { act: 'cast', spell: pick(80), power: 1 + pick(3), tg: 1, ti: 0 };
      if (k === 2) return { act: 'hide' };
      if (k === 3) return pick(4) ? { act: 'useitem', slot: pick(3), tg: 1, ti: 0 } : { act: 'run' };
      if (k === 4) return { act: 'swap', to: pick(6) };
      if (k === 5) return { act: 'cast', spell: pick(80), power: 1 + pick(6), tg: pick(2), ti: 0 };
      return null;
    };
    return { seed: 1 + pick(30000), monster: 1 + pick(180), rounds, plans: Array.from({ length: rounds }, () => Array.from({ length: 6 }, plan)), view: pick(200) };
  });
}

/**
 * Cases for what random orders seldom reach: summoning spells and the group cloud, items with a cast word put into the members' first rows (`items`: ids by
 * member), and members ordered to change equipment (`equip`). Numbers only; `itemIds` are the scenario's items that carry a cast word.
 */
export function extraCases(n: number, itemIds: readonly number[], seed = 38): PlayCase[] {
  const r = new W6Rng([seed, 7 * seed + 1, 13 * seed + 5]);
  const pick = (k: number): number => r.random(k);
  const spells = [28, ...SUMMON];
  return Array.from({ length: n }, () => {
    const rounds = 1 + pick(2);
    const plan = (): PartyPlan | null => {
      const k = pick(4);
      if (k === 0) return { act: 'cast', spell: spells[pick(spells.length)]!, power: 1 + pick(6), tg: 1, ti: 0 };
      if (k === 1) return { act: 'useitem', slot: 0, tg: 1, ti: 0 };
      return null;
    };
    return {
      seed: 1 + pick(30000), monster: 1 + pick(180), rounds, plans: Array.from({ length: rounds }, () => Array.from({ length: 6 }, plan)), view: pick(200),
      items: Array.from({ length: 6 }, () => itemIds[pick(itemIds.length)]!), equip: [pick(6)],
    };
  });
}

/** fights that start with group clouds up (all four kinds, party and monsters) and shields, which random orders seldom leave standing */
export function cloudCases(n: number, seed = 55): PlayCase[] {
  const r = new W6Rng([seed, 7 * seed + 1, 13 * seed + 5]);
  const pick = (k: number): number => r.random(k);
  return Array.from({ length: n }, () => {
    const spell = [28, 44, 68, 26, 14, 70];
    const plan = (): PartyPlan | null => (pick(3) === 0 ? { act: 'cast', spell: spell[pick(spell.length)]!, power: 1 + pick(6), tg: 1, ti: 0 } : null);
    return {
      seed: 1 + pick(30000), monster: 1 + pick(180), rounds: 2, plans: Array.from({ length: 2 }, () => Array.from({ length: 6 }, plan)), view: pick(200),
      clouds: Array.from({ length: 6 }, () => [pick(2), pick(4), 1 + pick(5), 30 + pick(70)] as [number, number, number, number]), shields: pick(2) * (3 + pick(8)),
    };
  });
}

/** every case of a run of size `n`: random orders, then a third as many of {@link extraCases} */
export function allCases(w: W6World, n: number): PlayCase[] {
  const itemIds = Array.from({ length: ITEM_COUNT }, (_, id) => id).filter(id => itemRec(w)(id).w28 !== 0);
  return [...cases(n), ...extraCases(Math.ceil(n / 3), itemIds)];
}

/** the 3D view's stand-in: the same planes the harness's redraw writes into the view window (176 x 112) */
export function viewPattern(seed: number): Uint8Array {
  const out = new Uint8Array(176 * 112);
  for (let p = 0; p < 4; p++) for (let y = 0; y < 112; y++) for (let x = 0; x < 22; x++) {
    const v = (x * 7 + p * 13 + y * 3 + seed * 31) & 0xff;
    for (let b = 0; b < 8; b++) if (v & (0x80 >> b)) out[y * 176 + x * 8 + b]! |= 1 << p;
  }
  return out;
}

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex').slice(0, 16);

export interface RoundInput { mem: [number, string][]; rng: number[]; view: number; over?: boolean;
  /** the rest of the round before, after an equip order's sheet (left at once): the game runs its driver again on the machine as it stands */
  resume?: boolean }
export interface RoundTrace {
  /** one entry per scene step: the generator's three words and the display's hash */
  steps: [number, number, number, string][];
  end: { rng: number[]; disp: string; state: number };
}

export function world(): { E: ReturnType<typeof makeEngine>; w: W6World } {
  const E = makeEngine(loadAssets());
  return { E, w: E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World };
}

/** run a case: every round's input state and what the screen and generator did; `problems` when the recording and the engine part ways */
export function runCase(E: ReturnType<typeof makeEngine>, w: W6World, c: PlayCase, keep?: Uint8Array[][]): { rounds: { input: RoundInput; trace: RoundTrace }[]; problems: string[] } {
  const st: W6State = E.newGame(w, c.seed, { start: 'stub' });
  E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: c.monster }]);
  const rounds: { input: RoundInput; trace: RoundTrace }[] = [], problems: string[] = [];
  for (let k = 0; k < c.rounds && st.mode === 'combat'; k++) {
    const f = st.fight!;
    f.plans = c.plans[k]!.slice(0, f.plans.length);
    const sim = adopt(st);
    sim.partyPolicy = (_w, i) => f.plans[i] ?? { act: 'attack' };
    const party = Math.min(6, f.plans.length);
    for (let i = 0; i < party; i++) if (c.items && k === 0) st.m.w16(A4 - 17922 + 432 * i + 64, c.items[i]!);
    sim.orderParty();
    if (k === 0) {
      for (const [g, kind, dur, tick] of c.clouds ?? []) { const G = st.m.u32(A4 - 15266 + 4 * g); st.m.w8(G + 402 + kind, dur); st.m.w8(G + 406 + kind, tick); }
      if (c.shields) for (const g of [0, 1]) for (let s = 0; s < 5; s++) st.m.w8(st.m.u32(A4 - 15266 + 4 * g) + 396 + s, c.shields);
    }
    for (const i of c.equip ?? []) if (i < party && k === 0) st.m.w8(st.m.u32(A4 - 15266) + 44 * i + 30, 2);
    f.menu = null;
    st.m.w16(A4_18602, st.m.u8(A4_29901));   // the delay word, as the engine sets it before a round
    st.m.w16(A4 - 10862, 0); st.m.w16(A4 - 10840, 0);   // consumed by the entry animation before the first order menu
    const play = (snap: RoundSnapshot, input: RoundInput): void => {
      const trace: RoundTrace = { steps: [], end: { rng: [], disp: '', state: 0 } };
      const shots: Uint8Array[] = [];
      keep?.push(shots);
      const rec = recordRound(st, snap, viewPattern(c.view), (disp, rng) => { if (keep) shots.push(disp.slice()); trace.steps.push([rng[0]!, rng[1]!, rng[2]!, sha(disp)]); })!;
      trace.end = { rng: [...rec.end.rng.s], disp: sha(rec.frames[rec.frames.length - 1]!.disp), state: rec.end.m.u16(A4 - 18610) };
      rounds.push({ input, trace });
      ends = rec.end.rng.s.join();
    };
    let ends = '';
    const snap: RoundSnapshot = { mem: new Map(st.m.b), rng: [...st.rng.s] as [number, number, number], fight: structuredClone(f), ordered: true };
    const input: RoundInput = { mem: diffRuns(st.m, w.base), rng: [...st.rng.s], view: c.view };
    play(snap, input);
    doRound(st, () => undefined, true);
    // an equip order: its sheet is left by its last entry (the cursor's default), and the rest of the round is another recording
    while ((st.mode as string) === 'options' && st.opts?.sheet !== undefined) { E.step(st, [{ kind: 'menuKey', key: 13 }]); play(takeRoundSnapshot(st)!, { mem: [], rng: [], view: c.view, resume: true }); }
    if (st.mode === 'combat' && (st.rng.s.join() !== ends)) problems.push(`round ${k}: the recording's generator differs from the engine's`);
  }
  return { rounds, problems };
}

export const OUT = resolve('tools/wizardry6/oracle/generated');
