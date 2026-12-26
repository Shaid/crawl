/** remake/transfer.ts against INTERP.EXE's party-file natives (transfer.py): made-up files, no game files needed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { arrowCount, itemAttrib, PARTY, playerAttrib, prepareParty } from '../remake/transfer.ts';

type Case = { names: string[]; slots: number[]; patches: [number, string][]; changed: [number, number][]; calls: [string, number[], number][] };
const cases = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/transfer.json.gz', import.meta.url))).toString()) as Case[];

function differing(shift = 0): { opened: number; calls: number } {
  let opened = 0, calls = 0;
  for (const c of cases) {
    const file = new Uint8Array(PARTY.items + PARTY.itemCount * PARTY.itemSize + 14);
    for (const [o, h] of c.patches) file.set(Buffer.from(h, 'hex'), o);
    const before = file.slice();
    prepareParty(file, c);
    const changed: [number, number][] = [];
    file.forEach((v, i) => { if (v !== before[i]) changed.push([i, v]); });
    if (JSON.stringify(changed) !== JSON.stringify(c.changed)) opened++;
    for (const [name, a, want] of c.calls) {
      const p = a[0]!;
      const got = name === 'player_attrib' ? playerAttrib(file, p, a[1]! + shift, a[2]!)
        : name === 'item_attrib' ? itemAttrib(file, c, p, a[1]!, a[2]!) : arrowCount(file, p);
      if ((got >>> 0) !== want) calls++;
    }
  }
  return { opened, calls };
}

describe('AESOP/32 party file', () => {
  it('opens and reads it as the program does', () => { expect(differing()).toEqual({ opened: 0, calls: 0 }); });
  it('notices a change (null control)', () => { expect(differing(1).calls).toBeGreaterThan(0); });
});
