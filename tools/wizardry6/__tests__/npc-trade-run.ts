/** The run of npc-trade.test.ts (kept apart so a script can replay one vector): see that file. */
import { createHash } from 'node:crypto';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { npcOpen, npcMeeting, gameMenu, gamePick, stockList, stockCache, type NpcInput, type NpcWait } from '../npc.ts';
import { trade, steal, refuse, type T, type TradeIO } from '../npc-trade.ts';
import { castSpell, useItem } from '../npc-magic.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
export interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined; data?: Uint8Array }

const logOf = (fx: Effect[]) => fx.flatMap((f): unknown[][] => {
  const h = (s: string, k: number) => parseInt(s.slice(4 * k, 4 * k + 4), 16);
  if (f[0] === 'jt-32634') return [['sound', h(f[1], 0)]];
  if (f[0] === 'LAB_1796') return [['delay', h(f[1], 0)]];
  if (f[0] === 'LAB_1848') return [['script', h(f[1], 0), h(f[1], 1)]];
  if (f[0] === 'LAB_18A5') return [['event', ...[0, 1, 2, 3, 4].map((k) => h(f[1], k))]];
  if (f[0] === 'LAB_17B4') return [['greet', h(f[1], 0), h(f[1], 1)]];
  if (f[0] === 'LAB_17F8') return [['hand', h(f[1], 0), h(f[1], 1)]];
  if (f[0] === 'read') return h(f[1], 0) === 1 ? [['read', h(f[1], 1)]] : [];
  return [];
});

export function tradeRun(v: any, env: Env, onWait?: (k: number, pic: Uint8Array) => void) {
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
  Buffer.from(v.record, 'hex').forEach((b, k) => m.w8(A4 - 8958 + k, b));
  m.w16(A4 - 8816, v.npc); m.w16(A4 - 8808, v.bonus); m.w16(A4 - 8814, 0);
  v.stock.forEach((x: number, k: number) => m.w16(A4 - 8796 + 2 * k, x));
  v.effects.forEach((x: number, k: number) => m.w16(A4 - 18138 + 2 * k, x));
  m.w16(A4 - 9760, v.target); m.w16(A4 - 18604, v.delay);
  const t = v.ptables;
  if (t) {
    Buffer.from(t.spells, 'hex').forEach((b, k) => m.w8(A4 - 31698 + k, b));
    t.pens.forEach((x: number, k: number) => m.w16(A4 - 31916 + 2 * k, x));
    Buffer.from(t.frame, 'hex').forEach((b, k) => m.w8(A4 - 31206 + k, b));
    Buffer.from(t.stack, 'hex').forEach((b, k) => m.w8(A4 - 31716 + k, b));
  }
  const keys: number[] = v.keys ?? Array.from(msg(0x5dc) ?? '', (ch) => ch.charCodeAt(0));
  [...keys, 0].forEach((x, k) => m.w8(A4 - 7886 + k, x));
  m.w16(A4 - 10596, 0xffff); m.w16(A4 - 15132, 0xfffe);
  m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, 5); m.w16(A4 - 18608, 5);
  const items: Record<string, string> = v.items;
  const read = (sec: number, idx: number) => {
    const out = new Uint8Array(sec === 1 ? 74 : 142);
    const x = sec === 1 ? items[String(idx)] : undefined;
    if (x) out.set(Buffer.from(x, 'hex').subarray(0, out.length));
    return out;
  };
  const rng = new W6Rng(v.rng);
  const c = { m, a4: A4, random: (n: number) => rng.random(n) };
  stockList(c);
  stockCache(c, { read, alloc: () => 0 }, []);
  const u = { s, ws, msg };
  const ev: any[] = v.events;
  let e = 0;
  const fx: Effect[] = [];
  const take = (k: string) => { const x = ev[e++]; if (!x || !(k in x)) throw new Error(`${k} wanted at event ${e - 1}`); return x[k]; };
  const tio: TradeIO = { ui: u, read, event: () => take('v') };
  const tt: T = { c, io: tio, fx };
  npcOpen(u, m, A4);
  const g = npcMeeting(c, {
    menu: gameMenu(c, u), pick: gamePick(c, u), script: () => take('s'), event: () => take('v'), ui: u,
    trade: (who) => trade(tt, who), steal: (who) => steal(tt, who), refuse: (id) => refuse(tt, id),
    spell: (win, who) => castSpell(tt, win!, who), use: (win, who) => useItem(tt, win!, who),
  }, fx);
  const waits: { pic: string; regions: number[][] }[] = [];
  for (let r = g.next(); !r.done;) {
    const w: NpcWait = r.value;
    if (w.kind === 'delay') { r = g.next({ tick: true }); continue; }
    onWait?.(waits.length, s.indices());
    waits.push({ pic: sha(s.indices()), regions: w.regions });
    const x = ev[e];
    if (!x) break;
    e++;
    if (!('k' in x || 'c' in x)) throw new Error(`input wanted at event ${e - 1}`);
    r = g.next(('k' in x ? { key: x.k } : { click: x.c }) as NpcInput);
  }
  const P = (i: number) => A4 - 17922 + 432 * i;
  const hex = (a: number, n: number) => Buffer.from(Array.from({ length: n }, (_, k) => m.u8(a + k))).toString('hex');
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], log: logOf(fx),
    partyOut: Array.from({ length: np }, (_, i) => hex(P(i), 0x1b0)), npcrec: hex(A4 - 8958, 142),
    stockOut: Array.from({ length: 30 }, (_, k) => m.u16(A4 - 8796 + 2 * k)),
    globals: [-8808, -8804, -8802, -9760].map((d) => m.u16(A4 + d)),
    effectsOut: Array.from({ length: 11 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
  };
}
const KEYS = ['events', 'waits', 'final', 'rng_out', 'log', 'partyOut', 'npcrec', 'stockOut', 'globals', 'effectsOut'] as const;
const ref = (v: any): any => ({ ...Object.fromEntries(KEYS.map((k) => [k, v[k]])), events: v.events.length });
export function tradeDiff(v: any, env: Env): string | null {
  try {
    const a: any = tradeRun(v, env), b = ref(v);
    const k = KEYS.find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    if (!k) return null;
    if (k === 'waits') { const i = a.waits.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.waits[j])); return `waits@${i}/${b.waits.length}(${a.waits.length})`; }
    if (k === 'log') { const i = a.log.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.log[j])); return `log@${i} ${JSON.stringify(a.log[i])} vs ${JSON.stringify(b.log[i])}`; }
    return k;
  } catch (x) { return String((x as Error).stack ?? x).split('\n').slice(0, 3).join(' | '); }
}
export const same = (v: any, env: Env) => tradeDiff(v, env) === null;

