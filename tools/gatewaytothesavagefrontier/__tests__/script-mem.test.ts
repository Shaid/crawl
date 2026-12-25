/** The port against the game's own routines (vectors/script-mem.json, synthetic only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOCKS, RECORD_SIZE, blockOf, newGlobals, scriptRead, scriptReadString, scriptWrite, scriptWriteString,
  type BlockName, type ScriptMemory,
} from '../script-mem.ts';

type Effect = [string, number, number];
type Call = (string | number)[];
interface Vectors {
  readExceptions: number[];
  writeExceptions: number[];
  special: number[];
  cases: [number, number, number, number | null | 'w', number, Effect[], Call[]][];
  table1b: [number, number, number | null][];
  strings: { op: string; addr: number; text: number[]; writes?: Effect[]; result?: number[] }[];
}
const vectors: Vectors = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../vectors/script-mem.json'), 'utf8'),
);

// the synthetic contents of oracle/script_mem.py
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

const calls: Call[] = [];
function memory(rec: Uint8Array, who: number): ScriptMemory {
  const block = (name: BlockName) => BLOCKS[name].last - BLOCKS[name].first + 1;
  const words = (name: BlockName) => Uint16Array.from({ length: block(name) }, (_, i) => wordAt(BLOCKS[name].first + i));
  const other = new Uint8Array(RECORD_SIZE);
  const third = new Uint8Array(RECORD_SIZE);
  return {
    area: words('area'),
    party: words('party'),
    temp: words('temp'),
    script: Uint8Array.from({ length: block('script') }, (_, i) => byteAt(BLOCKS.script.first + i)),
    globals: newGlobals(),
    record: rec,
    members: who === 0 ? [rec] : who === 1 ? [other, rec] : [other, third],
    host: {
      setArea: (v) => calls.push(['jt7e48', v]),
      loadWallSet: (v, k) => calls.push(['jt78c6', v, k]),
    },
  };
}

/** the game's global for each a4 offset the writer touches: [field, low byte offset] */
const A4: Record<number, [keyof ReturnType<typeof newGlobals>, 1 | 2]> = {
  0xdf1: ['value00B8', 2], 0xdef: ['value00B9', 2], 0xdf3: ['value03DE', 2], 0xdf6: ['flag4BFD', 1],
  0xe2d: ['flag7C00', 1], 0xe2e: ['flag7D00', 1], 0x2802: ['facing', 1], 0xdee: ['viewDirty', 1],
  0x2805: ['mapX', 2], 0x2803: ['mapY', 2], 0xe2c: ['flagC059', 1], 0xe38: ['once7D00', 1],
};

/** all modelled bytes, by the oracle's region names */
function image(m: ScriptMemory): Record<string, Uint8Array> {
  const bytes = (w: Uint16Array) => {
    const out = new Uint8Array(w.length * 2);
    for (let i = 0; i < w.length; i++) { out[2 * i] = w[i] >> 8; out[2 * i + 1] = w[i] & 0xff; }
    return out;
  };
  const a4 = new Uint8Array(0x3000);
  for (const [off, [field, size]] of Object.entries(A4)) {
    const v = m.globals[field];
    if (size === 1) a4[Number(off)] = v & 0xff;
    else { a4[Number(off) + 1] = v >> 8; a4[Number(off)] = v & 0xff; }
  }
  return {
    words4B: bytes(m.area), words7C: bytes(m.party), words7A: bytes(m.temp),
    ecl: m.script.slice(), rec: m.record.slice(), a4,
  };
}

/** every byte the game wrote has that value after the port's write, and nothing else changed */
function sameWrites(before: Record<string, Uint8Array>, m: ScriptMemory, effects: Effect[]): string | null {
  for (const [region, off, value] of effects) {
    if (region === 'preEcl') continue;
    if (!before[region] || off >= before[region].length) return `game wrote ${region}:${off}, not in the model`;
    before[region][off] = value;
  }
  const got = image(m);
  for (const [region, want] of Object.entries(before)) {
    if (Buffer.from(want).equals(Buffer.from(got[region]))) continue;
    const i = want.findIndex((v, k) => v !== got[region][k]);
    return `${region}:${i}: game ${want[i]}, port ${got[region][i]}`;
  }
  return null;
}

