/**
 * MM1 on the MM2 engine, round R5 "balance" (docs/mm1-on-mm2/design.md 4.5, 8 R5): one random fight of an area under each title's verified rules, driven
 * by one scripted policy, and its metrics.
 *
 * - MM1 side: the area's overlay is loaded (`loadScreen`), MM1's generator `encGen` (CODE+0x2F87, harness) builds the group for the reference party, the
 *   greeting `Surprise` (harness) is answered Y / A (attack), `combatInit` + `CombatLoop` (harness, the round driver from `topround`) fight, `victory`
 *   (harness) splits the XP.
 * - MM2 side: the MM2 engine on the built world (MM2's generator CODE+0x11F0A on the area's attrib bytes and the converted monsters, the encounter prompt
 *   answered Attack, rounds through the party command menu CODE+0x119C2 fed by the engine's `round` orders, the monster turn, the XP award).
 * - Policy (policy.ts `decide`, R5b; the same decision on both sides, made once a round from its opening state): run when losing, heal a member under
 *   40%, cast the best affordable damage spell when the fight is hard, else attack the first monster: MM1 `A` when the member is on a melee rank, else
 *   `S` (target `A`) with a missile weapon, else `B` (block); MM2 the `attack` order with target 0 (the engine's `orderKeys`: `A`, else `S` `A`, else
 *   `B`). MM1 casts are the cast menu's keys (`C`, level, slot, member digit / monster letter / `A`), a run is `R`; MM2's are `cast` / `run` orders.
 *   `policy: 'attack'` = R5's attack-only policy. Nobody uses an item.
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
import { decide, mm1Spells, mm1CastKeys, MM2_FX, type Decision, type PSpell, type PState } from './policy.ts';
import { knownSpells } from '../../mm2/remake/engine.ts';
import { spellSpCost, spellGemGate, SPELL_TABLE, SPELL_COST_SLOT, SPELL_GEMS_SLOT } from '../../mm2/rules.ts';
import { MONSTER_SLOTS } from '../tables/monsters.ts';
import { CHARP, BDW_TEXT } from '../../mm1/rules.ts';

export interface Fight {
  won: boolean; wiped: boolean; rounds: number; hpLost: number; down: number; xp: number; monsters: number; err?: string;
  /** monsters met by MM1 level band (0..11; MM2: the converted record's source band) */
  bands?: number[];
  /** R5b: casts given (MM1: cast menus entered; MM2: casts that went off) and run attempts */
  casts?: number; runs?: number;
}
export type Policy = 'attack' | 'cast';
export const NO_FIGHT: Fight = { won: true, wiped: false, rounds: 0, hpLost: 0, down: 0, xp: 0, monsters: 0 };

/** the 32-bit seed of fight `k` of an area (both sides use the same numbers; the streams differ by rule, as they must) */
export const fightSeed = (area: number, k: number, salt = 0) => ((Math.imul(area + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b) ^ salt) >>> 0) || 1;

// ---- MM1 ------------------------------------------------------------------------------------------------------------------------------------------------------
const OPT_S = 0x38b5, OPT_C = 0x38b6, OPT_A = 0x38b7;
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
const CURIDX = 0x3bf4, PARTYTAB = 0x3ca8, NMON = 0x3c1d, ROUND = 0x3bdb;
/** the policy's state read from MM1's battle memory at a round's first command wait */
export function mm1State(m: Mm1Mem): PState {
  const n = m.r8(NPARTY), monsters = m.r8(NMON), outdoors = (m.r8(m.r16(0x132)) & 0x80) !== 0, members = [], spells: PSpell[][] = [];
  for (let i = 0; i < n; i++) {
    const c = m.r16(PARTYTAB + 2 * i), up = (m.r8(c + 0x3f) & 0xc0) === 0;
    members.push({ hp: mm1Hp(m, c), max: m.r8(c + 0x37) | (m.r8(c + 0x38) << 8), up });
    spells.push(up ? mm1Spells(m, c, monsters, outdoors) : []);
  }
  return { members, monsters, spells };
}
/** the policy's keys at the round driver's waits (read from the loop's own state: its prompt, the option letters it set, the current member) */
export interface Mm1Tally { casts: number; runs: number }
/** the cast menu's prompts, told apart by the text pointer each one sets before its wait (spells.ts `ComCast`: level 0x398B, slot 0x39A1, member
 *  0x39B0, monster group 0x39CF, confirmation 0x39BF); the round driver's `site` stays 'command' inside the menu */
