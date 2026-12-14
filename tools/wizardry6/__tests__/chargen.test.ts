/**
 * Character creation (game-rules section 13): whole runs of Bane's LAB_123C under the Unicorn harness (oracle/chargen.py),
 * replayed through tools/wizardry6/chargen.ts. Committed vectors use synthetic tables and item records (no retail bytes);
 * W6_CHARGEN_VECTORS points at a larger generated set. With the user's data present, the tables read from their Bane
 * (readChargenTables) are checked against the harness's retail runs in oracle/generated/chargen-retail.json when that exists.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Creation, emptyPcFile, partyAdd, partyRemove, pcFreeSlot, pcNameTaken, pcRecord, pcSave, readChargenTables, readPcHeader, type ChargenTables } from '../chargen.ts';
import { W6Rng } from '../rules.ts';
import { codeHunk, dataHunk } from '../remake/image.ts';
import { loadVectors, mismatches } from './vec-util.ts';

const V = loadVectors('W6_CHARGEN_VECTORS', 'chargen-vectors.json');
const PV = loadVectors('W6_PARTY_VECTORS', 'party-vectors.json');
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));

interface Run { c: Creation; err: string; saved: string | null; header: string | null }

/** replay one vector's inputs; `mut` may alter tables / seed / inputs for the null controls */
function run(v: any, mut: { tables?: ChargenTables; seed?: [number, number, number]; karma?: number; items?: (id: number) => Uint8Array } = {}): Run {
  const items = new Map<number, Uint8Array>(Object.entries<string>(v.items ?? {}).map(([k, h]) => [+k, unhex(h)]));
  const c = new Creation(mut.tables ?? v.tables, mut.items ?? (id => items.get(id) ?? new Uint8Array(74)), new W6Rng(mut.seed ?? v.seed), v.name, v.fixed === 1);
  let err = '', saved: string | null = null, header: string | null = null;
  try {
    for (const e of v.events) {
      if (c.stage === 'karma') { const n = mut.karma ?? v.karma; for (let i = 1; i < n; i++) c.karma(false); c.karma(true); }
      if (e[0] === 'menu') {
        if (JSON.stringify(c.offered()) !== JSON.stringify(e[2])) { err = `offered at ${c.stage}`; break; }
        c.choose(e[3]);
        if (c.stage === 'done' && c.saved) {
          // the game writes the record to its slot, flags the slot (1 = in the roster) and writes the 24-byte header back
          const pc = emptyPcFile(); pcSave(pc, v.slot, c.rec);
          const h = unhex(v.hdr0); h[8 + v.slot] = pc[8 + v.slot];
          saved = hex(pcRecord(pc, v.slot)); header = hex(h);
        }
      } else if (e[0] === 'cmd') c.command(e[2]);
      else if (e[0] === 'spell') {
        if (JSON.stringify(c.candidates) !== JSON.stringify(e[1])) { err = 'spell candidates'; break; }
        c.pickSpell(e[2]);
      }
    }
  } catch (x) { err = String(x); }
  return { c, err, saved, header };
}

function agrees(v: any, r: Run): boolean {
  if (r.err) return false;
  if (hex(r.c.rec) !== v.out.rec) return false;
  if (JSON.stringify(r.c.rng.s) !== JSON.stringify(v.out.rng)) return false;
  if ((r.c.pool & 0xffff) !== v.out.pool) return false;
  if (JSON.stringify(r.c.elig) !== JSON.stringify(v.out.elig)) return false;
  const pcrec = v.events.find((e: any[]) => e[0] === 'pcrec');
  const fw = v.events.find((e: any[]) => e[0] === 'fwrite');
  if (!!pcrec !== (r.saved !== null)) return false;
  if (pcrec) {
    if ((pcrec[1] === 'rec' ? v.out.rec : pcrec[1]) !== r.saved || pcrec[2] !== v.slot || pcrec[3] !== 1) return false;
    if (!fw || fw[1] !== r.header) return false;
  }
  return true;
}

