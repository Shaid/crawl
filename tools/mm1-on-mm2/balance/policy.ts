/**
 * MM1 on the MM2 engine, round R5b "balance-cast" (docs/mm1-on-mm2/design.md 4.5, 8 R5b): the fight policy both sides play, decided once per round from
 * the round's opening state, then expressed in each title's own commands (sim.ts: MM1 keys at the round driver's waits, MM2 `round` orders).
 *
 * The decision (`decide`) is title-blind; only the spell catalogues and the state readers are per title:
 * 1. run: when the standing members' HP is under `RUN_FRAC` of the whole party's maximum (a member down counts 0), every standing member runs
 *    (MM1 `R`: the first success takes the party out; MM2 `R`: each member that gets away leaves the fight).
 * 2. heal: each member under `HEAL_FRAC` of their maximum, lowest fraction first, gets the strongest affordable heal of a caster not yet given an order.
 * 3. damage: when the fight is hard (monsters >= standing members, or the party under `HARD_FRAC` of its HP), each remaining caster casts the affordable
 *    damage spell with the largest expected damage on the group (per-target mean x the monsters it can reach from its first target).
 * 4. everyone else attacks the first monster (the R5 policy: MM1 `A` / `S` / `B`, MM2 `attack` 0).
 *
 * Spell catalogues (code-derived from each title's ported handlers; numbers only):
 * - MM1: by the combat handler address the spell's entry in DS:0x39E2 points to (`spells.ts` `ComCast`), read from the user's executable at run time.
 *   Costs and gates from DS:0xC5DC / 0xC63A (flag 2 = not in combat, 0x10 = outdoors only, 4 = picks a member, 8 = picks a monster group; cost bit 7 =
 *   SP = caster level, low 7 bits = gems).
 * - MM2: by spell number (rules4 `castCombat` / `castNonCombat`); level from the book table A4-29662 / -29653, cost from spells.dat through the game's
 *   own `spellSpCost` / `spellGemGate` (rules.ts).
 * Spells that must be aimed past the melee line are left out on both sides: MM1 0xD87C (everything past the line) and 0xD11B / 0xD6D4 (they hurt the
 * party when aimed at the melee group), MM2's `chk` spells (rules4: refuse a melee-group target). Reason: a round's orders are fixed at its start and
 * MM2's engine answers its target prompt with the order's letter until it is accepted (engine.ts `playRound` `pull`, rules4 `pickGroup` loops on a
 * letter past the monster count), so a target past the line hangs once enough monsters died earlier in the round (open: `m1m2-order-target`).
 * Every damage spell is aimed at monster A (always valid while one stands). Condition-only spells are not in the catalogue.
 */
export const RUN_FRAC = 0.25, HEAL_FRAC = 0.4, HARD_FRAC = 0.6;

export interface PMember { hp: number; max: number; up: boolean }
/** an affordable spell of one caster, ready to give: `mean` = expected damage per target (damage) or HP restored (heal) */
export interface PSpell { kind: 'damage' | 'heal'; id: number; level: number; mean: number; targets: number; first: number; party: boolean }
export interface PState { members: PMember[]; monsters: number; spells: PSpell[][] }
export type Decision = { kind: 'attack' } | { kind: 'run' } | { kind: 'cast'; spell: PSpell; target: number };

