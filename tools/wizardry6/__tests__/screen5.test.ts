/**
 * The spell pick LAB_0B92 and the item pick LAB_0BE4 of the combat order menu (game-rules section 19, pass 14) under the Unicorn harness
 * (oracle/screen5.py) against tools/wizardry6/combat-picks.ts:
 *  - screen5-{spell,item,menu}-vectors.json: synthetic fonts, portraits, text, key map, spell table, realm pens, panel frame, stackable kinds and
 *    item records (no retail bytes). 'spell' / 'item' run the pick alone for one member, 'menu' runs LAB_0C05 whole with both picks.
 *  - screen5-{spell,item,menu}-retail.json: the user's files (hashes and numbers only; skipped without data/).
 * Each vector replays its script (keys, clicks, blink frames); compared: the display and the region table at every wait, the return value, every
 * member's pseudo-record, the table A4-10534, the blink state A4-10596..-10535, the generator, the sounds.
 * Null controls: a spell-point word, the spell table, an item record, a click, a blink frame.
 * Full sets (oracle/generated/, gitignored): W6_SCREEN5_<KIND>=<file> / W6_SCREEN5_<KIND>_RETAIL=<file>.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPlayScreen } from '../screen.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { dataHunk, SEC1 } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { D, combatOpen, roundOpen } from '../combat-screen.ts';
import { MD, orderMenu, pickAlone, type MenuInput, type MenuWait } from '../combat-menu.ts';
import { PD } from '../combat-picks.ts';
import { inputOf, type ScreenVector, type ScreenMember } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Array.from({ length: n }, (_, i) => m.u8(a + i).toString(16).padStart(2, '0')).join('');
type Kind = 'spell' | 'item' | 'menu';
/** A4-10596..-10535 without A4-10594 (the blink window's address: a heap pointer in the game, an object in the port) */
const noPtr = (h: string) => h.slice(0, 4) + '00000000' + h.slice(12);

interface Group { count: number; flag: number; names: string[]; members: { state: number; b16: number; b17: number; hp: number }[]; cells: number[] }
type Ev = { k: number } | { c: [number, number] } | { b: number };
interface Tabs { spells: string; pens: number[]; frame: string; stack: string }
interface V5 extends ScreenVector {
  kind: Kind; who: number;
  party: (ScreenMember & { menu: Record<string, number> })[];
  groups: Group[]; grid: [number, number, number][]; pseudo: string[]; mouse: number; rng: [number, number, number];
  order?: number[]; keymap?: number[]; tabs?: Tabs; items?: Record<string, string>; events: Ev[]; far: number[];
  waits: { pic: string; regions: number[][] }[]; ret: number | null; pseudo_out: string[]; table: string; blink: string; rng_out: number[]; sounds: number[]; final: string;
}
interface F5 { retail: boolean; files?: Record<string, string>; vectors: V5[] }
const envName = (k: Kind, retail: boolean) => `W6_SCREEN5_${k.toUpperCase()}${retail ? '_RETAIL' : ''}`;
const load = (k: Kind, retail: boolean): F5 => {
  const e = process.env[envName(k, retail)];
  return JSON.parse(readFileSync(e ? resolve(e) : resolve(ORACLE, `screen5-${k}-${retail ? 'retail' : 'vectors'}.json`), 'utf8')) as F5;
};
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

interface Env {
  files: Record<string, Uint8Array>; tables: (v: V5) => number[]; msg: (v: V5) => (id: number) => string | undefined;
  /** the DATA-hunk tables (retail) when the vector has none */
  data?: Uint8Array; item: (v: V5) => (id: number) => Uint8Array | undefined;
}

