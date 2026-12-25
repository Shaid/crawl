/** `items.ts` against START.EXE (`rules_oracle/items.py`): the list routines on made-up records, call for call, and the
 * two item files of the user by hash. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as items from '../items.ts';
import { B, Game2 } from '../remake/rules.ts';

interface Vector { level: number; start: string; ops: [string, number[], number][]; after: string; heads: number[] }
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/items.json.gz'))).toString()) as Vector[];

function play(v: Vector, spoil: (g: Game2) => void = () => {}): boolean {
  const g = new Game2({ call: () => 0 });
  for (let i = 0; i < 600; i++) g.w16(B.items + 14 * i + 6, 0xffff);
  g.d.set(Buffer.from(v.start, 'hex'), B.items);
  g.w16(B.level, v.level);
  spoil(g);
  items.linkLevelItems(g);
  for (const [kind, a, want] of v.ops) {
    const head = items.blockList(g, a[0]!);
    let got = 0;
    if (kind === 'place') items.place(g, head, a[0]!, a[1]!, a[2]!);
    else if (kind === 'placeEnd') items.placeEnd(g, a[0]!, a[1]!, a[2]!);
    else if (kind === 'remove') got = items.remove(g, head, a[1]!, a[2]!);
    else if (kind === 'count') got = items.count(g, head, a[1]!, a[2]!, a[3]!, a[4]);
    else if (kind === 'delete') items.deleteOnBlock(g, a[0]!, a[1]!);
    else if (kind === 'make') got = items.make(g, a[0]!);
    else items.identify(g, head);
    if (got !== want) return false;
  }
  return Buffer.from(g.d.subarray(B.items, B.items + v.after.length / 2)).toString('hex') === v.after
    && v.heads.every((h, b) => g.u16(items.blockList(g, b)) === h);
}

describe('EOB2 item lists equal START.EXE', () => {
  it('on made-up records', () => {
    expect([vectors.length, vectors.reduce((n, v) => n + v.ops.length, 0) > 5000]).toEqual([200, true]);
    expect(vectors.map((v, i) => (play(v) ? -1 : i)).filter(i => i >= 0).slice(0, 8)).toEqual([]);
  });
  it('null control: the next level\'s items linked instead is caught', () => {
    expect(vectors.filter(v => !play(v, g => g.w16(B.level, g.u16(B.level) + 1))).length).toBeGreaterThan(150);
  });
});

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');
describe.skipIf(!existsSync(join(DATA, 'ITEM.DAT')))('EOB2 item files load as START.EXE loads them', () => {
  it('records, types and the number of names', () => {
    const want = JSON.parse(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/item-files.json'), 'utf8')) as { records: string; types: string; nameCount: number };
    const g = new Game2({ call: () => 0 });
    const types = new Uint8Array(readFileSync(join(DATA, 'ITEMTYPE.DAT')));
    const names = items.loadItems(g, new Uint8Array(readFileSync(join(DATA, 'ITEM.DAT'))), types);
    const sha = (a: number, n: number) => createHash('sha256').update(g.d.subarray(a, a + n)).digest('hex');
    expect([names.length, g.u16(B.itemNameCount), sha(B.items, 8400), sha(B.itemTypes, 16 * (types[0]! | (types[1]! << 8)))])
      .toEqual([want.nameCount, want.nameCount, want.records, want.types]);
  });
});

interface Click { kind: 'floor' | 'niche'; args: number[]; ret: number; pokes: [number, string][]; calls: (string | number)[][]; after: [number, string][] }
const clicks = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/item-clicks.json.gz'))).toString()) as Click[];

function press(v: Click, spoil: (g: Game2) => void = () => {}): boolean {
  const calls: (string | number)[][] = [];
  let hit = 1;
  const g: Game2 = new Game2({
    call: (name, args) => {
      if (name === 'hit') { calls.push(['hit', args[0]! & 255]); return hit; }
      calls.push([name === 'item.picked' ? 'picked' : name, args[0]! & 0xffff]);
      return 0;
    },
  });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  spoil(g);
  const script = (b: number, f: number) => { calls.push(['script', b, f]); };
  let ret = 0;
  if (v.kind === 'floor') items.floorClick(g, v.args[0]!, script);
  else { hit = v.args[2]!; ret = items.nicheClick(g, v.args[0]!, v.args[1]!, script); }
  return ret === (v.kind === 'niche' ? v.ret : 0) && JSON.stringify(calls) === JSON.stringify(v.calls)
    && v.after.every(([o, h]) => Buffer.from(g.d.subarray(o, o + h.length / 2)).toString('hex') === h);
}

describe('EOB2 floor and niche clicks equal START.EXE', () => {
  it('on made-up squares', () => {
    expect([clicks.length, clicks.filter(v => v.calls.length).length > 250]).toEqual([500, true]);
    expect(clicks.map((v, i) => (press(v) ? -1 : i)).filter(i => i >= 0).slice(0, 8)).toEqual([]);
  });
  it('null controls: other places, or every item small enough for a niche, are caught', () => {
    for (const spoil of [(g: Game2) => g.d.set(g.d.slice(0x351c, 0x352c).map(p => (p + 1) & 3), 0x351c), (g: Game2) => g.d.fill(0, 0x2590, 0x25a0)]) {
      expect(clicks.filter(v => !press(v, spoil)).length).toBeGreaterThan(20);
    }
  });
});
