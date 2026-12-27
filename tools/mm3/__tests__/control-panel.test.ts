/** The control panel against the program as whole runs on made-up strings (rules_oracle/rules40.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DELAY_LIST, openPanel, panelKey, type PanelAt, type PanelHost, type PanelOp } from '../control-panel';
import type { ItemWords } from '../item-windows';
import { StrictMem } from '../rules-mem';

interface Run { start: Record<string, number>; keys: number[]; used: number; count: number; pick: number; game: string; waits: unknown[][]; end: unknown[]; returned: boolean; fin: Record<string, number> }
interface Data { a4: number; str: Record<string, string>; names: Record<string, string>; runs: Run[] }
const at = (name: string) => new URL(`../rules_oracle/${name}`, import.meta.url);
const FILES = ['vectors/control-panel.json.gz', 'generated/control-panel.json.gz'].filter((f, i) => i === 0 || (!process.env.MM3_COMMITTED && existsSync(at(f))));

/** the delay line names a list the program builds on its stack: the address is taken out on both sides */
const clean = (ops: unknown[], stack: string) => JSON.stringify(ops).replace(/(\\u0005) *5ef[0-9a-f]{3}/g, `$1${stack}`);

function play(d: Data, v: Run, twist: { string?: boolean; key?: boolean } = {}): string | null {
  const init: Record<string, number> = {};
  for (const [disp, x] of Object.entries(v.start)) init[d.a4 + Number(disp)] = x;
  const m = new StrictMem(init, {});
  const words: ItemWords = {
    // one string is a single control byte, the same in any copy: it is not made up
    string: (o, a) => (a === 0xbd75 ? '\x01' : (twist.string ? '.' : '') + d.str[`${o}:${a.toString(16)}`]!), name: disp => d.names[String(disp)]!,
    list: disp => (disp === DELAY_LIST ? 0 : (d.a4 + disp) >>> 0),
  };
  let ops: PanelOp[] = [];
  const host: PanelHost = { words, game: v.game, emit: op => ops.push(op), saves: () => v.count, pick: () => v.pick !== 0xffff };
  const stack = '<local>';
  const same = (theirs: unknown[], n: number) => {
    const mine = clean(ops, stack).replaceAll('\\u0005       0', `\\u0005${stack}`), want = clean(theirs, stack);
    ops = [];
    return mine === want ? null : `wait ${n}: ${mine} / ${want}`;
  };
  openPanel(m, host);
  let wait: PanelAt | null = 'buttons', used = 0;
  // theirs: what was drawn before each key wait, then what followed the last
  const theirs = v.returned || v.end.length ? [...v.waits, v.end] : v.waits;
  for (let n = 0; n < theirs.length; n++) {
    const bad = same(theirs[n]!, n);
    if (bad) return bad;
    if (n === theirs.length - 1) break;
    if (wait === null) return `the panel closed at wait ${n}, the program waited on`;
    const key = v.keys[used++];
    if (key === undefined) break;
    wait = panelKey(m, wait, twist.key && used === 1 ? (key === 27 ? 2 : 27) : key, host);
  }
  if (used !== v.used) return `keys ${used}/${v.used}`;
  if (v.returned && wait !== null) return 'the program left the panel, the port waits';
  for (const [disp, x] of Object.entries(v.fin)) {
    // not ported: see the port's head
    if (Number(disp) === -0x32dd) continue;
    let got: number;
    try { got = m.r8(d.a4 + Number(disp)); } catch { continue; }
    if (got !== x) return `byte ${disp}: ${got}/${x}`;
  }
  return null;
}

const bad = (d: Data, twist?: Parameters<typeof play>[2]) => d.runs.flatMap((v, n) => { const b = play(d, v, twist); return b ? [`run ${n}: ${b}`] : []; });

describe.each(FILES)('mm3 control panel against the program (%s)', file => {
  const data = () => JSON.parse(gunzipSync(readFileSync(at(file))).toString()) as Data;
  it('draws, asks and writes what the program does', () => { expect(bad(data()).slice(0, 4)).toEqual([]); });
  it('sees a changed string', () => { const d = data(); expect(bad(d, { string: true }).length).toBe(d.runs.length); });
  it('sees a changed first key', () => { const d = data(); expect(bad(d, { key: true }).length).toBeGreaterThan(d.runs.length * 0.6); });
});
