/** The doorway animation against START.EXE (`rules_oracle/portal.py`). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readDataSegment } from '../../eotb/remake/exe.ts';
import { PORTAL, portalCalls, portalSteps } from '../portal.ts';

const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/portal.json.gz'))).toString()) as
  { made: { table: number[]; calls: unknown[] }[]; own: { calls: number; sha256: string } };
const names = (ds: Uint8Array) => {
  ds.set(Buffer.from('PORTALA\0'), PORTAL.shapes);
  ds.set(Buffer.from('PORTALB\0'), PORTAL.frames);
  return ds;
};
const made = (table: number[]) => { const ds = names(new Uint8Array(0x10000)); ds.set(table, PORTAL.list); ds[PORTAL.list - 2] = 0; return ds; };

describe('the doorway animation', () => {
  it(`equals the program's on ${vectors.made.length} made-up frame lists`, () => {
    expect(vectors.made.map((v, i) => (JSON.stringify(portalCalls(made(v.table))) === JSON.stringify(v.calls) ? -1 : i)).filter(i => i >= 0)).toEqual([]);
  });
  it('does not when a list is read one frame late', () => {
    expect(vectors.made.filter(v => JSON.stringify(portalCalls(made(v.table.slice(2)))) !== JSON.stringify(v.calls)).length).toBeGreaterThan(40);
  });
  it('gives the view one step for each wait', () => {
    const v = vectors.made[0]!, steps = portalSteps(made(v.table));
    expect(steps.length).toBe(v.calls.filter(c => (c as string[])[0] === 'wait').length);
  });
  const exe = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
  it.skipIf(!existsSync(exe))("equals the program's on its own list", () => {
    const calls = portalCalls(readDataSegment(readFileSync(exe)));
    expect(calls.length).toBe(vectors.own.calls);
    expect(createHash('sha256').update(JSON.stringify(calls)).digest('hex')).toBe(vectors.own.sha256);
  });
});
