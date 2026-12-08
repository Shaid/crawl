/**
 * Register / flag check of the screen ports at every call a recorded run makes (`rt-port-mm1-ega-draw`): the run executes the routines from the image;
 * at each ported routine's entry the port runs on a copy (an overlay over the run's memory, a clone of the video) and its outgoing registers and flags
 * (`Scr.out`, else the entry values: what a substituted stub leaves) are compared with the interpreter's where the routine returns (or, for `draw` /
 * `resfrinn`, where it falls into `stclr` / `draw`). A port whose registers equal the routine's at every call can stand in for it in any run.
 */
import type { X86 } from '../x86.ts';
import type { Mem } from '../rules-mem.ts';
import type { Mm1Video } from '../remake/video.ts';
import { Scr } from '../screen.ts';
import { PORTS } from './port-stubs.ts';

const REGS = ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const;
/** a routine that does not return: where the interpreter continues after it, and the stack offset there (0 = same SP as at entry) */
const FALLS: Record<string, number> = { draw: 0x11d3, resfrinn: 0xf45 };

export interface RegDiff { name: string; at: number; reg: string; port: number; image: number }

class Overlay implements Mem {
  readonly w = new Map<number, number>();
  readonly base: Mem;
  constructor(base: Mem) { this.base = base; }
  r8(a: number) { return this.w.get(a) ?? this.base.r8(a); }
  r16(a: number) { return this.r8(a) | (this.r8(a + 1) << 8); }
  w8(a: number, v: number) { this.w.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
}

/** install the observers on `x`; the returned list fills as the run goes; `hits` counts the checked calls per routine */
export function watchPortRegs(x: X86, video: Mm1Video, names: Set<string>, pix?: { wallpix?: Uint8Array; monpix?: Uint8Array }, readpix?: (x: X86) => void) {
  const diffs: RegDiff[] = [], hits = new Map<string, number>();
  const xw = x as unknown as { watch?: Map<number, (x: X86) => void> };
  const watch = xw.watch ?? new Map<number, (x: X86) => void>();
  xw.watch = watch;
  const xf = x as unknown as { cf: number; zf: number; sf: number; of: number };
  const pending = new Map<number, { spAt: number; check: (y: X86) => void }[]>();
  for (const [a, [name, port]] of Object.entries(PORTS)) {
    if (!names.has(name)) continue;
    const entry = Number(a);
    const prev = watch.get(entry);
    watch.set(entry, xx => {
      prev?.(xx);
      const sp = xx.sp, ret = FALLS[name] ?? xx.r16(sp), spAt = FALLS[name] !== undefined ? sp : sp + 2;
      const m = new Overlay(xx.mem), v = video.clone();
      const s = new Scr({ m, seg: v.seg, out: v.out, calls: [], pix, readpix: readpix ? () => {
        // the run's own readpix_ stub writes the synthetic picture into memory: run it on the overlay
        const mx = { mem: m, r16: (q: number) => xx.r16(q), sp: xx.sp } as unknown as X86; readpix(mx);
      } : undefined });
      const saved = { regs: REGS.map(r => xx[r]), f: [xf.cf, xf.zf, xf.sf, xf.of] };
      try { port(s, Object.assign(Object.create(Object.getPrototypeOf(xx)), xx, { push: () => {} }) as X86); } catch (e) { diffs.push({ name, at: entry, reg: `threw ${(e as Error).message}`, port: 0, image: 0 }); return; }
      const pred = REGS.map((r, i) => s.out[r] ?? saved.regs[i]);
      if (s.out.al !== undefined) pred[0] = (pred[0] & 0xff00) | s.out.al;
      const pf = s.out.f ?? saved.f;
      const steps0 = xx.steps;
      const list = pending.get(ret) ?? [];
      if (!pending.has(ret)) {
        pending.set(ret, list);
        const prevR = watch.get(ret);
        watch.set(ret, y => {
          prevR?.(y);
          // every pending call whose stack matches returns here (a routine that falls into another, `cout` into `ptext`, returns with it)
          for (let i = list.length - 1; i >= 0; i--) if (list[i].spAt === y.sp) list.splice(i, 1)[0].check(y);
        });
      }
      list.push({ spAt, check: (y: X86) => {
        hits.set(name, (hits.get(name) ?? 0) + 1);
        // the interpreter counted the entry instruction before this observer ran (steps0 includes it) and the instruction at the return address before the check
        const n = y.steps - steps0;
        if (n !== s.n) diffs.push({ name, at: entry, reg: 'steps', port: s.n, image: n });
        REGS.forEach((r, i) => { if (pred[i] !== y[r]) diffs.push({ name, at: entry, reg: r, port: pred[i], image: y[r] }); });
        const yf = y as unknown as { cf: number; zf: number; sf: number; of: number };
        ['cf', 'zf', 'sf', 'of'].forEach((f, i) => { if (pf[i] !== yf[f as 'cf']) diffs.push({ name, at: entry, reg: f, port: pf[i], image: yf[f as 'cf'] }); });
      } });
    });
  }
  return { diffs, hits };
}
