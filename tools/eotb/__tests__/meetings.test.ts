/** The eight meetings of the level scripts equal the original (rules_oracle/meetings.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import { MEETINGS, type Stop } from '../meetings.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
interface Vector { k: number; rets: number[]; pokes: [number, string][]; writes: [number, string][]; calls: [string, number[]][] }
const all: Vector[] = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/meetings.json.gz'))).toString());
let spoil: ((d: Uint8Array) => void) | undefined;

/** what the port shows, in the words of the original's calls */
function shown(s: Stop): string[] {
  if (s.at === 'clear') return ['clear'];
  if (s.at === 'say') return [`say ${s.n} ${s.wait ? 1 : 0}`];
  if (s.at === 'wait') return ['wait'];
  if (s.at === 'print') return [s.name === undefined ? `print ${s.ds}` : 'print buffer'];
  if (s.at === 'choose') return [`choose ${s.first} ${s.count} ${s.list ?? 'names'}`];
  return ['face'];
}
function wanted([n, a]: [string, number[]]): string {
  if (n === 'say') return `say ${a[0]} ${a[1]! & 0xff}`;
  if (n === 'choose') return `choose ${a[0]! & 0xff} ${a[1]! & 0xff} ${a[2]! >= 0x7b00 && a[2]! < 0x7d00 ? a[2] : 'names'}`;
  if (n === 'pause') return 'wait';
  if (n === 'print') return a[0] === 0xfe6e ? 'print buffer' : `print ${a[0]}`;
  return n;
}

function check(v: Vector): string {
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const want = d.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  spoil?.(d);
  const g = new Game({ call: () => 0 }, d), rets = [...v.rets], got: string[] = [];
  const scene = MEETINGS[v.k]!(g);
  let r = scene.next(0);
  for (let i = 0; !r.done && i < 60; i++) {
    got.push(...shown(r.value));
    r = scene.next(r.value.at === 'choose' ? rets.shift() ?? 0 : 0);
  }
  if (got.join(';') !== v.calls.map(wanted).join(';')) return `shown ${got.join(';')} != ${v.calls.map(wanted).join(';')}`;
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i]) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  return '';
}
const failures = () => all.map((v, i) => [i, v.k, check(v)] as const).filter(f => f[2]);

describe.skipIf(!have)('EOB1 meetings equal the original code', () => {
  it('480 meetings', () => {
    const f = failures();
    if (process.env.SDBG && f.length) console.log(f.length, f.slice(0, Number(process.env.SDBG)).map(x => x.join(' | ')).join('\n'));
    expect(all.length).toBeGreaterThan(400);
    expect(f.length).toBe(0);
  }, 60000);
  it('null control: the party faces another way', () => {
    spoil = d => { d[0xfbcc] = (d[0xfbcc]! + 1) & 3; };
    try { expect(failures().length).toBeGreaterThan(40); } finally { spoil = undefined; }
  }, 60000);
  it('null control: one story flag more', () => {
    spoil = d => { d[0xfc06] = d[0xfc06]! ^ 1; d[0xfc05] = d[0xfc05]! ^ 0x20; };
    try { expect(failures().length).toBeGreaterThan(40); } finally { spoil = undefined; }
  }, 60000);
});