function run(v: V5, env: Env) {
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
  // the DATA tables: the vector's (synthetic) or the user's
  const put = (d: number, b: ArrayLike<number>) => { for (let k = 0; k < b.length; k++) m.w8(A4 + d + k, b[k]!); };
  const fromData = (d: number, n: number) => env.data!.subarray(0x7ffe + d, 0x7ffe + d + n);
  put(MD.order, v.order ?? fromData(MD.order, 30));
  if (v.tabs) {
    put(PD.spells, Buffer.from(v.tabs.spells, 'hex')); put(PD.frame, Buffer.from(v.tabs.frame, 'hex')); put(PD.stack, Buffer.from(v.tabs.stack, 'hex'));
    v.tabs.pens.forEach((w, k) => m.w16(A4 + PD.pens + 2 * k, w));
  } else {
    put(PD.spells, fromData(PD.spells, 492)); put(PD.frame, fromData(PD.frame, 196)); put(PD.stack, fromData(PD.stack, 18)); put(PD.pens, fromData(PD.pens, 12));
  }
  const km = v.keymap ?? Array.from(msg(0xf3c) ?? '', ch => ch.charCodeAt(0));
  [...km, 0].forEach((x, k) => m.w8(A4 + MD.keymap + k, x));
  m.w16(A4 + MD.blink, 0xffff); m.w16(A4 + MD.mouse, v.mouse);
  const rng = new W6Rng(v.rng), sounds: number[] = [], waits: { pic: string; regions: number[][] }[] = [];
  const ctx = { s, ws, cw, m, a4: A4, msg, random: (n: number) => rng.random(n), sound: (n: number) => sounds.push(n), item: env.item(v) };
  const gen: Generator<MenuWait, number | void, MenuInput> = v.kind === 'menu' ? orderMenu(ctx) : pickAlone(ctx, v.kind, v.who);
  let e = 0, r = gen.next();
  const trace: string[] = [];
  while (!r.done) {
    trace.push(`${r.value.prompt}:${r.value.member}`);
    const ev = v.events[e++];
    if (r.value.kind === 'pick') throw new Error('a stubbed pick');
    waits.push({ pic: sha(s.indices()), regions: r.value.regions });
    if (!ev) throw new Error(`input wanted at event ${e - 1}`);
    r = gen.next('k' in ev ? { key: ev.k } : 'c' in ev ? { click: ev.c } : { tick: true });
  }
  return {
    waits, ret: v.kind === 'menu' ? null : (r.value as number), pseudo_out: Array.from({ length: np }, (_, i) => hex(m, 0x400000 + 44 * i, 44)),
    table: hex(m, A4 + MD.table, 45), blink: noPtr(hex(m, A4 + PD.blink, 62)), rng_out: [...rng.s], sounds, final: sha(s.indices()), used: e, trace,
  };
}
const ref = (v: V5) => ({ waits: v.waits, ret: v.ret, pseudo_out: v.pseudo_out, table: v.table, blink: v.blink.startsWith('sha:') ? v.blink : noPtr(v.blink), rng_out: v.rng_out, sounds: v.sounds, final: v.final, used: v.events.length });
const cmp = (v: V5, env: Env) => {
  const { trace: _t, ...o } = run(v, env);
  // retail: the blink buffers hold the user's message text, so the vector keeps a hash
  return v.blink.startsWith('sha:') ? { ...o, blink: 'sha:' + sha(Buffer.from(o.blink, 'hex')) } : o;
};
const same = (v: V5, env: Env) => { try { return JSON.stringify(cmp(v, env)) === JSON.stringify(ref(v)); } catch { return false; } };
const firstDiff = (v: V5, env: Env) => {
  const a = cmp(v, env) as Record<string, unknown>, b = ref(v) as Record<string, unknown>;
  for (const k of Object.keys(b)) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    if (k === 'waits') { const aw = a[k] as unknown[], bw = b[k] as unknown[]; const i = bw.findIndex((w, j) => JSON.stringify(w) !== JSON.stringify(aw[j])); return `waits[${i}] ${JSON.stringify(aw[i])} vs ${JSON.stringify(bw[i])}`; }
    return k;
  }
  return null;
};
const synthEnv = (F: F5): Env => {
  const files = Object.fromEntries(Object.entries(F.files!).map(([k, x]) => [k, b64(x)]));
  return {
    files, tables: v => v.tables!, msg: v => (id: number) => v.msgs?.[String(id)],
    item: v => (id: number) => { const h = v.items?.[String(id)]; return h ? new Uint8Array(Buffer.from(h, 'hex')) : undefined; },
  };
};
const KINDS: Kind[] = ['spell', 'item', 'menu'];

