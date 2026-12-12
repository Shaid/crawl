/**
 * Screen loads as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, eighth piece; docs/mm1/remake-plan.md "Run-time ports, P4 eighth piece"):
 * - `loadmaze` 0xD35: the key search 0xD71 (AH = BL, AL; BP = area class: the word table DS:0x173, the key table DS:0x17B scanned two bytes at a time; the
 *   colour-set byte DS:0x13C + index -> DS:0x4F14; DS:0x136 = BP >> 1), DS:0x138 = 512 x screen, `readmaze_` (the file layer: the screen's MAZEDATA record ->
 *   DS:0x3CFA, as the runtime's leaf), `ovloader_` (the file layer: `<name>.OVR` -> CS:0xF48F / DS:0xC940, the bss zeroed, a disk load = one held frame of
 *   `LOAD_UNITS`, as the runtime's leaf), then the overlay's own start-up stub (a fixed 62-byte C-runtime stub at the header's entry, the same in all 55 overlays
 *   but for its addresses: it saves the return address, SP, BP, SI and DI in the overlay's data, zeroes the bss, calls the code start - the same six instructions
 *   in all 55: DS:0x134 = 0xF4A1 the dispatcher, DS:0x132 = 0xC940 the overlay data, DS:0x0DA6 = 0 - and returns), `pop ax`, the 0x20-word clear of DS:0x3CB8.
 *   The stub is checked against its template byte for byte and its effect is written here; it is never executed (an overlay whose stub differs is refused).
 * - `loadnext` 0x509D: its message 0x50AF (port), `loadmaze`, `loadtype` (port), `jmp resfrinn` (port), which ends in `jmp draw` (the engine's arrival).
 * - the inn's exit tail 0x64A0 (inn.ts): `mov bp, 1`, `loadmaze`, `loadtype`, `resfrinn`.
 * Counts are the listing's (mm.lst); the image's leaves `readmaze_` / `ovloader_` take no instruction of their own (x86.ts stubs), so neither do they here.
 */
import type { Host } from './battle-driver.ts';
import { callPort, type MlRegs, type MlStop } from './mainloop.ts';
import { grabPlanes, LOAD_UNITS } from './runtime.ts';
import { parseOvr, OVR_CODE, OVR_DATA } from '../ovr.ts';

/** the stack pointer of a run started at an entry (x86.ts `run`: SP0 - 4): every ported caller of `loadmaze` sits at the main loop's level */
export const SP_BASE = (0xfe00 - 4) & 0xffff;   // x86.ts SP0 = 0xFE00 (not imported: the run-time rule keeps the interpreter out of this module)

export const loadDbg: { extra?: { at: number; n: number } } = {};
export const loadCover: Record<string, number> = {};
const hit = (k: string) => { loadCover[k] = (loadCover[k] ?? 0) + 1; };
function I(h: Host, a: number, n: number) { h.charge(n + (loadDbg.extra?.at === a ? loadDbg.extra.n : 0)); }

/** the overlay start-up stub's template: null = an address byte (checked for consistency below) */
const STUB: (number | null)[] = [
  0x8f, 0x06, null, null, 0x59, 0x89, 0x26, null, null, 0x89, 0x2e, null, null, 0x89, 0x36, null, null, 0x89, 0x3e, null, null,
  0xfc, 0xbf, null, null, 0xb9, null, null, 0x2b, 0xcf, 0xd1, 0xe9, 0x74, 0x04, 0x2b, 0xc0, 0xf3, 0xab, 0xe8, null, null,
  0x8b, 0x2e, null, null, 0x8b, 0x26, null, null, 0x8b, 0x36, null, null, 0x8b, 0x3e, null, null, 0x51, 0xff, 0x26, null, null,
];
/** the code start the stub calls: mov ax, 0F4A1h; mov [134h], ax; mov ax, 0C940h; mov [132h], ax; mov byte [0DA6h], 0; ret */
const START = [0xb8, 0xa1, 0xf4, 0xa3, 0x34, 0x01, 0xb8, 0x40, 0xc9, 0xa3, 0x32, 0x01, 0xc6, 0x06, 0xa6, 0x0d, 0x00, 0xc3];

