/**
 * The title picture and menu and the lost party's scene against the program: made-up constants, keys and answers
 * (`rules_oracle/rules27.py`); nothing of the user's data is needed.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { deathScene } from '../death.ts';
import type { Layer } from '../finale.ts';
import { titleScreen } from '../title.ts';

type Ev = (string | number | (string | number)[])[];
interface Row { k: Record<string, number>; answers: number[]; events: Ev[]; end?: string; layers?: Layer[] }
const vectors = JSON.parse(gunzipSync(readFileSync('tools/mm3/rules_oracle/vectors/title.json.gz')).toString()) as { title: Row[]; death: Row[] };

const ASKS = new Set(['key', 'saves', 'askName', 'pick', 'mouse', 'rand']);
/** the port's requests with the case's answers; stops where the program ran out of scripted keys */
function run(film: Generator<unknown, unknown, number>, row: Row) {
  const events: unknown[] = [], answers = row.answers.slice();
  let back = 0, end: unknown = 'open';
  for (let n = 0; n < 5000; n++) {
    const next = film.next(back);
    back = 0;
    if (next.done) { end = next.value; break; }
    const r = next.value as [string, ...unknown[]];
    events.push(r);
    if (ASKS.has(r[0])) {
      const a = answers.shift();
      if (a === undefined) { end = 'keys'; break; }
      back = a;
    }
  }
  return { events, end };
}
const reader = (row: Row, change: Record<number, number> = {}) => (at: number) => {
  const v = change[at] ?? row.k[String(at)];
  if (v === undefined) throw new Error(`no constant at ${at.toString(16)}`);
  return v;
};
const title = (row: Row, change?: Record<number, number>) => run(titleScreen(reader(row, change)), row);
const death = (row: Row, change?: Record<number, number>) => run(deathScene({ k: reader(row, change), layers: row.layers as [Layer, Layer] }), row);

describe('mm3 title and lost party', () => {
  it('the title makes the program\'s requests', () => {
    const ends = new Set<string>();
    for (const row of vectors.title) {
      const got = title(row);
      expect(got.events).toEqual(row.events);
      if (row.end !== 'quit') expect(got.end).toBe(row.end);
      ends.add(row.end!);
    }
    expect([...ends].sort()).toEqual(['keys', 'load', 'new', 'quit']);
    expect(vectors.title.some(r => r.events.some(e => e[0] === 'pick'))).toBe(true);
    expect(vectors.title.some(r => r.events.some(e => e[0] === 'window' && e[9] === 0x6be))).toBe(true);
    expect(vectors.title.some(r => r.events.some(e => e[0] === 'window' && e[9] === 0x756))).toBe(true);
  });

  it('the lost party\'s scene makes the program\'s requests', () => {
    for (const row of vectors.death) expect(death(row).events).toEqual(row.events);
    expect(vectors.death.some(r => r.events.filter(e => e[0] === 'note').length > 4)).toBe(true);
  });

  it('a changed number is seen', () => {
    const differs = (rows: Row[], f: (r: Row) => { events: unknown[] }) => rows.filter(r => JSON.stringify(f(r).events) !== JSON.stringify(r.events)).length;
    expect(differs(vectors.title, r => title(r, { 0x3da: r.k[0x3da]! + 1 }))).toBeGreaterThan(vectors.title.length / 2);
    expect(differs(vectors.title, r => title(r, { 0x448: r.k[0x448]! - 1 }))).toBeGreaterThan(0);
    expect(differs(vectors.death, r => death(r, { 0x7e34: r.k[0x7e34]! + 1 }))).toBeGreaterThan(0);
    expect(differs(vectors.death, r => death(r, { 0x7f5a: r.k[0x7f5a]! + 1 }))).toBe(vectors.death.length);
  });
});
