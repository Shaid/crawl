/**
 * Gateway to the Savage Frontier (Amiga): turning undead, 0x18606 with its
 * choice of the next one 0x18822 and the computer's gate 0x16090.
 */
import { dice, type Fighter } from './combat.ts';
import { oldClassActive } from './script-mem.ts';
import { opponents } from './sight.ts';
import { endTurn, leave, remove, type Battle } from './turns.ts';
import { countSides } from './player.ts';

const s8 = (v: number) => (v << 24) >> 24;

/** 0x185C4: levels in class `i`, a dormant former class counted when it is back */
const classLevel = (r: Uint8Array, i: number) => s8(((oldClassActive(r) ? 1 : 0) * s8(r[0x112 + i]) + s8(r[0x10a + i])) & 0xff);

/** the column of the turning table this one reads (1 .. 10) */
function column(r: Uint8Array): number {
  const cleric = classLevel(r, 0), paladin = classLevel(r, 3);
  const v = paladin > cleric + 2 ? s8((paladin - 2) & 0xff) : cleric;
  if (v === 0 || v < 0 || v >= 14) return 10;
  // the game takes the cleric level itself here, so a lone paladin reads column 0
  return v <= 8 ? s8(r[0x10a]) : 9;
}

/** 0x18822: the weakest of the undead not yet running from it */
function next(b: Battle, f: Fighter): Fighter | null {
  let best = 13, out: Fighter | null = null;
  for (const id of opponents(b, f, 0xff)) {
    const t = b.combatants[id - 1].fighter, kind = s8(t.record[0xe9]);
    if (!t.combat[0x12] && kind > 0 && kind < best) { best = kind; out = t; }
  }
  return out;
}

/** whether `f` has the power and has not used it (the player's menu) */
export const mayTurn = (f: Fighter) =>
  !f.combat[0x13] && (s8(f.record[0x10a]) > 0 || s8(f.record[0x112]) > s8(f.record[0xe6]));

export interface Turned { who: Fighter; destroyed: boolean }

/**
 * 0x18606. `table` is the data from A4-0x6EAE: a row before the one the game
 * names (column 0 reaches back into it), ten columns a row. Ends the turn.
 */
export function turnUndead(b: Battle, f: Fighter, table: Uint8Array): Turned[] {
  const out: Turned[] = [];
  f.combat[0x13] = 1;
  let more = 6;
  let count = dice(b.env, 1, 12);
  const roll = dice(b.env, 1, 20);
  const col = column(f.record);
  for (;;) {
    const t = next(b, f);
    if (!t || !count) break;
    const need = s8(table[s8(t.record[0xe9]) * 10 + col - 1]);
    if (Math.abs(need) > roll) break;
    b.show = true;
    if (need > 0) leave(b, t, 8);
    else {
      remove(b, t);
      t.record[0x19a] = 8;
      t.record[0x19b] = 0;
    }
    out.push({ who: t, destroyed: need <= 0 });
    if (more) more--;
    count = (count - 1) & 0xff;
    // destroyed ones may go on past the first die, six of them
    if (!count && more && need < 0) count = 1;
  }
  countSides(b);
  endTurn(f);
  return out;
}

/** 0x16090: the computer turns when it can and there is somebody to turn */
export function computerTurns(b: Battle, f: Fighter, table: Uint8Array): boolean {
  if (!mayTurn(f) || !next(b, f)) return false;
  turnUndead(b, f, table);
  return true;
}