export function decide(s: PState): Decision[] {
  const n = s.members.length, out: Decision[] = s.members.map(() => ({ kind: 'attack' }));
  const max = s.members.reduce((a, p) => a + p.max, 0), hp = s.members.reduce((a, p) => a + (p.up ? p.hp : 0), 0);
  const up = s.members.filter(p => p.up).length, frac = max ? hp / max : 0;
  if (s.monsters <= 0 || !up) return out;
  if (frac < RUN_FRAC) return s.members.map(p => (p.up ? { kind: 'run' } : { kind: 'attack' }));
  const free = new Set<number>();
  for (let i = 0; i < n; i++) if (s.members[i].up && s.spells[i]?.length) free.add(i);
  // heals, the lowest member first
  const low = s.members.map((p, i) => ({ i, f: p.max ? p.hp / p.max : 1 })).filter(x => s.members[x.i].up && x.f < HEAL_FRAC).sort((a, b) => a.f - b.f || a.i - b.i);
  for (const { i: who } of low) {
    let best: { c: number; sp: PSpell } | null = null;
    for (const c of free) for (const sp of s.spells[c]) {
      if (sp.kind !== 'heal') continue;
      if (!best || sp.mean > best.sp.mean || (sp.mean === best.sp.mean && sp.level < best.sp.level)) best = { c, sp };
    }
    if (!best) break;
    out[best.c] = { kind: 'cast', spell: best.sp, target: who };
    free.delete(best.c);
  }
  // damage when the fight is hard
  if (s.monsters >= up || frac < HARD_FRAC) {
    for (const c of free) {
      let best: { v: number; sp: PSpell } | null = null;
      for (const sp of s.spells[c]) {
        if (sp.kind !== 'damage' || sp.first >= s.monsters) continue;
        const v = sp.mean * Math.min(sp.targets, s.monsters - sp.first);
        if (!best || v > best.v || (v === best.v && sp.level < best.sp.level)) best = { v, sp };
      }
      if (best) out[c] = { kind: 'cast', spell: best.sp, target: best.sp.first };
    }
  }
  return out;
}

// ---- MM1 catalogue ---------------------------------------------------------------------------------------------------------------------------------------------
/** MM1 combat handler -> kind, monsters reached (15 = all from the first), mean (L = caster level) (spells.ts `handler`) */
export interface Mm1SpellFx { kind: 'damage' | 'heal'; targets: number; mean: (L: number) => number }
export const MM1_FX: Record<number, Mm1SpellFx> = {
  0xce1c: { kind: 'heal', targets: 1, mean: () => 8 },
  0xcfce: { kind: 'heal', targets: 1, mean: () => 16 },
  0xcebe: { kind: 'heal', targets: 1, mean: L => 5.5 * L },                       // level d10 (cap 250)
  0xd00a: { kind: 'damage', targets: 1, mean: () => 7 },                          // 2d6
  0xd0bb: { kind: 'damage', targets: 1, mean: () => 10.5 },                       // 3d6
  0xd0ec: { kind: 'damage', targets: 1, mean: () => 10.5 },
  0xd18c: { kind: 'damage', targets: 15, mean: () => 11 },                        // 2d10 to all
  0xd4a0: { kind: 'damage', targets: 1, mean: () => 74 },                         // 49..99
  0xd4be: { kind: 'damage', targets: 1, mean: L => 2.5 * L },                     // level d4
  0xd4ed: { kind: 'damage', targets: 1, mean: () => 3.5 },                        // d6
  0xd528: { kind: 'damage', targets: 1, mean: () => 7 },                          // 2d6
  0xd71a: { kind: 'damage', targets: 3, mean: L => 3.5 * L },                     // level d6 to 3
  0xd7d7: { kind: 'damage', targets: 1, mean: () => 16.5 },                       // 3d10
  0xd80e: { kind: 'damage', targets: 1, mean: () => 22 },                         // 4d10
  0xd92a: { kind: 'damage', targets: 15, mean: () => 15.5 },                      // d30 to all
  0xd970: { kind: 'damage', targets: 15, mean: L => Math.min(120, 61 + L) },      // to all
};
/** MM1 data addresses (spells.ts): handler table, flags, cost; the character record's fields */
const MM1_COMBAT_TABLE = 0x39e2, MM1_FLAGS = 0xc5dc, MM1_COST = 0xc63a;
interface Mm1MemLike { r8(a: number): number; r16(a: number): number }
/** the affordable catalogue spells of MM1 character `c` (spell id = level digit index * 8 + slot; the keys are digits 1.. + those) */
export function mm1Spells(m: Mm1MemLike, c: number, monsters: number, outdoors: boolean): PSpell[] {
  const cls = m.r8(c + 0x14), maxLv = m.r8(c + 0x30), L = m.r8(c + 0x24);
  const sp = m.r8(c + 0x2b) | (m.r8(c + 0x2c) << 8), gems = m.r8(c + 0x31) | (m.r8(c + 0x32) << 8);
  if (cls !== 2 && cls !== 3 && cls !== 4 && cls !== 5) return [];
  const out: PSpell[] = [];
  for (let lv = 0; lv < Math.min(maxLv, 7); lv++) for (let slot = 0; slot < (lv >= 4 ? 5 : 8); slot++) {
    const n = (cls === 3 || cls === 5 ? 0x2f : 0) + slot + 8 * Math.min(lv, 4) + 5 * Math.max(lv - 4, 0);
    const fx = MM1_FX[m.r16(MM1_COMBAT_TABLE + 2 * n)];
    if (!fx) continue;
    const fl = m.r8(MM1_FLAGS + n), cost = m.r8(MM1_COST + n);
    if (fl & 2) continue;
    if ((fl & 0x10) && !outdoors) continue;
    if ((cost >= 0x80 ? L : lv + 1) > sp || (cost & 0x7f) > gems) continue;
    if (fx.kind === 'heal' && !(fl & 4)) continue;
    if (fx.kind === 'damage' && !monsters) continue;
    out.push({ kind: fx.kind, id: lv * 8 + slot, level: lv + 1, mean: fx.mean(L), targets: fx.targets, first: 0, party: !!(fl & 4) });
  }
  return out;
}
/** the MM1 keys of a decision at the command wait (the cast menu's level and slot digits, then the member digit or monster letter; the confirmation of a
 *  spell without a pick, or of a group pick with one monster, is answered `A` by the driver) */
