/** The run of camp.test.ts (kept apart so a script can replay one vector): see that file. */
import { createHash } from 'node:crypto';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { campState, type CampInput, type CampWait } from '../camp-magic.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const BLOCK = 0x300000;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
export interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined; data?: Uint8Array }
export const GLOBALS = [-9760, -3078, -3076, -18136, -18148, -15098, -11736, -11722, -10596, -18610, -7888];

const logOf = (fx: Effect[]) => fx.flatMap((f): unknown[][] => {
  const h = (s: string, k: number) => parseInt(s.slice(4 * k, 4 * k + 4), 16);
  if (f[0] === 'jt-32634') return [['sound', h(f[1], 0)]];
  if (f[0] === 'jt-32358') return [['view']];
  if (f[0] === 'LAB_1DBE') return [['delay', h(f[1], 0)]];
  if (f[0] === 'LAB_1E58') return [['eye', h(f[1], 0)]];
  if (f[0] === 'LAB_1DA9') return [['sndload', h(f[1], 0)]];
  if (f[0] === 'read') return h(f[1], 0) === 1 ? [['read', h(f[1], 1)]] : [];
  return [];
});

export function campRun(v: any, env: Env, onWait?: (k: number, pic: Uint8Array) => void) {
  const msg = env.msg(v);
  const inp = inputOf(v, env.files, env.tables(v), msg);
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
  Buffer.from(v.block, 'hex').forEach((b, k) => m.w8(BLOCK + k, b));
  m.w16(A4 - 18458, BLOCK >>> 16); m.w16(A4 - 18456, BLOCK & 0xffff);
  const [reg, x, y, fac] = v.pose;
  for (const [d, w] of [[-18330, reg], [-18334, x], [-18332, y], [-18328, fac], [-18340, v.level], [-15098, v.snd], [-18148, v.cursor],
    [-11736, v.torch], [-11722, 3]] as const) m.w16(A4 + d, w);
  Buffer.from(v.trans, 'hex').forEach((b, k) => m.w8(A4 - 18290 + k, b));
  Buffer.from(v.pers, 'hex').forEach((b, k) => m.w8(A4 - 30310 + k, b));
  v.doors.forEach((w: number, k: number) => m.w16(A4 - 18146 + 2 * k, w));
  v.effects.forEach((w: number, k: number) => m.w16(A4 - 18138 + 2 * k, w));
  m.w16(A4 - 9760, v.target); m.w16(A4 - 18604, v.delay);
  const t = v.ptables;
  if (t) {
    Buffer.from(t.spells, 'hex').forEach((b, k) => m.w8(A4 - 31698 + k, b));
    t.pens.forEach((w: number, k: number) => m.w16(A4 - 31916 + 2 * k, w));
    Buffer.from(t.frame, 'hex').forEach((b, k) => m.w8(A4 - 31206 + k, b));
    Buffer.from(t.stack, 'hex').forEach((b, k) => m.w8(A4 - 31716 + k, b));
  }
  m.w16(A4 - 10596, 0x1234);
  m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, v.kind === 'cast' ? 0x13 : 0x14); m.w16(A4 - 18608, 5); m.w16(A4 - 15304, v.who);
  const items: Record<string, string> = v.items;
  const item = (id: number) => { const out = new Uint8Array(74); const h = items[String(id)]; if (h) out.set(Buffer.from(h, 'hex').subarray(0, 74)); return out; };
  const rng = new W6Rng(v.rng);
  const fx: Effect[] = [];
  const g = campState({ s, ws, m, a4: A4, msg, random: (n: number) => rng.random(n), item, fx });
  const ev: any[] = v.events;
  let e = 0;
  const waits: { pic: string; regions: number[][] }[] = [];
  for (let r = g.next(); !r.done;) {
    const w: CampWait = r.value;
    if (w.kind !== 'input') { r = g.next({ tick: true } as CampInput); continue; }
    onWait?.(waits.length, s.indices());
    waits.push({ pic: sha(s.indices()), regions: w.regions });
    const x = ev[e];
    if (!x) break;
    e++;
    r = g.next(('k' in x ? { key: x.k } : { click: x.c }) as CampInput);
  }
  const P = (i: number) => A4 - 17922 + 432 * i;
  const hex = (a: number, n: number) => Buffer.from(Array.from({ length: n }, (_, k) => m.u8(a + k))).toString('hex');
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], log: logOf(fx),
    partyOut: Array.from({ length: np }, (_, i) => hex(P(i), 0x1b0)),
    globals: GLOBALS.map((d) => m.u16(A4 + d)),
    effectsOut: Array.from({ length: 11 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
    transOut: hex(A4 - 18290, 140), persOut: hex(A4 - 30310, 140),
    doorsOut: Array.from({ length: 4 }, (_, k) => m.u16(A4 - 18146 + 2 * k)),
    blockOut: createHash('sha256').update(Buffer.from(hex(BLOCK, 2048), 'hex')).digest('hex').slice(0, 16),
  };
}
const KEYS = ['events', 'waits', 'final', 'rng_out', 'log', 'partyOut', 'globals', 'effectsOut', 'transOut', 'persOut', 'doorsOut', 'blockOut'] as const;
const ref = (v: any): any => ({ ...Object.fromEntries(KEYS.map((k) => [k, v[k]])), events: v.events.length });
export function campDiff(v: any, env: Env): string | null {
  try {
    const a: any = campRun(v, env), b = ref(v);
    const k = KEYS.find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    if (!k) return null;
    if (k === 'waits') { const i = a.waits.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.waits[j])); return `waits@${i}/${b.waits.length}(${a.waits.length})`; }
    if (k === 'log') { const i = a.log.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.log[j])); return `log@${i} ${JSON.stringify(a.log[i])} vs ${JSON.stringify(b.log[i])}`; }
    if (k === 'globals') return `globals ${JSON.stringify(a.globals)} vs ${JSON.stringify(b.globals)}`;
    return k;
  } catch (x) { return String((x as Error).stack ?? x).split('\n').slice(0, 3).join(' | '); }
}
export const same = (v: any, env: Env) => campDiff(v, env) === null;
