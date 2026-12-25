/** The script machine against the game's own handlers (vectors/vm.json.gz, synthetic only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BLOCKS, RECORD_SIZE, newGlobals, type BlockName, type ScriptMemory } from '../script-mem.ts';
import { Vm, newVmState, unpackString, type VmHost, type VmMember } from '../vm.ts';

interface Member {
  seed: number;
  spells: [number, number][];
  able: number;
  items: number[][];
  effects: number[];
}
interface Case {
  code: number[];
  members: Member[];
  current: number;
  flags: number[];
  words: [number, number[]][];
  stack: number[];
  seed: number;
  leave: number;
  want: {
    pc: number;
    stack: number[];
    flags: number[];
    stopped: number;
    restart: number;
    current: number;
    missed: number;
    writes: [string, number, number][];
    calls: (string | number)[][];
  };
}
const cases: Case[] = JSON.parse(
  gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/vm.json.gz'))).toString('utf8'),
);

const wordAt = (a: number) => (a * 31 + 5) & 0xffff;
const byteAt = (a: number) => (a * 13 + 1) & 0xff;

function record(seed: number): Uint8Array {
  let s = seed;
  const next = () => {
    s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
    return s >>> 16;
  };
  const out = new Uint8Array(RECORD_SIZE);
  for (let i = 0; i < RECORD_SIZE; i++) out[i] = next() & 0xff;
  for (let o = 0x10a; o < 0x11a; o++) out[o] = o < 0x112 ? next() % 4 : next() % 6;
  out[0xe6] = next() % 6;
  out[0x74] = next() & 1 ? 7 : next() % 8;
  for (const o of [0x197, 0x19b, 0x19c, 0x19d]) out[o] = next() % 3;
  out[0x1b] = 3 + (next() % 23);
  out.set([0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0]);
  out.fill(0, 0x18e, 0x192);
  return out;
}

/** the generator of the oracle's stubs */
function sequence(seed: number): () => number {
  let s = seed;
  return () => {
    s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
    return s >>> 16;
  };
}

function build(c: Case) {
  const size = (n: BlockName) => BLOCKS[n].last - BLOCKS[n].first + 1;
  const words = (n: BlockName) => Uint16Array.from({ length: size(n) }, (_, i) => wordAt(BLOCKS[n].first + i));
  const members: VmMember[] = c.members.map((m) => {
    const rec = record(m.seed);
    rec.fill(0, 0x1e, 0x72);
    for (const [i, v] of m.spells) rec[0x1e + i] = v;
    rec[0x19b] = m.able;
    return {
      record: rec,
      items: m.items.map((it) => {
        const item = new Uint8Array(0x40);
        item.set(it, 0x2e);
        return item;
      }),
      effects: [...m.effects],
    };
  });
  const mem: ScriptMemory = {
    area: words('area'),
    party: words('party'),
    temp: words('temp'),
    script: Uint8Array.from({ length: size('script') }, (_, i) => byteAt(BLOCKS.script.first + i)),
    globals: newGlobals(),
    record: members[c.current].record,
    members: members.map((m) => m.record),
    host: { setArea: () => {}, loadWallSet: () => {} },
  };
  for (const [base, values] of c.words) mem.area.set(values, base - BLOCKS.area.first);
  mem.script.set(c.code, 0x100);
  mem.party[0x33e] = members.length;
  mem.globals.once7D00 = 0;
  const calls: (string | number)[][] = [];
  const next = sequence(c.seed);
  const idx = (m: VmMember) => members.indexOf(m);
  const host: VmHost = {
    random(n) {
      const v = (next() % Math.max(1, n)) & 0xff;
      calls.push(['random', n, v]);
      return v;
    },
    dice(count, sides) {
      const v = (count + (next() % (count * Math.max(0, sides - 1) + 1))) & 0xff;
      calls.push(['dice', count, sides, v]);
      return v;
    },
    save(m, kind, modifier) {
      const v = next() & 1;
      calls.push(['save', idx(m), kind, modifier, v]);
      return v === 1;
    },
    attack(m, modifier) {
      const v = next() & 1;
      calls.push(['attack', idx(m), modifier, v]);
      return v === 1;
    },
    harm: (m, amount) => calls.push(['harm', idx(m), amount]),
    removeItem: (m, it) => calls.push(['removeItem', idx(m), ...[itemNumber(m, it)]]),
    recalculate: (m) => calls.push(['recalc', idx(m)]),
    command: () => {},
  };
  // items are numbered across the party in list order, as the oracle does
  const itemNumber = (m: VmMember, it: Uint8Array) =>
    members.slice(0, idx(m)).reduce((n, x) => n + x.items.length, 0) + m.items.indexOf(it);
  const state = newVmState(0x8100);
  state.stack = [...c.stack];
  state.flags = c.flags.map((f) => f !== 0) as typeof state.flags;
  return { mem, host, members, state, calls };
}

