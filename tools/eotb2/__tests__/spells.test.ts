/** The spell book, casting and the end of spells against START.EXE (`rules_oracle/spells.py`), on made-up state. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bookOps } from '../book-draw.ts';
import { recalcArmor } from '../party.ts';
import { farReader, readDataSegment } from '../remake/exe.ts';
import { Game2 } from '../remake/rules.ts';
import { bookLine, bookPage, bookTab, chooseTarget, closeBook, endSpell, openBook, type Far } from '../spells.ts';
import { runCharTimers } from '../timers.ts';

type Runs = [number, string][];
interface Vector {
  kind: 'open' | 'tab' | 'line' | 'page' | 'close' | 'choose' | 'end' | 'armor' | 'expire' | 'draw';
  mem: Runs; written: Runs; calls: (string | number)[][]; drawn?: (string | number)[][];
  member?: number; priest?: number; arg?: number; spell?: number; said?: number;
}
const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga/START.EXE');
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/spells.json.gz'))).toString()) as Vector[];
/** what the program writes and the port need not: the message buffer, code, list and record pointers, the page drawn on */
const SKIP = [[0xf16e, 0xf26e], [0xdf2e, 0xdf32], [0xe5a8, 0xe5ac], [0x62a5, 0x62a6], [0xeee0, 0xeee4], [0xcc2a, 0xcc2e], [0xdf46, 0xdf4a]];
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!, x => parseInt(x, 16));

/** run one case; the first difference, or null */
function play(v: Vector, ds: Uint8Array, far: Far, spoil?: (g: Game2) => void): string | null {
  const calls: (string | number)[][] = [];
  const g: Game2 = new Game2({
    call: (name, args) => {
      if (name === 'spell.say') {
        const [at, ...rest] = args as number[];
        if (at === 0x5825) calls.push(['say', rest[0]!], ['say', at]);
        else calls.push(['say', at!, ...rest]);
      } else if (name === 'spell.end') endSpell(g, far, args[0]!, args[1]!, !!args[2]);
      else if (name === 'sound') calls.push(['sound', args[0]!]);
      else if (name === 'script') calls.push(['script', args[0]!, args[1]!, g.u16(0xcd18)]);
      else if (name.startsWith('skip:')) calls.push([name]);
      return 0;
    },
  }, ds.slice());
  for (const [o, h] of v.mem) g.d.set(unhex(h), o);
  spoil?.(g);
  const want = g.d.slice();
  for (const [o, h] of v.written) want.set(unhex(h), o);
  let drawn: (string | number)[][] | undefined;
  switch (v.kind) {
    case 'open': openBook(g, v.member!, !!v.priest); break;
    case 'tab': bookTab(g, v.arg!); break;
    case 'line': bookLine(g, far, v.arg!); break;
    case 'page': bookPage(g); break;
    case 'close': closeBook(g); break;
    case 'choose': chooseTarget(g, far, v.arg!); break;
    case 'end': endSpell(g, far, v.spell!, v.member!, !!v.said); break;
    case 'armor': recalcArmor(g, v.member!); break;
    case 'expire': runCharTimers(g, v.member!); break;
    case 'draw': drawn = bookOps(g).map(o => (o[0] === 'wait' || o[0] === 'noMore' ? ['shape', 0, o[1], o[2]] : [...o])); break;
  }
  if (JSON.stringify(calls) !== JSON.stringify(v.calls)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
  if (drawn && JSON.stringify(drawn) !== JSON.stringify(v.drawn)) {
    const i = drawn.findIndex((o, n) => JSON.stringify(o) !== JSON.stringify(v.drawn![n]));
    return `drawing ${i}: ${JSON.stringify(drawn[i])} for ${JSON.stringify(v.drawn![i])}`;
  }
  for (let o = 0; o < 0x10000; o++) if (g.d[o] !== want[o] && !SKIP.some(([a, b]) => o >= a! && o < b!)) return `byte ${o.toString(16)}: ${g.d[o]} for ${want[o]}`;
  return null;
}

describe.skipIf(!existsSync(DATA))('EOB2 casting against START.EXE', () => {
  const exe = readFileSync(DATA), ds = readDataSegment(exe), far = farReader(exe);
  const of = (kind: Vector['kind']) => vectors.filter(v => v.kind === kind);
  it.each(['open', 'tab', 'page', 'close', 'line', 'choose', 'end', 'armor', 'expire', 'draw'] as const)('%s', kind => {
    const list = of(kind), bad = list.map((v, i) => [i, play(v, ds, far)] as const).filter(([, r]) => r);
    expect(list.length).toBeGreaterThan(0);
    expect(bad.slice(0, 4)).toEqual([]);
  });
  it('null controls: a changed state no longer matches', () => {
    const fails = (kind: Vector['kind'], spoil: (g: Game2) => void) => of(kind).filter(v => play(v, ds, far, spoil)).length;
    expect(fails('line', g => { g.w8(0xd0ab, g.u8(0xd0ab) ^ 6); })).toBeGreaterThan(50);
    expect(fails('choose', g => { for (let c = 0; c < 6; c++) { const m = 0xe608 + 0x159 * c; g.w16(m + 0x1b, g.u16(m + 0x1b) - 1); } })).toBeGreaterThan(20);
    expect(fails('end', g => { g.w32(0x6ddc, g.u32(0x6ddc) ^ 0x8400); })).toBeGreaterThan(5);
    expect(fails('draw', g => { g.w8(0x936a, (g.u8(0x936a) + 1) % 7); })).toBeGreaterThan(80);
  });
});
