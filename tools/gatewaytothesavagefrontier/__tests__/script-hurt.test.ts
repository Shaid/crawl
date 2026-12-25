/** The damage command with its rules, against the game's (vectors/script-hurt.json.gz, synthetic only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BLOCKS, RECORD_SIZE, newGlobals, type BlockName, type ScriptMemory } from '../script-mem.ts';
import { scriptHurt } from '../script-harm.ts';
import { Vm, newVmState, type VmHost, type VmMember } from '../vm.ts';

interface Case {
  code: number[];
  members: { seed: number; rec: [number, number][]; able: number; effects: [number, number][] }[];
  current: number;
  words: [number, number[]][];
  want: { calls: (string | number)[][]; pc: number; after: [number, number, number][] };
}
const cases: Case[] = JSON.parse(gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/script-hurt.json.gz'))).toString('utf8'));

/** the oracle's record of a seed (oracle/script_mem.py) */
function record(seed: number): Uint8Array {
  let s = BigInt(seed);
  const next = () => Number((s = (s * 1103515245n + 12345n) & 0x7fffffffn) >> 16n);
  const out = new Uint8Array(RECORD_SIZE);
  for (let i = 0; i < RECORD_SIZE; i++) out[i] = next() & 0xff;
  for (let o = 0x10a; o < 0x11a; o++) out[o] = o < 0x112 ? next() % 4 : next() % 6;
  out[0xe6] = next() % 6;
  out[0x74] = next() & 1 ? 7 : next() % 8;
  for (const o of [0x197, 0x19b, 0x19c, 0x19d]) out[o] = next() % 3;
  out[0x1b] = 3 + (next() % 23);
  out.fill(0, 0x18e, 0x192);
  return out;
}

/** the dice are the game's recorded ones: `pick` hands them out in order */
function run(c: Case, twist = 0, deaf = false) {
  const members: VmMember[] = c.members.map((m) => {
    const rec = record(m.seed);
    rec[0x19b] = m.able;
    for (const [o, v] of m.rec) rec[o] = v;
    return { record: rec, items: [], effects: [] };
  });
  const size = (n: BlockName) => BLOCKS[n].last - BLOCKS[n].first + 1;
  const words = (n: BlockName) => new Uint16Array(size(n));
  const mem: ScriptMemory = {
    area: words('area'), party: words('party'), temp: words('temp'), script: new Uint8Array(size('script')),
    globals: newGlobals(), record: members[c.current].record, members: members.map((m) => m.record),
    host: { setArea: () => {}, loadWallSet: () => {} },
  };
  for (const [base, values] of c.words) mem.area.set(values, base - BLOCKS.area.first);
  mem.script.set(c.code, 0x100);
  mem.party[0x33e] = members.length;
  const rolls = c.want.calls.filter((x) => x[0] === 'random') as [string, number, number][];
  let k = 0;
  let asked = '';
  const pick = (n: number) => {
    const roll = rolls[k++];
    if (!roll || roll[1] !== n) asked ||= `die ${k}: the port throws ${n}, the game ${roll?.[1]}`;
    return roll ? (roll[2] + twist) % n : 0;
  };
  const effects = new Map(members.map((m, i) => [m.record, deaf ? [] : c.members[i].effects.map(([id, data]) => Uint8Array.from([id, 0, 0, 0, data, 0, 0, 0, 0, 0]))]));
  const host = { random: pick, command: () => {}, ...scriptHurt(pick, () => {}, (r) => effects.get(r)!) } as unknown as VmHost;
  const state = newVmState(0x8100);
  new Vm(mem, host, members, state).step();
  return {
    asked: asked || (k === rolls.length ? '' : `${rolls.length - k} dice not thrown`),
    pc: state.pc,
    after: members.map((m) => [m.record[0x19a], m.record[0x19b], m.record[0x1a9]]),
  };
}

describe('the damage a script deals', () => {
  it('leaves the party as the game does', () => {
    const bad = cases.flatMap((c, i) => {
      const got = run(c);
      return got.asked || got.pc !== c.want.pc || JSON.stringify(got.after) !== JSON.stringify(c.want.after) ? [[i, got.asked, JSON.stringify(got.after), JSON.stringify(c.want.after)]] : [];
    });
    expect([bad.length, bad.slice(0, 3)]).toEqual([0, []]);
    expect(cases.length).toBe(600);
  });

  it('differs with the effects unheard', () => {
    expect(cases.filter((c) => JSON.stringify(run(c, 0, true).after) !== JSON.stringify(c.want.after)).length).toBeGreaterThan(3);
  });

  it('differs with other dice', () => {
    expect(cases.filter((c) => JSON.stringify(run(c, 7).after) !== JSON.stringify(c.want.after)).length).toBeGreaterThan(200);
  });
});
