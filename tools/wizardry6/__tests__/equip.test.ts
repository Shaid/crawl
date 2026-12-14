/**
 * Equipment (game-rules section 14): whole runs of Bane's EQUIP command LAB_15F5 under the Unicorn harness (oracle/equip.py),
 * replayed through tools/wizardry6/equip.ts on the footprint byte map (a read outside it throws). Committed vectors use
 * synthetic class tables and item records (no retail bytes); W6_EQUIP_VECTORS points at a larger generated set. With the
 * user's data present, readEquipTables is checked against the harness's retail runs in oracle/generated/equip-retail.json
 * when that exists.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { equipFlow, readEquipTables, type EquipIO, type EquipTables } from '../equip.ts';
import { codeHunk } from '../remake/image.ts';
import { loadVectors, replay } from './vec-util.ts';

const V = loadVectors('W6_EQUIP_VECTORS', 'equip-vectors.json');
const unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));

interface Mut { tables?: EquipTables; item?: (id: number) => Uint8Array; answers?: (a: number) => number }

/** the reader, question and item-record calls are fed back in the order the game made them, and must line up */
function io(v: any, mut: Mut): EquipIO {
  const reads = v.log.filter((e: any[]) => e[0] === 'read');
  const asks = v.log.filter((e: any[]) => e[0] === 'ask');
  const ids = v.log.filter((e: any[]) => e[0] === 'item').map((e: any[]) => e[1]);
  let ri = 0, ai = 0, ii = 0;
  const items = new Map<number, Uint8Array>(Object.entries<string>(v.items ?? {}).map(([k, h]) => [+k, unhex(h)]));
  return {
    item(id) {
      if (ids[ii++] !== id) throw new Error(`item read ${id} out of order`);
      const r = mut.item ? mut.item(id) : items.get(id);
      if (!r) throw new Error('item not recorded');
      return r;
    },
    read(k, count, cursor, list) {
      const e = reads[ri++];
      if (!e || e[1] !== k || e[2] !== count || e[3] !== cursor || JSON.stringify(e[4]) !== JSON.stringify(list)) throw new Error('reader call differs');
      return { cmd: e[5], mouse: e[6] };
    },
    ask(k) {
      const e = asks[ai++];
      if (!e || e[1] !== k) throw new Error('question differs');
      return mut.answers ? mut.answers(e[2]) : e[2];
    },
  };
}

function agrees(v: any, mut: Mut = {}, seed?: number[]): boolean {
  try {
    const r = replay({ ...v, seed: seed ?? v.seed }, (mem, rng) => equipFlow({ m: mem, rng, a4: v.a4 }, v.who, mut.tables ?? v.tables, io(v, mut)));
    return r.ok;
  } catch { return false; }
}

describe.skipIf(V.length === 0)('LAB_15F5 the EQUIP command (whole runs, synthetic tables)', () => {
  it('every vector: lists offered, item reads, questions, bytes written and the RNG agree', () => {
    const bad = V.filter(v => !agrees(v));
    expect(bad.map(v => V.indexOf(v))).toEqual([]);
  }, 60_000);
  it('covers mouse and key picks, empty categories, every category, power questions answered yes', () => {
    const reads = V.flatMap(v => v.log.filter((e: any[]) => e[0] === 'read'));
    expect(reads.some((e: any) => e[6])).toBe(true);
    expect(reads.some((e: any) => !e[6] && e[5] === 4)).toBe(true);
    expect(new Set(reads.map((e: any) => e[1])).size).toBe(8);
    expect(V.some(v => v.log.some((e: any[]) => e[0] === 'ask' && e[2] === 1))).toBe(true);
  });
  // null controls: the comparison above must be able to fail
  it('null control: another generator seed disagrees (power 13 rolls)', () => {
    const rolls = V.filter(v => v.log.some((e: any[]) => e[0] === 'ask' && e[2] === 1));
    const bad = rolls.filter(v => !agrees(v, {}, [v.seed[0] % 30000 + 1, v.seed[1], v.seed[2]]));
    expect(bad.length).toBeGreaterThan(0);
  });
  it('null control: shifted resistance letters disagree', () => {
    const bad = V.filter(v => !agrees(v, { tables: { ...v.tables, letters: v.tables.letters.map((s: string) => String.fromCharCode(...[...s].map(c => c.charCodeAt(0) + 1))) } }));
    expect(bad.length).toBeGreaterThan(V.length / 2);
  });
  it('null control: other attack-count arguments disagree', () => {
    const bad = V.filter(v => !agrees(v, { tables: { ...v.tables, swing: v.tables.swing.map((s: number[]) => [s[0] + 1, ...s.slice(1)]) } }));
    expect(bad.length).toBeGreaterThan(0);
  });
  it('null control: an item record with another armour byte disagrees', () => {
    const changed = (v: any) => (id: number) => { const r = unhex(v.items[String(id)]); r[70] ^= 1; r[71] ^= 1; return r; };
    const bad = V.filter(v => !agrees(v, { item: changed(v) }));
    expect(bad.length).toBeGreaterThan(0);
  });
});

const RETAIL = process.env.W6_EQUIP_RETAIL ?? resolve('tools/wizardry6/oracle/generated/equip-retail.json');
const BANE = resolve('data/wizardry6/amiga/Bane');
describe.skipIf(!existsSync(RETAIL) || !existsSync(BANE))('LAB_15F5 on the user\'s own tables (retail runs, generated/ only)', () => {
  it('the tables read from the user\'s Bane reproduce the game\'s runs', () => {
    const R = JSON.parse(readFileSync(RETAIL, 'utf8'));
    const t = readEquipTables(codeHunk(new Uint8Array(readFileSync(BANE))));
    const bad = R.filter((v: any) => !agrees({ ...v, items: v.items }, { tables: t }));
    expect(bad.length).toBe(0);
  }, 120_000);
});