describe.skipIf(V.length === 0)('LAB_123C character creation (whole runs, synthetic tables)', () => {
  it('every vector: menus offered, spell candidates, the record, pool, eligibility, RNG and the PCFILE write agree', () => {
    const bad = V.filter(v => !agrees(v, run(v)));
    expect(bad.map(v => V.indexOf(v))).toEqual([]);
  });
  it('covers every class, race and gender, the spell picks, the skill screen, the fixed pool and a discard', () => {
    const recs = V.map(v => unhex(v.out.rec));
    expect(new Set(recs.map(r => r[415])).size).toBe(14);
    expect(new Set(recs.map(r => r[413])).size).toBe(11);
    expect(new Set(recs.map(r => r[414])).size).toBe(2);
    expect(V.some(v => v.events.some((e: any[]) => e[0] === 'spell'))).toBe(true);
    expect(V.some(v => v.events.some((e: any[]) => e[0] === 'cmd' && e[1] === 'skill'))).toBe(true);
    expect(V.some(v => v.fixed === 1)).toBe(true);
    expect(V.some(v => !v.events.some((e: any[]) => e[0] === 'pcrec'))).toBe(true);
  });
  // null controls: the comparison above must be able to fail
  it('null control: another RNG seed breaks most vectors', () => {
    const bad = V.filter(v => !agrees(v, run(v, { seed: [v.seed[0] % 30000 + 1, v.seed[2], v.seed[1]] }))).length;
    expect(bad).toBeGreaterThan(V.length * 0.9);
  });
  it('null control: a changed race letter or resistance letter is seen', () => {
    const bump = (s: string, k: number) => s.slice(0, k) + String.fromCharCode(s.charCodeAt(k) + 3) + s.slice(k + 1);
    const race = V.filter(v => { const t = structuredClone(v.tables); const r = unhex(v.out.rec)[413]; t.race[r] = bump(t.race[r], 6); return !agrees(v, run(v, { tables: t })); }).length;
    const res = V.filter(v => { const t = structuredClone(v.tables); const c = unhex(v.out.rec)[415]; t.resist[c] = bump(t.resist[c], 2); return !agrees(v, run(v, { tables: t })); }).length;
    expect(race).toBeGreaterThan(V.length * 0.8);
    expect(res).toBeGreaterThan(V.length * 0.5);
  });
  it('null control: one karma roll more is seen', () => {
    expect(V.filter(v => !agrees(v, run(v, { karma: v.karma + 1 }))).length).toBeGreaterThan(V.length * 0.9);
  });
});

describe.skipIf(PV.length === 0)('LAB_0410 / LAB_0413 party formation from the roster', () => {
  const body = (v: any, m: any) => v.kind === 'add' ? partyAdd(m, v.a4, v.pick, unhex(v.rec)) : partyRemove(m, v.a4, v.n);
  it('every vector: the bytes written agree (record copy, roster flags, slots, positions, count)', () => {
    expect(PV.some(v => v.kind === 'add') && PV.some(v => v.kind === 'remove')).toBe(true);
    expect(mismatches(PV, body)).toBe(0);
  });
  it('null control: the position rule "position = member index" is caught', () => {
    const wrong = (v: any, m: any) => { const r = body(v, m); if (v.kind === 'add' && r) { const n = ((m.u16(v.a4 - 15306) - 1) << 16) >> 16; m.w16(v.a4 - 15318 + 2 * n, n); } return r; };
    expect(mismatches(PV.filter(v => v.kind === 'add'), wrong)).toBeGreaterThan(0);
  });
});

describe('PCFILE roster helpers', () => {
  it('save, free slot, duplicate name, header layout', () => {
    const pc = emptyPcFile();
    expect(readPcHeader(pc)).toMatchObject({ recSize: 432, slots: 16, dataOff: 24 });
    expect(pcFreeSlot(pc)).toBe(0);
    const rec = new Uint8Array(432); rec.set([65, 66, 67]);
    pcSave(pc, 0, rec);
    expect(pcFreeSlot(pc)).toBe(1);
    expect(pcNameTaken(pc, 'ABC')).toBe(true);
    expect(pcNameTaken(pc, 'AB')).toBe(false);
  });
});

// --- the user's own Bane (skipped without data/) -----------------------------------------------------------------------
const BANE = resolve('data/wizardry6/amiga/Bane');
const SCEN = resolve('data/wizardry6/amiga/scenario.dbs');
const RETAIL = process.env.W6_CHARGEN_RETAIL ?? resolve('tools/wizardry6/oracle/generated/chargen-retail.json');
describe.skipIf(!existsSync(BANE))('creation tables read from the user\'s Bane', () => {
  const exe = new Uint8Array(readFileSync(BANE));
  const t = readChargenTables(codeHunk(exe), dataHunk(exe));
  it('have the shapes the routines use', () => {
    expect(t.race.length).toBe(11); expect(t.elig.length).toBe(14); expect(t.raise.length).toBe(14); expect(t.resist.length).toBe(14);
    for (const s of [...t.race, ...t.elig, ...t.raise]) expect(s).toMatch(/^[A-Z]{8}$/);
    for (const s of t.resist) expect(s.length).toBe(14);
    for (const p of t.skills) expect(p.map(s => s.length)).toEqual([10, 7, 5, 8]);
    for (const p of t.skills) for (const s of p) expect(s).toMatch(/^[01]+$/);
    expect(t.items.every(r => r.length === 5)).toBe(true);
    expect(t.spells.length).toBe(82 * 6);
  });
  it.skipIf(!existsSync(RETAIL) || !existsSync(SCEN))('replays the harness\'s retail runs with those tables and the scenario\'s item records', () => {
    const R = JSON.parse(readFileSync(RETAIL, 'utf8'));
    const sc = new Uint8Array(readFileSync(SCEN));
    const item = (id: number) => sc.subarray(0x380 + id * 74, 0x380 + (id + 1) * 74);
    const bad = R.filter((v: any) => !agrees(v, run(v, { tables: t, items: item })));
    expect(bad.length).toBe(0);
  });
});
