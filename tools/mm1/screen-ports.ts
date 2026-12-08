/**
 * The screen-layer ports (screen.ts) as stand-ins for their routines inside a run of the game's code (`rt-port-mm1-ega-draw`, inventory phase P2): a stub at
 * each ported routine's entry runs the port on the run's memory, video and port log, logs the stubbed leaves the port calls into the run's call log (its own
 * entry is removed), sets the registers and flags the routine leaves (`Scr.out`; a register the port does not name keeps its value, as the routine saves it
 * or does not touch it), puts the routine's instruction count on the run's step count and timer clock, and continues where the routine would: a return (most),
 * `stclr` 0x11D3 for `draw` (which falls into it), `draw` for `resfrinn` (which jumps to it).
 * Evidence: every recorded whole run (rtview, rtview5, rtbattle, rtdead, rtexplore, rtname, rtgate, rttrap) stays strictly equal with all of them in place, and
 * the registers and flags of every call those runs make equal the routine's (tools/mm1/__tests__/screen-port.test.ts, port-regs.ts).
 */
import type { X86, StubDef } from './x86.ts';
import { Scr, type RtText } from './screen.ts';

type Port = (s: Scr, x: X86) => void;
export interface PortVideo { seg(s: number): { r8(o: number): number; w8(o: number, v: number): void } | undefined }

/** entry -> port (the ported routines, tools/mm1/screen.ts) */
export const PORTS: Record<number, [string, Port]> = {
  0xbcc: ['puts', s => s.puts()],
  0x40e1: ['ph2', s => s.ph2()], 0x40ce: ['ph1', s => s.ph1()], 0x40f4: ['ph3', s => s.ph3()],
  0x40d6: ['ph2one', (s, x) => s.ph2one(x.ax & 0xff)], 0x40c3: ['ph1one', (s, x) => s.ph1one(x.ax & 0xff)], 0x40e9: ['ph3one', (s, x) => s.ph3one(x.ax & 0xff)],
  0x4009: ['ptext', s => s.ptext()], 0x3fff: ['cout', (s, x) => s.cout(x.ax & 0xff)], 0x4030: ['pdec', s => s.pdec()],
  0x42ca: ['clrp2', s => s.clrp2()], 0x42c3: ['clrp1', s => s.clrp1()], 0x42bc: ['clrp12', s => s.clrp12()],
  0x4361: ['clrall7', s => s.clrall7()], 0x4364: ['clrall72', s => s.clrall72()], 0x4377: ['clr1719b', s => s.clr1719b()], 0x4384: ['clr40', s => s.clr40()],
  0x439b: ['clr13to19', s => s.clr13to19()], 0x43a8: ['clrbtm2', s => s.clrbtm2()], 0x43ba: ['clrtext4', s => s.clrtext4()], 0x43c7: ['clr2024', s => s.clr2024()],
  0x43e6: ['home', s => s.home()], 0x445e: ['outline', s => s.outline()], 0xdbe8: ['settext', s => s.settext()], 0xdbfe: ['colorset', s => s.colorset()],
  0x43fd: ['setgraph', s => s.setgraph()], 0x98a: ['to_ega', s => s.toEga()], 0x120d: ['scrn', s => s.scrn()],
  0xd5b: ['getod', (s, x) => { x.ax = (x.ax & 0xff00) | s.getod(x.bx); }],
  0xda7: ['plot', s => s.plot()],
  0x4118: ['pnames', s => s.pnames()], 0x418f: ['pnames2', s => s.pnames2()], 0x4200: ['pcomand', s => s.pcomand()], 0x8e8: ['buildega', s => s.buildega()],
  0x50af: ['loadmsg', s => s.loadMsg()], 0x4639: ['loadtype', s => s.loadtype()], 0x128c: ['getshape', s => s.getshape()],
  0x246b: ['clear7', s => s.clear7()],
  0xdc16: ['loadcas', s => s.loadcas()], 0xdc19: ['treaspix', (s, x) => s.treaspix(x.bx)], 0xdc1c: ['monstpix', (s, x) => s.monstpix(x.bx)],
  // P3: the battle screen's display routines
  0xc5ad: ['puttoscr', (s, x) => s.puttoscr(x.ax & 0xff, x.cx & 0xff, x.dx & 0xff)],
  0xbf94: ['escl', s => s.escl()], 0xbf8e: ['escleft', s => s.escleft()], 0xbfd1: ['clropt', s => s.clropt()], 0xbfe9: ['clragone', s => s.clragone()],
  0xc219: ['delay', (s, x) => s.delay(x.ax, x.bx, x.bp)],
  0xb6ce: ['pdatal', s => s.pdatal()], 0xb776: ['pround', s => s.pround()], 0xb79f: ['pnums', s => s.pnums()], 0xb892: ['pinit', s => s.pinit()],
  0xb958: ['pmonst', s => s.pmonst()], 0xba6b: ['pmonname', (s, x) => s.pmonname(x.bp)], 0xbb02: ['pcharn', s => s.pcharn()], 0xbd9a: ['pcharco', s => s.pcharco()],
  0x45eb: ['resfrinn', (s, x) => { s.resfrinn(); x.push(0xf45); }],
  0xf45: ['draw', (s, x) => { s.draw(x.bp); x.push(0x11d3); }],
};

