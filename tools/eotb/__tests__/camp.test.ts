/** Who may study, the memorising window, scribing and resting equal the original (rules_oracle/camp.py). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import * as camp from '../camp.ts';
import { itemTitle } from '../items.ts';
import { readDataSegment } from '../remake/exe.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);
const ds0 = have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0);
type Call = [string, number[]];
interface Vector {
  ax: number; pokes: [number, string][]; writes: [number, string][]; calls: Call[];
  job: camp.CampJob; k: number; ch: number; cleric: number; cmds: number[]; ring: number; mode: number;
  answers: { ask: number[]; key: number[]; 'char.test': number[] };
  names: string[]; said: string;
}
const load = (u: string): Vector[] => JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../rules_oracle/vectors/camp-${u}.json.gz`))).toString());
/** variables of the window drawing alone */
const DRAWING = new Set([0x8115, 0x8116, 0xfd98, 0xfd99, 0x629b, 0xfe2e, 0x159, 0x15a]);
let spoil: ((d: Uint8Array) => void) | undefined;
let twist: ((v: Vector) => Vector) | undefined;

function check(unit: string, vector: Vector): string {
  const v = twist?.(vector) ?? vector;
  const d = ds0.slice();
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  spoil?.(d);
  const before = d.slice(), calls: Call[] = [], texts: number[] = [];
  let looks = 0, tests = 0, asks = 0;
  const g = new Game({
    call: (n: string, args: number[]) => {
      if (n === 'char.test') return unit === 'window' ? v.ring : v.answers?.['char.test'][tests++] ?? 0;
      calls.push([n, args.map(a => a & 0xffff)]);
      return 0;
    },
  }, d);
  if (unit === 'name') {
    const got = itemTitle(g, 3, i => v.names[i] ?? '');
    return got === v.said ? '' : `${got} != ${v.said}`;
  }
  if (unit === 'who') {
    const got = camp.chooseMember(g, v.job, v.k);
    if ((got.ch & 0xffff) !== v.ax) return `member ${got.ch} != ${v.ax}`;
    const want = v.calls[0]![1];
    return String(got.text ? [got.text] : []) === String(want) ? '' : `text ${got.text} != ${want}`;
  }
  if (unit === 'window') {
    const w = camp.openMemorise(g, v.ch, !!v.cleric);
    for (const c of v.cmds) if (camp.memoriseKey(g, w, c)) break;
  } else if (unit === 'scribe') {
    const all = camp.scrolls(g);
    if (all.every(s => !s)) texts.push(0x32);
    else {
      const who = camp.chooseMember(g, 'scribe', v.ch);
      if (who.text) texts.push(who.text);
      else {
        const w = camp.openScribe(g, who.ch, all);
        if ('text' in w) texts.push(w.text);
        else for (const c of v.cmds) if (camp.scribeKey(g, w, c)) break;
      }
    }
    const want = v.calls[0]![1];
    if (String(texts) !== String(want)) return `text ${texts} != ${want}`;
  } else {
    const near = camp.rest(g, {
      ask: id => { calls.push(['ask', [id]]); return !!v.answers.ask[asks++]; },
      key: () => v.answers.key.includes(looks++),
    });
    if (Number(near) !== v.ax) return `near ${near} != ${v.ax}`;
  }
  // the pieces written by the oracle over the state the port began with (compare where the original only draws)
  const want = before.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  for (let i = 0; i < 0xfe00; i++) if (want[i] !== d[i] && !DRAWING.has(i)) return `byte ${i.toString(16)}: ${d[i]} != ${want[i]}`;
  if (unit === 'window') return '';
  const norm = (list: Call[]) => list.filter(c => unit === 'rest' || c[0] === 'char.redraw').map(([n, a]) => `${n}(${n === 'char.redraw' || n === 'camp.done' ? (n === 'camp.done' ? '' : a[0]! & 0xff) : a.join()})`).join(';');
  const got = norm(calls), exp = norm(unit === 'rest' ? v.calls : v.calls.slice(1));
  if (got === exp) return "";
  let at = 0; while (got[at] === exp[at]) at++;
  return `calls ...${got.slice(at - 120, at + 100)} != ...${exp.slice(at - 120, at + 100)}`;
}

const failures = (u: string) => load(u).map((v, i) => [i, check(u, v)] as const).filter(f => f[1]);

describe.skipIf(!have)('EOB1 camp equals the original code', () => {
  for (const u of ['name', 'who', 'window', 'scribe', 'rest']) {
    it(u, () => {
      expect(load(u).length).toBeGreaterThan(100);
      const f = failures(u);
      if (process.env.SDBG && f.length) console.log(u, f.length, f.slice(0, Number(process.env.SDBG)).map(x => x.join(' | ')).join('\n'));
      expect(f.length).toBe(0);
    }, 60000);
  }
  const controls: [string, string, (d: Uint8Array) => void][] = [
    ['every value one higher', 'name', d => { d[0x8dd0 + 14 * 3 + 0xd] = (d[0x8dd0 + 14 * 3 + 0xd]! + 1) & 255; }],
    ['nobody is fed', 'who', d => { for (let c = 0; c < 6; c++) d[0xf580 + 0xf3 * c + 0x23] = 0; }],
    ['one more spell of the first level', 'window', d => { for (const t of [0x62fe, 0x6358, 0x6394]) for (let k = 0; k < 60; k += 5) d[t + k] = d[t + k]! + 1; }],
    ['every book already full', 'scribe', d => { for (let c = 0; c < 6; c++) d.fill(0xff, 0xf580 + 0xf3 * c + 0x73, 0xf580 + 0xf3 * c + 0x77); }],
    ['study starts a step later', 'rest', d => { for (let i = 0; i < 6; i++) d[0x7f40 + i] = d[0x7f40 + i]! - 1; }],
  ];
  for (const [name, unit, f] of controls) {
    it(`null control: ${name}`, () => {
      // the spoiled state is the port's alone: the vector's writes are laid over it, so only other results count
      spoil = f;
      try { expect(failures(unit).length).toBeGreaterThan(load(unit).length / 20); } finally { spoil = undefined; }
    }, 60000);
  }
  it('null control: the menu picks the next member', () => {
    twist = v => ({ ...v, k: (v.k + 1) % 6 });
    try { expect(failures('who').length).toBeGreaterThan(10); } finally { twist = undefined; }
  });
});
