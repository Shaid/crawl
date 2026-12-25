/**
 * Gateway to the Savage Frontier (Amiga): the end of a round and of a fight.
 * Ports of 0x14144 (end of round), 0x39E60 (who survives), 0x39AF0
 * (experience and treasure) and 0x39D30 (sharing the experience). Checked
 * against them under Unicorn (oracle/after.py, `__tests__/fight.test.ts`).
 */
import { bandage, countEnemies, type Battle } from './turns.ts';
import { countSides } from './player.ts';
import { C, type Fighter } from './combat.ts';

/** 0x14144 without the clock step; `ask` is the answer to going on with no enemy left */
export function endOfRound(b: Battle, ask: () => boolean): { over: boolean; dying: boolean } {
  const env = b.env;
  env.round = (env.round + 1) & 0xff;
  countEnemies(b);
  for (const c of b.combatants) {
    const f = c.fighter, r = f.record;
    env.moment?.(f, 0x13);
    env.clouds?.(f);
    if (r[0x19a] === 5) {
      f.combat[C.dying] = (f.combat[C.dying] + 1) & 0xff;
      if (f.combat[C.dying] > 9) r[0x19a] = 6;
    }
  }
  const dying = bandage(b, false);
  countSides(b);
  const [party, others] = env.counts;
  let over = !party || (!others && !b.noWayBack) || b.gotAway || env.round >= b.quietEnd;
  if (party && !others && !b.noWayBack && ask()) over = false;
  return { over, dying };
}

export interface Fallen {
  fighter: Fighter;
  /** what it carried: records of 0x42 bytes */
  items: Uint8Array[];
}

export interface Result {
  /** nobody of the party is left standing or running */
  lost: boolean;
  /** somebody fled and somebody stayed standing: not set when anybody is still up */
  fled: boolean;
  /** an enemy went down */
  beaten: boolean;
  /** coins of the seven kinds */
  coins: number[];
  treasure: Uint8Array[];
  /** experience for each who is still on their feet */
  experience: number;
  /** of the party, left behind */
  removed: Fighter[];
}

export interface Ground0 {
  /** party word 0x7EE6: the fallen are brought round afterwards */
  revive: boolean;
  /** party word 0x7EE3: the enemies' things are not to be had */
  noItems: boolean;
  /** party word 0x7F3E: how many are in the party */
  partySize: number;
}

/** in the data hunk: the effects a fight leaves behind that end with it, indices 1 to 19 */
export const AFTER_EFFECTS = 0x7ffe - 0x5c4c;

const PRIME: readonly (readonly number[] | null)[] = [[0x15], null, [0x11], [0x11, 0x15], [0x11, 0x13, 0x15], [0x13], [0x17], null];

/** 0x39D30: each gets the share, with the class's bonus or the multiclass part */
export function share(record: Uint8Array, xp: number): number {
  const k = record[0x75];
  if (k <= 7) {
    const need = PRIME[k];
    return need && need.every((at) => record[at] > 15) ? xp + Math.trunc(xp / 10) : xp;
  }
  if (k === 9 || k === 15) return Math.trunc(xp / 3);
  return k < 17 ? Math.trunc(xp / 2) : xp;
}

const word16 = (r: Uint8Array, at: number) => (r[at] << 8) | r[at + 1];
const NOT_LOOT = [0x57, 0x58, 0x59, 0x62];

/**
 * 0x39E60. `list` is the fight's list, the party first; `effects` receives
 * the places in the table at AFTER_EFFECTS
 * of the effects removed from each. Records are changed in place.
 */
export function settle(list: readonly Fallen[], ground: Ground0, effects: (f: Fighter, index: number) => void): Result {
  const monsterAt = list.findIndex((x) => x.fighter.combat[0x15] === 1);
  const party = monsterAt < 0 ? list : list.slice(0, monsterAt);
  const out: Result = { lost: true, fled: party.some((x) => x.fighter.record[0x19a] === 3), beaten: false, coins: [0, 0, 0, 0, 0, 0, 0], treasure: [], experience: 0, removed: [] };
  // the game looks at the whole list here, enemies included
  const down = list.some((x) => x.fighter.record[0x19b] || [3, 4, 5].includes(x.fighter.record[0x19a]));
  if (ground.revive && down) out.lost = false;
  let standing = false, gone = 0;
  for (const { fighter } of party) {
    const r = fighter.record, status = r[0x19a];
    if (status === 3 || status === 1 || status === 0) {
      if (!r[0x19c] && r[0xf7] < 0x80) out.lost = false;
      if (status !== 3) {
        standing = true;
        out.fled = false;
      }
    }
    if (!r[0x19b] || status === 1) gone = (gone + 1) & 0xff;
    for (let i = 1; i < 20; i++) effects(fighter, i);
  }

  if (standing) {
    // 0x39AF0
    let points = 0;
    const found: Uint8Array[] = [];
    let counted = 0;
    for (const { fighter, items } of list) {
      const r = fighter.record;
      if (r[0x19c] !== 1 || !r[0x19a] || r[0x19a] === 3) continue;
      out.beaten = true;
      for (let k = 0; k < 7; k++) out.coins[k] += word16(r, 0xfc + k * 2);
      points += r[0x142] * r[0x12d] + word16(r, 0x140);
      if (ground.noItems) continue;
      for (const item of items) {
        if (NOT_LOOT.includes(item[0x2e])) continue;
        counted = (counted + 1) & 0xff;
        if (found.length && counted >= 0x37) continue;
        const copy = Uint8Array.from(item);
        copy[0x35] = 0;
        copy.fill(0, 0x2a, 0x2e);
        found.unshift(copy);
      }
    }
    out.treasure = found;
    const c = out.coins;
    points += Math.trunc(c[0] / 200) + Math.trunc(c[1] / 20) + Math.trunc(c[2] / 2) + c[3] + c[4] * 5 + c[5] * 250 + c[6] * 2200;
    for (const item of found) {
      const bonus = (item[0x33] << 24) >> 24;
      if (bonus > 0) points += bonus * 400;
    }
    const heads = (ground.partySize - gone) & 0xffff;
    out.experience = heads ? Math.trunc(points / heads) >>> 0 : 0;
    for (const { fighter } of list) {
      const r = fighter.record;
      if (!r[0x19b] || r[0x19a] === 1) continue;
      const now = ((r[0x128] << 24) | (r[0x129] << 16) | (r[0x12a] << 8) | r[0x12b]) >>> 0;
      new DataView(r.buffer, r.byteOffset).setUint32(0x128, (now + share(r, out.experience)) >>> 0);
    }
  }

  if (out.lost) {
    out.removed = party.map((x) => x.fighter);
    return out;
  }
  for (const { fighter } of party) {
    const r = fighter.record, status = r[0x19a];
    if (out.fled) {
      // everybody still up ran: whoever did not is left behind
      if (status === 3) {
        r[0x19a] = 0;
        r[0x19b] = 1;
      } else out.removed.push(fighter);
      continue;
    }
    const up = () => {
      r[0x19a] = 0;
      r[0x19b] = 1;
    };
    if (status === 3) up();
    else if (status === 4) {
      if (r[0x1a9] > 0) up();
      else if (ground.revive) {
        up();
        r[0x1a9] = 1;
      }
    } else if (status === 5) {
      if (ground.revive) {
        up();
        r[0x1a9] = 1;
      } else r[0x19a] = 4;
    }
  }
  return out;
}
