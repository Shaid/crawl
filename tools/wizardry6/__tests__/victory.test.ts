/**
 * What follows a won fight or a treasure spot (game-rules section 41): tools/wizardry6/victory.ts against the game under Unicorn
 * (oracle/victory.py, LAB_1B3A whole).
 *  - victory-vectors.json: synthetic fonts, portraits, chest pictures, tables, messages, party, treasure and item records.
 *  - victory-retail.json: the user's fonts, portraits, chest pictures, tables and messages (hashes only; party, treasure and items made up).
 * Compared: the picture and click regions at every input wait and pause, the final picture, the generator, the sounds, the party records, the
 * found lists with their names, the state words, the trigger tables, the chest globals.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { SEC8 } from '../remake/engine.ts';
import { CHEST_SLOTS } from '../chest-screen.ts';
import type { Env } from './chest-screen-run.ts';
import { victoryDiff } from './victory-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
/** W6_VICTORY / W6_VICTORY_RETAIL point at a full set in oracle/generated/ */
const load = (f: string, envName: string) => { const p = process.env[envName] ?? resolve(ORACLE, f); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
const dec = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))]));
const bad = (V: any[], env: Env) => V.map((v, i) => [i, victoryDiff(v, env)] as const).filter(([, d]) => d !== null).map(([i, d]) => `${i}: ${d}`);
const u16s = (h: string) => Array.from({ length: h.length / 4 }, (_, k) => parseInt(h.slice(4 * k, 4 * k + 4), 16));

const MT = load('victory-vectors.json', 'W6_VICTORY');
describe.skipIf(!MT)('the victory screen vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? dec(MT.files) : {}, pics: MT ? dec(MT.pics) : {}, sec8: MT ? dec(MT.sec8) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  const V: any[] = MT?.vectors ?? [];
  it('every vector', () => {
    expect(bad(V, env)).toEqual([]);
    expect(V.length).toBeGreaterThanOrEqual(80);
  }, 600_000);
  it('coverage: both states, chest and hand-out, items taken and left, the message box, nobody living, both input modes', () => {
    expect(new Set(V.map((v) => v.state))).toEqual(new Set([0xf, 0x15]));
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    for (const c of ['loot', 'pick', 'menu', 'box', 'delay']) expect(V.filter((v) => v.ctxs.includes(c)).length).toBeGreaterThan(4);
    expect(new Set(V.map((v) => v.state_out[0]))).toEqual(new Set([0x16, 8]));
    const loot = V.filter((v) => v.ctxs.includes('loot'));
    expect(loot.some((v) => v.state_out[4] === 0)).toBe(true);
    expect(loot.some((v) => v.state_out[4] > 0)).toBe(true);
  });
  it('null controls: the generator, the treasure record, the pool, an item\'s name, a must-take flag, an input', () => {
    const loot = V.filter((v) => v.ctxs.includes('loot') && !v.ctxs.includes('menu') && u16s(v.lists[0])[0]).slice(0, 10);
    const changed = (list: any[], f: (t: any) => void) => list.filter((v) => { const t = structuredClone(v); f(t); return victoryDiff(t, env) !== null; }).length;
    const all = loot.length;
    expect(all).toBeGreaterThan(5);
    const flip = (h: string, k: number, x: number) => { const b = Buffer.from(h, 'hex'); b[k] = b[k]! ^ x; return b.toString('hex'); };
    expect(changed(loot, (t) => { t.rng = [t.rng[0] ^ 1, t.rng[1], t.rng[2]]; })).toBeGreaterThan(all / 2);
    expect(changed(loot, (t) => { for (let k = 0; k < 6; k++) t.chest = flip(t.chest, 6 * k + 5, 0x7f); })).toBeGreaterThan(all / 2);
    const paid = V.filter((v) => v.state === 0xf && v.pool > 1000 && v.state_out[0] === 0x16).slice(0, 8);
    expect(changed(paid, (t) => { t.pool += 6000; })).toBe(paid.length);
    expect(changed(loot, (t) => { for (const k in t.items) t.items[k] = flip(t.items[k], 0, 1); })).toBeGreaterThan(all / 2);
    expect(changed(loot, (t) => { for (const k in t.items) t.items[k] = flip(t.items[k], 59, 2); })).toBeGreaterThan(all / 2);
    expect(changed(loot, (t) => { t.events = t.events.slice(1); })).toBeGreaterThan(all / 2);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const picName = (p: number) => `MON${String(p).padStart(2, '0')}.PIC`;
const FILES = ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3'].map((n) => `${n}.ega`);
const RT = load('victory-retail.json', 'W6_VICTORY_RETAIL');
const haveRetail = ['Bane', 'scenario.dbs', ...FILES, ...CHEST_SLOTS.map(([, p]) => picName(p))].every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('the victory screen vs the game (the user\'s files)', () => {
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
    expect(RT.vectors.length).toBeGreaterThanOrEqual(30);
  }, 600_000);
});
