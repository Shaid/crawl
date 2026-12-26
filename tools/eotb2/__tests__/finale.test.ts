/** The end of the game asks the screen and the sound for what START.EXE asks (rules_oracle/finale.py; hashes only). */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { playEnding, type EndingData, type Row } from '../finale.ts';
import { readEnding } from '../remake/ending-data.ts';

const exe = resolve(__dirname, '../../../data/eotb2/dosvga/START.EXE');
const vectors = JSON.parse(readFileSync(resolve(__dirname, '../rules_oracle/vectors/finale.json'), 'utf8')) as { rows: number; hash: string; blocks: string[] };
/** rows that carry timing or the program's own buffers, which the run does not record */
const OURS = ['frame', 'beat', 'palette.take', 'palette.black', 'text.colour', 'font'];
const digest = (rows: string[]) => createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 24);
const lines = (rows: Row[]) => rows.filter(r => !OURS.includes(r[0])).map(r => JSON.stringify(r[0] === 'load' ? ['load', `${r[1]}.CPS`, r[2], r[3]] : r));
/** how many blocks of 200 rows differ */
const differing = (rows: string[]) => vectors.blocks.filter((h, i) => digest(rows.slice(200 * i, 200 * i + 200)) !== h).length;

describe.skipIf(!existsSync(exe))('EOB2 ending equals START.EXE', () => {
  const data = existsSync(exe) ? readEnding(new Uint8Array(readFileSync(exe))) : (null as unknown as EndingData);
  const all = () => true;
  it('every page copy, shape, line, palette, sound and wait, in order', () => {
    const rows = lines(playEnding(data, all));
    expect([rows.length, differing(rows)]).toEqual([vectors.rows, 0]);
    expect(digest(rows)).toBe(vectors.hash);
  });
  it('null control: a wait a tick longer, one face fewer', () => {
    let done = false;
    const steps = data.steps.map(s => (!done && s[0] === 'wait' ? (done = true, ['wait', s[1] + 1] as typeof s) : s));
    expect(differing(lines(playEnding({ ...data, steps }, all)))).toBeGreaterThan(0);
    expect(digest(lines(playEnding(data, i => i !== 5)))).not.toBe(vectors.hash);
  });
});
