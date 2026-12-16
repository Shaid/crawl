/** The run of options.test.ts (kept apart so a script can replay one vector): see that file. */
import { createHash } from 'node:crypto';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { optionsMenu, HDR_SIZE, type OptInput, type OptWait } from '../options-menu.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const ENC = 0x300000, EW = 0x310000, ENT = 0x320000;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
export interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined; data?: Uint8Array }
export const GLOBALS = [-18610, -18608, -15304, -10890, -11736, -11722, -18602, -18598, -15100, -15128, -10886, -18594, -18596];
export const LONGS = [-18302, -18294, -18298];
/** pass 26 (options2.py): the globals added for SEARCH / OPEN / ORDER */
export const GLOBALS2 = [...GLOBALS, -18148, -15296, -18342, -18312, -10918, -10920];

export function optRun(v: any, env: Env, onWait?: (k: number, pic: Uint8Array) => void) {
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
  const p2 = v.maze !== undefined;    // pass 26 vectors carry the whole maze and entity blocks
  for (let k = 0; k < 1400; k++) m.w8(ENC + k, 0);
  if (p2) {
    Buffer.from(v.maze, 'hex').forEach((b, k) => m.w8(ENC + k, b));
    Buffer.from(v.ents, 'hex').forEach((b, k) => m.w8(ENT + k, b));
    m.w16(A4 - 18458, ENT >>> 16); m.w16(A4 - 18456, ENT & 0xffff);
  } else {
    Buffer.from(v.encLo, 'hex').forEach((b, k) => m.w8(ENC + k, b));
    Buffer.from(v.encHi, 'hex').forEach((b, k) => m.w8(ENC + 1322 + k, b));
  }
  m.w16(A4 - 18462, ENC >>> 16); m.w16(A4 - 18460, ENC & 0xffff);
  m.w16(EW, 0x5555);
  m.w16(A4 - 18306, EW >>> 16); m.w16(A4 - 18304, EW & 0xffff);
  Buffer.from(v.hdr, 'hex').forEach((b, k) => m.w8(A4 - 30310 + k, b));
  const keys: number[] = v.keys ?? Array.from(msg(0x7d1) ?? '', (ch) => ch.charCodeAt(0));
  keys.forEach((b, k) => m.w8(A4 - 10874 + k, b)); m.w8(A4 - 10874 + keys.length, 0);
  for (const [d, w] of [[-18330, v.region], [-11736, v.torch], [-11722, v.tick], [-18608, v.state2], [-10886, v.k10886], [-18600, v.k18600],
    [-15304, 0x7777], [-15100, 0x1111], [-15128, 0x2222], [-29830, v.k29830]] as const) m.w16(A4 + d, w);
  LONGS.forEach((d, k) => { m.w16(A4 + d, v.clock[k] >>> 16); m.w16(A4 + d + 2, v.clock[k] & 0xffff); });
  v.effects.forEach((w: number, k: number) => m.w16(A4 - 18138 + 2 * k, w));
  if (p2) {
    for (const [d, w] of [[-18334, v.px], [-18332, v.py], [-18328, v.face], [-18340, v.level], [-18148, v.cursor], [-18342, v.last], [-15296, 0x3333],
      [-18312, 0x4444], [-10918, 0x5555], [-10920, 0x6666], [-10896, 0], [-18604, v.dly]] as const) m.w16(A4 + d, w);
    (v.orderA as number[]).forEach((w, k) => m.w16(A4 - 15330 + 2 * k, w));
    (v.picks as number[]).forEach((w, k) => m.w16(A4 - 10916 + 2 * k, w));
    Buffer.from(v.trans, 'hex').forEach((b, k) => m.w8(A4 - 18290 + k, b));
  }
  m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, 5);
  const rng = new W6Rng(v.rng);
  const fx: Effect[] = [];
  const junk = [...((v.junk as number[] | undefined) ?? [])];
  const g = optionsMenu({ s, ws, m, a4: A4, msg, random: (n: number) => rng.random(n), fx, ...(p2 ? { junk: () => junk.shift() ?? 0 } : { stub: new Set(['search', 'open', 'order'] as const) }) });
  const ev: any[] = v.events;
  let e = 0;
  const waits: { pic: string; regions: number[][] }[] = [];
  const log: unknown[][] = [];
  let seen = 0;
  const hex = (a: number, n: number) => Buffer.from(Array.from({ length: n }, (_, k) => m.u8(a + k))).toString('hex');
  const drain = () => {
    for (; seen < fx.length; seen++) {
      const [n, a] = fx[seen]!;
      const h = (k: number) => parseInt(a.slice(4 * k, 4 * k + 4), 16);
      if (n === 'jt-32634') log.push(['sound', h(0)]);
      else if (n === 'jt-32358') log.push(['view']);
      else if (n === 'LAB_06D1') log.push(['search']);
      else if (n === 'LAB_071B') log.push(['open']);
      else if (n === 'LAB_07EF') log.push(['order']);
      else if (n === 'jt-32352') log.push(['edit']);
      else if (n === 'ptr') log.push(['ptr', h(0)]);
      else if (n === 'LAB_0784') log.push(['delay', h(0)]);
      else if (n === 'LAB_0751') log.push(['box', h(0)]);
      else if (n === 'write') log.push(['write', sha(Buffer.from(hex(A4 - 30310, HDR_SIZE), 'hex')), m.u16(A4 - 29830)]);
    }
  };
  for (let r = g.next(); !r.done;) {
    drain();
    const w: OptWait = r.value;
    if (w.kind !== 'input') {
      const x = ev[e++];
      if (!x || !('s' in x)) break;
      log.push(w.kind === 'lock' || w.kind === 'force' ? [w.kind, w.who, w.idx, x.s] : [w.kind, x.s]);
      r = g.next({ pick: x.s } as OptInput);
      continue;
    }
    onWait?.(waits.length, s.indices());
    waits.push({ pic: sha(s.indices()), regions: w.regions });
    const x = ev[e];
    if (!x) break;
    e++;
    r = g.next(('k' in x ? { key: x.k } : { click: x.c }) as OptInput);
  }
  drain();
  const P = (i: number) => A4 - 17922 + 432 * i;
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], log,
    partyOut: Array.from({ length: np }, (_, i) => hex(P(i), 0x1b0)),
    globals: (p2 ? GLOBALS2 : GLOBALS).map((d) => m.u16(A4 + d)), longs: LONGS.map((d) => m.u32(A4 + d)),
    effectsOut: Array.from({ length: 11 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
    hdrOut: hex(A4 - 30310, HDR_SIZE), encOut: m.u16(EW),
    ...(p2 ? {
      mazeOut: Array.from({ length: 2048 }, (_, k) => m.u8(ENC + k).toString(16).padStart(2, '0')).join(''),
      entsOut: Array.from({ length: 2048 }, (_, k) => m.u8(ENT + k).toString(16).padStart(2, '0')).join(''),
      transOut: hex(A4 - 18290, 140),
      orderOut: [...Array.from({ length: 6 }, (_, k) => m.u16(A4 - 15330 + 2 * k)), ...Array.from({ length: 6 }, (_, k) => m.u16(A4 - 15318 + 2 * k))],
      picksOut: Array.from({ length: 6 }, (_, k) => m.u16(A4 - 10916 + 2 * k)),
    } : {}),
  };
}
const KEYS = ['events', 'waits', 'final', 'rng_out', 'log', 'partyOut', 'globals', 'longs', 'effectsOut', 'hdrOut', 'encOut', 'mazeOut', 'entsOut', 'transOut', 'orderOut', 'picksOut'] as const;
const ref = (v: any): any => ({ ...Object.fromEntries(KEYS.filter((k) => v[k] !== undefined).map((k) => [k, v[k]])), events: v.events.length });
export function optDiff(v: any, env: Env): string | null {
  try {
    const a: any = optRun(v, env), b = ref(v);
    const k = KEYS.find((x) => b[x] !== undefined && JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    if (!k) return null;
    if (k === 'waits') { const i = a.waits.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.waits[j])); return `waits@${i}/${b.waits.length}(${a.waits.length}) ${JSON.stringify(a.waits[i]?.regions)} vs ${JSON.stringify(b.waits[i]?.regions)}`; }
    if (k === 'log') return `log ${JSON.stringify(a.log)} vs ${JSON.stringify(b.log)}`;
    if (k === 'globals') return `globals ${JSON.stringify(a.globals)} vs ${JSON.stringify(b.globals)}`;
    return `${k} ${JSON.stringify(a[k]).slice(0, 200)} vs ${JSON.stringify(b[k]).slice(0, 200)}`;
  } catch (x) { return String((x as Error).stack ?? x).split('\n').slice(0, 4).join(' | '); }
}
export const same = (v: any, env: Env) => optDiff(v, env) === null;
