/** The run of chest-screen.test.ts and victory.test.ts (`Body`; kept apart so a script can replay one vector): see that file. */
import { createHash } from 'node:crypto';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen, type W6Screen } from '../screen.ts';
import { W6PicBank, SLOT_OFFSETS } from '../combat-screen.ts';
import { chestSetup, chestScreen, CHEST_SLOTS, type ChestInput, type ChestWait } from '../chest-screen.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const CHEST = 0x300000;
const PLANE = 8000;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
export interface Env {
  files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined;
  pics: Record<number, Uint8Array>; sec8: Record<number, Uint8Array>; data?: Uint8Array;
}
export const GLOBALS = [-3236, -3132, -3126, -3124, -3122, -3120, -3118, -3130, -3128, -3116, -3134, -9760, -10596, -11722, -11736];
const BUFFERS = [[-3214, 20], [-3234, 20], [-3194, 20], [-3174, 40]] as const;

/** the made-up view of the stubbed redraw (screen3.py `background`) */
export function background(s: W6Screen, seed: number): void {
  for (let p = 0; p < 4; p++) for (let i = 0; i < PLANE; i++) s.draw[p * PLANE + i] = (i * 7 + p * 13 + seed * 31 + Math.floor(i / 40) * 3) & 0xff;
}

/** another routine on the same set-up (victory.test.ts): its generator and what it records besides */
export interface Body { gen(c: any, m: Mem, v: any): Generator<ChestWait, any, ChestInput>; extra(m: Mem, v: any, hex: (a: number, n: number) => string): Record<string, unknown>; keys: string[] }
export function chestRun(v: any, env: Env, onWait?: (k: number, pic: Uint8Array) => void, body?: Body) {
  const msg = env.msg(v);
  const inp = inputOf({ ...v, explore: true }, env.files, env.tables(v), msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  if (env.data) env.data.forEach((b, k) => { if (b) m.w8(A4 - 0x7ffe + k, b); });
  env.tables(v).forEach((x, k) => m.w16(A4 - 30602 + 2 * k, x));
  const np = v.party.length;
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)));
  inp.party.forEach((p, i) => m.w16(A4 - 15318 + 2 * i, p.pos));
  const bank = new W6PicBank();
  for (const [slot, pic] of CHEST_SLOTS) {
    bank.buf.set(env.pics[pic]!.subarray(0, slot === 0 ? 0x1c00 : 0x1400), SLOT_OFFSETS[slot]!);
    env.sec8[pic]!.forEach((b, k) => m.w8(A4 - 15076 + slot * 314 + k, b));
  }
  if (!v.retail) {
    Buffer.from(v.hit, 'hex').forEach((b, k) => m.w8(A4 - 31010 + k, b));
    const t = v.ptables;
    Buffer.from(t.spells, 'hex').forEach((b, k) => m.w8(A4 - 31698 + k, b));
    t.pens.forEach((w: number, k: number) => m.w16(A4 - 31916 + 2 * k, w));
    Buffer.from(t.frame, 'hex').forEach((b, k) => m.w8(A4 - 31206 + k, b));
    Buffer.from(t.stack, 'hex').forEach((b, k) => m.w8(A4 - 31716 + k, b));
  }
  for (const [d, w] of [[-18340, v.level], [-18598, v.mouse], [-18604, v.delay], [-11736, v.torch], [-9760, v.target]] as const) m.w16(A4 + d, w);
  v.effects.forEach((w: number, k: number) => m.w16(A4 - 18138 + 2 * k, w));
  for (const [d, n] of BUFFERS) for (let k = 0; k < n; k++) m.w8(A4 + d + k, 0);
  for (const d of [-3120, -3118, -3130, -3132, -3134]) m.w16(A4 + d, 0);
  Buffer.from(v.chest, 'hex').forEach((b, k) => m.w8(CHEST + k, b));
  const rng = new W6Rng(v.rng);
  const fx: Effect[] = [];
  const c = { s, ws, m, a4: A4, msg, random: (n: number) => rng.random(n), item: () => new Uint8Array(74), fx, bank, redraw: () => background(s, v.bg) };
  let g: Generator<ChestWait, any, ChestInput>;
  if (body) g = body.gen(c, m, v); else { chestSetup(c); g = chestScreen(c, CHEST); }
  const ev: any[] = v.events;
  let e = 0, ret: number | null | undefined = null;
  const waits: { pic: string; regions: number[][]; n?: number }[] = [];
  for (let r = g.next(); ;) {
    if (r.done) { ret = r.value; break; }
    const w: ChestWait = r.value;
    onWait?.(waits.length, s.indices());
    waits.push({ pic: sha(s.indices()), regions: w.regions, ...(w.kind === 'delay' ? { n: w.n! } : {}) });
    const x = ev[e];
    if (!x) break;
    e++;
    r = g.next(('k' in x ? { key: x.k } : 'c' in x ? { click: x.c } : { tick: x.t }) as ChestInput);
  }
  const P = (i: number) => A4 - 17922 + 432 * i;
  const hex = (a: number, n: number) => Buffer.from(Array.from({ length: n }, (_, k) => m.u8(a + k))).toString('hex');
  return {
    events: e, waits, ret, final: sha(s.indices()), rng_out: [...rng.s],
    sounds: fx.filter((f) => f[0] === 'jt-32634').map((f) => parseInt(f[1].slice(0, 4), 16)),
    partyOut: Array.from({ length: np }, (_, i) => hex(P(i), 0x1b0)),
    globals: GLOBALS.map((d) => m.u16(A4 + d)),
    // with the user's messages the buffers hold the trap's name: hashes only
    buffers: BUFFERS.map(([d, n]) => (v.retail ? sha(Buffer.from(hex(A4 + d, n), 'hex')) : hex(A4 + d, n))),
    effectsOut: Array.from({ length: 11 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
    ...body?.extra(m, v, hex),
  };
}
const KEYS = ['waits', 'events', 'ret', 'sounds', 'partyOut', 'globals', 'buffers', 'effectsOut', 'rng_out', 'final'] as const;
const ref = (v: any): any => ({ ...Object.fromEntries(KEYS.map((k) => [k, v[k]])), events: v.events.length });
export function chestDiff(v: any, env: Env, body?: Body): string | null {
  try {
    const a: any = chestRun(v, env, undefined, body), b = { ...ref(v), ...Object.fromEntries((body?.keys ?? []).map((k) => [k, v[k]])) };
    if (body) a.ret = b.ret;                                     // LAB_1B3A returns nothing
    const k = [...KEYS, ...(body?.keys ?? [])].find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    if (!k) return null;
    if (k === 'waits') {
      let i = a.waits.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.waits[j]));
      if (i < 0) i = a.waits.length;
      const x = a.waits[i], y = b.waits[i];
      return `waits@${i}/${b.waits.length}(${a.waits.length}) ${x?.pic === y?.pic ? 'pic ok' : 'pic'} n ${x?.n}/${y?.n} regions ${JSON.stringify(x?.regions)} vs ${JSON.stringify(y?.regions)} prev ${JSON.stringify(v.events.slice(Math.max(0, i - 4), i))}`;
    }
    if (k === 'globals') return `globals ${JSON.stringify(a.globals)} vs ${JSON.stringify(b.globals)}`;
    return `${k} ${JSON.stringify(a[k]).slice(0, 200)} vs ${JSON.stringify(b[k]).slice(0, 200)}`;
  } catch (x) { return String((x as Error).stack ?? x).split('\n').slice(0, 4).join(' | '); }
}
export const same = (v: any, env: Env) => chestDiff(v, env) === null;
