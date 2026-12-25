/**
 * The temple's services (data-structure 21): our port of 0x42EAA..0x4355A,
 * checked against them in the harness (oracle/temple.py). The payment is the
 * shop's. Effects are the character's list; an effect that has something to do
 * as it ends is reported, not run.
 */
import { hitDiceLimits, recalcAll } from './recalc.ts';
import type { Member, Unported } from './camp.ts';
import { heal } from './camp.ts';

export type Service = 'blindness' | 'disease' | 'light' | 'serious' | 'critical' | 'heal' | 'poison' | 'raise' | 'curse' | 'stone';
/** in the order of the game's list, with the fee in gold */
export const SERVICES: readonly [Service, number][] = [
  ['blindness', 1000], ['disease', 1000], ['light', 100], ['serious', 350], ['critical', 600],
  ['heal', 5000], ['poison', 1000], ['raise', 5500], ['curse', 3500], ['stone', 2000],
];

const BLIND = 0x21, POISON = 0x37, CURSE = 0x24, FEEBLE = 0x44;
/** the six diseases, ids at A4-0x4D46 */
export const diseases = (data: Uint8Array) => Array.from(data.subarray(0x7ffe - 0x4d46 + 1, 0x7ffe - 0x4d46 + 7));

const has = (c: Member, id: number) => c.effects.some((e) => e[0] === id);
const s8 = (v: number) => (v << 24) >> 24;

/** 0x1E2C4 on the first effect of an id */
function take(c: Member, id: number, log: Unported[]): boolean {
  const k = c.effects.findIndex((e) => e[0] === id);
  if (k < 0) return false;
  if (c.effects[k][5]) log.push({ member: 0, effect: id, what: 'effect end' });
  c.effects.splice(k, 1);
  return true;
}

/** false: the character shows nothing of this kind, and the priest asks whether to go on anyway */
export function needed(c: Member, service: Service, data: Uint8Array): boolean {
  const r = c.record;
  switch (service) {
    case 'blindness': return has(c, BLIND);
    case 'disease': return diseases(data).some((id) => has(c, id));
    case 'poison': return has(c, POISON);
    case 'raise': return r[0x19a] === 6 || r[0x19a] === 1;
    case 'curse': return c.items.some((i) => i[0x37]) || has(c, CURSE);
    case 'stone': return r[0x19a] === 7;
    default: return true;
  }
}

/** 0x1ED54 for intelligence (1) and wisdom (2): the present value from the best one, items and effects */
function mind(c: Member, which: 1 | 2): void {
  const r = c.record;
  const at = 0x10 + 2 * which;
  let value = r[at], forced = 0xff;
  for (const item of c.items) {
    if (item[0x41] <= 0x80 || !item[0x35]) continue;
    const kind = item[0x41] & 0x7f;
    if (kind === 8 && item[0x40] === which && r[at] < 18) value = (value + 1) & 0xff;
    if (which === 1 && kind === 0x0c) forced = 7;
    if (which === 1 && kind === 0x0d) forced = 3;
  }
  if (has(c, FEEBLE) && forced > 7) forced = 3;
  r[at + 1] = forced !== 0xff ? forced : value;
}

/** 0x431CE after the fee, for one who is dead */
function raise(c: Member, log: Unported[]): void {
  const r = c.record;
  const poisoned = has(c, POISON);
  for (const id of [POISON, 0x16, 0x0f, 0x20]) take(c, id, log);
  r[0x1a9] = 1;
  r[0x19a] = 0;
  r[0x19b] = 1;
  if (poisoned) return;
  if (r[0x19]) r[0x19]--;
  const con = r[0x19];
  let loss = r[0x78] > r[0x12d] ? r[0x78] - r[0x12d] : 0;
  let levels = 0;
  if (con < 0x14) take(c, 0x3e, log);
  // below fourteen nothing more is lost
  if (con < 0x0e) return;
  for (let i = 0; i < 8; i++) {
    const level = s8(r[0x10a + i]);
    if (level <= 0) continue;
    levels = (levels + (i === 2 ? (con - 0x0e) * level : con > 0x0f ? 2 * level : level)) & 0xff;
  }
  if (levels) loss = Math.floor(loss / levels) & 0xff;
  if (con < 0x11 || s8(r[0x10c]) > 0 || s8(r[0x10c]) > s8(r[0xe6])) r[0x78] = (r[0x78] - loss) & 0xff;
}

/** 0x3ECBA: the curse effect goes, or else the first cursed item comes off */
function uncurse(c: Member, limits: Uint8Array, log: Unported[]): void {
  if (take(c, CURSE, log)) return;
  const item = c.items.find((i) => i[0x37]);
  if (!item) return;
  item[0x35] = 0;
  if (item[0x41] > 0x7f) {
    // the item's own end routine, then every attribute made up again
    log.push({ member: 0, effect: item[0x41], what: 'effect end' });
    recalcAll(c, limits);
  }
}

/** what the fee buys; `dice(count, sides)` as the game rolls them */
export function serve(c: Member, service: Service, dice: (count: number, sides: number) => number, data: Uint8Array): Unported[] {
  const r = c.record;
  const log: Unported[] = [];
  switch (service) {
    case 'blindness': take(c, BLIND, log); break;
    case 'disease': for (const id of diseases(data)) take(c, id, log); break;
    case 'light': heal(r, dice(1, 8)); break;
    case 'serious': heal(r, (dice(2, 8) + 1) & 0xff); break;
    case 'critical': heal(r, (dice(3, 8) + 3) & 0xff); break;
    case 'heal': {
      // all but one to four of what is missing
      const short = ((r[0x78] - r[0x1a9]) + 4 - dice(1, 4)) & 0xff;
      heal(r, short > 4 ? short - 4 : 0);
      for (const id of [BLIND, ...diseases(data), FEEBLE]) take(c, id, log);
      mind(c, 1);
      mind(c, 2);
      break;
    }
    case 'poison':
      for (const id of [POISON, 0x16, 0x0f]) take(c, id, log);
      if (!r[0x1a9]) r[0x1a9] = 1;
      r[0x19b] = 1;
      r[0x19a] = 0;
      break;
    case 'raise': if (r[0x19a] === 6 || r[0x19a] === 1) raise(c, log); break;
    case 'curse': uncurse(c, hitDiceLimits(data), log); break;
    case 'stone':
      if (r[0x19a] === 7) {
        r[0x19a] = 0;
        r[0x19b] = 1;
        r[0x1a9] = 1;
      }
      break;
  }
  return log;
}
