/**
 * The interpreter runs of the overlay dispatcher / handlers and the town service flows that the recorded vectors replay (rules_oracle/ovr.py and
 * units_shops.py stub sets): oracle / test helpers, moved out of ovr.ts (2026-12-08) so that the run-time modules importing ovr.ts no longer reach the
 * interpreter (the run-time rule, docs/remake-architecture.md "Original code at run time"; guard tools/mm1/__tests__/runtime-guard.test.ts).
 */
import { X86, type StubDef } from './x86.ts';
import type { Mem } from './rules-mem.ts';

// ---- stub set (identical to rules_oracle/ovr.py LEAVES/TERMINALS) ----
type M = X86;
const A = (name: string, args?: (m: M) => number[]): StubDef => ({ name, args });
const t3 = (m: M) => [m.r16(0x3bd4), m.r8(0x3bc3), m.r8(0x3bc4)];
export function stubTable(keys: number[], kbk: number): Map<number, StubDef> {
  const s = new Map<number, StubDef>();
  const put = (off: number, d: StubDef) => s.set(off, d);
  put(0x4009, A('ptext', m => [m.r16(0x3bd4), m.r8(0x3bdc), m.r8(0x3bdd)])); put(0x40e1, A('ph2', t3)); put(0x40d6, A('ph2one', m => [m.ax & 255, m.r8(0x3bc3), m.r8(0x3bc4)]));
  put(0x1ab3, A('noises', m => [m.ax & 255])); put(0x1ad6, A('dosound', m => [m.ax]));
  put(0xdc19, A('treaspix', m => [m.bx])); put(0xdc16, A('loadcas')); put(0xdc1c, A('monstpix', m => [m.bx]));
  for (const [n, o] of [['clrbtm2', 0x43a8], ['clrall7', 0x4361], ['setgraph', 0x43fd], ['pnames', 0x4118], ['draw', 0xf45], ['resgrph', 0x45f7], ['clrtext4', 0x43ba], ['home', 0x43e6],
    ['clr13to19', 0x439b], ['delayt', 0x8377], ['loadgo', 0x511f], ['blacks', 0x2196], ['food', 0x1df3], ['tavern', 0x2544], ['temple', 0x1f2d], ['training', 0x1b08], ['encounter', 0x2f87],
    ['wait1', 0x4cd6]] as [string, number][]) put(o, A(n));
  put(0x509d, A('loadnext', m => [m.ax & 255, m.bx, m.bp, m.r8(0x3c38), m.r8(0x3c39)]));
  put(0x5123, A('retfmaze', m => [m.ax & 255])); put(0x276c, A('statue', m => [m.bp]));
  put(0x4cdc, A('inwait', m => [m.ax & 255])); put(0x46cb, A('getinfo', m => [m.ax & 255]));
  let ki = 0;
  put(0x4582, { name: 'wait_', args: () => [keys[ki++] ?? 0x1b], fn: m => { m.ax = (m.ax & 0xff00) | m.calls[m.calls.length - 1][1][0]; } });
  let kn = 0;
  put(0x306, { name: 'mykbhit', args: () => [++kn <= kbk ? 0 : 0xff], fn: m => { m.ax = (m.ax & 0xff00) | m.calls[m.calls.length - 1][1][0]; } });
  return s;
}

export function codeMap(code: Record<string, string>): Map<number, number[]> {
  const c = new Map<number, number[]>();
  for (const [k, h] of Object.entries(code)) c.set(Number(k), [...Buffer.from(h, 'hex')]);
  return c;
}

export interface RunOut { m: X86; stop: number }
/** Execute the dispatcher (or any CS offset) with recorded code and the stub set, on `mem` (a StrictMem over the vector's footprint). */
export function runOverlay(mem: Mem, code: Record<string, string>, ip: number, keys: number[], kbk: number, stops: number[] = [], wrong?: 'noCarryIn', fetch?: (ip: number) => number[]): RunOut {
  const stubs = stubTable(keys, kbk);
  const m = new X86({ mem, code: fetch ? undefined : codeMap(code), fetch, stubs, stops, wrong });
  m.run(ip);
  return { m, stop: m.stop };
}

// ---- town service flows (food 0x1DF3, blacks 0x2196, temple 0x1F2D, tavern 0x2544, training 0x1B08): same stub set as units_shops.py ----
export function townStubs(keys: number[]): Map<number, StubDef> {
  const s = new Map<number, StubDef>();
  const put = (off: number, name: string, args?: (m: M) => number[]) => s.set(off, { name, args });
  put(0x40e1, 'ph2', t3); put(0x4009, 'ptext', m => [m.r16(0x3bd4), m.r8(0x3bdc), m.r8(0x3bdd)]);
  put(0x3fff, 'cout', m => [m.ax & 255]); put(0x4030, 'pdec', m => [m.r8(0x3c14)]); put(0x1ab3, 'noises', m => [m.ax & 255]); put(0x1ad6, 'dosound', m => [m.ax]);
  for (const [o, n] of [[0x43ba, 'clrtext4'], [0x4384, 'clr40'], [0x4361, 'clrall7'], [0x43fd, 'setgraph'], [0x4118, 'pnames'], [0x45f7, 'resgrph'], [0x8377, 'delayt'], [0x7636, 'gatgold'],
    [0x6cfd, 'btmview'], [0xc3ad, 'treas'], [0x83f0, 'namestxt'], [0x439b, 'clr13to19'], [0x661, 'machdelay'], [0x511f, 'loadgo'], [0x6d1b, 'ddal'], [0x6555, 'alldead'], [0x74b6, 'backview'], [0x6e46, 'getviewo'], [0x832b, 'esctext'], [0x835f, 'pall'], [0x43c7, 'clr2024']] as [number, string][]) put(o, n);
  put(0x2461, 'delay', m => [m.bx]); put(0xdc19, 'treaspix', m => [m.bx]); put(0x837a, 'dl1', m => [m.bx]); put(0xc5ad, 'puttoscr', m => [m.ax & 255, m.cx, m.dx]);
  let ki = 0;
  s.set(0x4582, { name: 'wait_', args: () => [keys[ki++] ?? 0x1b], fn: m => { m.ax = (m.ax & 0xff00) | m.calls[m.calls.length - 1][1][0]; } });
  return s;
}
/** extra leaves of the terminal-screen units (getinfo / statue / loadnext): these run for real inside the older town flows, so they are stubbed only here */
const SCR_ENTRIES: number[] = [0x46cb, 0x276c, 0x509d, 0x7636];
export function runTown(mem: Mem, code: Record<string, string>, entry: number, keys: number[], wrong?: 'noCarryIn', regs?: Record<string, number>, fetch?: (ip: number) => number[]): X86 {
  const stubs = townStubs(keys);
  if (SCR_ENTRIES.includes(entry)) {
    for (const [o, n] of [[0x246b, 'clear7'], [0x1c, 'ovloader'], [0x128c, 'getshape'], [0x42ca, 'clrp2'], [0x4200, 'pcomand'], [0x418f, 'pnames2'], [0xf45, 'draw']] as [number, string][]) stubs.set(o, { name: n });
    stubs.set(0x142, { name: 'readmaze', args: m => [m.r16(0x138)] });
  }
  if (entry === 0x7636) stubs.delete(0x7636);   // the unit runs gatgold itself
  const m = new X86({ mem, code: fetch ? undefined : codeMap(code), fetch, stubs, wrong });
  if (regs) Object.assign(m, Object.fromEntries(Object.entries(regs).filter(([k]) => ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'].includes(k))));
  m.run(entry);
  return m;
}

