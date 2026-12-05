/**
 * MM1 on the MM2 engine, round R5 "balance" (docs/mm1-on-mm2/design.md 4.5, 8 R5): one random fight of an area under each title's verified rules, driven
 * by one scripted policy, and its metrics.
 *
 * - MM1 side: the area's overlay is loaded (`loadScreen`), MM1's generator `encGen` (CODE+0x2F87, harness) builds the group for the reference party, the
 *   greeting `Surprise` (harness) is answered Y / A (attack), `combatInit` + `CombatLoop` (harness, the round driver from `topround`) fight, `victory`
 *   (harness) splits the XP.
 * - MM2 side: the MM2 engine on the built world (MM2's generator CODE+0x11F0A on the area's attrib bytes and the converted monsters, the encounter prompt
 *   answered Attack, rounds through the party command menu CODE+0x119C2 fed by the engine's `round` orders, the monster turn, the XP award).
 * - Policy (the same in kind on both sides, written against each title's command set): every member attacks the first monster: MM1 `A` when the member
 *   is on a melee rank, else `S` (target `A`) with a missile weapon, else `B` (block); MM2 the `attack` order with target 0 (the engine's `orderKeys`:
 *   `A`, else `S` `A`, else `B`). Nobody casts, uses an item or runs (stated divergence from design 4.5: casting and healing are not driven; both
 *   titles' casters fight with their weapons).
 *
 * Metrics per fight: won (monsters gone, someone standing), wiped (nobody standing), rounds, party HP lost as a fraction of the party's maximum (a member
 * down counts all of its HP), members down (condition bits 0xC0 on both sides: unconscious / dead / stone / eradicated), XP per member as a fraction of
 * what that member needs for the next level, monsters met.
 */
import { Mm1Mem, loadScreen, member, NPARTY, type Mm1Files } from '../../mm1/remake/image.ts';
import { RNG_STATE } from '../../mm1/rules.ts';
import { encGen, victory } from '../../mm1/after.ts';
import { Surprise } from '../../mm1/world.ts';
import { CombatLoop, combatInit, Unmodelled, WON, RAN, ALLDEAD, NEEDKEY } from '../../mm1/round.ts';
import { Mm2Engine, type Mm2State, type Mm2Event } from '../../mm2/remake/engine.ts';
import { charPtr } from '../../mm2/rules.ts';
import { xpNeeded } from '../../mm2/rules3.ts';
import { g } from '../../mm2/rules-mem.ts';
import { mm1XpNext } from './party.ts';
import { MONSTER_SLOTS } from '../tables/monsters.ts';
import { CHARP } from '../../mm1/rules.ts';

export interface Fight {
  won: boolean; wiped: boolean; rounds: number; hpLost: number; down: number; xp: number; monsters: number; err?: string;
  /** monsters met by MM1 level band (0..11; MM2: the converted record's source band) */
  bands?: number[];
}
export const NO_FIGHT: Fight = { won: true, wiped: false, rounds: 0, hpLost: 0, down: 0, xp: 0, monsters: 0 };

/** the 32-bit seed of fight `k` of an area (both sides use the same numbers; the streams differ by rule, as they must) */
export const fightSeed = (area: number, k: number, salt = 0) => ((Math.imul(area + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b) ^ salt) >>> 0) || 1;

