/** monsters.ts against the game's converters and loading command (oracle/monsters.py; made-up files). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { monsterItem as gatewayItem } from '../../gatewaytothesavagefrontier/monsters.ts';
import { addMonsters, monsterItem, monsterRecord, type Loaded } from '../monsters.ts';

const read = <T>(name: string) => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../vectors/${name}.json.gz`))).toString()) as T;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const out = (b: Uint8Array) => Buffer.from(b).toString('hex');

type Packed = [string, string[], string[]];
type Kind = Record<string, string>;
interface Case { files: { cha: Kind; itm: Kind; spc: Kind }; commands: [number, number, number][]; difficulty: number; state: number; out: Packed[] }

describe('a stored monster', () => {
  const v = read<{ records: [string, string][]; items: [string, string][] }>('monsters');
  it('converts records and items as the game does', () => {
    expect(v.records.length + v.items.length).toBe(180);
    for (const [from, to] of v.records) expect(out(monsterRecord(hex(from)))).toBe(to);
    for (const [from, to] of v.items) expect(out(monsterItem(hex(from)))).toBe(to);
  });
  it('control: Gateway would keep a name in every item', () => {
    expect(v.items.filter(([from, to]) => out(gatewayItem(hex(from))) === to).length).toBe(0);
  });
});

describe('the command that loads monsters', () => {
  const cases = read<Case[]>('addmonsters');
  const build = (c: Case, difficulty = c.difficulty, state = c.state): Packed[] => {
    const file = (kind: Kind) => (id: number) => (kind[id] ? Uint8Array.from(Buffer.from(kind[id], 'base64')) : undefined);
    const loaded: Loaded = { list: [], pictures: [] };
    const files = { cha: file(c.files.cha), itm: file(c.files.itm), spc: file(c.files.spc) };
    for (const [id, count, picture] of c.commands) addMonsters(loaded, files, id, count, picture, difficulty, state);
    return loaded.list.map((m) => [out(m.record), m.items.map(out), m.effects.map(out)]);
  };

  it('makes the same records, items and effects', () => {
    expect(cases.length).toBe(80);
    expect(cases.filter((c) => JSON.stringify(build(c)) !== JSON.stringify(c.out)).length).toBe(0);
  });

  it('control: another difficulty or state gives other records', () => {
    const differs = (list: Case[], f: (c: Case) => Packed[]) => list.filter((c) => JSON.stringify(f(c)) !== JSON.stringify(c.out)).length;
    expect(differs(cases.filter((c) => c.difficulty < 2), (c) => build(c, 2))).toBeGreaterThan(10);
    expect(differs(cases.filter((c) => c.state), (c) => build(c, c.difficulty, 0))).toBeGreaterThan(20);
  });
});
