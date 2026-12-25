/** the modify editor against the game's 0x2368C (oracle/modify.py; made-up characters and tables). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { beginModify, dropModified, keepModified, mayModify, modifyStep } from '../training.ts';

interface Case { table: number; record: string; keys: number[]; out: string }
const v: { tables: Record<string, string>[]; cases: Case[] } =
  JSON.parse(gunzipSync(readFileSync(new URL('../vectors/modify.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hunks = v.tables.map((t) => {
  const data = new Uint8Array(0x10000);
  for (const [at, b] of Object.entries(t)) data.set(bytes(b), 0x7ffe - parseInt(at, 16));
  return data;
});

/** the game's keys onto the port's moves; its name field (the eighth) is passed over */
function run(c: Case, skip = -1) {
  const data = hunks[c.table], r = bytes(c.record);
  if (!mayModify(r)) return Buffer.from(r).toString('hex');
  const m = beginModify(r);
  for (let i = 0; i < c.keys.length; i++) {
    const k = c.keys[i];
    if (i === skip) continue;
    if (k === 0x4b) { keepModified(r, data); break; }
    if (k === 0x45 || k === 0) { dropModified(r, m); break; }
    if (k === 0x41 || k === 0x82) modifyStep(r, m.field, true, data);
    else if (k === 0x53 || k === 0x86) modifyStep(r, m.field, false, data);
    else {
      const step = k === 0x50 || k === 0x87 ? -1 : 1;
      m.field = (m.field + step + 8) % 8;
      // the game reads the name with another reader, which here answers Return
      if (m.field === 7) m.field = 0;
    }
  }
  return Buffer.from(r).toString('hex');
}

describe('modify', () => {
  it('edits as the game edits', () => {
    const bad = v.cases.filter((c) => run(c) !== c.out);
    expect(bad.slice(0, 3).map((c) => {
      const a = bytes(run(c)), b = bytes(c.out), r = bytes(c.record);
      return [r[0x75], c.keys.length, [...a].flatMap((x, i) => (x !== b[i] ? [`${i.toString(16)}:${r[i]} ${x}/${b[i]}`] : [])).slice(0, 8)];
    })).toEqual([]);
    expect(v.cases.length).toBe(1500);
    expect(v.cases.filter((c) => c.out !== c.record).length).toBeGreaterThan(500);
  });

  it('a lost key is seen', () => {
    expect(v.cases.filter((c) => c.keys.length > 3 && run(c, 0) !== c.out).length).toBeGreaterThan(150);
  });
});