export function mm1CastKeys(d: Extract<Decision, { kind: 'cast' }>): number[] {
  const lv = Math.floor(d.spell.id / 8), slot = d.spell.id % 8;
  return [0x43, 0x31 + lv, 0x31 + slot, d.spell.party ? 0x31 + d.target : 0x41 + d.target];
}

// ---- MM2 catalogue ---------------------------------------------------------------------------------------------------------------------------------------------
/** MM2 spell number -> kind, monsters reached (10 = all), mean (L = caster level) (rules4 `castCombat` / `castNonCombat`) */
export interface Mm2SpellFx { kind: 'damage' | 'heal'; targets: number; mean: (L: number) => number }
const dice = (sides: number, bonus: number) => (L: number) => L * ((sides ? (sides + 1) / 2 : 0) + bonus);   // rules4 diceDamage: per caster level
const range = (lo: number, hi: number, add: number) => () => (lo + hi) / 2 + add;                       // rules4 randSet
export const MM2_FX: Record<number, Mm2SpellFx> = {
  2: { kind: 'damage', targets: 1, mean: dice(5, 1) },
  3: { kind: 'damage', targets: 1, mean: range(1, 5, 3) },
  8: { kind: 'damage', targets: 1, mean: range(1, 9, 7) },
  14: { kind: 'damage', targets: 1, mean: dice(5, 3) },
  17: { kind: 'damage', targets: 4, mean: dice(5, 1) },
  20: { kind: 'damage', targets: 1, mean: dice(0, 6) },
  28: { kind: 'damage', targets: 10, mean: dice(7, 1) },
  35: { kind: 'damage', targets: 1, mean: dice(0, 20) },
  36: { kind: 'damage', targets: 10, mean: dice(11, 1) },
  40: { kind: 'damage', targets: 1, mean: dice(21, 19) },
  41: { kind: 'damage', targets: 10, mean: dice(9, 7) },
  44: { kind: 'damage', targets: 1, mean: () => 1000 },
  45: { kind: 'damage', targets: 10, mean: dice(16, 4) },
  58: { kind: 'damage', targets: 1, mean: range(1, 12, 3) },
  75: { kind: 'damage', targets: 10, mean: range(1, 33, 7) },
  85: { kind: 'damage', targets: 1, mean: range(255, 400, 0) },
  51: { kind: 'heal', targets: 1, mean: () => 8 },
  55: { kind: 'heal', targets: 1, mean: () => 15 },
  53: { kind: 'heal', targets: 1, mean: L => 5.5 * L },
};
