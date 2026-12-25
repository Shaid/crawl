/**
 * Camp in `START.EXE` (overlay unit at 0x67680): resting hour by hour. Who has the fewest hit points (+0x91D), a
 * holder of healing spells (+0x1496), the monsters that move on (+0xB79), who still has a spell to get (+0xC62) and
 * the loop itself (+0). Compared with the program under Unicorn (`rules_oracle/camp.py`); docs/eotb2/dosvga/
 * game-rules.md section 21. Memorising, praying, scribing and the windows are not ported.
 */
import { flyingStep } from './flight.ts';
import { hurt } from './blow.ts';
import { distance, M, monAt, monsterTurn, type Run } from './monsters.ts';
import { memberAt, present } from './party.ts';
import { B, type Game2 } from './remake/rules.ts';

/** a member's two lists of 80 bytes (positive: has it; negative: waits for a rest); data segment */
export const C = { mage: 0x39, cleric: 0x89, food: 0x25, hp: 0x1b, hpMax: 0x1d, cls: 0x22 } as const;
export const R = { clock: 0x6684, count: 0x0ee8, classes: 0x3262, noRest: 0x6de1, quiet: 0xe4d2 } as const;
/** the healing spells by their numbers in the priests' list, and their dice */
const CURES: Record<number, [number, number, number]> = { 3: [1, 8, 0], 16: [2, 8, 1], 20: [3, 8, 3] };
const HOLY = 0x1e, BOOK = 0x1d, HANDS = 28;

const classPlace = (g: Game2, c: number, want: number) => [0, 1, 2].findIndex(i => g.s8(R.classes + 3 * g.s8(memberAt(c) + C.cls) + i) === want);
const priest = (g: Game2, c: number) => classPlace(g, c, 2) !== -1 || classPlace(g, c, 4) !== -1;
/** 0x1E388: does the member carry an item of this type */
const carries = (g: Game2, c: number, type: number) =>
  Array.from({ length: 27 }, (_, s) => g.u16(memberAt(c) + 0xdd + 2 * s)).some(item => !!item && g.s8((B.items + 14 * item + 4) & 0xffff) === type);
const find = (g: Game2, at: number, n: number, v: number) => {
  for (let i = 0; i < n; i++) if (g.u8(at + i) === (v & 0xff)) return at + i;
  return -1;
};

/** 0x67FA0: the hurt member with the fewest hit points (place + 1), 0 for nobody */
export function mostHurt(g: Game2): number {
  let best = -1, low = 900;
  for (let c = 0; c < 6; c++) {
    const m = memberAt(c);
    if (present(g, c, 3) && g.s16(m + C.hp) < g.s16(m + C.hpMax) && g.s16(m + C.hp) < low) { best = c; low = g.s16(m + C.hp); }
  }
  return best + 1;
}

/** 0x681F9: monsters take turns, things fly on; anyone within a square, and not of mode 8, breaks the camp */
export function monstersNear(g: Game2, run: Run): boolean {
  for (let n = 0; n < 5; n++) {
    g.w8(R.quiet, 1);
    monsterTurn(g, 0, run);
    monsterTurn(g, 1, run);
    flyingStep(g, run);
    g.w8(R.quiet, 0);
    for (let i = 0; i < M.count; i++) {
      const m = monAt(i);
      if (g.u8(m + 8) !== 8 && distance(g.u16(B.party), g.u16(m + 2)) < 2) { g.call('camp.message', 0x0f6b); return true; }
    }
  }
  return false;
}

/** 0x682E2: somebody still has a spell to get by resting */
export function studying(g: Game2): boolean {
  const pending = (at: number) => { for (let i = 0; i < 80; i++) if (g.s8(at + i) < 0) return true; return false; };
  for (let c = 0; c < 6; c++) {
    if (!present(g, c, 0x43)) continue;
    if (priest(g, c) && carries(g, c, HOLY) && pending(memberAt(c) + C.cleric)) return true;
    if (classPlace(g, c, 1) !== -1 && carries(g, c, BOOK) && pending(memberAt(c) + C.mage)) return true;
  }
  return false;
}

/** where the rest stops for the host: a question by its number in the program, or the hours redrawn */
export type RestStop = { ask: number } | { hours: number };