function bytesOf(mem: ScriptMemory): Record<string, Uint8Array> {
  const be = (w: Uint16Array) => {
    const out = new Uint8Array(w.length * 2);
    for (let i = 0; i < w.length; i++) { out[2 * i] = w[i] >> 8; out[2 * i + 1] = w[i] & 0xff; }
    return out;
  };
  return { words4B: be(mem.area), words7C: be(mem.party), words7A: be(mem.temp), ecl: mem.script.slice() };
}

function check(c: Case, mutate: (c: Case) => Case = (x) => x): string | null {
  const { mem, host, members, state, calls } = build(mutate(c));
  const before = bytesOf(mem);
  new Vm(mem, host, members, state).step();
  const w = c.want;
  const got = {
    pc: state.pc,
    stack: state.stack,
    flags: state.flags.map(Number),
    stopped: Number(state.stopped),
    restart: Number(state.restart),
    current: members.findIndex((m) => m.record === mem.record),
    missed: Number(state.missedMember),
    calls,
  };
  for (const [key, value] of Object.entries(got)) {
    const want = w[key as keyof typeof got];
    if (JSON.stringify(value) !== JSON.stringify(want)) return `${key}: game ${JSON.stringify(want)}, port ${JSON.stringify(value)}`;
  }
  for (const [region, off, v] of w.writes) before[region][off] = v;
  for (const [region, after] of Object.entries(bytesOf(mem))) {
    const i = before[region].findIndex((v, k) => v !== after[k]);
    if (i >= 0) return `${region}:${i}: game ${before[region][i]}, port ${after[i]}`;
  }
  return null;
}

const byCommand = new Map<number, Case[]>();
for (const c of cases) byCommand.set(c.code[0], [...(byCommand.get(c.code[0]) ?? []), c]);

describe('gateway script machine', () => {
  it.each([...byCommand.keys()].map((k) => [k.toString(16).padStart(2, '0'), k]))(
    'command 0x%s as the game runs it', (_, op) => {
      const bad: string[] = [];
      byCommand.get(op as number)!.forEach((c, n) => {
        const why = check(c);
        if (why && bad.length < 4) bad.push(`#${n} [${c.code.slice(0, 16).join(' ')}] ${why}`);
      });
      expect(bad).toEqual([]);
    }, 60000);

  it('control: other flags, another member or another operand fail', () => {
    const failures = (ops: number[], mutate: (c: Case) => Case) =>
      cases.filter((c) => ops.includes(c.code[0])).filter((c) => check(c, mutate) !== null).length;
    expect(failures([0x16, 0x17], (c) => ({ ...c, flags: c.flags.map((f) => 1 - f) }))).toBeGreaterThan(50);
    expect(failures([0x3f], (c) => ({ ...c, current: (c.current + 1) % c.members.length }))).toBeGreaterThan(0);
    const bumped = (c: Case) => ({ ...c, code: c.code.map((b, i) => (i === 2 ? b ^ 1 : b)) });
    expect(failures([0x04, 0x05], bumped)).toBeGreaterThan(30);
  });

  it('unpacks six-bit text', () => {
    // the codes 1, 2, 32 in six bits each; 1..31 stand for letters
    expect(unpackString([0b00000100, 0b00101000, 0b00000000])).toEqual([0x41, 0x42, 0x20]);
  });
});
