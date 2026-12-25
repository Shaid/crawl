/** changeClass against the game's 0x45B8E (oracle/changeclass.py; made-up characters and tables). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { changeClass, classChoices } from '../training.ts';

interface Case { table: number; record: string; items: string[]; types: string; listed: number[]; take: number | null; out: string; readied: number[] }
const v: { tables: Record<string, string>[]; cases: Case[] } =
  JSON.parse(gunzipSync(readFileSync(new URL('../vectors/changeclass.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hunks = v.tables.map((t) => {
  const data = new Uint8Array(0x10000);
  for (const [at, b] of Object.entries(t)) data.set(bytes(b), 0x7ffe - parseInt(at, 16));
  return data;
});

function run(c: Case, change: (r: Uint8Array) => void = () => {}) {
  const data = hunks[c.table], r = bytes(c.record), items = c.items.map(bytes);
  change(r);
  const listed = classChoices(r, data);
  if (listed.length && c.take !== null) changeClass(r, items, listed[c.take % listed.length], data, bytes(c.types));
  return { listed, record: Buffer.from(r).toString('hex'), readied: items.map((i) => i[0x35]) };
}

describe('change class', () => {
  it('lists and changes as the game does', () => {
    const bad = v.cases.filter((c) => {
      const got = run(c);
      return JSON.stringify(got) !== JSON.stringify({ listed: c.listed, record: c.out, readied: c.readied });
    });
    expect(bad.slice(0, 2).map((c) => {
      const got = run(c), a = bytes(got.record), b = bytes(c.out);
      return [c.listed, got.listed, [...a].flatMap((x, i) => (x !== b[i] ? [`${i.toString(16)}:${x}/${b[i]}`] : [])).slice(0, 8), c.readied, got.readied];
    })).toEqual([]);
    expect(v.cases.length).toBe(1200);
    expect(v.cases.filter((c) => c.out !== c.record).length).toBeGreaterThan(200);
  });

  it('another alignment or weaker attributes change the list', () => {
    const differ = (f: (r: Uint8Array) => void) => v.cases.filter((c) => JSON.stringify(run(c, f).listed) !== JSON.stringify(c.listed)).length;
    expect(differ((r) => { r[0x11c] = (r[0x11c] + 1) % 9; })).toBeGreaterThan(100);
    expect(differ((r) => { for (let k = 0; k < 6; k++) r[0x10 + 2 * k]--; })).toBeGreaterThan(80);
  });
});