export interface PortOpts {
  /** only these (by name); all when absent */
  names?: Set<string>;
  pix?: { wallpix?: Uint8Array; monpix?: Uint8Array };
  /** replace the routines even where the stub map already has a stub (tests that substitute over a recorded stub set) */
  over?: boolean;
  /** the text log (`puts` as the runtime logs it); `quiet(x)` = the call is screen furniture (the runtime's stack test) */
  texts?: RtText[];
  quiet?: (x: X86) => boolean;
  /** put each port's instruction count on the run's steps and timer (the engine's runs: the sound clock) */
  count?: boolean;
  /** the pictures' file reads go through the run's own `readpix_` stub (the recorded runs' synthetic bytes); else from `pix` (the user's files) */
  runReadpix?: boolean;
}

/** install the ports into a run's stub map (where it has no stub at that address, unless `over`); `readpix` = the run's own `readpix_` stub */
export function installScreenPorts(stubs: Map<number, StubDef>, video: PortVideo, o: PortOpts = {}): { hits: Map<string, number> } {
  const hits = new Map<string, number>();
  const rp = stubs.get(0x231);
  for (const [a, [name, port]] of Object.entries(PORTS)) {
    if (o.names && !o.names.has(name)) continue;
    if (!o.over && stubs.has(Number(a))) continue;
    stubs.set(Number(a), { name: `port:${name}`, fn: x => {
      x.calls.pop();
      hits.set(name, (hits.get(name) ?? 0) + 1);
      const xp = x as unknown as { port: (p: number, v: number) => void; intr?: (x: unknown, n: number) => void };
      const s = new Scr({ m: x.mem, seg: video.seg, out: (p, v) => xp.port(p, v), int: (n, ah) => xp.intr?.({ ax: ah << 8 }, n), calls: x.calls, pix: o.pix,
        readpix: o.runReadpix && rp?.fn ? () => rp.fn!(x) : undefined, texts: o.texts && !o.quiet?.(x) ? o.texts : undefined,
        leaf: (addr, lname, regs) => {
          // the run's own stub for the leaf (its frames / sound clock), with the registers the routine calls it with
          const st = stubs.get(addr), ax = x.ax, dx = x.dx;
          if (regs.ax !== undefined) x.ax = regs.ax;
          if (regs.dx !== undefined) x.dx = regs.dx;
          if (st) { x.calls.push([st.name, st.args ? st.args(x) : []]); st.fn?.(x); } else x.calls.push([lname, []]);
          x.ax = ax; x.dx = dx;
        } });
      port(s, x);
      for (const r of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (s.out[r] !== undefined) x[r] = s.out[r]!;
      if (s.out.al !== undefined) x.ax = (x.ax & 0xff00) | s.out.al;
      if (s.out.f) { const xf = x as unknown as { cf: number; zf: number; sf: number; of: number }; [xf.cf, xf.zf, xf.sf, xf.of] = s.out.f; }
      if (o.count) {
        x.steps += s.n;
        const t = x.timer;
        if (t) { t.steps += s.n; t.clock += s.n * t.insn; }
      }
    } });
  }
  return { hits };
}
