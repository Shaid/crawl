/**
 * SPELL and USE outside combat (game-rules section 29, pass 24): tools/wizardry6/camp-magic.ts against the game under Unicorn (oracle/camp.py).
 *  - camp-vectors.json: LAB_1DA6 with the state 0x13 / 0x14 (LAB_1F67 / LAB_1F42 and everything below them for real), synthetic fonts,
 *    portraits, tables, messages, items, inventories and an entity block with doors (kind 7) and key spots (kind 0x13) on the party's cell.
 *  - camp-retail.json: the user's fonts, portraits, tables and messages (hashes only; items, inventories and the world made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log (sounds, view redraws, pauses, item
 * reads, WIZARD EYE, the sample load), the party records, the party effects, the globals (target, result line, flags, cursor, sample, torch
 * frame, tick, blink, state, list count), the level's flag bytes, the door words and a hash of the entity block.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { same, campDiff, type Env } from './camp-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const MT = load('camp-vectors.json', 'W6_CAMP');
const CASES = [10, 15, 26, 30, 38, 39, 41, 46, 51, 53, 57, 60, 62, 64, 68, 70, 77, 80, 81];
describe.skipIf(!MT)('SPELL / USE outside combat vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? Object.fromEntries(Object.entries<string>(MT.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions at each wait, records, effects, globals, flags, doors, block, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${campDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(80);
  }, 600_000);
  it('coverage: every effect case, knock-knock, key items, level keys, kind 5, the result lines, both input modes, idle steps', () => {
    const V: any[] = MT.vectors;
    const cast = new Set(V.flatMap((v) => v.cases));
    for (const c of CASES) expect(cast.has(c), `spell ${c}`).toBe(true);
    const line = (id: number) => V.filter((v) => v.globals[1] === id).length;
    for (const id of [0x841, 0x842, 0x7fe, 0x807]) expect(line(id), `line ${id.toString(16)}`).toBeGreaterThan(0);
    expect(V.some((v) => v.log.some((x: any) => x[0] === 'sndload'))).toBe(true);
    expect(V.some((v) => v.log.some((x: any) => x[0] === 'eye'))).toBe(true);
    expect(V.some((v) => v.log.some((x: any) => x[0] === 'view'))).toBe(true);
    expect(V.some((v) => v.transOut !== v.trans)).toBe(true);
    expect(V.some((v) => v.mouse === 1) && V.some((v) => v.mouse === 0)).toBe(true);
    expect(V.some((v) => v.kind === 'use') && V.some((v) => v.kind === 'cast')).toBe(true);
  });
  it('null controls: the generator, a spell cost, a key, an item\'s spell word, the door field', () => {
    const V: any[] = MT.vectors;
    const big = V.filter((v) => v.waits.length > 6);
    let changed = 0;
    for (const v of big.slice(0, 10)) { const t = structuredClone(v); t.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]]; if (!same(t, env)) changed++; }
    expect(changed).toBeGreaterThan(5);
    const cost = V.find((v) => v.kind === 'cast' && v.cases.length > 0)!;
    const t2 = structuredClone(cost);
    const sp = Buffer.from(t2.ptables.spells, 'hex'); sp[6 * t2.cases[0] + 2] ^= 1; t2.ptables.spells = sp.toString('hex');
    expect(same(t2, env)).toBe(false);
    const keyed = V.find((v) => v.mouse === 0 && v.waits.length > 3)!;
    const t3 = structuredClone(keyed); t3.msgs[String(0x7d1)] = t3.msgs[String(0x7d1)].split('').reverse().join('');
    expect(same(t3, env)).toBe(false);
    const used = V.find((v) => v.kind === 'use' && v.cases.length > 0)!;
    const t4 = structuredClone(used);
    for (const k of Object.keys(t4.items)) { const b = Buffer.from(t4.items[k], 'hex'); b[29] ^= 1; t4.items[k] = b.toString('hex'); }
    expect(same(t4, env)).toBe(false);
    const knocked = V.find((v) => v.globals[1] === 0x841 && v.log.some((x: any) => x[0] === 'sound' && x[1] === 4))!;
    const t5 = structuredClone(knocked); t5.pose[3] = (t5.pose[3] + 1) % 4;
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

// the user's fonts, portraits, Bane's tables and messages; items, inventories and the world made up (hashes only in the vectors)
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('camp-retail.json', 'W6_CAMP_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('SPELL / USE outside combat vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, data, msg: () => (id: number) => msgs[String(id)] };
    const bad = RT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${campDiff(RT.vectors[i], env)}`)).toEqual([]);
    expect(RT.vectors.length).toBeGreaterThanOrEqual(20);
  }, 600_000);
});