function runCases(write = scriptWrite, read = scriptRead): string[] {
  const bad: string[] = [];
  for (const [addr, seed, who, got, value, effects, want] of vectors.cases) {
    const m = memory(record(seed), who);
    if (got !== 'w') {
      const v = read(m, addr);
      if ((v ?? null) !== got) bad.push(`read ${addr.toString(16)} seed ${seed}: game ${got}, port ${v}`);
    }
    calls.length = 0;
    const before = image(m);
    write(m, addr, value);
    const diff = sameWrites(before, m, effects);
    if (diff) bad.push(`write ${addr.toString(16)} = ${value}: ${diff}`);
    if (JSON.stringify(calls) !== JSON.stringify(want)) bad.push(`calls at ${addr.toString(16)} = ${value}`);
    if (bad.length > 8) break;
  }
  return bad;
}

describe('gateway script memory', () => {
  it('matches the game on every special address over several records and values', () => {
    expect(vectors.cases.length).toBeGreaterThan(3000);
    expect(runCases()).toEqual([]);
  }, 60000);

  it('matches the game on all 65,536 addresses', () => {
    const rec = record(1);
    const m = memory(rec, 1);
    const special = new Set(vectors.special);
    const exceptions = new Set(vectors.readExceptions);
    const writes = new Set(vectors.writeExceptions);
    const bad: number[] = [];
    for (let addr = 0; addr < 0x10000; addr++) {
      if (special.has(addr)) continue;
      expect(exceptions.has(addr) || writes.has(addr)).toBe(false);
      const block = blockOf(addr);
      const plain = block === null ? undefined : block === 'script' ? byteAt(addr) : wordAt(addr);
      if (scriptRead(m, addr) !== plain) bad.push(addr);
    }
    // plain writes: one cell of the address's own block and nothing else
    const w = memory(record(1), 1);
    for (let addr = 0; addr < 0x10000; addr++) {
      if (!special.has(addr)) scriptWrite(w, addr, 0x1234);
    }
    const fresh = memory(record(1), 1);
    for (const name of Object.keys(BLOCKS) as BlockName[]) {
      for (let a = BLOCKS[name].first; a <= BLOCKS[name].last; a++) {
        const i = a - BLOCKS[name].first;
        const expected = special.has(a) ? fresh[name][i] : name === 'script' ? 0x34 : 0x1234;
        if (w[name][i] !== expected) bad.push(a);
      }
    }
    expect(w.record).toEqual(fresh.record);
    expect(w.globals).toEqual(fresh.globals);
    expect(bad).toEqual([]);
  }, 60000);

  it('reads the charisma table for every byte value', () => {
    for (const [addr, byte, want] of vectors.table1b) {
      const rec = record(1);
      rec[0x1b] = byte;
      expect(scriptRead(memory(rec, 1), addr) ?? null).toBe(want);
    }
  });

  it('moves strings as the game does', () => {
    for (const s of vectors.strings) {
      const m = memory(record(1), 1);
      if (s.op === 'write') {
        const before = image(m);
        scriptWriteString(m, s.addr, Uint8Array.from(s.text));
        expect(sameWrites(before, m, s.writes!)).toBeNull();
      } else {
        const block = blockOf(s.addr)!;
        if (!(block === 'party' && s.addr === 0x7c00)) {
          const off = s.addr - BLOCKS[block].first;
          [...s.text, 0].forEach((c, i) => { if (off + i < m[block].length) m[block][off + i] = c; });
        }
        expect(scriptReadString(m, s.addr)).toEqual(s.result);
      }
    }
  });

  it('control: a shifted map fails', () => {
    expect(runCases((m, a, v) => scriptWrite(m, a + 1, v)).length).toBeGreaterThan(0);
    expect(runCases(scriptWrite, (m, a) => scriptRead(m, a - 1)).length).toBeGreaterThan(0);
    const shifted: typeof scriptWrite = (m, a, v) => {
      const r = m.record;
      scriptWrite(m, a, v);
      if (a >= 0x7c20 && a < 0x7c72) r[0x1e + a - 0x7c20 + 1] = v & 0xff;
    };
    expect(runCases(shifted).length).toBeGreaterThan(0);
  }, 60000);
});