// ---- MM1 ------------------------------------------------------------------------------------------------------------------------------------------------------
const OPT_S = 0x38b5, OPT_A = 0x38b7;
interface Mm1Member { c: number; max: number; hp: number; xp: number; need: number }
const mm1Hp = (m: Mm1Mem, c: number) => m.r8(c + 0x33) | (m.r8(c + 0x34) << 8);
const mm1Xp = (m: Mm1Mem, c: number) => (m.r8(c + 0x27) | (m.r8(c + 0x28) << 8) | (m.r8(c + 0x29) << 16) | (m.r8(c + 0x2a) << 24)) >>> 0;
/** an area's MM1 base: the party memory with the area's overlay loaded, and each member's XP need */
export interface Mm1Area { mem: Mm1Mem; members: Mm1Member[] }
export function mm1Area(party: Mm1Mem, files: Mm1Files, screen: number): Mm1Area {
  const m = party.clone();
  loadScreen(m, files, screen);
  const members: Mm1Member[] = [];
  for (let i = 0; i < m.r8(NPARTY); i++) {
    const c = member(m, i);
    m.w16(CHARP, c);
    const xp = mm1Xp(m, c);
    members.push({ c, max: m.r8(c + 0x37) | (m.r8(c + 0x38) << 8), hp: mm1Hp(m, c), xp, need: Math.max(1, mm1XpNext(m) - xp) });
  }
  return { mem: m, members };
}
/** the policy's key at the round driver's waits (read from the loop's own state: its prompt and the option letters it set) */
function mm1PolicyKeys(m: Mm1Mem, loop: () => CombatLoop): number[] {
  return new Proxy([] as number[], {
    get(t, p) {
      if (p === 'length') return 1 << 30;
      if (typeof p === 'string' && /^\d+$/.test(p)) {
        const site = (loop() as unknown as { site: string }).site;
        if (site === 'command') return m.r8(OPT_A) !== 0x20 ? 0x41 : m.r8(OPT_S) !== 0x20 ? 0x53 : 0x42;
        if (site === 'fightTarget' || site === 'shootTarget') return 0x41;
        return 0x1b;
      }
      return Reflect.get(t, p);
    },
  });
}
export function mm1Fight(a: Mm1Area, seed: number): Fight {
  const m = a.mem.clone();
  for (let i = 0; i < 4; i++) m.w8(RNG_STATE + i, (seed >>> (8 * i)) & 0xff);
  if (m.r8(RNG_STATE) === 0) m.w8(RNG_STATE, 1);
  encGen(m);
  const monsters = m.r8(0x3c1d);
  const bands = new Array(12).fill(0);
  for (let i = 0; i < Math.min(15, monsters); i++) { const l = m.r8(0x3c29 + i); if (l >= 1 && l <= 12) bands[l - 1]++; }
  const s = new Surprise(m, [0x59, 0x41, 0x41, 0x41]).run();
  if (s.stop === 0x6555) return { ...measure1(a, m, monsters, false, 0), bands };
  if (s.stop !== 0x4fef) return { ...NO_FIGHT, monsters, bands };
  combatInit(m);
  let loop: CombatLoop | null = null;
  loop = new CombatLoop(m, mm1PolicyKeys(m, () => loop!));
  let r;
  try { r = loop.run(); } catch (e) {
    if (e instanceof Unmodelled) return { ...NO_FIGHT, monsters, err: e.message };
    throw e;
  }
  if (r.stop === NEEDKEY) return { ...NO_FIGHT, monsters, err: `waits at ${r.site}` };
  const rounds = m.r8(0x3bdb);
  if (r.stop === WON) { victory(m); return { ...measure1(a, m, monsters, true, rounds), bands }; }
  if (r.stop === ALLDEAD) return { ...measure1(a, m, monsters, false, rounds), bands };
  if (r.stop === RAN) return { ...measure1(a, m, monsters, false, rounds), err: 'ran', bands };
  return { ...NO_FIGHT, monsters, err: `stop ${r.stop.toString(16)}` };
}
function measure1(a: Mm1Area, m: Mm1Mem, monsters: number, won: boolean, rounds: number): Fight {
  let lost = 0, max = 0, down = 0, xp = 0, live = 0;
  for (const p of a.members) {
    const isDown = (m.r8(p.c + 0x3f) & 0xc0) !== 0;
    max += p.max;
    lost += isDown ? p.hp : Math.max(0, p.hp - mm1Hp(m, p.c));
    if (isDown) down++;
    else { live++; xp += (mm1Xp(m, p.c) - p.xp) / p.need; }
  }
  return { won: won && live > 0, wiped: live === 0, rounds, hpLost: max ? lost / max : 0, down, xp: live ? xp / live : 0, monsters };
}

