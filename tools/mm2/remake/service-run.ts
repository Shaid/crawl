/**
 * The town services' screens of event opcode 0x0E as TypeScript ports (`tools/mm2/services.ts`, inventory phase M4) run by the engine's 'service' mode, in place of
 * the 68000 interpreter (inventory R4, retired): the port runs from the service's entry on a copy of the memory with the answers so far (keys, and typed numbers
 * either as whole answers or as the reader's raw keys), draws into the oracle's cell model (`GfxPages`, the views replay its `log`) and stops at the first answer it
 * has no value for, naming the wait (`ctx`). The service's state is the engine's own (rules8 / rules12); this run is for the picture. No interpreter module is
 * reachable from here (`runtime-guard.test.ts`): the view redraw CODE+0x53A0 the services' cleanup calls is the host's `view` (engine.ts, inventory R5).
 */
import { GfxPages, RP0, RP1, type GfxOp } from '../gfx-pages.ts';
import { TextLayer } from '../textlayer.ts';
import { g, type Mem } from '../rules-mem.ts';
import type { Xp } from '../explore.ts';
import { SERVICE_PORT } from '../services.ts';
import { exeText, type PortSub } from './explore-run.ts';

/** the oracle unit of a service (engine names of rules8 / rules12) */
export const serviceUnit = (name: string) => (name === 'training' ? 'pictrain' : `pic${name}`);

export interface SvcRun {
  ops: GfxOp[];
  /** why the port stopped: a key or a typed number the answers do not hold, its battle, the end, or an error */
  stop: 'key' | 'line' | 'battle' | 'done' | 'error';
  calls: [string, number[]][];
  /** answers consumed */
  used: number;
  ctx?: string;
  error?: string;
}
class Stop extends Error { why: SvcRun['stop']; ctx?: string; constructor(why: SvcRun['stop'], ctx?: string) { super(why); this.why = why; this.ctx = ctx; } }
const lineNumber = (l: number[]) => { const v = parseInt(String.fromCharCode(...l).trim(), 10); return Number.isFinite(v) ? v & 0xffff : 0; };

/**
 * Run the port of service `name` (argument `arg`) on `mem` (a copy: it is changed) with `answers` (numbers = keys; number arrays = whole typed numbers, unless
 * `real`: then the typed-number reader runs as a port and takes the raw keys). `strdat` = the user's str.dat. `view(h)` runs the view redraw for the cleanup.
 */
export function runServicePort(exe: Uint8Array, mem: Mem, name: string, arg: number, answers: (number | number[])[], strdat: Uint8Array | undefined, real: boolean,
  view?: (h: PortSub) => number): SvcRun {
  const port = SERVICE_PORT[serviceUnit(name)];
  if (!port) return { ops: [], stop: 'error', calls: [], used: 0, error: `no port for service ${name}` };
  const pages = new GfxPages(); pages.log = [];
  const calls: [string, number[]][] = [], blits: [number, number, number, number][] = [];
  const t = new TextLayer(mem, { pages: null, calls, onBlit: (h, c, x, y) => { blits.push([h, c, x, y]); } });
  if (mem.r32(g(-31302)) === 0) t.setupScreen(RP0, RP1);
  t.h.pages = pages;
  let i = 0;
  const X: Xp = {
    m: mem, t, s: exeText(exe),
    io: {
      key: ctx => { const a = answers[i]; if (typeof a !== 'number') throw new Stop('key', ctx); i++; return a & 0xffff; },
      call: (n, a) => { calls.push([n, a]); },
    },
    battle: () => { throw new Stop('battle'); },
    file: n => (/str\.dat$/i.test(n) ? strdat ?? null : null),
  };
  if (!real) X.num = () => { const a = answers[i]; if (!Array.isArray(a)) throw new Stop('line'); i++; return lineNumber(a); };
  if (view) X.view = () => {
    const h: PortSub = { mem, pages, calls, blits, key: () => { throw new Error('a key inside the view redraw'); }, handles: t.handles };
    try { return view(h); } finally { t.handles = h.handles; }
  };
  try {
    port(X, arg);
    return { ops: pages.log, stop: 'done', calls, used: i };
  } catch (e) {
    if (e instanceof Stop) return { ops: pages.log, stop: e.why === 'key' && X.line ? 'key' : e.why, calls, used: i, ...(e.ctx ? { ctx: e.ctx } : {}) };
    return { ops: pages.log, stop: 'error', calls, used: i, error: String(e) };
  }
}