describe('spell and item picks vs the game (synthetic)', () => {
  for (const kind of KINDS) {
    it(`${kind}: every vector`, () => {
      const F = load(kind, false), env = synthEnv(F);
      const bad = F.vectors.map((v, i) => (same(v, env) ? -1 : i)).filter(i => i >= 0);
      expect(bad.map(i => `${i}:${(() => { try { return firstDiff(F.vectors[i]!, env); } catch (e) { return String(e); } })()}`)).toEqual([]);
      expect(F.vectors.length).toBeGreaterThanOrEqual(30);
    }, 300_000);
  }
  it('coverage: both input modes, every stage, picks taken and cancelled, both target kinds, blink frames', () => {
    const traces: string[][] = [];
    const all: V5[] = [];
    for (const kind of KINDS) { const F = load(kind, false), env = synthEnv(F); for (const v of F.vectors) { traces.push(run(v, env).trace); all.push(v); } }
    const prompts = new Set(traces.flat().map(t => t.split(':')[0]));
    for (const p of ['realm', 'list', 'power', 'item', 'target', 'move', 'menu']) expect([p, prompts.has(p)]).toEqual([p, true]);
    const spells = all.filter(v => v.kind === 'spell'), items = all.filter(v => v.kind === 'item');
    expect(spells.some(v => (v.ret ?? -1) > 0) && spells.some(v => v.ret === -1)).toBe(true);
    expect(items.some(v => (v.ret ?? -1) >= 0) && items.some(v => v.ret === -1)).toBe(true);
    expect(all.some(v => v.mouse === 1) && all.some(v => v.mouse === 0)).toBe(true);
    expect(all.some(v => v.events.some(e => 'b' in e))).toBe(true);
    // the menu run took a spell (+30 = 3) and an item (+30 = 4) order
    const menu = all.filter(v => v.kind === 'menu').flatMap(v => v.pseudo_out.map(h => parseInt(h.slice(60, 62), 16)));
    expect(menu.includes(3) && menu.includes(4)).toBe(true);
  }, 300_000);
  it('null controls: spell points, the spell table, an item record, a click, a blink frame', () => {
    const S = load('spell', false), envS = synthEnv(S);
    // a taken spell: its realm's points (every member +40..+51 lowered to 0) change the result
    const v = S.vectors.find(x => (x.ret ?? -1) > 0)!;
    const t1 = structuredClone(v); t1.party.forEach(p => { for (let k = 40; k < 64; k++) p.menu[String(k)] = 0; });
    expect(['t1', same(t1, envS)]).toEqual(['t1', false]);
    // every spell's realm byte moved on by one: other lists
    const t2 = structuredClone(v); const sb = Buffer.from(t2.tabs!.spells, 'hex'); for (let k = 0; k < 82; k++) sb[6 * k] = (sb[6 * k]! + 1) % 6; t2.tabs!.spells = sb.toString('hex');
    expect(['t2', same(t2, envS)]).toEqual(['t2', false]);
    const I = load('item', false), envI = synthEnv(I);
    const w = I.vectors.find(x => (x.ret ?? -1) >= 0 && Object.keys(x.items ?? {}).length > 0)!;
    const t3 = structuredClone(w); for (const k of Object.keys(t3.items!)) t3.items![k] = '58' + t3.items![k]!.slice(2);
    expect(['t3', same(t3, envI)]).toEqual(['t3', false]);
    const c = [...S.vectors, ...I.vectors].find(x => x.mouse === 1 && x.events.some(e => 'c' in e))!;
    const t4 = structuredClone(c); const ci = t4.events.findIndex(e => 'c' in e); (t4.events[ci] as { c: [number, number] }).c = [319, 0];
    expect(['t4', same(t4, c.kind === 'spell' ? envS : envI)]).toEqual(['t4', false]);
    const b = S.vectors.find(x => x.events.some(e => 'b' in e) && same(x, envS) && (() => { const y = structuredClone(x); y.events = y.events.filter(e => !('b' in e)); return !same(y, envS); })());
    expect(['t5', b !== undefined]).toEqual(['t5', true]);
  }, 300_000);
});

// ---- the user's files ---------------------------------------------------------------------------------------------------------------------
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find(x => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const haveRetail = ['Bane', 'scenario.dbs', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every(n => find(n)) && existsSync(msgPath) && KINDS.every(k => existsSync(resolve(ORACLE, `screen5-${k}-retail.json`)));

describe.skipIf(!haveRetail)('spell and item picks vs the game (the user\'s files)', () => {
  for (const kind of KINDS) {
    it(`${kind}: every vector`, () => {
      const rf: Record<string, Uint8Array> = {};
      for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
      const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
      const sc = new Uint8Array(readFileSync(find('scenario.dbs')!));
      const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
      const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
      const env: Env = {
        files: rf, tables: () => tables, msg: () => (id: number) => msgs[String(id)], data,
        item: () => (id: number) => (id > 0 && id < 470 ? sc.subarray(SEC1.off + id * SEC1.size, SEC1.off + (id + 1) * SEC1.size) : undefined),
      };
      const R = load(kind, true);
      const bad = R.vectors.map((v, i) => (same(v, env) ? -1 : i)).filter(i => i >= 0);
      expect(bad.map(i => `${i}:${(() => { try { return firstDiff(R.vectors[i]!, env); } catch (e) { return String(e); } })()}`)).toEqual([]);
    }, 300_000);
  }
});
