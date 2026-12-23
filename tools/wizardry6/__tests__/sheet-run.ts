/** The run of sheet.test.ts (kept apart so a script can replay one vector): see that file. */
import { createHash } from 'node:crypto';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen, statusTablesFrom } from '../screen.ts';
import { reviewState, type SheetWait } from '../sheet.ts';
import { levelUpState } from '../levelup.ts';
import type { SheetClassTables } from '../sheet-edit.ts';
import type { EquipTables } from '../equip.ts';
import type { MenuInput } from '../combat-menu.ts';
import { inputOf } from './screen-vec.ts';

const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
export const GLOBALS = [-18610, -18608, -15304, -15302, -9066, -15306, -10596, -18598, -9760];
export interface Env {
  files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined; data?: Uint8Array;
  /** the class tables of the user's Bane (retail vectors; the synthetic ones carry their own) */
  equip?: () => EquipTables; ac?: Uint8Array;
  /** the skill-page and profession strings of the user's Bane (retail vectors) */
  classes?: () => SheetClassTables;
}
/** the harness stores each string per case in a list */
const classTables = (t: any): SheetClassTables => ({
  skillAvail: t.skillAvail, prof: t.prof.map((x: string[]) => x[0]), raceLim: t.raceLim.map((x: string[]) => x[0]), classMin: t.classMin.map((x: string[]) => x[0]),
});

export function sheetRun(v: any, env: Env, onWait?: (k: number, pic: Uint8Array) => void) {
  const msg = env.msg(v);
  const tables = env.tables(v);
  const inp = inputOf(v, env.files, tables, msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  if (env.data) env.data.forEach((b, k) => { if (b) m.w8(A4 - 0x7ffe + k, b); });
  tables.forEach((x, k) => m.w16(A4 - 30602 + 2 * k, x));
  const np = v.party.length;
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)));
  inp.party.forEach((p, i) => m.w16(A4 - 15318 + 2 * i, p.pos));
  (v.stack as number[]).forEach((b, k) => m.w8(A4 - 31716 + k, b));
  (v.pens as number[]).forEach((w, k) => m.w16(A4 - 31916 + 2 * k, w));
  (v.recipes as number[]).forEach((w, k) => m.w16(A4 - 30570 + 2 * k, w));
  m.w16(A4 - 18604, v.dly);
  m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, v.state ?? 0x11); m.w16(A4 - 18608, v.state2); m.w16(A4 - 15304, v.member); m.w16(A4 - 15302, 0x7777);
  m.w16(A4 - 10596, 0x1234);
  const bytes = (at: number, hex: string) => Buffer.from(hex, 'hex').forEach((b, k) => m.w8(A4 + at + k, b));
  if (v.spells !== undefined) bytes(-31698, v.spells);
  if (v.pagePen !== undefined) m.w16(A4 - 31918, v.pagePen);
  (v.effects as number[]).forEach((w, k) => m.w16(A4 - 18138 + 2 * k, w));
  m.w16(A4 - 18340, v.level); m.w16(A4 - 9760, v.target);
  bytes(-18290, v.trans); bytes(-30310, v.pers);
  const rng = new W6Rng(v.rng);
  const fx: Effect[] = [];
  const items = new Map<number, Uint8Array>(Object.entries<string>(v.items).map(([k, h]) => [Number(k), Uint8Array.from(Buffer.from(h, 'hex'))]));
  const ac = v.ac !== undefined ? Uint8Array.from(Buffer.from(v.ac, 'hex')).filter((b) => b !== 0) : env.ac!;
  const ctx = {
    s, ws, m, a4: A4, rng, msg, fx, tables: statusTablesFrom(tables), item: (id: number) => items.get(id) ?? new Uint8Array(74),
    equip: () => v.eq ?? env.equip!(), acOpen: ac, classes: () => (v.strings ? classTables(v.strings) : env.classes!()),
    wport: [1, 2, 3].map((k) => env.files[`wport${k}.ega`]!), xp: (cls: number) => v.xp[cls] as number[],
  };
  if (v.state === 0x16) m.w16(A4 - 10596, 0xffff);
  const g = v.state === 0x16 ? levelUpState(ctx) : reviewState(ctx);
  const ev: any[] = v.events;
  let e = 0;
  const waits: { pic: string; regions: number[][] }[] = [];
  const regions = () => {
    const out: number[][] = [];
    for (let k = 0; k < 40; k++) { const a = A4 - 18592 + 4 * k; if (m.u8(a) === 0xff) break; out.push([0, 1, 2, 3].map((j) => m.u8(a + j))); }
    return out;
  };
  for (let r = g.next(); !r.done;) {
    const w: SheetWait = r.value;
    onWait?.(waits.length, s.indices());
    waits.push({ pic: sha(s.indices()), regions: regions() });
    const x = ev[e];
    if (!x) break;
    e++;
    r = g.next(('k' in x ? { key: w.kind === 'line' ? upper(x.k) : x.k } : { click: x.c }) as MenuInput);
  }
  s.flush();
  const log = fx.map(([n, a]) => {
    const h = a ? parseInt(a, 16) : 0;
    if (n === 'jt-32634') return ['sound', h];
    if (n === 'LAB_005E') return ['delay', h];
    return [n];
  });
  const P = (i: number) => A4 - 17922 + 432 * i;
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], log,
    partyOut: Array.from({ length: np }, (_, i) => sha(Uint8Array.from({ length: 0x1b0 }, (_, k) => m.u8(P(i) + k)))),
    globals: GLOBALS.map((d) => m.u16(A4 + d)),
    effectsOut: Array.from({ length: 12 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
    flagsOut: [-18290, -30310].map((at) => sha(Uint8Array.from({ length: 140 }, (_, k) => m.u8(A4 + at + k)))),
  };
}
const upper = (k: number) => (k >= 0x61 && k < 0x80 ? k & 0xdf : k);
const KEYS = ['events', 'waits', 'final', 'rng_out', 'log', 'partyOut', 'globals', 'effectsOut', 'flagsOut'] as const;
const ref = (v: any): any => ({ ...Object.fromEntries(KEYS.map((k) => [k, v[k]])), events: v.events.length });
export function sheetDiff(v: any, env: Env): string | null {
  try {
    const a: any = sheetRun(v, env), b = ref(v);
    const k = KEYS.find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    if (!k) return null;
    if (k === 'waits') { const i = a.waits.findIndex((w: any, j: number) => JSON.stringify(w) !== JSON.stringify(b.waits[j])); return `waits@${i}/${b.waits.length}(${a.waits.length}) ${JSON.stringify(a.waits[i])} vs ${JSON.stringify(b.waits[i])}`; }
    return `${k} ${JSON.stringify(a[k]).slice(0, 200)} vs ${JSON.stringify(b[k]).slice(0, 200)}`;
  } catch (x) { return String((x as Error).stack ?? x).split('\n').slice(0, 4).join(' | '); }
}
export const same = (v: any, env: Env) => sheetDiff(v, env) === null;