// ---- MM2 ------------------------------------------------------------------------------------------------------------------------------------------------------
interface Mm2Member { ch: number; max: number; hp: number; xp: number; need: number }
export interface Mm2Area { st: Mm2State; members: Mm2Member[] }
export function mm2Area(st: Mm2State): Mm2Area {
  const m = st.mem, n = (m.r16(g(-31066)) << 16) >> 16, members: Mm2Member[] = [];
  for (let i = 0; i < n; i++) {
    const ch = charPtr(m, i), xp = m.r32(ch + 98);
    members.push({ ch, max: m.r16(ch + 116), hp: m.r16(ch + 94), xp, need: Math.max(1, xpNeeded(m, ch) - xp) });
  }
  return { st, members };
}
const ATTACK = Array.from({ length: 8 }, () => ({ kind: 'attack' as const, target: 0 }));
export function mm2Fight(a: Mm2Area, seed: number, maxRounds = 100): Fight {
  const st: Mm2State = { ...a.st, mem: a.st.mem.clone(), msgLog: [], evText: [], loot: [] };
  st.mem.w32(g(-24802), seed >>> 0);
  const ev: Mm2Event[] = [];
  const step = (c: Parameters<typeof Mm2Engine.step>[1][number]) => { for (const e of Mm2Engine.step(st, [c])) ev.push(e); };
  step({ kind: 'encounter' });
  const monsters = st.prompt?.count ?? 0;
  const bands = new Array(12).fill(0);
  for (const q of st.prompt?.monsters ?? []) { const i = MONSTER_SLOTS[q.id]; if (i >= 0) bands[i >> 4]++; }
  if (st.mode === 'prompt') step({ kind: 'prompt', choice: 'attack' });
  if (st.mode !== 'battle') return st.mode === 'over' ? { ...measure2(a, st, monsters, false), bands } : { ...NO_FIGHT, monsters, bands, err: `mode ${st.mode}` };
  for (let r = 0; r < maxRounds && st.mode === 'battle'; r++) step({ kind: 'round', orders: ATTACK });
  if (st.mode === 'battle') return { ...measure2(a, st, monsters, false), bands, err: 'round cap' };
  const won = ev.some(e => (e as { what?: string }).what === 'victory');
  const out = { ...measure2(a, st, monsters, won), bands };
  if (ev.some(e => (e as { what?: string }).what === 'battle-fled')) out.err = 'fled';
  return out;
}
function measure2(a: Mm2Area, st: Mm2State, monsters: number, won: boolean): Fight {
  const m = st.mem;
  let lost = 0, max = 0, down = 0, xp = 0, live = 0;
  for (const p of a.members) {
    const isDown = (m.r8(p.ch + 38) & 0xc0) !== 0;
    max += p.max;
    lost += isDown ? p.hp : Math.max(0, p.hp - m.r16(p.ch + 94));
    if (isDown) down++;
    else { live++; xp += (m.r32(p.ch + 98) - p.xp) / p.need; }
  }
  return { won: won && live > 0, wiped: live === 0, rounds: st.round, hpLost: max ? lost / max : 0, down, xp: live ? xp / live : 0, monsters };
}

// ---- aggregates ------------------------------------------------------------------------------------------------------------------------------------------------
export interface Metrics { n: number; win: number; wipe: number; rounds: number; hpLost: number; down: number; xp: number; monsters: number; errors: number; bands: number[] }
export function aggregate(fs: Fight[]): Metrics {
  const ok = fs.filter(f => !f.err || f.err === 'ran' || f.err === 'fled');
  const n = ok.length || 1, mean = (k: (f: Fight) => number) => ok.reduce((s, f) => s + k(f), 0) / n;
  return {
    n: ok.length, win: mean(f => (f.won ? 1 : 0)), wipe: mean(f => (f.wiped ? 1 : 0)), rounds: mean(f => f.rounds), hpLost: mean(f => f.hpLost), down: mean(f => f.down),
    xp: mean(f => f.xp), monsters: mean(f => f.monsters), errors: fs.length - ok.length,
    bands: Array.from({ length: 12 }, (_, b) => fs.reduce((s, f) => s + (f.bands?.[b] ?? 0), 0) / (fs.length || 1)),
  };
}
/** the per-area loss of design 4.5 (win x 4, HP lost x 2, rounds x 1; XP pace is fitted apart: it does not change a fight). The rounds term is the
 *  difference over MM1's rounds + 5 (a plain ratio let short MM1 fights outweigh the win and HP terms) */
export function areaLoss(ref: Metrics, m: Metrics): number {
  const r = (m.rounds - ref.rounds) / (ref.rounds + 5);
  return 4 * (m.win - ref.win) ** 2 + 2 * (m.hpLost - ref.hpLost) ** 2 + r * r;
}
/** the design's tolerance (4.5): win rate within 5 points, HP lost within 10 points of the party's HP */
export const within = (ref: Metrics, m: Metrics) => Math.abs(m.win - ref.win) <= 0.05 && Math.abs(m.hpLost - ref.hpLost) <= 0.1;
