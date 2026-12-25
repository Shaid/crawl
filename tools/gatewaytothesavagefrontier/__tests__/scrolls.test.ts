/** scrollList against the game's scroll list 0x3C8A8 (oracle/scrolls.py; made-up members and scrolls). */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { scrollList } from '../itemuse.ts';

const EXE = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
interface Row { types: string; record: string; items: string[]; magic: number; mode: number; list: ([number, number] | null)[]; veils: number[] }

describe.skipIf(!existsSync(EXE))('the scroll list against the game', () => {
  const rows = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/scrolls.json.gz', import.meta.url))).toString()) as Row[];
  const data = hunkData(readFileSync(EXE))[1];
  const table = data.subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 128 * 16);
  const run = (row: Row, marked = row.mode === 6, magic = !!row.magic) => {
    const items = row.items.map(hex);
    const list = scrollList(hex(row.record), magic, hex(row.types), table, items, marked).map((e) => e && [e.id, Number(e.marked)]);
    return { list, veils: items.map((i) => i[0x36]) };
  };

  it('lists what the game lists', () => {
    const bad = rows.filter((row) => JSON.stringify(run(row)) !== JSON.stringify({ list: row.list, veils: row.veils }));
    expect(bad.slice(0, 2).map((row) => [row.mode, row.list, run(row)])).toEqual([]);
    expect(rows.length).toBe(500);
  });

  it('the other mode and the other sight differ', () => {
    const differ = (f: (r: Row) => unknown) => rows.filter((row) => JSON.stringify(f(row)) !== JSON.stringify(row.list)).length;
    expect(differ((r) => run(r, r.mode !== 6).list)).toBeGreaterThan(80);
    expect(differ((r) => run(r, r.mode === 6, !r.magic).list)).toBeGreaterThan(40);
  });
});
