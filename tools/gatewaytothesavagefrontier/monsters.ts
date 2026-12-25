/**
 * Gateway to the Savage Frontier (Amiga): a monster out of MonCha / MonItm /
 * MonSpc. Ports of the record converter 0x32D36, the item converter 0x33338,
 * the effect copy inside 0x334E6 and the difficulty scaling of 0x2CCCA. The
 * converters are checked against the game's code on made-up bytes
 * (oracle/monsters.py, `__tests__/monsters.test.ts`); the scaling is read from
 * the code.
 */
import { ITEM_SIZE } from './items.ts';
import { RECORD_SIZE } from './script-mem.ts';

export const STORED_RECORD = 422;
export const STORED_ITEM = 63;
export const STORED_EFFECT = 9;

/** record offset, stored offset, length: runs copied as they are */
const RECORD_RUNS: readonly (readonly [number, number, number])[] = [
  [0x10, 0x10, 102], [0x78, 0x78, 122], [0xf6, 0xf6, 5], [0x10a, 0x109, 30], [0x12c, 0x12b, 17],
  [0x142, 0x13e, 15], [0x18a, 0x185, 2], [0x196, 0x191, 21],
];
/** record offset, stored offset, bytes: stored low byte first */
const RECORD_TURNED: readonly (readonly [number, number, number])[] = [
  [0x76, 0x76, 2], [0xfc, 0xfb, 2], [0xfe, 0xfd, 2], [0x100, 0xff, 2], [0x102, 0x101, 2], [0x104, 0x103, 2],
  [0x106, 0x105, 2], [0x108, 0x107, 2], [0x128, 0x127, 4], [0x140, 0x13c, 2], [0x18c, 0x187, 2],
];

export function monsterRecord(stored: Uint8Array): Uint8Array {
  const r = new Uint8Array(RECORD_SIZE);
  // the name is a counted string in the file
  r.set(stored.subarray(1, 16));
  r[Math.min(stored[0], 15)] = 0;
  for (const [to, from, n] of RECORD_RUNS) r.set(stored.subarray(from, from + n), to);
  for (const [to, from, n] of RECORD_TURNED) for (let i = 0; i < n; i++) r[to + i] = stored[from + n - 1 - i];
  return r;
}

export function monsterItem(stored: Uint8Array): Uint8Array {
  const item = new Uint8Array(ITEM_SIZE);
  item.set(stored.subarray(1, 0x29));
  item[Math.min(stored[0], 0x28)] = 0;
  const copy = (to: number, from: number, n: number) => item.set(stored.subarray(from, from + n), to);
  copy(0x29, 0x29, 1);
  copy(0x2e, 0x2e, 1);
  copy(0x30, 0x2f, 3);
  copy(0x33, 0x32, 5);
  item[0x38] = stored[0x38];
  item[0x39] = stored[0x37];
  copy(0x3a, 0x39, 1);
  item[0x3c] = stored[0x3b];
  item[0x3d] = stored[0x3a];
  copy(0x3f, 0x3c, 3);
  return item;
}

export function monsterEffect(stored: Uint8Array): Uint8Array {
  const e = new Uint8Array(10);
  e[0] = stored[0];
  e[2] = stored[2];
  e[3] = stored[1];
  e[4] = stored[3];
  e[5] = stored[4];
  return e;
}

const split = (b: Uint8Array | undefined, size: number) => (b ? Array.from({ length: Math.floor(b.length / size) }, (_, i) => b.subarray(i * size, (i + 1) * size)) : []);
export const monsterItems = (b: Uint8Array | undefined) => split(b, STORED_ITEM).map(monsterItem);
export const monsterEffects = (b: Uint8Array | undefined) => split(b, STORED_EFFECT).map(monsterEffect);

/** 0x2CCCA: the difficulty (script word 0x4CF4) scales the hit points of the other side */
export function scale(r: Uint8Array, difficulty: number): void {
  if (r[0x19c] !== 1) return;
  if (r[0xf7] === 0x80) r[0xf7] = 0xb1;
  if (difficulty >= 5) return;
  r[0x1a9] = (r[0x1a9] * (difficulty + 2)) >> 2;
  r[0x78] = (r[0x78] * (difficulty + 2)) >> 2;
  if (!r[0x1a9] || !r[0x78]) r[0x1a9] = r[0x78] = 1;
}
