/**
 * The exploration options menu (game-rules section 30, pass 25): tools/wizardry6/options-menu.ts against the game under Unicorn (oracle/options.py).
 *  - options-vectors.json: LAB_0898 whole (the list menu LAB_07D2, the input wait LAB_0798 with its idle step, the member pick LAB_0768, the gate
 *    LAB_081A, the timer tick LAB_07A0, the DISK menu LAB_0890, the configuration LAB_082B / LAB_0820, the encounter pick after an interrupted
 *    rest) with synthetic fonts, portraits, tables, messages, configuration block and encounter table; SEARCH / OPEN / ORDER / REST / the save /
 *    the line editor / the file write are logged stubs.
 *  - options-retail.json: the user's fonts, portraits, tables and messages (hashes only; the party, block and world made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log, the party records, the party effects,
 * the globals (state, sub-state, member, torch, tick, delay word, input mode, ...), the clock, the configuration block, the encounter word.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { same, optDiff, type Env } from './options-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const MT = load('options-vectors.json', 'W6_OPTIONS');
describe.skipIf(!MT)('the options menu vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? Object.fromEntries(Object.entries<string>(MT.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions at each wait, records, effects, globals, clock, block, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${optDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(80);
  }, 600_000);
  it('coverage: every item, the DISK items, the configuration write, both input modes, a party of one, idle steps', () => {
    const V: any[] = MT.vectors;
    const logged = (t: string) => V.some((v) => v.log.some((x: any) => x[0] === t));
    for (const t of ['search', 'open', 'order', 'rest', 'save', 'edit', 'write', 'ptr', 'view', 'sound']) expect(logged(t), t).toBe(true);
    for (const s of [5, 7, 10, 0x11, 0x13, 0x14]) expect(V.some((v) => v.globals[0] === s), `state ${s}`).toBe(true);
    expect(V.some((v) => v.hdrOut !== v.hdr)).toBe(true);
    expect(V.some((v) => v.mouse === 1) && V.some((v) => v.mouse === 0)).toBe(true);
    expect(V.some((v) => v.party.length === 1 && v.waits.length > 0)).toBe(true);
  });
  it('null controls: the generator, the key string, the party size, a configuration byte, the gate byte', () => {
    const V: any[] = MT.vectors;
    const idle = V.filter((v) => v.log.some((x: any) => x[0] === 'view' || (x[0] === 'sound' && x[1] >= 10)) || v.globals[0] === 10);
    let changed = 0;
    for (const v of idle.slice(0, 8)) { const t = structuredClone(v); t.rng = [v.rng[0] ^ 5, v.rng[1] ^ 3, v.rng[2]]; if (!same(t, env)) changed++; }
    expect(changed).toBeGreaterThan(0);
    const keyed = V.find((v) => v.mouse === 0 && v.waits.length > 3)!;
    const t2 = structuredClone(keyed); t2.keys = [...t2.keys].reverse(); t2.msgs[String(0x7d1)] = String.fromCharCode(...t2.keys);
    expect(same(t2, env)).toBe(false);
    const many = V.find((v) => v.party.length > 2 && v.waits.length > 0)!;
    const t3 = structuredClone(many); t3.party = t3.party.slice(0, 1); t3.partyOut = t3.partyOut.slice(0, 1);
    expect(same(t3, env)).toBe(false);
    const conf = V.find((v) => v.log.some((x: any) => x[0] === 'write'))!;
    const t4 = structuredClone(conf); const h = Buffer.from(t4.hdr, 'hex'); h[30310 - 29902] = (h[30310 - 29902]! + 1) % 6; t4.hdr = h.toString('hex');
    expect(same(t4, env)).toBe(false);
    const cast = V.find((v) => v.globals[0] === 0x13)!;
    const t5 = structuredClone(cast); for (const p of t5.party) p.menu['417'] = 3;
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

// the user's fonts, portraits, Bane's tables and messages; party, block and world made up (hashes only in the vectors)
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('options-retail.json', 'W6_OPTIONS_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('the options menu vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, data, msg: () => (id: number) => msgs[String(id)] };
    const bad = RT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${optDiff(RT.vectors[i], env)}`)).toEqual([]);
    expect(RT.vectors.length).toBeGreaterThanOrEqual(20);
  }, 600_000);
});
