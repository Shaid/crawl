/** `create.ts` against START.EXE (`rules_oracle/chargen.py`): made-up tables, every byte the program wrote. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as create from '../create.ts';
import { loadItems } from '../items.ts';
import { farReader, readDataSegment } from '../remake/exe.ts';
import { B, Game2 } from '../remake/rules.ts';

type Runs = [number, string][];
const v = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/chargen.json.gz'))).toString()) as {
  roll: { ch: number; pokes: Runs; writes: Runs }[];
  gear: { pokes: Runs; writes: Runs; armor: number[] }[];
  menus: { kind: 'classes' | 'alignments'; arg: number; pokes: Runs; menu: [number, number] }[];
  parties: { seed: number; who: [number, number][]; sha: string }[];
};

function game(pokes: Runs, spoil: (g: Game2) => void) {
  const g = new Game2({ call: () => 0 });
  for (const [o, h] of pokes) g.d.set(Buffer.from(h, 'hex'), o);
  spoil(g);
  return g;
}
/** the items and the member records: the program's writes are all there and nothing else changed (its work arrays for
 * the ability limits lie below and are not kept by the port) */
function same(g: Game2, before: Uint8Array, writes: Runs): boolean {
  const want = before.slice();
  for (const [o, h] of writes) want.set(Buffer.from(h, 'hex'), o);
  return [[0x71ca, 0x946a], [0xe608, 0xee1e]].every(([a, b]) => Buffer.from(g.d.subarray(a, b)).equals(Buffer.from(want.subarray(a, b))));
}
type Spoil = (g: Game2) => void;
const rolls = (spoil: Spoil = () => {}) => v.roll.map(c => {
  const g = game(c.pokes, spoil), before = g.d.slice();
  create.rollCharacter(g, c.ch);
  return same(g, before, c.writes);
});
const gears = (spoil: Spoil = () => {}) => v.gear.map(c => {
  const g = game(c.pokes, spoil), before = g.d.slice(), armor: number[] = [];
  create.startingGear(g, (_, o) => g.d[o]!, ch => armor.push(ch));
  create.firstSpells(g);
  create.settle(g);
  return same(g, before, c.writes) && armor.join() === c.armor.join();
});
const wrong = (r: boolean[]) => r.map((ok, i) => (ok ? -1 : i)).filter(i => i >= 0);

describe('EOB2 character creation equals START.EXE', () => {
  it('the roll', () => expect([v.roll.length, wrong(rolls()).slice(0, 8)]).toEqual([300, []]));
  it('starting gear, first spells and the last copies', () => expect([v.gear.length, wrong(gears()).slice(0, 8)]).toEqual([100, []]));
  it('what the class and alignment menus offer', () => {
    const got = v.menus.map(c => {
      const g = game(c.pokes, () => {});
      const mask = c.kind === 'classes' ? create.classesFor(g, c.arg) : create.alignmentsFor(g, c.arg);
      return mask === c.menu[1] && c.menu[0] === (c.kind === 'classes' ? 15 : 9);
    });
    expect([got.length, wrong(got).slice(0, 8)]).toEqual([200, []]);
  });
  it('null controls: other dice sizes, or casters without their class flags, are caught', () => {
    expect(wrong(rolls(g => g.d.fill(12, 0x319a, 0x31a0))).length).toBeGreaterThan(100);
    expect(wrong(gears(g => g.d.fill(0, 0x1f9a, 0x1faa))).length).toBeGreaterThan(50);
  });
});

const EXE = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
describe.skipIf(!existsSync(EXE))('EOB2 creation tables of the user\'s program', () => {
  it('whole parties on the program\'s tables and the user\'s items, by hash', () => {
    const exe = new Uint8Array(readFileSync(EXE)), far = farReader(exe), file = (f: string) => new Uint8Array(readFileSync(join(EXE, '..', f)));
    const differ = v.parties.filter(p => {
      const g = new Game2({ call: () => 0 }, readDataSegment(exe));
      g.d.fill(0, 0xe608, 0xee1e);
      loadItems(g, file('ITEM.DAT'), file('ITEMTYPE.DAT'));
      g.w32(B.seed, p.seed);
      p.who.forEach(([sexRace, cls], c) => { g.w8(create.member(c) + create.C.sexRace, sexRace); g.w8(create.member(c) + create.C.cls, cls); });
      for (let c = 0; c < 4; c++) create.rollCharacter(g, c);
      create.startingGear(g, far, () => {});
      create.firstSpells(g);
      create.settle(g);
      const sha = createHash('sha256').update(g.d.subarray(0x71ca, 0x946a)).update(g.d.subarray(0xe608, 0xee1e)).digest('hex').slice(0, 16);
      return sha !== p.sha;
    });
    expect([v.parties.length, differ.length]).toEqual([60, 0]);
  });
  it('every class package read through its far pointer names items of ITEM.DAT', () => {
    const exe = new Uint8Array(readFileSync(EXE)), ds = readDataSegment(exe), far = farReader(exe), u16 = (a: number) => ds[a]! | (ds[a + 1]! << 8);
    const items = readFileSync(join(EXE, '..', 'ITEM.DAT')).readUInt16LE(0);
    let entries = 0;
    for (let cls = 0; cls < 15; cls++) {
      const at = 0xaf2 + 4 * u16(0xb02 + 2 * cls), seg = u16(at + 2);
      let p = u16(at);
      const n = far(seg, p);
      p += 2;
      expect([n > 0 && n < 20, seg < 0x3b16]).toEqual([true, true]);
      for (let k = 0; k < 2 * n; k++, p += 6) {
        const proto = (far(seg, p) | (far(seg, p + 1) << 8)) << 16 >> 16, slot = far(seg, p + 4);
        expect([proto >= -1 && proto < items, proto === -1 || slot < 27]).toEqual([true, true]);
        entries++;
      }
    }
    expect(entries).toBeGreaterThan(20);
  });
});
