/**
 * The screen-layer ports (tools/mm1/screen.ts) substituted into the interpreter's runs of the recorded vectors: a stub at each ported routine's entry runs
 * the port on the same memory (the vector's StrictMem), the same video and the same port log, logs the stubbed leaves the port calls into the run's call
 * log (its own entry is removed), and continues where the routine would: a return (most), `stclr` 0x11D3 for `draw` (which falls into it), `draw` for
 * `resfrinn` (which jumps to it). A recorded whole run that still matches strictly with the ports in place shows each port equal to the routine at every
 * call the run makes (memory footprint, video, ports, call order, and whatever the following code reads of the routine's registers).
 */
import type { X86, StubDef } from '../x86.ts';
import { Scr } from '../screen.ts';
import type { Mm1Video } from '../remake/video.ts';

type Port = (s: Scr, x: X86) => void;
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
  0x45eb: ['resfrinn', (s, x) => { s.resfrinn(); x.push(0xf45); }],
  0xf45: ['draw', (s, x) => { s.draw(x.bp); x.push(0x11d3); }],
};

/** install the ports (all, or the named ones) into a run's stub map; `readpix` = the run's own `readpix_` stub (its synthetic bytes) */
export function installPorts(stubs: Map<number, StubDef>, video: Mm1Video, names?: Set<string>, pix?: { wallpix?: Uint8Array; monpix?: Uint8Array }): { hits: Map<string, number> } {
  const hits = new Map<string, number>();
  const rp = stubs.get(0x231);
  for (const [a, [name, port]] of Object.entries(PORTS)) {
    if (names && !names.has(name)) continue;
    stubs.set(Number(a), { name: `port:${name}`, fn: x => {
      x.calls.pop();
      hits.set(name, (hits.get(name) ?? 0) + 1);
      const xp = x as unknown as { port: (p: number, v: number) => void; intr?: (x: unknown, n: number) => void };
      const s = new Scr({ m: x.mem, seg: video.seg, out: (p, v) => xp.port(p, v), int: (n, ah) => xp.intr?.({ ax: ah << 8 }, n), calls: x.calls, pix,
        readpix: rp?.fn ? () => rp.fn!(x) : undefined });
      port(s, x);
      for (const r of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (s.out[r] !== undefined) x[r] = s.out[r]!;
      if (s.out.f) { const xf = x as unknown as { cf: number; zf: number; sf: number; of: number }; [xf.cf, xf.zf, xf.sf, xf.of] = s.out.f; }
    } });
  }
  return { hits };
}
