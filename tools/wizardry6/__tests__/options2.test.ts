/**
 * SEARCH, OPEN and ORDER of the exploration options menu (game-rules section 31, pass 26): tools/wizardry6/options-menu.ts against the game under
 * Unicorn (oracle/options2.py).
 *  - options2-vectors.json: LAB_0898 whole with SEARCH LAB_06D1 (hidden doors LAB_06C7, hidden triggers LAB_06CE, gate bars LAB_0632), OPEN LAB_071B
 *    (LAB_0717, the locked-door screen LAB_070D) and ORDER LAB_07EF running for real; the tumbler game LAB_06F9 and the force game are logged stubs
 *    answered by the agent. Synthetic fonts, portraits, tables, messages, maze and entity blocks.
 *  - options2-retail.json: the user's fonts, portraits, tables and messages (hashes only; the party, blocks and world made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log, the party records, the party effects, the
 * globals, the clock, the configuration block, the maze and entity blocks, the transient flags, the order arrays, the tumbler thresholds.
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
const MT = load('options2-vectors.json', 'W6_OPTIONS2');
describe.skipIf(!MT)('SEARCH / OPEN / ORDER vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? Object.fromEntries(Object.entries<string>(MT.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions, records, effects, globals, maze and entity blocks, flags, order arrays, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${optDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(60);
  }, 600_000);
  it('coverage: both searches, the door and trigger finds, the locked-door screen with both games, ORDER, a treasure spot', () => {
    const V: any[] = MT.vectors;
    const logged = (t: string) => V.some((v) => v.log.some((x: any) => x[0] === t));
    for (const t of ['delay', 'box', 'lock', 'force', 'sound']) expect(logged(t), t).toBe(true);
    expect(V.some((v) => v.mazeOut !== v.maze), 'a hidden door found').toBe(true);
    expect(V.some((v) => v.transOut !== v.trans), 'a hidden trigger found').toBe(true);
    expect(V.some((v) => v.orderOut.slice(0, 6).join() !== v.orderA.join()), 'a new order').toBe(true);
    expect(V.some((v) => v.picksOut.join() !== v.picks.join()), 'the door screen').toBe(true);
    expect(V.some((v) => v.globals[0] === 0x15), 'a treasure spot taken').toBe(true);
    expect(V.some((v) => v.junk.length > 0), 'the gate bars resolver').toBe(true);
  });
  it('null controls: the generator, the hidden door\'s cell, the facing, the entity block, the party order, the lock field', () => {
    const V: any[] = MT.vectors;
    const rolled = V.filter((v) => v.picksOut.join() !== v.picks.join());
    expect(rolled.length).toBeGreaterThan(0);
    const t1 = structuredClone(rolled[0]); t1.rng = [t1.rng[0] ^ 5, t1.rng[1] ^ 3, t1.rng[2] ^ 9];
    expect(same(t1, env)).toBe(false);
    const door = V.find((v) => v.mazeOut !== v.maze)!;
    const t2 = structuredClone(door); t2.face = (t2.face + 1) & 3;
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(door); const m = Buffer.from(t3.maze, 'hex'); m[504 + ((t3.region * 64 + t3.py * 8 + t3.px) >> 1)]! ^= 0x0f; t3.maze = m.toString('hex');
    expect(same(t3, env)).toBe(false);
    const t4 = structuredClone(door); const e = Buffer.from(t4.ents, 'hex'); for (let k = 0; k < 144; k++) e[864 + k] = 0; t4.ents = e.toString('hex');
    expect(same(t4, env)).toBe(false);
    const ord = V.find((v) => v.log.some((x: any) => x[0] === 'box') && v.party.length > 2)!;
    const t5 = structuredClone(ord); t5.orderA = [...t5.orderA].reverse();
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('options2-retail.json', 'W6_OPTIONS2_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('SEARCH / OPEN / ORDER vs the game (the user\'s files)', () => {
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
