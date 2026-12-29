/**
 * The take-over of the first game's party against `START.EXE` under Unicorn (`rules_oracle/transfer.py`): made-up
 * saves, items and tables, hashes of the member records and the item table. Skipped without the user's program (the
 * game profile and the item-kind jump are read from it).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CH } from '../items.ts';
import { readDataSegment } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';
import { eob1Members, readKinds, transferParty, type TransferTables } from '../transfer.ts';

const EXE = 'data/eotb2/dosvga/START.EXE';
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const sha = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
interface Case { pokes: [number, string][]; far: [number, string][]; save: string; chosen: number; members: string; items: string; failures: number }

describe.skipIf(!existsSync(EXE))('EOB1 party taken over, as START.EXE does it', () => {
  const exe = existsSync(EXE) ? new Uint8Array(readFileSync(EXE)) : new Uint8Array(0);
  const cases = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/transfer.json.gz'))).toString()) as Case[];

  const run = (c: Case, spoil?: (t: TransferTables) => TransferTables) => {
    const g = new Game2({ call: () => 0 }, readDataSegment(exe));
    for (const [o, b] of c.pokes) g.d.set(unb64(b), o);
    const far = new Map(c.far.map(([s, b]) => [s, unb64(b)]));
    const t: TransferTables = {
      kinds: readKinds(exe),
      far: (segment, offset) => far.get(segment)![offset] ?? 0,
    };
    const lost = transferParty(g, spoil ? spoil(t) : t, unb64(c.save), c.chosen);
    const members = g.d.slice(CH.records, CH.records + 6 * CH.size);
    for (let m = 0; m < 6; m++) members.fill(0, CH.size * m + 0x35, CH.size * m + 0x39);
    return { members: sha(members), items: sha(g.d.subarray(0x71ca, 0x71ca + 8400)), lost };
  };

  it(`${cases.length} made-up saves come out equal`, () => {
    let differ = 0;
    for (const c of cases) {
      const got = run(c);
      if (got.members !== c.members || got.items !== c.items || got.lost !== c.failures) differ++;
    }
    expect(differ).toBe(0);
  });

  it('a wrong table is noticed (null control)', () => {
    const noKinds = cases.filter(c => run(c, t => ({ ...t, kinds: t.kinds.map(() => 0) })).items !== c.items).length;
    const noCaps = cases.filter(c => run(c, t => ({ ...t, far: (s, o) => (s === 0x2504 ? 0xff : t.far(s, o)) })).members !== c.members).length;
    expect(noKinds).toBeGreaterThan(cases.length / 2);
    expect(noCaps).toBeGreaterThan(cases.length / 4);
  });

  it('the save\'s members are listed with who is in the party', () => {
    const c = cases[0]!, list = eob1Members(unb64(c.save));
    expect(list.length).toBe(6);
    expect(list.slice(0, 4).every(m => m.present && m.name.length === 5)).toBe(true);
  });
});
