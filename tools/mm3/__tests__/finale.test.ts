import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { constantAt, filmData, finale, TAKES_TIME, type FilmData, type Request } from '../finale.ts';
import { dataHunkOf } from '../remake/data-hunk.ts';
import { codeHunks } from '../sound/tables.ts';

interface Row {
  score: number; step: number; pal: boolean; ret: number; n: number; digest: string; answers: number[];
  k: Record<string, number>; tables: Omit<FilmData, 'k' | 'pal'>; trace?: unknown[];
}
const load = (path: string): Row[] => JSON.parse(gunzipSync(readFileSync(new URL(path, import.meta.url))).toString()) as Row[];
const digest = (x: unknown) => createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 20);
/** where the program compares what was pressed */
const KEYS = [0x8c8, 0x8d2, 0x8da, 0x8e2, 0x8ea, 0x8f2];
const ASKS = new Set<Request[0]>(['rand', 'playing', 'key']);

/** plays the port, answering from `answer`, with the clock the harness ran */
function play(d: FilmData, score: number, step: number, answer: (r: Request) => number) {
  const clock = { ticks: 0 }, trace: Request[] = [];
  const film = finale(d, score, clock);
  let next = film.next();
  while (!next.done) {
    const r = next.value;
    trace.push(r);
    // a changed input can leave a wait for a key without one: that run is a different one
    if (trace.length > 70000) return { trace, ret: -1 };
    if (TAKES_TIME.has(r[0])) clock.ticks += step;
    next = film.next(ASKS.has(r[0]) ? answer(r) : 0);
  }
  return { trace, ret: next.value };
}
const dataOf = (row: Row): FilmData => ({ ...row.tables, pal: row.pal, k: at => { const v = row.k[String(at)]; if (v === undefined) throw new Error(`no made-up constant at ${at.toString(16)}`); return v; } });
const run = (row: Row) => { let at = 0; return play(dataOf(row), row.score, row.step, () => row.answers[at++] ?? 0); };

describe('MM3 ending film against the program, made-up numbers', () => {
  const rows = load('../rules_oracle/vectors/finale.json.gz');
  it('makes the same requests', () => {
    for (const row of rows) {
      const got = run(row);
      if (row.trace) expect(got.trace).toEqual(row.trace);
      expect([got.trace.length, got.ret, digest(got.trace)]).toEqual([row.n, row.ret, row.digest]);
    }
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.filter(r => r.ret === 0).length).toBeGreaterThan(10);
    expect(rows.filter(r => r.ret === 1).length).toBeGreaterThan(5);
  });
  /** a change to what the program is said to have done, or to what it was given, must show */
  it('can fail', () => {
    const through = rows.filter(r => r.ret === 0);
    const change = (row: Row, at: number, by: number): Row => ({ ...row, k: { ...row.k, [String(at)]: row.k[String(at)]! + by } });
    const same = (row: Row) => digest(run(row).trace) === row.digest;
    expect(through.filter(r => same(change(r, 0x3c0, 1))).length).toBe(0);      // a picture's place
    expect(through.filter(r => same(change(r, 0x15d8, 1))).length).toBe(0);     // the score's line
    expect(through.filter(r => same({ ...r, step: r.step + 1 })).length).toBeLessThan(through.length / 4);
    expect(through.filter(r => same({ ...r, score: r.score + 1111 })).length).toBeLessThan(through.length);
    const row = through[0]!, trace = run(row).trace;
    expect(digest([...trace.slice(0, -1), ['fade', 0, 9, 0]])).not.toBe(row.digest);
  });
});

const EXE = 'data/mm3/amiga/Might&MagicIII', RETAIL = new URL('../rules_oracle/generated/finale-retail.json.gz', import.meta.url);
describe.skipIf(process.env.MM3_COMMITTED === '1' || !existsSync(EXE) || !existsSync(RETAIL))("MM3 ending film, the user's numbers", () => {
  it('makes the same requests (digests)', () => {
    const exe = new Uint8Array(readFileSync(EXE)), stored = dataHunkOf(exe);
    const data = new Uint8Array(0xf278);
    data.set(stored);
    const overlay = codeHunks(exe).overlays[2]!;
    const rows = load('../rules_oracle/generated/finale-retail.json.gz');
    for (const row of rows) {
      const d = filmData(overlay, data, row.pal);
      // a negative answer stands for one of the six keys the program compares with: read from the program, never kept
      let at = 0;
      const got = play(d, row.score, row.step, () => { const v = row.answers[at++] ?? 0; return v < 0 ? d.k(KEYS[-v - 1]!) & 0xff : v; });
      expect([got.trace.length, got.ret, digest(got.trace)]).toEqual([row.n, row.ret, row.digest]);
    }
    expect(rows.length).toBeGreaterThan(5);
    expect(constantAt(overlay, 0x2c6)).toBeGreaterThan(0);
  });
});
