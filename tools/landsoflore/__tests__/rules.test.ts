/** `rules.ts` against vectors from the program's own routines (`rules_oracle/oracle.py`). Needs the user's MAIN.EXE. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { LolRules, loadSegments, L, type Host } from '../rules.ts';
import { NATIVES, NATIVE_INFO } from '../natives.ts';
import { EmcState } from '../emc.ts';
import { Game } from '../../eotb/rules.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
type Poke = [string, number, string];
interface Vec { u: string; a: number[]; i: Poke[]; c: [string, number[]][]; w: Poke[]; r?: number; x?: number[]; p?: Poke[][]; f?: string; n?: number[] }
const load = (g: string): Vec[] => JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, `../rules_oracle/vectors/${g}.json.gz`))).toString());
const hex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16));

type Break = (g: LolRules) => void;

/** runs one vector; returns what differs, or '' */
function run(v: Vec, start: { ds: Uint8Array; fs: Uint8Array }, breakIt?: Break): string {
  const calls: [string, number[]][] = [];
  let scripts = 0;
  const ds = start.ds.slice(), fs = start.fs.slice(), buf = new Uint8Array(0x10000);
  const seg: Record<string, Uint8Array> = { ds, fs, buf };
  const poke = (list: Poke[]) => { for (const [s, o, h] of list) seg[s]!.set(hex(h), o); };
  poke(v.i);
  const host: Host = {
    call(name, args) {
      calls.push([name, args]);
      if (name === 'script' && v.p) poke(v.p[scripts++] ?? []);
      return v.x?.[calls.length - 1] ?? 0;
    },
  };
  const g = new LolRules(host, ds, fs);
  breakIt?.(g);
  const before = { ds: ds.slice(), fs: fs.slice() };
  const a = v.a;
  const button = () => ({ flags: buf[0x12e]! | (buf[0x12f]! << 8), needsMember: buf[0x138]! | (buf[0x139]! << 8) });
  let r: number | undefined;
  let written: [number, number] | undefined;
  switch (v.u) {
    case 'rand': r = g.rand(); break;
    case 'roll': r = g.roll(a[0]!, a[1]!); break;
    case 'newBlock': r = g.newBlock(a[0]!, a[1]!); break;
    case 'testWall': r = +g.testWall(a[0]!, a[1]!, a[2]!); break;
    case 'passable': r = +g.passable(a[0]!, a[1]!); break;
    case 'coords': written = g.coords(a[4]!, a[5]!, a[6]!); break;
    case 'forward': case 'back': case 'left': case 'right': r = g.step(v.u, button()); break;
    case 'turnLeft': r = g.turn('left', button()); break;
    case 'turnRight': r = g.turn('right', button()); break;
    case 'move': g.move(a[0]!, a[1]!, a[2]!, a[3]!); break;
    case 'doorSwitch': g.doorSwitch(a[0]!, a[2]!); break;
    case 'doorStart': g.doorStart(a[0]!, a[1]!); break;
    case 'doorTimer': g.doorTimer(); break;
    case 'wallScript': r = g.wallScript(a[0]!, a[1]!); break;
    case 'leverOn': r = g.lever(a[0]!, a[1]!, 1); break;
    case 'leverOff': r = g.lever(a[0]!, a[1]!, -1); break;
    case 'niche': r = g.niche(a[0]!); break;
    case 'doorButton': r = g.doorButton(a[0]!, a[1]!); break;
    case 'clickAhead': r = g.clickAhead(); break;
    case 'loadWalls': g.loadWalls(hex(v.f!), a[1]!); break;
    default: {
      if (!v.u.startsWith('native')) return `unknown unit ${v.u}`;
      const state = new EmcState({ code: new Uint8Array(0), order: [], text: new Uint8Array(0) });
      for (let i = 0; i < 0x100; i += 2) state.set(i, buf[i]! | (buf[i + 1]! << 8));
      state.ip = 1;
      r = NATIVES[Number(v.u.slice(6))]!(g, state);
      // the level change ends its script: the program clears the instruction pointer in the record
      if (v.u === 'native60' && (state.ip !== -1 || !v.w.some(w => w[0] === 'buf' && w[1] === 0 && w[2].startsWith('00000000')))) return 'script not ended';
    }
  }
  if (r !== undefined && v.r !== undefined && r !== v.r) return `result ${r} for ${v.r}`;
  if (written) {
    const got = [`${written[0] & 255},${written[0] >> 8}`, `${written[1] & 255},${written[1] >> 8}`];
    const want = v.w.map(w => hex(w[2]).join(','));
    return got.join() === want.join() ? '' : 'coordinates';
  }
  if (JSON.stringify(calls) !== JSON.stringify(v.c)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.c)}`;
  // memory: the bytes the program wrote hold its values, and nothing else changed
  const expect_ = { ds: before.ds, fs: before.fs };
  for (const list of [...(v.p ?? []), v.w]) for (const [s, o, h] of list) if (s !== 'buf') expect_[s as 'ds'].set(hex(h), o);
  for (const s of ['ds', 'fs'] as const) {
    if (Buffer.from(seg[s]!.buffer).equals(Buffer.from(expect_[s].buffer))) continue;
    const at = seg[s]!.findIndex((x, i) => x !== expect_[s][i]);
    return `memory ${s}:${at.toString(16)}`;
  }
  return '';
}

const GROUPS = ['dice', 'block', 'move', 'door', 'click', 'walls', 'natives', 'natives2', 'change'];

describe.skipIf(!existsSync(EXE))('Lands of Lore rules against the program', () => {
  const start = existsSync(EXE) ? loadSegments(readFileSync(EXE)) : undefined!;
  for (const group of GROUPS) {
    it(group, () => {
      const vectors = load(group);
      expect(vectors.length).toBeGreaterThan(50);
      const bad = vectors.map((v, i) => [i, v.u, run(v, start)] as const).filter(x => x[2]);
      expect(bad.slice(0, 3)).toEqual([]);
    });
  }

  it('the vectors reach the branches', () => {
    const move = load('move'), door = load('door'), click = load('click'), block = load('block');
    const count = (list: Vec[], f: (v: Vec) => boolean) => list.filter(f).length;
    const has = (v: Vec, n: string) => v.c.some(c => c[0] === n);
    expect(count(move, v => has(v, 'blocked'))).toBeGreaterThan(100);
    expect(count(move, v => has(v, 'animForward') || has(v, 'animBack') || has(v, 'animLeft') || has(v, 'animRight'))).toBeGreaterThan(200);
    expect(count(move, v => has(v, 'draw'))).toBeGreaterThan(10);
    expect(count(block, v => v.u === 'passable' && v.r === 1)).toBeGreaterThan(100);
    expect(count(block, v => v.u === 'passable' && v.r === 0)).toBeGreaterThan(100);
    expect(count(door, v => has(v, 'timer'))).toBeGreaterThan(100);
    expect(count(door, v => v.u === 'doorTimer' && v.w.length > 0)).toBeGreaterThan(100);
    expect(count(click, v => has(v, 'doorSwitch'))).toBeGreaterThan(20);
  });

  it('every ported native has vectors and is graded by them', () => {
    const seen = new Set([...load('natives'), ...load('natives2'), ...load('change')].map(v => Number(v.u.slice(6))));
    for (const n of Object.keys(NATIVES).map(Number)) expect(seen.has(n) && NATIVE_INFO[n]![1] === 'harness').toBe(true);
  });

  it('fails on a wrong rule (null controls)', () => {
    const fails = (group: string, unit: string, br: Break) => load(group).filter(v => v.u === unit && run(v, start, br)).length;
    expect(fails('dice', 'roll', g => { const rand = g.rand.bind(g); g.rand = () => rand() ^ 0x4000; })).toBeGreaterThan(100);
    expect(fails('block', 'newBlock', g => { g.newBlock = (b, d) => (b + [32, 1, -32, -1][d]!) & 0x3ff; })).toBeGreaterThan(100);
    expect(fails('block', 'testWall', g => { g.flagsOf = w => g.u8(L.wallFlags + w) ^ 1; })).toBeGreaterThan(50);
    expect(fails('move', 'move', g => { g.passable = () => true; })).toBeGreaterThan(50);
    expect(fails('natives', 'native7', g => { g.w16 = () => {}; })).toBeGreaterThan(50);
    expect(fails('natives', 'native0', g => { g.setWall = () => {}; })).toBeGreaterThan(50);
    expect(fails('natives2', 'native46', g => { g.w16 = () => {}; })).toBeGreaterThan(100);
    expect(fails('natives2', 'native47', g => { g.u16 = () => 1; })).toBeGreaterThan(50);
    expect(fails('change', 'native60', g => { g.coords = () => [0, 0]; })).toBeGreaterThan(200);
    expect(fails('door', 'doorTimer', g => { g.flagsOf = () => 0; })).toBeGreaterThan(20);
  });

  it('which of Eye of the Beholder\'s routines hold here', () => {
    const dice = load('dice');
    let rand = 0, roll = 0, rolls = 0;
    for (const v of dice) {
      const g = new Game({ call: () => 0 }, new Uint8Array(0x10000), {
        ...({} as Game['p']), seed: 0x100, diceDivisor: 0x8000,
      });
      g.d.set(hex(v.i[0]![2]), 0x100);
      if (v.u === 'rand') rand += +(g.rand() === v.r);
      else if (Math.abs((v.a[0]! << 16) >> 16) < 128 && ((v.a[1]! << 16) >> 16) >= -128 && ((v.a[1]! << 16) >> 16) < 128) {
        rolls++;
        roll += +(g.roll(v.a[0]!, v.a[1]!, 0) === v.r);
      }
    }
    expect(rand).toBe(dice.filter(v => v.u === 'rand').length);
    expect(rolls).toBeGreaterThan(100);
    expect(roll).toBe(rolls);
  });
});
