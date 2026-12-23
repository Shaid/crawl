/** The run of victory.test.ts (kept apart so a script can replay one vector): the set-up of chest-screen-run.ts with LAB_1B3A as the routine */
import { createHash } from 'node:crypto';
import type { Mem } from '../combat.ts';
import { victoryScreen } from '../victory.ts';
import { chestDiff, type Body, type Env } from './chest-screen-run.ts';

const A4 = 0x167ffe, BLOCK = 0x340000, REC = 0x300000;
export const LISTS = [[-5446, 14], [-8674, 14], [-3112, 14], [-8464, 14], [-3100, 14]] as const;
const STATE = [-18610, -18608, -15296, -18148, -3114, -7872];
const put = (m: Mem, a: number, hex: string) => Buffer.from(hex, 'hex').forEach((b, k) => m.w8(a + k, b));

export const BODY: Body = {
  gen(c, m, v) {
    m.w16(BLOCK + 288 + 2 * v.cursor, v.w1); m.w16(BLOCK + 576 + 2 * v.cursor, v.e); m.w8(BLOCK + 1440 + v.cursor, v.trig);
    m.w32(A4 - 18458, BLOCK); m.w16(A4 - 18148, v.cursor);
    put(m, A4 - 18290, v.trans); put(m, A4 - 30310, v.pers);
    m.w32(A4 - 15300, v.pool); m.w16(A4 - 15296, v.treasure);
    m.w16(A4 - 18610, v.state); m.w16(A4 - 18608, v.state0);
    m.w8(A4 - 18592, 0xff);
    return victoryScreen({
      ...c, recAt: REC, treasure: () => new Uint8Array(Buffer.from(v.chest, 'hex').subarray(0, 40)),
      item: (id: number) => new Uint8Array(Buffer.from(v.items[String(id)] ?? '00'.repeat(74), 'hex')),
    });
  },
  extra(m, _v, hex) {
    return {
      state_out: STATE.map((d) => m.u16(A4 + d)), lists: LISTS.map(([d, n]) => hex(A4 + d, n)),
      trans_out: hex(A4 - 18290, 140), pers_out: hex(A4 - 30310, 140),
      names: createHash('sha256').update(Buffer.from(hex(A4 - 9758, 108), 'hex')).digest('hex').slice(0, 16),
    };
  },
  keys: ['state_out', 'lists', 'names', 'trans_out', 'pers_out'],
};
export const victoryDiff = (v: any, env: Env) => chestDiff(v, env, BODY);
