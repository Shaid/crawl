/** The port against the game's own routines (vectors/script-mem.json, synthetic only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOCKS, RECORD_SIZE, SCRIPT_LENGTH, WORDS_LENGTH, blockOf, newGlobals, scriptRead, scriptReadString, scriptWrite,
  scriptWriteString, type ScriptGlobals, type ScriptMemory,
} from '../script-mem.ts';

type Effect = [string, number, number];
interface Vectors {
  classes: [number, number, number][];
  special: number[];
  cases: [number, number, number, number | null, number, Effect[]][];
  strings: { op: string; addr: number; text: number[]; writes?: Effect[]; result?: number[] }[];
  effects: { people: { able: number; effects: number[] }[]; held: number; first: number; current: number }[];
  flagged: [number, number, Effect[]][];
}
const vectors: Vectors = JSON.parse(readFileSync(resolve(import.meta.dirname, '../vectors/script-mem.json'), 'utf8'));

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
  for (let o = 0x10a; o < 0x11a; o++) out[o] = next() % 4;
  for (const o of [0x19a, 0x19b, 0x19c]) out[o] = next() % 3;
  out.set([0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0]);
  out.fill(0, 0x18e, 0x192);
  out.fill(0, 0xf2, 0xf6);
  return out;
}

function memory(rec: Uint8Array, who: number): ScriptMemory {
  const other = new Uint8Array(RECORD_SIZE);
  return {
    words: Uint16Array.from({ length: WORDS_LENGTH }, (_, i) => wordAt(i)),
    script: Uint8Array.from({ length: SCRIPT_LENGTH }, (_, i) => byteAt(BLOCKS.script.first + i)),
    globals: newGlobals(),
    partySize: wordAt(0x7f3e),
    record: rec,
    members: who === 0 ? [rec] : who === 1 ? [other, rec] : [other, new Uint8Array(RECORD_SIZE)],
    effectsOf: () => [],
  };
}

/** the program's variable behind each A4 offset the writer touches: field and width */
const A4: Record<number, [keyof ScriptGlobals, 1 | 2]> = {
  0x2a38: ['facing', 1], 0x2a3c: ['mapX', 2], 0x2a3a: ['mapY', 2], 0x208c: ['viewDirty', 1], 0x20c5: ['flag42', 1], 0x2a32: ['flag1A', 1],
};

/** all modelled bytes, by the oracle's region names (the harness data segment starts at zero) */
function image(m: ScriptMemory): Record<string, Uint8Array> {
  const words = new Uint8Array(m.words.length * 2);
  m.words.forEach((w, i) => { words[2 * i] = w >> 8; words[2 * i + 1] = w & 0xff; });
  const a4 = new Uint8Array(0x3000);
  for (const [off, [name, size]] of Object.entries(A4)) {
    const v = m.globals[name];
    if (size === 1) a4[Number(off)] = v;
    else { a4[Number(off)] = v >> 8; a4[Number(off) - 1] = v & 0xff; }
  }
  return { words, script: m.script.slice(), rec: m.record.slice(), a4 };
}

/** every byte the game wrote has that value after the port's write, and nothing else changed */
function sameWrites(before: Record<string, Uint8Array>, m: ScriptMemory, effects: Effect[]): string | null {
  for (const [region, off, value] of effects) {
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
  for (const [addr, seed, who, got, value, effects] of vectors.cases) {
    const m = memory(record(seed), who);
    const v = read(m, addr);
    if ((v ?? null) !== got) bad.push(`read ${addr.toString(16)} seed ${seed}: game ${got}, port ${v}`);
    const before = image(m);
    write(m, addr, value);
    const diff = sameWrites(before, m, effects);
    if (diff) bad.push(`write ${addr.toString(16)} = ${value}: ${diff}`);
    if (bad.length > 8) break;
  }
  return bad;
}

describe('treasures script memory', () => {
  it('splits the address space as the classifier does', () => {
    const cls = { script: 3, words: 5, character: 6 };
    for (const [first, last, want] of vectors.classes) {
      for (let a = first; a <= last; a++) {
        const block = blockOf(a);
        if ((block ? cls[block] : 4) !== want) expect.fail(`${a.toString(16)}: class ${want}`);
      }
    }
  });

  it('matches the game on every special address over several records', () => {
    expect(vectors.cases.length).toBeGreaterThan(1000);
    expect(runCases()).toEqual([]);
  }, 60000);

  it('matches the game on all other addresses', () => {
    const special = new Set(vectors.special);
    const m = memory(record(1), 1);
    const bad: number[] = [];
    for (let a = 0; a < 0x10000; a++) {
      if (special.has(a)) continue;
      const block = blockOf(a);
      const plain = block === 'words' ? wordAt(a) : block === 'script' ? byteAt(a) : block === 'character' ? 0 : undefined;
      if (scriptRead(m, a) !== plain) bad.push(a);
    }
    const w = memory(record(1), 1);
    for (let a = 0; a < 0x10000; a++) if (!special.has(a)) scriptWrite(w, a, 0x1234);
    const fresh = memory(record(1), 1);
    for (let a = 0; a < WORDS_LENGTH; a++) {
      const plain = blockOf(a) === 'words' && !special.has(a);
      if (w.words[a] !== (plain ? 0x1234 : fresh.words[a])) bad.push(a);
    }
    expect(w.script.every((v) => v === 0x34)).toBe(true);
    expect(w.record).toEqual(fresh.record);
    expect(w.globals).toEqual(fresh.globals);
    expect(bad).toEqual([]);
  }, 60000);

  it('looks for effects among the members as the game does', () => {
    for (const c of vectors.effects) {
      const records = c.people.map((p) => { const r = new Uint8Array(RECORD_SIZE); r[0x19b] = p.able; return r; });
      const m = { ...memory(records[1], 1), members: records, effectsOf: (r: Uint8Array) => c.people[records.findIndex((x) => x === r)].effects };
      expect([scriptRead(m, 0x10), scriptRead(m, 0x51), scriptRead(m, 0x0d)]).toEqual([c.held, c.first, c.current]);
    }
  });

  it('clears the flag at 0x1A', () => {
    for (const [addr, value, effects] of vectors.flagged) {
      const m = memory(record(1), 1);
      m.globals.flag1A = 1;
      const before = image(m);
      scriptWrite(m, addr, value);
      expect(sameWrites(before, m, effects)).toBeNull();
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
        const block = blockOf(s.addr);
        [...s.text, 0].forEach((c, i) => {
          if (block === 'words') m.words[s.addr + i] = c;
          if (block === 'script') m.script[s.addr - BLOCKS.script.first + i] = c;
        });
        expect(scriptReadString(m, s.addr)).toEqual(s.result);
      }
    }
  });

  it('control: a shifted map fails in every range', () => {
    for (const [name, { first, last }] of Object.entries(BLOCKS)) {
      const inRange = (a: number) => a >= first && a <= last;
      const write: typeof scriptWrite = (m, a, v) => scriptWrite(m, inRange(a) ? a + 1 : a, v);
      const read: typeof scriptRead = (m, a) => scriptRead(m, inRange(a) ? a - 1 : a);
      // the script block has no special address: its control is the strings and the plain sweep
      if (name === 'script') {
        const m = memory(record(1), 1);
        expect(read(m, first + 5)).not.toBe(byteAt(first + 5));
        write(m, first + 5, 0);
        expect(m.script[5]).toBe(byteAt(first + 5));
        continue;
      }
      expect(runCases(write).length, `${name} write`).toBeGreaterThan(0);
      expect(runCases(scriptWrite, read).length, `${name} read`).toBeGreaterThan(0);
    }
  }, 60000);
});
