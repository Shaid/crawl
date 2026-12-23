/**
 * Between two combat rounds (game-rules section 42): tools/wizardry6/round-end.ts against the game under Unicorn (oracle/roundend.py): LAB_0AB0
 * after a round and LAB_0A9E before the next, whole, on the combat screen.
 *  - roundend-vectors.json: synthetic fonts, portraits, pictures, section-8 records, texts, tables, party and monsters.
 *  - roundend-retail.json: the user's (states as hashes; party and monster bytes made up).
 * Compared: the display after each part, the drawing BitMap and generator at every present, the picture loads, sounds and samples, the party
 * records, the group arrays and monster records, the scene state, the state words.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { SEC8 } from '../remake/engine.ts';
import { roundDiff, roundRun, type RoundEnv } from './roundend-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
/** W6_ROUNDEND / W6_ROUNDEND_RETAIL point at a full set in oracle/generated/ */
const load = (f: string, envName: string) => { const p = process.env[envName] ?? resolve(ORACLE, f); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
const bytes = (x: string, e: BufferEncoding) => new Uint8Array(Buffer.from(x, e));
const bad = (V: any[], env: RoundEnv) => V.map((v, i) => [i, roundDiff(v, env)] as const).filter(([, d]) => d !== null).map(([i, d]) => `${i}: ${d}`);

const MT = load('roundend-vectors.json', 'W6_ROUNDEND');
describe.skipIf(!MT)('between rounds vs the game (synthetic)', () => {
  const V: any[] = MT?.vectors ?? [];
  const env: RoundEnv = {
    files: Object.fromEntries(Object.entries<string>(MT?.files ?? {}).map(([k, x]) => [k, bytes(x, 'base64')])),
    pics: new Map(Object.entries<string>(MT?.pics ?? {}).map(([k, x]) => [Number(k), bytes(x, 'base64')])),
    sec8: new Map(Object.entries<string>(MT?.sec8 ?? {}).map(([k, x]) => [Number(k), bytes(x, 'hex')])),
    tables: (v) => v.tables, msg: (v) => (id) => v.msgs?.[String(id)],
  };
  it('every vector', () => {
    expect(bad(V, env)).toEqual([]);
    expect(V.length).toBeGreaterThanOrEqual(60);
  }, 600_000);
  it('coverage: the four outcomes, deaths, groups dropped, groups that change places', () => {
    expect(new Set(V.map((v) => v.end.words[0]))).toEqual(new Set([0xb, 0xf, 8, 0x17]));
    expect(V.some((v) => v.log.some((x: any) => x[0] === 'sound' && x[1] >= 8 && x[1] < 14))).toBe(true);
    expect(V.some((v) => v.end.words[0] === 0xb && v.end.words[4] < v.groups.length)).toBe(true);
    expect(V.filter((v) => roundRun(v, env).made > 0).length).toBeGreaterThan(5);
  });
  it('null controls: the generator, a member\'s hit points, a record\'s spell chance, the first-round flag, the advance text', () => {
    const going = V.filter((v) => v.start && v.end.words[4] >= 2 && !v.words.some(([d, x]: [number, number]) => d === -10838 && x)).slice(0, 12);
    expect(going.length).toBeGreaterThan(6);
    const changed = (f: (t: any) => void, list = going) => list.filter((v) => { const t = structuredClone(v); f(t); return roundDiff(t, env) !== null; }).length;
    expect(changed((t) => { t.rng = [t.rng[0] ^ 1, t.rng[1], t.rng[2]]; })).toBe(going.length);
    // the maximum too: hit points are capped at it
    expect(changed((t) => { for (const m of t.members[0]) { m[3]++; m[5]++; } })).toBe(going.length);
    expect(changed((t) => { for (const g in t.recs) t.recs[g][168] ^= 0x40; })).toBe(going.length);
    expect(changed((t) => { t.words = t.words.map(([d, x]: [number, number]) => [d, d === -10838 ? 1 : x]); })).toBeGreaterThan(going.length / 2);
    const moved = V.filter((v) => roundRun(v, env).made > 0 && v.start.words[4]).slice(0, 8);
    expect(changed((t) => { t.msgs['3510'] = 'QQ'; t.msgs['3511'] = 'QQ'; }, moved)).toBeGreaterThan(0);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const FILES = ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3'].map((n) => `${n}.ega`);
const RT = load('roundend-retail.json', 'W6_ROUNDEND_RETAIL');
const haveRetail = ['Bane', 'scenario.dbs', 'mon00.pic', ...FILES].every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('between rounds vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const read = (n: string) => new Uint8Array(readFileSync(find(n)!));
    const data = dataHunk(read('Bane')), scenario = read('scenario.dbs'), at = (d: number, n: number) => data.subarray(0x7ffe + d, 0x7ffe + d + n);
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const have = Array.from({ length: 59 }, (_, p) => p).filter((p) => find(`mon${String(p).padStart(2, '0')}.pic`));
    const env: RoundEnv = {
      files: Object.fromEntries(FILES.map((n) => [n, read(n)])), tables: () => tables, msg: () => (id) => msgs[String(id)],
      pics: new Map(have.map((p) => [p, read(`mon${String(p).padStart(2, '0')}.pic`)])),
      sec8: new Map(have.map((p) => [p, scenario.subarray(SEC8.off + p * SEC8.size, SEC8.off + (p + 1) * SEC8.size)])),
      scene: { key: at(-31744, 10), slide: at(-31724, 16), cells: at(-31734, 10) },
    };
    expect(bad(RT.vectors, env)).toEqual([]);
    expect(RT.vectors.length).toBeGreaterThanOrEqual(30);
  }, 600_000);
});