/** 0x67680 as it passes: each question is answered by the value handed to `next`; true when it was broken off */
export function* restSteps(g: Game2, run: Run, key: () => boolean): Generator<RestStop, boolean, boolean> {
  if (g.u8(R.noRest)) { g.call('camp.message', 0x0eee); return true; }
  if (monstersNear(g, run)) return true;
  if (g.u16(B.level) === 3) { g.call('camp.dream'); return true; }
  if ([0, 1, 2, 3, 4, 5].some(c => present(g, c, 1) && !present(g, c, 0x10)) && !(yield { ask: 0x3b })) return false;
  let healing = false, agreed = false, need = mostHurt(g);
  if (need > 0) for (let c = 0; c < 6; c++) {
    if (!present(g, c, 0xd) || !priest(g, c) || !carries(g, c, HOLY)) continue;
    const list = memberAt(c) + C.cleric;
    if (Array.from({ length: 80 }, (_, i) => Math.abs(g.s8(list + i))).some(v => v in CURES)) { healing = yield { ask: 0x28 }; break; }
  }
  const count = [0, 1, 2, 3, 4, 5].map(i => g.u8(R.count + i));
  let hours = 0, step = 0;
  yield { hours };
  for (;;) {
    step++;
    for (let c = 0; c < 6; c++) {
      const m = memberAt(c);
      count[c] = (count[c]! + 1) & 0xff;
      if (!g.u8(m + C.food) || !present(g, c, 5)) continue;
      // one spell a step; the lists are walked so that a later level's takes its level's steps more
      for (const [cleric, type, at, per] of [[1, HOLY, C.cleric, 10], [0, BOOK, C.mage, 6]] as const) {
        if (!carries(g, c, type)) continue;
        for (let i = 0; i < 80 && Math.trunc(i / per) + 0x30 < count[c]!; i++) {
          const v = g.s8(m + at + i);
          if (v >= 0) continue;
          g.w8(m + at + i, -v);
          count[c] = 0x30;
          g.call('camp.learnt', c, -v, cleric);
          break;
        }
      }
    }
    if (healing && need) {
      for (let c = 0; c < 6 && need; c++) {
        if (!priest(g, c) || !carries(g, c, HOLY)) continue;
        const list = memberAt(c) + C.cleric;
        // a cure still to be prayed for is waited for: nobody after this one heals either
        if (count[c]! >= 0x30 && [-3, -16, -20].some(v => find(g, list, 80, v) >= 0)) break;
        for (let i = 0; i < 80 && need; i++) {
          const v = g.s8(list + i), dice = CURES[v];
          if (!dice) continue;
          const amount = (g.roll(...dice) << 16) >> 16;
          g.w8(list + i, -v);
          if (!amount) continue;
          count[c] = 0;
          const p = memberAt(need - 1);
          g.call('camp.healed', c, need - 1);
          g.w16(p + C.hp, g.u16(p + C.hp) + amount);
          if (g.s16(p + C.hp) > g.s16(p + C.hpMax)) g.w16(p + C.hp, g.u16(p + C.hpMax));
          g.call('char.redraw', need - 1);
        }
      }
    }
    if (step === 6) {
      step = 0;
      hours++;
      g.w32(R.clock, (g.u32(R.clock) + 0x7ff8) >>> 0);
      yield { hours };
      for (let c = 0; c < 6; c++) if (present(g, c, 1) && !present(g, c, 0x10)) hurt(g, c, 10);   // poison
      if (hours % 8 === 0) {
        let starved = false;
        for (let c = 0; c < 6; c++) {
          const m = memberAt(c);
          if (g.s8(m + C.cls) === 2) {                           // a paladin's laying on of hands comes back
            const list = m + C.cleric;
            if (find(g, list, 10, HANDS) < 0) {
              const spent = find(g, list, 10, -HANDS), at = spent >= 0 ? spent : find(g, list, 10, 0);
              if (at >= 0) g.w8(at, HANDS);
            }
          }
          if (!present(g, c, 3)) continue;
          if (g.u8(m + C.food)) {
            // as compiled the ring test answers 0 or 1 and only a negative answer eats: camping costs no food
            if (g.s16(m + C.hp) < g.s16(m + C.hpMax)) { g.w16(m + C.hp, g.u16(m + C.hp) + 1); g.call('char.redraw', c); }
          } else if (hours % 24 === 0 && g.s16(m + C.hp) > -10) {
            hurt(g, c, 1);
            starved = true;
            g.call('char.redraw', c);
          }
        }
        if (starved) {
          const on = yield { ask: 0x2f };
          yield { hours };
          if (!on) { need = 0; break; }
        }
        need = mostHurt(g);
      }
    }
    if (!studying(g) && !agreed && need) {
      agreed = yield { ask: 0x29 };
      yield { hours };
      if (!agreed) break;
    }
    if (key()) break;
    const near = monstersNear(g, run) || [0, 1, 2, 3, 4, 5].every(c => !present(g, c, 0xd));
    if (!studying(g) && ((!agreed && !healing) || !need)) return finish(g, need, near, hours);
    if (key() || near) return finish(g, need, near, hours);
  }
  return finish(g, need, false, hours);
}

function finish(g: Game2, need: number, near: boolean, hours: number): boolean {
  if (!need && !near) g.call('camp.message', 0x2b);
  if (!near && hours > 4) g.call('camp.after');              // (0x6869A: a member of the story may make off)
  return near;
}
