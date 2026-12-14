/**
 * The party's combat order menu (game-rules section 18, pass 13): Bane's LAB_0C05 with its menus and picks under the Unicorn harness
 * (oracle/screen4.py) against tools/wizardry6/combat-menu.ts.
 *  - screen4-vectors.json: synthetic fonts, portraits, text, key map and column-order table (no retail bytes).
 *  - screen4-retail.json: the user's fonts, text, key map and table (hashes and numbers only; skipped without data/).
 * Each vector replays its recorded script (keys, clicks, picks); compared: the display and the region table at every input wait, every
 * member's 44-byte pseudo-record after the menu, the table A4-10534, the generator and the sounds.
 * Null controls: a record byte, the generator, a click and a key each change the result.
 * Full sets (oracle/generated/, gitignored): W6_SCREEN4=<file> / W6_SCREEN4_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/screen4.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPlayScreen } from '../screen.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { D, combatOpen, roundOpen } from '../combat-screen.ts';
import { MD, orderMenu, type MenuInput } from '../combat-menu.ts';
import { inputOf, type ScreenVector, type ScreenMember } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Array.from({ length: n }, (_, i) => m.u8(a + i).toString(16).padStart(2, '0')).join('');

interface Group { count: number; flag: number; names: string[]; members: { state: number; b16: number; b17: number; hp: number }[]; cells: number[] }
type Ev = { k: number } | { c: [number, number] } | { p: number };
interface V4 extends ScreenVector {
  party: (ScreenMember & { menu: Record<string, number> })[];
  groups: Group[]; grid: [number, number, number][]; pseudo: string[]; mouse: number; rng: [number, number, number];
  order?: number[]; keymap?: number[]; events: Ev[]; far: number[];
  waits: { pic: string; regions: number[][] }[]; pseudo_out: string[]; table: string; rng_out: number[]; sounds: number[]; final: string;
}
interface F4 { retail: boolean; files?: Record<string, string>; vectors: V4[] }
const load = (n: string): F4 => JSON.parse(readFileSync(process.env['W6_SCREEN4' + (n.includes('retail') ? '_RETAIL' : '')] ? resolve(process.env['W6_SCREEN4' + (n.includes('retail') ? '_RETAIL' : '')]!) : resolve(ORACLE, n), 'utf8')) as F4;
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

interface Env { files: Record<string, Uint8Array>; tables: (v: V4) => number[]; msg: (v: V4) => (id: number) => string | undefined; order?: number[] }

function run(v: V4, env: Env) {
  const msg = env.msg(v);
  const inp = inputOf(v, env.files, env.tables(v), msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries(v.party[i]!.menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  const np = v.party.length;
  m.w16(A4 + MD.party, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 + MD.rec + 432 * i + k, b)));
  v.far.forEach((b, i) => { const a = A4 + MD.rec + 432 * i + 2108; if (a >= A4 + MD.rec + 432 * np) m.w8(a, b); });
  for (let g = 0; g < 7; g++) { m.w32(A4 + D.members + 4 * g, 0x400000 + g * 0x400); m.w32(A4 + D.records + 4 * g, 0x420000 + g * 0x400); }
  m.w16(A4 + D.groups, v.groups.length);
  v.groups.forEach((gr, gi) => {
    const G = 0x400000 + (gi + 1) * 0x400, R = 0x420000 + (gi + 1) * 0x400;
    gr.names.forEach((n, i) => { for (let j = 0; j < 16; j++) m.w8(R + 16 * i + j, j < Math.min(15, n.length) ? n.charCodeAt(j) & 0xff : 0); });
    m.w8(G + 410, 1); m.w8(G + 412, gr.flag); m.w8(G + 413, gr.count);
    gr.members.forEach((x, i) => { const a = G + 44 * i; m.w16(a + 2, x.hp); m.w8(a + 34, x.state); m.w8(a + 16, x.b16); m.w8(a + 17, x.b17); m.w8(a + 42, gr.cells[i]!); });
  });
  for (const [row, col, g] of v.grid) m.w16(A4 + MD.grid + row * 10 + col * 2, g);
  v.pseudo.forEach((h, i) => Buffer.from(h, 'hex').forEach((b, k) => m.w8(0x400000 + 44 * i + k, b)));
  const cw = combatOpen(s, ws);
  roundOpen(s, ws, cw, m, A4, msg);
  const order = v.order ?? env.order!;
  order.forEach((x, k) => m.w8(A4 + MD.order + k, x));
  const km = v.keymap ?? Array.from(msg(0xf3c) ?? '', ch => ch.charCodeAt(0));
  [...km, 0].forEach((x, k) => m.w8(A4 + MD.keymap + k, x));
  m.w16(A4 + MD.blink, 0xffff); m.w16(A4 + MD.mouse, v.mouse);
  const rng = new W6Rng(v.rng), sounds: number[] = [], waits: { pic: string; regions: number[][] }[] = [];
  const gen = orderMenu({ s, ws, cw, m, a4: A4, msg, random: n => rng.random(n), sound: n => sounds.push(n), picks: 'stub' });
  let e = 0, r = gen.next();
  const trace: string[] = [];
  while (!r.done) {
    trace.push(`${r.value.prompt}:${r.value.member}`);
    const ev = v.events[e++];
    let next: MenuInput;
    if (r.value.kind === 'pick') { if (!ev || !('p' in ev)) throw new Error(`pick wanted at event ${e - 1}`); next = { pick: ev.p }; }
    else {
      waits.push({ pic: sha(s.indices()), regions: r.value.regions });
      if (!ev || 'p' in ev) throw new Error(`input wanted at event ${e - 1}`);
      next = 'k' in ev ? { key: ev.k } : { click: ev.c };
    }
    r = gen.next(next);
  }
  return {
    waits, pseudo_out: Array.from({ length: np }, (_, i) => hex(m, 0x400000 + 44 * i, 44)), table: hex(m, A4 + MD.table, 45), rng_out: [...rng.s], sounds,
    final: sha(s.indices()), used: e, trace,
  };
}
const ref = (v: V4) => ({ waits: v.waits, pseudo_out: v.pseudo_out, table: v.table, rng_out: v.rng_out, sounds: v.sounds, final: v.final, used: v.events.length });
const cmp = (v: V4, env: Env) => { const { trace: _t, ...o } = run(v, env); return o; };
const same = (v: V4, env: Env) => { try { return JSON.stringify(cmp(v, env)) === JSON.stringify(ref(v)); } catch { return false; } };
const firstDiff = (v: V4, env: Env) => {
  const a = cmp(v, env), b = ref(v) as Record<string, unknown>;
  for (const k of Object.keys(b)) if (JSON.stringify((a as Record<string, unknown>)[k]) !== JSON.stringify(b[k])) return k;
  return null;
};

describe('combat order menu vs the game (synthetic)', () => {
  const F = load('screen4-vectors.json');
  const files = Object.fromEntries(Object.entries(F.files!).map(([k, x]) => [k, b64(x)]));
  const env: Env = { files, tables: v => v.tables!, msg: v => (id: number) => v.msgs?.[String(id)] };
  it('every vector: pictures and regions at each wait, orders, table, generator', () => {
    const bad = F.vectors.map((v, i) => (same(v, env) ? -1 : i)).filter(i => i >= 0);
    expect(bad.map(i => `${i}:${(() => { try { return firstDiff(F.vectors[i]!, env); } catch (e) { return String(e); } })()}`)).toEqual([]);
    expect(F.vectors.length).toBeGreaterThanOrEqual(60);
  }, 300_000);
  it('coverage: both input modes, every prompt, every order', () => {
    expect(F.vectors.some(v => v.mouse === 1) && F.vectors.some(v => v.mouse === 0)).toBe(true);
    const acts = new Set(F.vectors.flatMap(v => v.pseudo_out.map(h => parseInt(h.slice(60, 62), 16))));
    for (const a of [0, 1, 2, 3, 5, 6, 7]) expect(acts.has(a)).toBe(true);
    expect(F.vectors.some(v => v.events.some(e => 'p' in e))).toBe(true);
    expect(F.vectors.some(v => v.table !== '0'.repeat(90))).toBe(true);
    // every prompt; backup (a member's wait after a later member's), the confirm menu's go-back / restart (a member's wait after the confirm menu)
    const traces = F.vectors.map(v => run(v, env).trace);
    const prompts = new Set(traces.flat().map(t => t.split(':')[0]));
    for (const p of ['menu', 'target', 'move', 'spell', 'use']) expect(prompts.has(p)).toBe(true);
    const member = (t: string) => Number(t.split(':')[1]);
    expect(traces.some(t => t.some((x, k) => k > 0 && member(x) >= 0 && member(x) < member(t[k - 1]!)))).toBe(true);
    expect(traces.some(t => t.some((x, k) => k > 0 && member(x) >= 0 && member(t[k - 1]!) === -1))).toBe(true);
  });
  it('null controls: a record byte, the generator, a click, a key', () => {
    // a click that landed in a region of its wait
    const hitAt = (x: V4) => {
      if (x.mouse !== 1) return -1;
      let w = 0;
      for (let k = 0; k < x.events.length; k++) {
        const e = x.events[k]!;
        if ('p' in e) continue;
        if ('c' in e && x.waits[w]!.regions.some(([x0, y0, x1, y1]) => e.c[0] >> 3 >= x0! && e.c[0] >> 3 <= x1! && e.c[1] >> 3 >= y0! && e.c[1] >> 3 <= y1!)) return k;
        w++;
      }
      return -1;
    };
    const v = F.vectors.find(x => hitAt(x) >= 0 && x.pseudo_out.some(h => h.slice(48, 50) !== '00'))!;
    // every member's initiative base (record +427): the attack rolls move
    const t1 = structuredClone(v); t1.party.forEach(p => { p.menu['427'] = ((p.menu['427'] ?? 0) + 7) & 0xff; });
    expect(['t1', same(t1, env)]).toEqual(['t1', false]);
    const t2 = structuredClone(v); t2.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]];
    expect(['t2', same(t2, env)]).toEqual(['t2', false]);
    const t3 = structuredClone(v); const ci = hitAt(t3); (t3.events[ci] as { c: [number, number] }).c = [319, 0];
    expect(['t3', same(t3, env)]).toEqual(['t3', false]);
    // a select key (entry 5 of the vector's key map) made an unmapped one
    const sel = (x: V4) => x.keymap![5]!;
    const w = F.vectors.find(x => x.keymap && x.events.some(e => 'k' in e && e.k === sel(x)))!;
    const t4 = structuredClone(w); const ki = t4.events.findIndex(e => 'k' in e && e.k === sel(w));
    (t4.events[ki] as { k: number }).k = [0x7e, 0x7d, 0x7c].find(k => !w.keymap!.includes(k))!;
    expect(['t4', same(t4, env)]).toEqual(['t4', false]);
  });
});

// ---- the user's files ---------------------------------------------------------------------------------------------------------------------
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find(x => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every(n => find(n)) && existsSync(msgPath) && existsSync(resolve(ORACLE, 'screen4-retail.json'));

describe.skipIf(!haveRetail)('combat order menu vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const order = Array.from(data.subarray(0x7ffe + MD.order, 0x7ffe + MD.order + 30));
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, msg: () => (id: number) => msgs[String(id)], order };
    const R = load('screen4-retail.json');
    const bad = R.vectors.map((v, i) => (same(v, env) ? -1 : i)).filter(i => i >= 0);
    expect(bad.map(i => `${i}:${(() => { try { return firstDiff(R.vectors[i]!, env); } catch (e) { return String(e); } })()}`)).toEqual([]);
  });
});
