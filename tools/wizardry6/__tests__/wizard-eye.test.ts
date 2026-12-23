/**
 * WIZARD EYE's map (game-rules section 43): tools/wizardry6/wizard-eye.ts against the game under Unicorn (oracle/eye.py).
 *  - eye-vectors.json: LAB_1E58 whole on synthetic fonts, portraits, picture and maze blocks.
 *  - eye-retail.json: the user's fonts, portraits, MON00.PIC and level maze blocks (hashes only).
 * Compared at every pass: the display and the four symbol grids; at the end the display, the symbol words, the globals and the picture slots.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mem } from '../combat.ts';
import { W6PicBank } from '../combat-screen.ts';
import { renderPlayScreen } from '../screen.ts';
import { eyeMap, ED } from '../wizard-eye.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { SEC8 } from '../remake/engine.ts';
import type { MenuInput } from '../combat-menu.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe, BLOCK = 0x300000;
const ORACLE = resolve(__dirname, '../oracle');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const load = (f: string, envName: string) => { const p = process.env[envName] ?? resolve(ORACLE, f); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
const b64 = (x: string) => new Uint8Array(Buffer.from(x, 'base64'));
interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined; pic: Uint8Array; sec8: Uint8Array; maze: (v: any) => Uint8Array }

/** screen3.py `background`: what the stubbed view redraw leaves in the drawing BitMap */
function background(seed: number, draw: Uint8Array): void {
  for (let p = 0; p < 4; p++) for (let i = 0; i < 8000; i++) draw[p * 8000 + i] = (i * 7 + p * 13 + seed * 31 + Math.floor(i / 40) * 3) & 0xff;
}
function run(v: any, env: Env) {
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, env.files, env.tables(v), env.msg(v)));
  s.flush();
  const m = new Mem({}, true);
  env.maze(v).forEach((b, k) => m.w8(BLOCK + k, b));
  m.w16(A4 - 18462, BLOCK >>> 16); m.w16(A4 - 18460, BLOCK & 0xffff);
  const [x0, y0, lx, ly, reg] = v.at, mz = env.maze(v);
  const [X, Y] = v.retail ? [mz[480 + reg]! + lx, mz[492 + reg]! + ly] : [x0, y0];
  for (const [d, w] of [[-18340, v.level], [-18598, v.mouse], [-11736, v.torch], [-11722, v.tick], [-18338, X], [-18336, Y], [-18334, lx], [-18332, ly],
    [-18330, reg], [-18342, v.last], [-15306, v.party.length]] as const) m.w16(A4 + d, w);
  for (let k = 0; k < 10; k++) m.w8(A4 - 15096 + k, k >= 4 && k < 7 ? 0xff : 0);
  const g = eyeMap({ s, ws, m, a4: A4, fx: [], bank: new W6PicBank(), section8: () => env.sec8, picFile: () => env.pic, view: () => background(v.bg, s.draw) }, v.power);
  const words = (d: number, n: number) => Array.from({ length: n }, (_, k) => m.u16(A4 + d + 2 * k));
  const passes: any[] = [];
  let r = g.next();
  for (const x of v.script) {
    if (r.done) break;
    const grids = [ED.floor, ED.north, ED.west, ED.corner].map((d) => words(d, 25).map((w) => (w << 16) >> 16));
    // the harness hashed Python's JSON text for the user's maze
    passes.push({ pic: sha(s.indices()), grids: v.retail ? sha(`[${grids.map((q) => `[${q.join(', ')}]`).join(', ')}]`) : grids });
    r = g.next((x === null ? { tick: true } : 'k' in x ? { key: x.k } : { click: x.c }) as MenuInput);
  }
  const out = { passes, done: r.done === true, symbols: words(ED.sym, 18).join(' '), globals: [-2838, -2836, -11722, -11736, -18342, -18594].map((d) => m.u16(A4 + d)), slots: Array.from({ length: 20 }, (_, k) => m.u8(A4 - 15096 + k)) };
  s.flush();
  return { ...out, final: sha(s.indices()) };
}
function diff(v: any, env: Env): string | null {
  const r: any = run(v, env);
  if (!r.done) return 'not ended';
  for (const k of ['passes', 'symbols', 'globals', 'slots', 'final']) if (JSON.stringify(r[k]) !== JSON.stringify(v[k])) {
    if (k !== 'passes') return `${k} ${JSON.stringify(r[k])} want ${JSON.stringify(v[k])}`;
    const i = v.passes.findIndex((p: any, j: number) => JSON.stringify(p) !== JSON.stringify(r.passes[j]));
    return `pass ${i}: ${JSON.stringify(r.passes[i]?.grids) === JSON.stringify(v.passes[i].grids) ? 'picture' : 'grids'}`;
  }
  return null;
}
const bad = (V: any[], env: Env) => V.map((v, i) => [i, v.power, v.level, diff(v, env)]).filter((x) => x[3] !== null).map((x) => x.join(' '));

const ST = load('eye-vectors.json', 'W6_EYE');
describe.skipIf(!ST)('WIZARD EYE vs the game (synthetic)', () => {
  const env: Env = {
    files: ST ? Object.fromEntries(Object.entries<string>(ST.files).map(([k, x]) => [k, b64(x)])) : {}, tables: (v) => v.tables, msg: (v) => (id) => v.msgs?.[String(id)],
    pic: ST ? b64(ST.pic) : new Uint8Array(), sec8: ST ? b64(ST.sec8) : new Uint8Array(), maze: (v) => b64(v.maze),
  };
  it('every vector', () => {
    expect(bad(ST.vectors, env)).toEqual([]);
    expect(ST.vectors.length).toBeGreaterThanOrEqual(30);
    expect(new Set(ST.vectors.map((v: any) => v.power)).size).toBe(6);
  }, 300_000);
  it('null controls: the power, the maze, the level, the picture', () => {
    const V: any[] = ST.vectors;
    const changed = (f: (t: any) => void) => V.filter((v) => { const t = structuredClone(v); f(t); return diff(t, env) !== null; }).length;
    expect(changed((t) => { t.power = (t.power % 6) + 1; })).toBe(V.length);
    expect(changed((t) => { const b = b64(t.maze); for (let k = 96; k < 480; k++) b[k]! ^= 0x55; t.maze = Buffer.from(b).toString('base64'); })).toBeGreaterThan(V.length / 2);
    expect(changed((t) => { t.at[0]++; })).toBeGreaterThan(V.length / 2);
    expect(V.filter((v) => diff(v, { ...env, pic: env.pic.map((b, k) => (k >= 650 ? b ^ 0xff : b)) }) !== null).length).toBe(V.length);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const FILES = ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3'].map((n) => `${n}.ega`);
const RT = load('eye-retail.json', 'W6_EYE_RETAIL');
describe.skipIf(!(RT && ['Bane', 'scenario.dbs', 'mon00.pic', ...FILES].every((n) => find(n)) && existsSync(msgPath)))('WIZARD EYE vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const read = (n: string) => new Uint8Array(readFileSync(find(n)!));
    const data = dataHunk(read('Bane')), scenario = read('scenario.dbs');
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = {
      files: Object.fromEntries(FILES.map((n) => [n, read(n)])), tables: () => tables, msg: () => (id) => msgs[String(id)], pic: read('mon00.pic'),
      sec8: scenario.subarray(SEC8.off, SEC8.off + SEC8.size), maze: (v) => scenario.subarray(0x9408 + 1346 * v.level, 0x9408 + 1346 * (v.level + 1)),
    };
    expect(bad(RT.vectors, env)).toEqual([]);
  }, 300_000);
});