const CAST_LEVEL = 0x398b, CAST_SLOT = 0x39a1, CAST_MEMBER = 0x39b0, CAST_GROUP = 0x39cf, CAST_CONFIRM = 0x39bf;
function mm1PolicyKeys(m: Mm1Mem, loop: () => CombatLoop, policy: Policy, tally: Mm1Tally): number[] {
  let round = -1, orders: Decision[] = [], cast: number[] | null = null;
  const tried = new Set<number>();
  const attack = () => (m.r8(OPT_A) !== 0x20 ? 0x41 : m.r8(OPT_S) !== 0x20 ? 0x53 : 0x42);
  return new Proxy([] as number[], {
    get(t, p) {
      if (p === 'length') return 1 << 30;
      if (typeof p === 'string' && /^\d+$/.test(p)) {
        if (+p > 100000) throw new Unmodelled('policy runaway');
        const site = (loop() as unknown as { site: string }).site, text = m.r16(BDW_TEXT);
        if (site === 'command' && cast) {
          if (text === CAST_LEVEL) return cast[0];
          if (text === CAST_SLOT) return cast[1];
          if (text === CAST_MEMBER) return cast[2];
          if (text === CAST_GROUP) return cast[2] - 0x41 < m.r8(NMON) ? cast[2] : 0x1b;   // a letter past the count (monsters died this round): cancel
          if (text === CAST_CONFIRM) return 0x41;
        }
        cast = null;
        if (site === 'command') {
          if (policy === 'attack') return attack();
          if (m.r8(ROUND) !== round) { round = m.r8(ROUND); orders = decide(mm1State(m)); tried.clear(); }
          const me = m.r16(CURIDX) & 0xff, d = orders[me];
          if (d && d.kind !== 'attack' && !tried.has(me)) {
            tried.add(me);
            if (d.kind === 'run') { tally.runs++; return 0x52; }
            if (m.r8(OPT_C) !== 0x20) { tally.casts++; cast = mm1CastKeys(d).slice(1); return 0x43; }
          }
          return attack();
        }
        if (site === 'fightTarget' || site === 'shootTarget') return 0x41;
        return 0x1b;
      }
      return Reflect.get(t, p);
    },
  });
}
export function mm1Fight(a: Mm1Area, seed: number, policy: Policy = 'cast'): Fight {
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
  const tally: Mm1Tally = { casts: 0, runs: 0 };
  loop = new CombatLoop(m, mm1PolicyKeys(m, () => loop!, policy, tally));
  let r;
  try { r = loop.run(); } catch (e) {
    if (e instanceof Unmodelled) return { ...NO_FIGHT, monsters, err: e.message };
    throw e;
  }
  if (r.stop === NEEDKEY) return { ...NO_FIGHT, monsters, err: `waits at ${r.site}` };
  const rounds = m.r8(0x3bdb);
  if (r.stop === WON) { victory(m); return { ...measure1(a, m, monsters, true, rounds), bands, ...tally }; }
  if (r.stop === ALLDEAD) return { ...measure1(a, m, monsters, false, rounds), bands, ...tally };
  if (r.stop === RAN) return { ...measure1(a, m, monsters, false, rounds), err: 'ran', bands, ...tally };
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
type Mm2Mem = Mm2State['mem'];
/** the affordable catalogue spells of MM2 member `i` (cost and gems by the game's own `spellSpCost` / `spellGemGate`; the cost words are restored) */
function mm2Spells(m: Mm2Mem, i: number, monsters: number): PSpell[] {
  const ch = charPtr(m, i), L = m.r8(ch + 113), out: PSpell[] = [];
  const c0 = m.r16(g(SPELL_COST_SLOT)), g0 = m.r16(g(SPELL_GEMS_SLOT));
  for (const n of knownSpells(m as never, i)) {
    const fx = MM2_FX[n];
    if (!fx) continue;
    const rec = g(SPELL_TABLE) + 2 * n;
    spellSpCost(m, ch, rec);
    const ok = spellGemGate(m, ch, rec).ok && m.r16(ch + 88) >= m.r16(g(SPELL_COST_SLOT));
    if (!ok) continue;
    const k = n % 48;
    let lv = 0;
    for (let l = 8; l >= 0; l--) if (k >= m.r8(g(-29662) + l)) { lv = l; break; }
    if (fx.kind === 'damage' && !monsters) continue;
    out.push({ kind: fx.kind, id: n, level: lv + 1, mean: fx.mean(L), targets: fx.targets, first: 0, party: fx.kind === 'heal' });
  }
  m.w16(g(SPELL_COST_SLOT), c0); m.w16(g(SPELL_GEMS_SLOT), g0);
  return out;
}
export function mm2State(m: Mm2Mem): PState {
  const n = (m.r16(g(-31066)) << 16) >> 16, monsters = Math.min(m.r8(g(-30654)), 10), members = [], spells: PSpell[][] = [];
  for (let i = 0; i < n; i++) {
    const ch = charPtr(m, i), up = (m.r8(ch + 38) & 0xc0) === 0;
    members.push({ hp: m.r16(ch + 94), max: m.r16(ch + 116), up });
    spells.push(up ? mm2Spells(m, i, monsters) : []);
  }
  return { members, monsters, spells };
}
/**
 * A round with a heal, played through the command menu's own key waits (the engine's `battleKey`: the round replays from its start with the keys so far),
 * each key chosen for the CHARACTER the menu asks, not the place: a monster verb (rules16 `v141B`) can shuffle the party's places mid-round, and a
 * place-indexed order then reaches another member, whose same-numbered spell may ask for a monster letter the heal's member digit is not (the engine
 * repeats an order's letter until accepted: a hang). The keys are those of the engine's `orderKeys`: attack `A` / `S` `A` / `B`, cast `C`, level, number,
 * then the pick (member digit at the target's current place, or `A`); `R` to run; after them Esc / B alternately. Rounds without a heal use the orders
 * (their targets are 0 or none, valid for whoever receives them).
 */
function mm2KeyRound(st: Mm2State, ds: Decision[], step: (c: Parameters<typeof Mm2Engine.step>[1][number]) => void): boolean {
  const m0 = st.mem, n = (m0.r16(g(-31066)) << 16) >> 16, byChar = new Map<number, Decision>(), tgtChar = new Map<number, number>();
  for (let i = 0; i < n; i++) { byChar.set(charPtr(m0, i), ds[i]); const d = ds[i]; if (d.kind === 'cast' && d.spell.party) tgtChar.set(charPtr(m0, i), charPtr(m0, d.target)); }
  const r0 = st.round, queues = new Map<number, number[]>();
  let fb = 0;
  for (let k = 0; k < 120; k++) {
    if (st.mode !== 'battle' || st.round !== r0) return true;
    const ask = st.bwait;
    if (!ask) { step({ kind: 'round', orders: ATTACK }); return true; }
    const m = st.mem, me = ask.member, cp = charPtr(m, me);
    if (!queues.has(cp)) {
      const d = byChar.get(cp) ?? { kind: 'attack' };
      let q: number[];
      if (d.kind === 'run') q = [0x52];
      else if (d.kind === 'cast' && ask.allowed.cast) {
        const sp = d.spell.id % 48;
        let lv = 0;
        for (let l = 8; l >= 0; l--) if (sp >= m.r8(g(-29662) + l)) { lv = l; break; }
        let pick = 0x41;
        if (d.spell.party) { pick = 0x1b; for (let i = 0; i < ((m.r16(g(-31066)) << 16) >> 16); i++) if (charPtr(m, i) === tgtChar.get(cp)) pick = 0x31 + i; }
        q = [0x43, 0x31 + lv, 0x31 + sp - m.r8(g(-29662) + lv), pick];
      } else q = ask.allowed.melee ? [0x41] : ask.allowed.shoot ? [0x53, 0x41] : [0x42];
      queues.set(cp, q); fb = 0;
    }
    const q = queues.get(cp)!;
    step({ kind: 'battleKey', key: q.length ? q.shift()! : [0x1b, 0x42][fb++ % 2] });
  }
  return false;
}
const mm2Orders = (ds: Decision[]) => ds.map(d => (d.kind === 'cast' ? { kind: 'cast' as const, spell: d.spell.id, target: d.target } : d.kind === 'run' ? { kind: 'run' as const } : { kind: 'attack' as const, target: 0 }));
export function mm2Fight(a: Mm2Area, seed: number, maxRounds = 100, policy: Policy = 'cast'): Fight {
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
  for (let r = 0; r < maxRounds && st.mode === 'battle'; r++) {
    if (policy === 'attack') { step({ kind: 'round', orders: ATTACK }); continue; }
    const ds = decide(mm2State(st.mem));
    if (!ds.some(d => d.kind === 'cast' && d.spell.party)) { step({ kind: 'round', orders: mm2Orders(ds) }); continue; }
    if (!mm2KeyRound(st, ds, step)) return { ...measure2(a, st, monsters, false), bands, err: 'key cap' };
  }
  const casts = ev.filter(e => e.what === 'cast').length, runs = ev.filter(e => e.what === 'char-fled' || e.what === 'flee-failed').length;
  if (st.mode === 'battle') return { ...measure2(a, st, monsters, false), bands, err: 'round cap', casts, runs };
  const won = ev.some(e => (e as { what?: string }).what === 'victory');
  const out: Fight = { ...measure2(a, st, monsters, won), bands, casts, runs };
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
export interface Metrics { n: number; win: number; wipe: number; rounds: number; hpLost: number; down: number; xp: number; monsters: number; errors: number; bands: number[]; casts: number; runs: number }
export function aggregate(fs: Fight[]): Metrics {
  const ok = fs.filter(f => !f.err || f.err === 'ran' || f.err === 'fled');
  const n = ok.length || 1, mean = (k: (f: Fight) => number) => ok.reduce((s, f) => s + k(f), 0) / n;
  return {
    n: ok.length, win: mean(f => (f.won ? 1 : 0)), wipe: mean(f => (f.wiped ? 1 : 0)), rounds: mean(f => f.rounds), hpLost: mean(f => f.hpLost), down: mean(f => f.down),
    xp: mean(f => f.xp), monsters: mean(f => f.monsters), errors: fs.length - ok.length, casts: mean(f => f.casts ?? 0), runs: mean(f => f.runs ?? 0),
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
