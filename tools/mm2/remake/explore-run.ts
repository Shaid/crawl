/**
 * The explore commands' TypeScript ports (`tools/mm2/explore.ts`, inventory phase M3) run by the engine's 'command' mode, in place of the 68000 interpreter
 * (inventory R1): the port runs on a copy of the memory with the keys so far, draws into the oracle's cell model (`GfxPages`, the views replay its `log`), and
 * stops at the first key it has no answer for with the wait's name (`ctx`), which the remaster reads (`sheet-wait.ts`, R9 retired). No interpreter module is
 * reachable from here (`runtime-guard.test.ts`).
 */
import { GfxPages, RP0, RP1, type GfxOp } from '../gfx-pages.ts';
import { TextLayer } from '../textlayer.ts';
import type { FeText } from '../rules9.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { g, type Mem } from '../rules-mem.ts';
import { type Xp, optionsScreen, exchangeCmd, dismissCmd } from '../explore.ts';
import { viewCmd } from '../sheet.ts';

/** the explore routines that run as ports (by the dispatch's call names, engine.ts `EXPLORE_CMD`) */
export const PORTED: Record<string, (X: Xp, args: number[]) => number> = {
  controls: X => optionsScreen(X),
  exchange: X => exchangeCmd(X),
  dismiss: X => dismissCmd(X),
  view: (X, a) => viewCmd(X, a[0] ?? 0x51),
};
/** what a port hands to the host's routine for a call it does not port (`Xp.sub`: the sheet's spell dispatcher CODE+0xCD90) */
export interface PortSub {
  mem: Mem; pages: GfxPages; calls: [string, number[]][]; blits: [number, number, number, number][];
  key(ctx: string): number; onCall?(n: string, a: number[]): void; handles: number;
}
export interface PortRun {
  ops: GfxOp[];
  stop: 'key' | 'done' | 'error';
  calls: [string, number[]][];
  /** keys consumed */
  used: number;
  /** the wait the routine stopped at (`stop === 'key'`) */
  ctx?: string;
  error?: string;
  ret?: number;
  blits: [number, number, number, number][];
  /** at a wait inside the typed-number reader CODE+0x3EE0 (`sheet.ts` `typedNumberX`): its keys so far and its maxlen */
  line?: { keys: number[]; max: number };
}
class Wait extends Error { ctx: string; constructor(ctx: string) { super(ctx); this.ctx = ctx; } }

const exes = new WeakMap<Uint8Array, FeText>();
/** the executable's strings, read at run time from the user's `mm2` */
export function exeText(exe: Uint8Array): FeText {
  let t = exes.get(exe);
  if (!t) { const e = new Mm2Exe(exe); t = { pea: s => e.peaString(s), ovl: s => e.ovlPea(s), code: a => e.cstr(a - 0x100000) }; exes.set(exe, t); }
  return t;
}

/** the port `name` on `mem` (its writes are the routine's: run it on a copy to replay) with `keys`; `onCall` sees the host calls as they are made */
export function runPort(exe: Uint8Array, mem: Mem, name: string, args: number[], keys: number[], onCall?: (n: string, a: number[]) => void,
  sub?: (off: number, args: number[], h: PortSub) => number): PortRun {
  const pages = new GfxPages(); pages.log = [];
  const calls: [string, number[]][] = [], blits: [number, number, number, number][] = [];
  const t = new TextLayer(mem, { pages: null, calls, onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); } });
  if (mem.r32(g(-31302)) === 0) t.setupScreen(RP0, RP1);
  t.h.pages = pages;
  let i = 0;
  const X: Xp = {
    m: mem, t, s: exeText(exe),
    io: {
      key: ctx => { if (i >= keys.length) throw new Wait(ctx); return keys[i++] & 0xffff; },
      call: (n, a) => { calls.push([n, a]); onCall?.(n, a); },
    },
  };
  if (sub) X.sub = (off, a) => {
    const h: PortSub = { mem, pages, calls, blits, key: ctx => X.io.key(ctx), ...(onCall ? { onCall } : {}), handles: t.handles };
    try { return sub(off, a, h); } finally { t.handles = h.handles; }
  };
  try {
    const ret = PORTED[name](X, args);
    return { ops: pages.log, stop: 'done', calls, used: i, ret, blits };
  } catch (e) {
    if (e instanceof Wait) return { ops: pages.log, stop: 'key', calls, used: i, ctx: e.ctx, blits, ...(X.line ? { line: { keys: [...X.line.keys], max: X.line.max } } : {}) };
    return { ops: pages.log, stop: 'error', calls, used: i, error: String(e), blits };
  }
}