interface StubInfo { ret: number; sp: number; bp: number; si: number; di: number; bss0: number; bss1: number }
/** read the stub's addresses (refusing an overlay whose stub or code start is not the template) */
function stubOf(code: Uint8Array, entry: number, name: string): StubInfo {
  const e = entry - OVR_CODE, c = code.subarray(e, e + STUB.length);
  const bad = () => new Error(`loadmaze: ${name}'s start-up stub is not the standard one`);
  if (c.length !== STUB.length || STUB.some((b, i) => b !== null && c[i] !== b)) throw bad();
  const w = (i: number) => c[i] | (c[i + 1] << 8);
  const s: StubInfo = { ret: w(2), sp: w(7), bp: w(0x0b), si: w(0x0f), di: w(0x13), bss0: w(0x17), bss1: w(0x1a) };
  if (w(0x2b) !== s.bp || w(0x2f) !== s.sp || w(0x33) !== s.si || w(0x37) !== s.di || w(0x3c) !== s.ret) throw bad();
  const start = (entry + 0x29 + w(0x27)) & 0xffff, so = start - OVR_CODE;
  if (so < 0 || START.some((b, i) => code[so + i] !== b)) throw bad();
  return s;
}

/** `call loadmaze` 0xD35 (the `call` counted here) with AL / BL the screen key and BP the area class; `sp` = SP at the `call` */
export function loadmaze(h: Host, r: MlRegs, sp = r.sp ?? SP_BASE): void {
  const m = h.m, f = h.files;
  if (!f) throw new Error('loadmaze: no screen files');
  hit('loadmaze');
  I(h, 0xd35, 1);                                            // call loadmaze
  // 0xD71
  const al = r.ax & 0xff, bl = r.bx & 0xff;
  r.ax = (bl << 8) | al;
  let bp = (r.bp << 1) & 0xffff;
  let bx = m.r16((bp + 0x173) & 0xffff);
  I(h, 0xd35 + 3, 1 + 3);                                    // call 0xD71; mov ah, bl; shl bp, 1; mov bx, [bp+173h]
  for (let g = 0; ; g++) {
    if (g > 0x8000) throw new Error('loadmaze: screen key not in its table');
    I(h, 0xd79, 2);                                          // cmp ax, [bx+17Bh]; je
    if (m.r16((bx + 0x17b) & 0xffff) === r.ax) break;
    bx = (bx + 2) & 0xffff; I(h, 0xd7f, 2);                  // add bx, 2; jmp
  }
  const idx = bx >> 1, dl = m.r8((idx + 0x13c) & 0xffff);
  m.w8(0x4f14, dl); r.dx = (r.dx & 0xff00) | dl;
  bp = bp >> 2;
  I(h, 0xd84, 8);                                            // shr bx; mov dl; mov [4F14h], dl; shl bx; shr bp; shr bp; cmp bp, [136h]; je
  if (bp !== m.r16(0x136)) { hit('class'); m.w16(0x136, bp); I(h, 0xd9a, 3); }   // mov [136h], bp; push bx; pop bx
  I(h, 0xda0, 1);                                            // ret
  r.bp = bp; r.bx = bx;
  // 0xD38
  const name = m.r16((bx + 0x1e9) & 0xffff);
  r.ax = name; r.cx = 8; r.bx = (bx << 8) & 0xffff; m.w16(0x138, r.bx);
  I(h, 0xd38, 5);                                            // mov ax, [bx+1E9h]; push ax; mov cx, 8; shl bx, cl; mov [138h], bx
  // `readmaze_` (the file layer): the 512-byte record at the long DS:0x13A:0x138
  I(h, 0xd46, 1);                                            // call readmaze_
  const off = ((m.r16(0x13a) << 16) | m.r16(0x138)) >>> 0;
  for (let i = 0; i < 0x200; i++) m.w8(0x3cfa + i, f.maze[off + i] ?? 0);
  h.loads.push(off >>> 9);
  // `ovloader_` (the file layer): the overlay named at DS:name
  I(h, 0xd49, 1);                                            // call ovloader_
  let fn = '';
  for (let p = name, i = 0; i < 16; i++) { const c = m.r8(p++ & 0xffff); if (!c) break; fn += String.fromCharCode(c); }
  fn = fn.toUpperCase() + '.OVR';
  const raw = f.ovr(fn);
  if (!raw) throw new Error(`loadmaze: missing overlay ${fn}`);
  const o = parseOvr(fn, raw);
  m.cs.set(o.code, OVR_CODE);
  for (let i = 0; i < o.data.length; i++) m.w8(OVR_DATA + i, o.data[i]);
  for (let i = 0; i < o.bss; i++) m.w8(OVR_DATA + o.data.length + i, 0);
  h.sink.units(LOAD_UNITS);
  h.frames.push({ units: LOAD_UNITS, via: 'load', planes: grabPlanes(h.video) });
  // the overlay's start-up stub (its effect; template-checked)
  const s = stubOf(o.code, o.entry, fn);
  m.w16(s.ret, 0xd4c);                                       // pop [ret]: the return into `loadmaze`
  m.w16(s.sp, (sp - 2) & 0xffff); m.w16(s.bp, r.bp); m.w16(s.si, r.si); m.w16(s.di, r.di);
  const words = ((s.bss1 - s.bss0) & 0xffff) >> 1;
  for (let i = 0; i < words; i++) m.w16((s.bss0 + 2 * i) & 0xffff, 0);
  I(h, o.entry, 12 + (words ? 2 : 0));                       // pop; pop cx; 4 x mov; cld; mov di; mov cx; sub; shr; je (sub ax, ax; rep stosw)
  m.w16(0x134, 0xf4a1); m.w16(0x132, OVR_DATA); m.w8(0x0da6, 0);
  I(h, o.entry + 0x26, 1 + 6 + 6);                           // call start; the start's six; mov bp / sp / si / di; push cx; jmp [ret]
  if (words) hit('bss');
  // 0xD4C
  r.ax = 0; r.cx = 0; I(h, 0xd4c, 3);                        // pop ax (the stub pushed CX = 0 back); mov si, 3CB8h; mov cx, 20h
  for (let si = 0x3cb8; si < 0x3cb8 + 0x20; si++) m.w16(si, 0);
  I(h, 0xd53, 3 * 0x20 + 1);                                 // mov [si], 0; inc si; loop (x 32); ret
  r.si = 0x3cd8; r.cx = 0;
}

