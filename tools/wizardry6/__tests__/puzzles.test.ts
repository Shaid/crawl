/**
 * The puzzle entity kinds 12 and 13 (game-rules section 44): tools/wizardry6/puzzles.ts against the game under Unicorn (oracle/puzzle.py), on
 * synthetic worlds with made-up text and answers only: puzzle-k12-vectors.json, puzzle-k13-vectors.json. Compared: the picture and regions at
 * every wait, the final picture, both trigger tables, the globals, the generator, the logged calls.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import type { MenuInput } from '../combat-menu.ts';
import { entityKind12, entityKind13 } from '../puzzles.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe, BLOCK = 0x300000;
const GLOBALS = [-10920, -11736, -11722, -18312, -18148, -22718, -18596, -18594];
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);

function run(v: any, files: Record<string, Uint8Array>) {
  const msg = (id: number): string | undefined => v.msgs[String(id)];
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, v.tables, msg));
  s.flush();
  const m = new Mem({}, true), k = v.idx;
  m.w16(BLOCK + 2 * k, v.w0); m.w16(BLOCK + 288 + 2 * k, v.w1); m.w16(BLOCK + 576 + 2 * k, v.e);
  m.w8(BLOCK + 1440 + k, v.trig); m.w8(BLOCK + 1584 + k, v.op);
  m.w16(A4 - 18458, BLOCK >>> 16); m.w16(A4 - 18456, BLOCK & 0xffff);
  v.keys.forEach((b: number, i: number) => m.w8(A4 - 10874 + i, b));
  Buffer.from(v.trans, 'hex').forEach((b, i) => m.w8(A4 - 18290 + i, b)); Buffer.from(v.pers, 'hex').forEach((b, i) => m.w8(A4 - 30310 + i, b));
  for (const [d, w] of [[-18148, k], [-18340, v.level], [-18328, v.facing], [-18598, v.mouse], [-11736, v.torch], [-11722, v.tick], [-18312, 0xffff]] as const) m.w16(A4 + d, w);
  m.w8(A4 - 18592, 0xff);
  const rng = new W6Rng(v.rng), fx: Effect[] = [];
  const c = { s, ws, m, a4: A4, msg, random: (n: number) => rng.random(n), fx };
  const g = (v.kind === 'k12' ? entityKind12 : entityKind13)(c);
  const waits: any[] = [];
  let e = 0;
  for (let r = g.next(); !r.done;) {
    // the harness's region table is A4-18592: a typed line sets none, so it is read there for both
    const regions: number[][] = [];
    for (let i = 0; m.u8(A4 - 18592 + 4 * i) !== 0xff && i < 40; i++) regions.push([0, 1, 2, 3].map((j) => m.u8(A4 - 18592 + 4 * i + j)));
    waits.push({ pic: sha(s.indices()), regions });
    const x = v.events[e];
    if (!x) return null;
    e++;
    if ('t' in x) for (let i = 0; i < x.t && !r.done; i++) r = g.next({ tick: true } as MenuInput);
    else r = g.next('k' in x ? { key: x.k } : { click: x.c });
  }
  const hex = (a: number) => Buffer.from(Array.from({ length: 140 }, (_, i) => m.u8(a + i))).toString('hex');
  const h = (a: string, i: number) => parseInt(a.slice(4 * i, 4 * i + 4), 16);
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], transOut: hex(A4 - 18290), persOut: hex(A4 - 30310), globals: GLOBALS.map((d) => m.u16(A4 + d)),
    log: fx.map(([n, a]) => (n === 'LAB_05B1' ? ['box', h(a, 0), h(a, 1)] : n === 'jt-32634' ? ['sound', h(a, 0)] : n === 'jt-32358' ? ['view'] : [n])),
  };
}
const KEYS = ['waits', 'final', 'rng_out', 'transOut', 'persOut', 'globals', 'log'] as const;
function diff(v: any, files: Record<string, Uint8Array>): string | null {
  const r: any = run(v, files);
  if (!r) return 'script ended early';
  if (r.events !== v.events.length) return 'script not used up';
  for (const k of KEYS) if (JSON.stringify(r[k]) !== JSON.stringify(v[k])) return k === 'waits' ? `wait ${v.waits.findIndex((w: any, i: number) => JSON.stringify(w) !== JSON.stringify(r.waits[i]))}` : `${k} ${JSON.stringify(r[k]).slice(0, 200)} want ${JSON.stringify(v[k]).slice(0, 200)}`;
  return null;
}
const load = (f: string, env: string) => { const p = process.env[env] ?? resolve(__dirname, '../oracle', f); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };

for (const kind of ['k12', 'k13'] as const) {
  const F = load(`puzzle-${kind}-vectors.json`, `W6_PUZZLE_${kind.toUpperCase()}`);
  describe.skipIf(!F)(`puzzle entity ${kind} vs the game (synthetic)`, () => {
    const files = F ? Object.fromEntries(Object.entries<string>(F.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {};
    const V: any[] = F?.vectors ?? [];
    it('every vector', () => {
      expect(V.map((v, i) => [i, diff(v, files)]).filter((x) => x[1] !== null).map((x) => x.join(': '))).toEqual([]);
      expect(V.length).toBeGreaterThanOrEqual(40);
    }, 300_000);
    it('coverage: both outcomes, both input modes, idle passes, every mode bit', () => {
      expect(new Set(V.map((v) => v.mouse)).size).toBe(2);
      expect(new Set(V.map((v) => v.transOut !== v.trans)).size).toBe(2);
      expect(V.some((v) => v.events.some((x: any) => 't' in x))).toBe(true);
      for (const b of kind === 'k12' ? [12, 13, 14, 15] : [8, 11]) expect(new Set(V.map((v) => (v.e >> b) & 1)).size).toBe(2);
    });
    it('null controls: the entity word, the script, the made-up answer', () => {
      const changed = (f: (t: any) => void) => V.filter((v) => { const t = structuredClone(v); f(t); return diff(t, files) !== null; }).length;
      expect(changed((t) => { t.e ^= kind === 'k12' ? 0x1000 : 0x0800; })).toBeGreaterThan(kind === 'k12' ? 3 : V.length / 3);
      expect(changed((t) => { t.events = t.events.slice(1); })).toBeGreaterThan(V.length / 2);
      expect(changed((t) => {
        if (kind === 'k12') { const id = String(t.w0 + ((t.e >> 13) & 1 ? 0 : 1)); t.msgs[id] = String(t.msgs[id]).replace(/\d/g, (d: string) => String((+d + 1) % 9)); }
        else for (const k of Object.keys(t.msgs)) if (+k > t.w0) t.msgs[k] = 'QZQZQZ';
      })).toBeGreaterThan(V.length / 8);
    }, 300_000);
  });
}
