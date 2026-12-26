/** The purse, the price list and two row questions against the program (`rules_oracle/money.py`): made-up state. The
 * price list and the coin piles are the program's own tables, so those cases need the user's `MAIN.EXE`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { loadSegments, LolRules } from '../rules';
import { HAND, kindOf } from '../inventory';
import { pay, price, receive, rowFull, swapFromRow } from '../money';

interface Case { u: string; a: number[]; i: [string, number, string][]; w: [string, number, string][]; c: [string, number[]][]; r?: number }
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/money.json.gz'))).toString()) as Case[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const path = 'data/landsoflore/dosvga/MAIN.EXE', exe = existsSync(path) ? readFileSync(path) : null;

function run(c: Case, twist = 0): boolean {
  const g = new LolRules({ call: () => 0 });
  // which pile a coin goes to is read from the program's own table
  if (exe) g.ds.set(loadSegments(exe).ds.subarray(0x9d5, 0x9e1), 0x9d5);
  for (const [seg, ofs, h] of c.i) (seg === 'ds' ? g.ds : seg === 'fs' ? g.fs : new Uint8Array(0x10000)).set(hex(h), ofs);
  const want = { ds: g.ds.slice(), fs: g.fs.slice() };
  for (const [seg, ofs, h] of c.w) want[seg as 'ds' | 'fs'].set(hex(h), ofs);
  // the program's hand setter is a stub in the harness: what it was asked to put there is the expected hand
  for (const [, [item]] of c.c) want.ds.set([item! & 0xff, item! >> 8], HAND);
  let r: number | undefined;
  switch (c.u) {
    case 'receive': receive(g, c.a[0]! + twist); break;
    case 'pay': pay(g, c.a[0]! + twist); break;
    case 'price': {                                      // the argument lies on the script's stack
      const n = c.i.find(x => x[1] !== 0xc)!;
      r = price(exe!, (hex(n[2])[0]! | (hex(n[2])[1]! << 8)) + twist * 100);
      break;
    }
    case 'full': r = rowFull(g) !== !!twist ? 1 : 0; break;
    case 'swap': r = swapFromRow(g, c.a[0]! + twist, i => g.w16(HAND, i), i => kindOf(g, i)); break;
  }
  return (c.r === undefined || r === c.r) && g.ds.every((v, i) => v === want.ds[i]) && g.fs.every((v, i) => v === want.fs[i]);
}

describe('the purse and the row, against the program', () => {
  for (const u of ['receive', 'pay', 'price', 'full', 'swap']) {
    it.skipIf(!exe && ['receive', 'pay', 'price'].includes(u))(u, () => {
      const cases = all.filter(c => c.u === u);
      expect(cases.length).toBeGreaterThan(30);
      expect(cases.filter(c => !run(c)).length).toBe(0);
      expect(cases.filter(c => !run(c, 1)).length).toBeGreaterThan(cases.length / 5);
    });
  }
});