/** `call loadtype` (port), `jmp resfrinn` (port) and its `jmp draw`: the engine's arrival */
function tail(h: Host, r: MlRegs): MlStop {
  callPort(h, r, x => x.loadtype());
  I(h, 0x45eb, 1);                                           // jmp resfrinn
  const x = h.scr(); x.resfrinn(); h.charge(x.n);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) if (x.out[k] !== undefined) r[k] = x.out[k]! & 0xffff;
  return { t: 'draw' };
}

/** `loadnext` 0x509D reached by `jmp` (counted by the caller): AL / BL / BP the screen key */
export function loadnext(h: Host, r: MlRegs): MlStop {
  hit('loadnext');
  const { ax, bx, bp } = r;
  I(h, 0x509d, 3);                                           // push ax; push bx; push bp
  callPort(h, r, x => x.loadMsg());
  r.ax = ax; r.bx = bx; r.bp = bp; I(h, 0x50a3, 3);          // pop bp; pop bx; pop ax
  loadmaze(h, r);
  return tail(h, r);
}

/** the inn's exit 0x64A0 (inn.ts) with AL / BL the town's screen key */
export function innLoad(h: Host, r: MlRegs): MlStop {
  hit('innLoad');
  r.bp = 1; I(h, 0x64a0, 1);                                 // mov bp, 1
  loadmaze(h, r);
  return tail(h, r);
}
