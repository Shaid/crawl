/** The run of roundend.test.ts (kept apart so a script can replay one vector): roundend.py's set-up, then LAB_0AB0 and LAB_0A9E */
import { createHash } from 'node:crypto';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { D, SEC8_SIZE, W6PicBank, combatOpen, pickSlot, placeGroups, roundClose, roundOpen, type W6SceneCtx } from '../combat-screen.ts';
import { roundEnd, roundStart, type RoundCtx } from '../round-end.ts';
import { background } from './chest-screen-run.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Buffer.from(Array.from({ length: n }, (_, i) => m.u8(a + i))).toString('hex');
const WORDS = [-18610, -18608, -15130, -10838, -15140, -15098, -15154, -15152, -15148, -15146, -18122, -18120];
const G = (g: number) => 0x400000 + g * 0x400, R = (g: number) => 0x420000 + g * 0x400;
export interface RoundEnv {
  files: Record<string, Uint8Array>; pics: Map<number, Uint8Array>; sec8: Map<number, Uint8Array>;
  tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined;
  /** the retail DATA tables A4-31744 (10), -31724 (16), -31734 (10) */
  scene?: { key: Uint8Array; slide: Uint8Array; cells: Uint8Array };
}

export function roundRun(v: any, env: RoundEnv) {
  const msg = env.msg(v), inp = inputOf({ ...v, explore: true }, env.files, env.tables(v), msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true), rng = new W6Rng(v.rng), np = v.party.length;
  env.tables(v).forEach((x, k) => m.w16(A4 - 30602 + 2 * k, x));
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => { p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)); m.w16(A4 - 15318 + 2 * i, p.pos); });
  for (let g = 0; g < 7; g++) { m.w32(A4 + D.members + 4 * g, G(g)); m.w32(A4 + D.records + 4 * g, R(g)); }
  for (let k = 0; k < 12; k++) { m.w32(A4 + D.scene + 4 * k, 0x480000 + 32 * k); m.w8(0x480000 + 32 * k + 20, 0xff); }
  for (let k = 0; k < 10; k++) m.w8(A4 + D.slotPic + k, 0xff);
  const bytes = (d: number, b: ArrayLike<number>) => { for (let k = 0; k < b.length; k++) m.w8(A4 + d + k, b[k]!); };
  bytes(D.keyBase, v.tables2 ? v.tables2.slice(0, 10) : env.scene!.key); bytes(D.slide, v.tables2 ? v.tables2.slice(10, 26) : env.scene!.slide);
  bytes(-31734, v.cellMap ?? env.scene!.cells);
  m.w16(A4 + D.rows, v.rows); m.w16(A4 - 18340, v.level);
  m.w16(A4 + D.groups, v.groups.length);
  v.groups.forEach((g: any, k: number) => {
    g.names.forEach((t: string, i: number) => { for (let j = 0; j < Math.min(15, t.length); j++) m.w8(R(k + 1) + 16 * i + j, t.charCodeAt(j)); });
    m.w8(G(k + 1) + 410, 1); m.w8(G(k + 1) + 412, g.flag); m.w8(G(k + 1) + 413, g.count);
    g.members.forEach((x: any, i: number) => { const a = G(k + 1) + 44 * i; m.w16(a + 2, x.hp); m.w8(a + 34, x.state); m.w8(a + 16, x.b16); m.w8(a + 17, x.b17); m.w8(a + 42, 0xff); });
  });
  for (const [g, f] of Object.entries<any>(v.recs)) for (const [o, x] of Object.entries<number>(f)) m.w8(R(Number(g)) + Number(o), x);
  let log: unknown[] = [];
  const scene: W6SceneCtx = {
    m, a4: A4, bank: new W6PicBank(), draw: s.draw, io: {
      random: (n) => rng.random(n), redraw: () => { background(s, v.bg); m.w16(A4 + D.rows, v.rows); log.push(['redraw']); },
      present: () => { s.present(ws.view); log.push(['present', sha(s.draw), [...rng.s]]); }, sound: (n) => log.push(['sound', n]), wait: () => {},
      section8: (p) => { log.push(['sec8', p]); return env.sec8.get(p) ?? new Uint8Array(SEC8_SIZE); }, picFile: (p) => env.pics.get(p),
    },
  };
  v.groups.forEach((g: any, k: number) => m.w8(G(k + 1) + 411, pickSlot(scene, g.pic)));
  placeGroups(scene);
  const cw = combatOpen(s, ws);
  roundOpen(s, ws, cw, m, A4, msg);
  roundClose(s, ws, cw); s.flush();
  for (const [g, ms] of Object.entries<any>(v.members)) ms.forEach((f: any, i: number) => { for (const [o, x] of Object.entries<number>(f)) m.w8(G(Number(g)) + 44 * i + Number(o), x); });
  for (const [g, t] of Object.entries<any>(v.trailers)) for (const [o, x] of Object.entries<number>(t)) m.w8(G(Number(g)) + Number(o), x);
  for (const [i, x] of v.mist) m.w8(G(1) + 44 * i + 42, x);
  for (const [d, x] of v.words) m.w16(A4 + d, x);
  const c = { m, rng, a4: A4 };
  const snap = () => {
    const n = m.u16(A4 + D.groups), A = (d: number, k: number) => hex(m, A4 + d, k);
    return {
      pic: sha(s.indices()), words: WORDS.map((d) => m.u16(A4 + d)),
      scene: {
        grid: A(D.grid, 20), jx: A(D.jx, 10), jy: A(D.jy, 10), placed: A(D.placed, 20), anim: A(D.anim, 200), slots: A(D.slotPic, 10), slotFlags: A(D.slotUsed, 10),
        count: m.u16(A4 + D.count), phase: m.u16(A4 + D.phase), toggle: m.u16(A4 + D.toggle), entries: Array.from({ length: 12 }, (_, k) => hex(m, 0x480000 + 32 * k, 24)),
        cells: Array.from({ length: n }, (_, g) => Array.from({ length: m.u8(G(g + 1) + 413) }, (_, i) => m.u8(G(g + 1) + 44 * i + 42))),
        slotOf: Array.from({ length: n }, (_, g) => m.u8(G(g + 1) + 411)), rng: [...rng.s],
      },
      groups: sha(Buffer.from([0, 1, 2, 3, 4, 5, 6].map((g) => hex(m, G(g), 0x1a0)).join('') + [1, 2, 3, 4, 5, 6].map((g) => hex(m, R(g), 0xde)).join(''), 'hex')),
      party: Array.from({ length: np }, (_, i) => sha(Buffer.from(hex(m, A4 - 17922 + 432 * i, 432), 'hex'))),
      pos: Array.from({ length: np }, (_, i) => m.u16(A4 - 15318 + 2 * i)), slain: A(-30150, 40),
    };
  };
  log = [];
  const r: RoundCtx = { c, scene, fx: [], loadSample: (n) => log.push(['sample', n]), sound: (n) => log.push(['sound', n]), ui: { s, ws, cw, msg } };
  const over = roundEnd(r); s.flush();
  const out: Record<string, unknown> = { end: snap(), log };
  let made = 0;
  if (!over) { log = []; made = roundStart(r).length; s.flush(); out['start'] = snap(); out['log2'] = log; }
  return { out, made };
}
/** what differs first, or null; a retail set holds the states as hashes of their JSON */
export function roundDiff(v: any, env: RoundEnv): string | null {
  let out: any;
  try { out = roundRun(v, env).out; } catch (e) { return String((e as Error).stack).split('\n').slice(0, 4).join(' | '); }
  for (const k of ['log', 'end', 'log2', 'start']) {
    if (v[k] === undefined && out[k] === undefined) continue;
    const a = JSON.stringify(out[k]), b = JSON.stringify(v[k]);
    if (typeof v[k] === 'string' ? sha(a) === v[k] : a === b) continue;
    if (Array.isArray(v[k])) { const i = v[k].findIndex((x: unknown, j: number) => JSON.stringify(x) !== JSON.stringify(out[k]?.[j])); return `${k}@${i}/${v[k].length} ${JSON.stringify(out[k]?.[i])} vs ${JSON.stringify(v[k][i])}`; }
    if (typeof v[k] === 'string' || !out[k] || !v[k]) return k;
    const f = Object.keys(v[k]).find((x) => JSON.stringify(out[k][x]) !== JSON.stringify(v[k][x]))!;
    return `${k}.${f} ${JSON.stringify(out[k][f]).slice(0, 400)} vs ${JSON.stringify(v[k][f]).slice(0, 400)}`;
  }
  return null;
}
