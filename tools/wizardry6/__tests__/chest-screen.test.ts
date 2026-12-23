/**
 * The chest screen (game-rules section 40): tools/wizardry6/chest-screen.ts against the game under Unicorn (oracle/chest.py).
 *  - chest-screen-vectors.json: LAB_1D5C with everything below it for real (menu, member pick, inspect, disarm, open, the trap with its
 *    pictures, the spell and its picker), synthetic fonts, portraits, chest pictures, tables, messages, party and chest records.
 *  - chest-screen-retail.json: the user's fonts, portraits, chest pictures, tables and messages (hashes only; party and chest made up).
 * Compared: the picture and click regions at every input wait and pause (with the pause's passes), the final picture, the result, the
 * generator, the sounds, the party records, the party effects, the chest globals and buffers.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { SEC8 } from '../remake/engine.ts';
import { CHEST_SLOTS } from '../chest-screen.ts';
import { same, chestDiff, type Env } from './chest-screen-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const dec = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))]));
const bad = (V: any[], env: Env) => V.map((v, i) => (same(v, env) ? -1 : i)).filter((i) => i >= 0).map((i) => `${i}: ${chestDiff(V[i], env)}`);

const MT = load('chest-screen-vectors.json', 'W6_CHEST');
describe.skipIf(!MT)('the chest screen vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? dec(MT.files) : {}, pics: MT ? dec(MT.pics) : {}, sec8: MT ? dec(MT.sec8) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions at each wait and pause, result, records, effects, globals, generator, sounds', () => {
    expect(bad(MT.vectors, env)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(80);
  }, 600_000);
  it('coverage: opened and left, both kinds of trap choice, both input modes, many traps and spells', () => {
    const V: any[] = MT.vectors;
    expect(new Set(V.map((v) => v.ret))).toEqual(new Set([0, -1]));
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    expect(new Set(V.map((v) => Buffer.from(v.chest, 'hex')[39])).size).toBeGreaterThanOrEqual(3);
    expect(new Set(V.filter((v) => 'sprung' in v).map((v) => v.sprung)).size).toBeGreaterThanOrEqual(14);
    expect(new Set(V.flatMap((v) => v.cast)).size).toBeGreaterThanOrEqual(8);
    expect(V.some((v) => v.waits.some((w: any) => w.n))).toBe(true);
  });
  it('null controls: the generator, the chest\'s traps, an input, the chest pictures', () => {
    const V: any[] = MT.vectors;
    const big = V.filter((v) => v.waits.length > 8 && 'sprung' in v).slice(0, 10);
    const changed = (f: (t: any) => void) => big.filter((v) => { const t = structuredClone(v); f(t); return !same(t, env); }).length;
    expect(changed((t) => { t.rng = [t.rng[0] ^ 1, t.rng[1], t.rng[2]]; })).toBeGreaterThan(5);
    expect(changed((t) => { const c = Buffer.from(t.chest, 'hex'); c[36] ^= 0xff; c[37] ^= 0xff; t.chest = c.toString('hex'); })).toBeGreaterThan(5);
    expect(changed((t) => { t.events = t.events.slice(1); })).toBeGreaterThan(5);
    const noPics: Env = { ...env, pics: Object.fromEntries(Object.entries(env.pics).map(([k, p]) => [k, new Uint8Array((p as Uint8Array).length)])) };
    expect(big.filter((v) => !same(v, noPics)).length).toBeGreaterThan(5);
  }, 300_000);
});

// the user's fonts, portraits, chest pictures, Bane's tables and messages; party and chest made up (hashes only in the vectors)
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const picName = (p: number) => `MON${String(p).padStart(2, '0')}.PIC`;
const FILES = ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3'].map((n) => `${n}.ega`);
const RT = load('chest-screen-retail.json', 'W6_CHEST_RETAIL');
const haveRetail = ['Bane', 'scenario.dbs', ...FILES, ...CHEST_SLOTS.map(([, p]) => picName(p))].every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('the chest screen vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const read = (n: string) => new Uint8Array(readFileSync(find(n)!));
    const data = dataHunk(read('Bane')), scenario = read('scenario.dbs');
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = {
      files: Object.fromEntries(FILES.map((n) => [n, read(n)])), tables: () => tables, data, msg: () => (id: number) => msgs[String(id)],
      pics: Object.fromEntries(CHEST_SLOTS.map(([, p]) => [p, read(picName(p))])),
      sec8: Object.fromEntries(CHEST_SLOTS.map(([, p]) => [p, scenario.subarray(SEC8.off + p * SEC8.size, SEC8.off + (p + 1) * SEC8.size)])),
    };
    expect(bad(RT.vectors, env)).toEqual([]);
    expect(RT.vectors.length).toBeGreaterThanOrEqual(20);
  }, 600_000);
});
