/**
 * The character sheet (REVIEW; game-rules section 32, pass 27): tools/wizardry6/sheet.ts against the game under Unicorn (oracle/sheet.py).
 *  - sheet-vectors.json: LAB_1294 whole with LAB_14FE and its commands running for real; spell, use, skills and edit are logged stubs. Synthetic
 *    fonts, portraits, tables, messages, class tables, item records, parties.
 *  - sheet-retail.json: the user's fonts, portraits, tables, messages and class tables (hashes only; items and parties made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log, the party records, the globals.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { codeHunk, dataHunk } from '../remake/image.ts';
import { readEquipTables } from '../equip.ts';
import { same, sheetDiff, type Env } from './sheet-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const MT = load('sheet-vectors.json', 'W6_SHEET');
describe.skipIf(!MT)('the character sheet vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? Object.fromEntries(Object.entries<string>(MT.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions, records, globals, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(50);
  }, 600_000);
  it('coverage: keyboard and mouse, the restricted states, the unported commands, sounds, a merge', () => {
    const V: any[] = MT.vectors;
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    for (const s of [4, 5, 13]) expect(V.some((v) => v.state2 === s), `state ${s}`).toBe(true);
    const logged = (t: string) => V.some((v) => v.log.some((x: any) => x[0] === t));
    for (const t of ['LAB_13F0', 'LAB_142C', 'LAB_143E', 'LAB_14F6', 'sound', 'delay']) expect(logged(t), t).toBe(true);
    for (const p of ['line', 'press']) expect(V.some((v) => v.events.some((e: any) => (p === 'line' ? e.k === 8 : e.c !== undefined))), p).toBe(true);
  });
  it('null controls: the member, the item records, the stack kinds, the input, a message', () => {
    const V: any[] = MT.vectors;
    const multi = V.find((v) => v.party.length > 2 && v.waits.length > 6)!;
    const t1 = structuredClone(multi); t1.member = (t1.member + 1) % t1.party.length;
    expect(same(t1, env)).toBe(false);
    const listed = V.find((v) => v.party[v.member].menu['428'] > 1)!;
    const t2 = structuredClone(listed); for (const k of Object.keys(t2.items)) t2.items[k] = `58${t2.items[k].slice(2)}`;
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(listed); t3.stack = t3.stack.map((x: number) => 1 - x);
    expect(same(t3, env)).toBe(false);
    const t4 = structuredClone(multi); t4.events = t4.events.slice(0, -1);
    expect(same(t4, env)).toBe(false);
    const t5 = structuredClone(multi); t5.msgs['201'] = `${t5.msgs['201']}Q`;
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('sheet-retail.json', 'W6_SHEET_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('the character sheet vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const bane = new Uint8Array(readFileSync(find('Bane')!));
    const data = dataHunk(bane), code = codeHunk(bane);
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const ac = code.subarray(0x393f2, 0x393f6);
    const equip = readEquipTables(code);
    const env: Env = { files: rf, tables: () => tables, data, msg: () => (id: number) => msgs[String(id)], equip: () => equip, ac: ac.slice(0, ac.indexOf(0) < 0 ? 4 : ac.indexOf(0)) };
    const bad = RT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(RT.vectors[i], env)}`)).toEqual([]);
    expect(RT.vectors.length).toBeGreaterThanOrEqual(20);
  }, 600_000);
});
