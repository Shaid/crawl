/**
 * The main loop's explore handlers as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, third piece; docs/mm1/remake-plan.md "Run-time ports, P4").
 *
 * Each handler is the listing's code (mm.lst) with every instruction charged on the run's clock (`Host.charge`), the screen routines through their ports (`callPort`),
 * `random` 0x451B counted here (`rnd`), `noises` through the clip sink. Where a handler leaves the ported code it says so in its `MlStop`:
 * - movement: `mforward` 0x4D7E, back 0x4E81, the turns 0x4F43 / 0x4F7A. A step that lands ends in `jmp draw` (the engine's arrival: the `draw` port, then `stclr`
 *   0x11D3 from the image for the special cell / encounter / town part); a refused step ends in `pblanks` 0x4FBF (ported) and then `stclr` from the image; an edge goes to
 *   `loadnext` 0x509D from the image (`loadmaze` with the overlay's start-up code, `loadtype`, `resfrinn`, `draw`) with the registers the edge loader leaves.
 */
import type { Host } from './battle-driver.ts';
import { RNG_N, RNG_R, RNG_MASK, RNG_STATE, RNG_RETRY, step } from '../rules.ts';
import { callPort, type MlRegs, type MlStop } from './mainloop.ts';

export const STCLR = 0x11d3, LOADNEXT = 0x509d;
const lo = (r: MlRegs, v: number) => { r.ax = (r.ax & 0xff00) | (v & 0xff); };
/** tests: how often each branch ran (the parity tests assert every one was reached) */
export const mlCover: Record<string, number> = {};
const hit = (k: string) => { mlCover[k] = (mlCover[k] ?? 0) + 1; };

/** `call random` 0x451B with AL = n (the `call` counted here): AL = 1..n, CX = 2, BP = 0 (game-rules: rules.ts `random`, the same draw) */
export function rnd(h: Host, r: MlRegs, n0: number): number {
  const m = h.m;
  let n = n0 & 0xff;
  h.charge(1);                                               // call random
  m.w8(RNG_N, n); h.charge(3);                               // mov [3BC8], al; or al, al; jne
  if (n === 0) { n = 2; m.w8(RNG_N, 2); h.charge(1); }       // mov [3BC8], 2
  m.w8(RNG_MASK, 0xff); h.charge(3);                         // mov [3BD2], 0FFh; mov bp, 8; mov al, [3BC8]
  let a = n, cf = 0, bp = 8;
  for (;;) {
    const out = a >> 7; a = ((a << 1) | cf) & 0xff; h.charge(2);   // rcl al, 1; jb
    if (out) break;
    const mk = m.r8(RNG_MASK); m.w8(RNG_MASK, mk >> 1); cf = mk & 1; bp--; h.charge(3);   // shr [3BD2], 1; dec bp; jne
    if (bp === 0) throw new Error('random: no bit set');
  }
  let count = bp;
  for (;;) {
    for (let i = 0; i < count; i++) step(m);
    h.charge(12 * count);                                    // the step loop 0x454B..0x456D
    const v = m.r8(RNG_STATE) & m.r8(RNG_MASK);
    h.charge(4);                                             // mov al, [3BCE]; and; cmp; jae
    if (v < m.r8(RNG_N)) {
      const al = (v + 1) & 0xff;
      m.w8(RNG_R, al); h.charge(3);                          // inc al; mov [3BC9], al; ret
      lo(r, al); r.cx = 2; r.bp = 0;
      return al;
    }
    count = m.r8(RNG_RETRY) || 0x10000; h.charge(2);         // mov bp, [3BD3]; and bp, 0FFh (0 -> 65,536 steps)
  }
}

/** `push bx; mov bx, n; call getod; pop bx` */
export function getodSaved(h: Host, r: MlRegs, n: number): number {
  const bx = r.bx;
  h.charge(2); r.bx = n;
  callPort(h, r, x => x.getod(n));
  h.charge(1); r.bx = bx;
  return r.ax & 0xff;
}
/** `mov al, X; call noises` */
export function noises(h: Host, r: MlRegs, al: number) {
  lo(r, al); h.charge(2); h.sink.noises(h.m, al);
}

/** the door test shared by `mforward`, `stopf1`, `unlock` and `bash`: BX = 2 / 1 / 0 by which half of the facing's wall bits is set
 *  (`mov al, [3C3C]; and al, [3C3D]; and al, 55h; je` ...) */
function doorSide(h: Host, r: MlRegs): number {
  const m = h.m, w = m.r8(0x3c3c) & m.r8(0x3c3d);
  h.charge(4);
  if ((w & 0x55) === 0) { lo(r, 0); r.bx = 1; h.charge(2); return 1; }        // mov bx, 1; jmp
  h.charge(4);
  if ((w & 0xaa) === 0) { lo(r, 0); r.bx = 0; h.charge(1); return 0; }        // mov bx, 0
  lo(r, w & 0xaa); r.bx = 2; h.charge(2); return 2;                          // mov bx, 2; jmp
}

/** `pblanks` 0x4FBF: the refusal's three lines, then `jmp stclr` (the image) */
function pblanks(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('pblanks');
  m.w8(0x3bc4, 9); m.w8(0x3bc3, 7); h.charge(2); callPort(h, r, x => x.ph2());
  m.w16(0x3bd4, 0x2116); m.w8(0x3bc4, 9); m.w8(0x3bc3, 6); h.charge(3); callPort(h, r, x => x.ph2());
  m.w8(0x3bc4, 9); m.w8(0x3bc3, 8); h.charge(2); callPort(h, r, x => x.ph2());
  h.charge(1);                                               // jmp stclr
  return { t: 'image', entry: STCLR, regs: r, kind: 'explore', marks: ['blocked'] };
}

/** `stopf1` 0x4734: the bump, the wall's message by its type (getod(0x1E + side) -> the table at DS:0x1F27), `pblanks` */
function stopf1(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('stopf1');
  noises(h, r, 1);
  const bx = doorSide(h, r) + 0x1e;
  r.bx = bx; h.charge(1);                                    // add bx, 1Eh
  callPort(h, r, x => x.getod(bx));
  const t = r.ax & 0xff;
  r.bx = (t << 1) & 0xffff; r.ax = m.r16(r.bx + 0x1f27); m.w16(0x3bd4, r.ax);
  h.charge(6);                                               // mov bl, al; mov bh, 0; shl bx, 1; mov ax, [bx+1F27]; mov [3BD4], ax; jmp pblanks
  return pblanks(h, r);
}

/** 0x4FB1: the map-edge refusal (a wall the party may not pass this way) */
function edgeRefusal(h: Host, r: MlRegs): MlStop {
  hit('edgeRefusal');
  h.m.w16(0x3bd4, 0x1eed); h.charge(1);
  noises(h, r, 1);
  h.charge(1);                                               // jmp pblanks
  return pblanks(h, r);
}

/** the step's common part (0x4DE9 / 0x4EA5): the chest buffer DS:0x3C78..0x3C7F cleared, the wandering roll (random(getod(0x1D)) == getod(0x1D) -> DS:0x3C18 = 1) */
function stepRoll(h: Host, r: MlRegs, back: boolean) {
  const m = h.m;
  lo(r, 0); h.charge(2);                                     // mov al, 0; mov bp, 0
  for (let bp = 0; bp < 8; bp++) m.w8(0x3c78 + bp, 0);
  r.bp = 8;
  if (back) { r.cx = 8; h.charge(6 * 8); } else h.charge(4 * 8);
  const n = getodSaved(h, r, 0x1d);
  const v = rnd(h, r, n);
  const ax = r.ax, bx = r.bx;
  h.charge(2);                                               // push ax; push bx
  r.bx = 0x1d; h.charge(1); callPort(h, r, x => x.getod(0x1d));
  const c = r.ax & 0xff;
  h.charge(1); r.bx = bx;                                    // pop bx
  r.cx = r.ax; h.charge(1);                                  // mov cx, ax
  h.charge(1); r.ax = ax;                                    // pop ax
  return { v, c };
}

/** `mforward` 0x4D7E */
export function mforward(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  const wall = m.r8(0x3c3c) & m.r8(0x3c3d);
  lo(r, wall); h.charge(3);                                  // mov al, [3C3C]; and al, [3C3D]; jne
  const blk = m.r8(0x3c10) & 0x55 & m.r8(0x3c3d);
  h.charge(4);                                               // mov al, [3C10]; and al, 55h; and al, [3C3D]; je
  lo(r, blk);
  if (wall === 0) {
    if (blk) { h.charge(1); return edgeRefusal(h, r); }     // jmp 0x4FB1
  } else {
    if (blk) { h.charge(1); return stopf1(h, r); }          // jmp stopf1
    // 0x4DA3: a door in the facing wall: a locked one (getod(0x1E + side) == 4) refuses unless DS:0x3C9F
    const side = doorSide(h, r);
    const bx = r.bx;
    h.charge(2); r.bx = side + 0x1e;                         // push bx; add bx, 1Eh
    callPort(h, r, x => x.getod(side + 0x1e));
    h.charge(1); r.bx = bx;                                  // pop bx
    h.charge(2);                                             // cmp al, 4; jne
    if ((r.ax & 0xff) === 4) {
      const f = m.r8(0x3c9f); lo(r, f); h.charge(3);         // mov al, [3C9F]; or al, al; jne
      if (f === 0) {
        hit('locked');
        noises(h, r, 1);
        m.w16(0x3bd4, 0x2107); h.charge(2);                  // mov [3BD4], 2107h; jmp pblanks
        return pblanks(h, r);
      }
    }
  }
  const { v, c } = stepRoll(h, r, false);
  lo(r, v); h.charge(2);                                     // cmp al, cl; jne
  if (v === c) { hit('wander'); m.w8(0x3c18, 1); lo(r, 1); h.charge(2); }
  return go(h, r, 'fwd');
}

/** back 0x4E81: a wall or a closed door behind only beeps (`noises(1)`, `wait1`) */
export function mback(h: Host, r: MlRegs, wait1: (h: Host, r: MlRegs) => MlStop): MlStop {
  const m = h.m;
  const wall = m.r8(0x3c3c) & m.r8(0x3c40);
  lo(r, wall); h.charge(3);
  if (wall) { hit('backWall'); noises(h, r, 1); return wait1(h, r); }        // (wait1's `jmp` counted there)
  const blk = m.r8(0x3c10) & 0x55 & m.r8(0x3c40);
  lo(r, blk); h.charge(4);
  if (blk) { hit('backBlocked'); noises(h, r, 1); return wait1(h, r); }
  const { v, c } = stepRoll(h, r, true);
  lo(r, v); h.charge(2);
  if (v === c) { hit('wander'); m.w8(0x3c18, 1); lo(r, 1); h.charge(2); }
  return go(h, r, 'back');
}

/** the move itself by the facing byte DS:0x3C3D (0xC0 north, 0x30 east, 0x0C south, else west): the coordinate changes and `draw`, or an edge loader */
function go(h: Host, r: MlRegs, dir: 'fwd' | 'back'): MlStop {
  const m = h.m;
  const f = m.r8(0x3c3d);
  lo(r, f); h.charge(3);                                     // mov al, [3C3D]; cmp al, 0C0h; jne
  // which axis and which way: forward north = y + 1, east = x + 1, south = y - 1, west = x - 1; back the opposite
  let axis: 'x' | 'y', plus: boolean;
  if (f === 0xc0) { axis = 'y'; plus = dir === 'fwd'; }
  else {
    h.charge(2);                                             // cmp al, 30h; jne
    if (f === 0x30) { axis = 'x'; plus = dir === 'fwd'; }
    else {
      h.charge(2);                                           // cmp al, 0Ch; jne
      if (f === 0x0c) { axis = 'y'; plus = dir !== 'fwd'; }
      else { axis = 'x'; plus = dir !== 'fwd'; }
    }
  }
  const at = axis === 'y' ? 0x3c39 : 0x3c38;
  hit(`${dir}-${f.toString(16)}`);
  const p = m.r8(at);
  r.bp = p;                                                  // mov bp, [at]; and bp, 0FFh
  if (plus) {
    r.cx = p; h.charge(5);                                   // mov bp; and bp; mov cx, bp; cmp cl, 0Fh; jb
    if (p >= 0x0f) { h.charge(1); return edge(h, r, axis === 'y' ? 'yplus' : 'xplus'); }
    m.w8(at, p + 1); h.charge(2);                            // inc byte [at]; jmp draw
    return { t: 'draw' };
  }
  h.charge(3);                                               // mov bp; and bp; jne
  if (p === 0) { h.charge(1); return edge(h, r, axis === 'y' ? 'ymin' : 'xmin'); }
  m.w8(at, p - 1); h.charge(2);                              // dec byte [at]; jmp draw
  return { t: 'draw' };
}

/** the edge loaders 0x4FF8 yplus / 0x5022 xplus / 0x504C ymin / 0x5076 xmin: the new coordinate, AL / BL / BP the next screen's key from getod, then `loadnext` (the image) */
function edge(h: Host, r: MlRegs, which: 'yplus' | 'xplus' | 'ymin' | 'xmin'): MlStop {
  const m = h.m;
  hit(which);
  const [at, v, b0] = which === 'yplus' ? [0x3c39, 0, 0x08] : which === 'xplus' ? [0x3c38, 0, 0x0b] : which === 'ymin' ? [0x3c39, 0x0f, 0x0e] : [0x3c38, 0x0f, 0x11];
  r.bp = v; r.cx = v; m.w8(at, v); h.charge(3);              // mov bp, v; mov cx, bp; mov [at], cl
  const get = (bx: number) => { r.bx = bx; h.charge(1); callPort(h, r, x => x.getod(bx)); return r.ax & 0xff; };
  get(b0 + 2); r.bp = r.ax; h.charge(1);                     // mov bx, c; call getod; mov bp, ax
  const dl = get(b0); r.dx = (r.dx & 0xff00) | dl; h.charge(1);   // mov dl, al
  const bl = get(b0 + 1); r.bx = (r.bx & 0xff00) | bl; h.charge(1);   // mov bl, al
  lo(r, dl); r.bp &= 0xff; h.charge(which === 'xmin' ? 2 : 3);   // mov al, dl; and bp, 0FFh; jmp loadnext (xmin falls through into it)
  return { t: 'image', entry: LOADNEXT, regs: r, kind: 'explore' };
}

/** the turns: left 0x4F43 (keys 0x08 / 0xCB), right 0x4F7A (0xCD): the four facing bytes DS:0x3C3D..0x3C40 and the four at 0x3C41..0x3C44 rotate, then `draw` */
export function turn(h: Host, r: MlRegs, left: boolean): MlStop {
  const m = h.m;
  const rot = (a: number) => {
    const [p, q, s, t] = [a, a + 1, a + 2, a + 3].map(x => m.r8(x));   // 3C3D 3C3E 3C3F 3C40
    if (left) { m.w8(a + 2, p); m.w8(a, q); m.w8(a + 1, t); m.w8(a + 3, s); return { bl: s, al: t }; }
    m.w8(a + 1, p); m.w8(a, s); m.w8(a + 2, t); m.w8(a + 3, q); return { bl: q, al: t };
  };
  rot(0x3c3d);
  // the second group: left 3C43 <- 3C41, 3C41 <- 3C42, 3C42 <- 3C44, 3C44 <- old 3C43; right 3C42 <- 3C41, 3C41 <- 3C43, 3C43 <- 3C44, 3C44 <- old 3C42
  const g = [0x3c41, 0x3c42, 0x3c43, 0x3c44].map(x => m.r8(x));
  let bl: number;
  if (left) { bl = g[2]; m.w8(0x3c43, g[0]); m.w8(0x3c41, g[1]); m.w8(0x3c42, g[3]); m.w8(0x3c44, bl); }
  else { bl = g[1]; m.w8(0x3c42, g[0]); m.w8(0x3c41, g[2]); m.w8(0x3c43, g[3]); m.w8(0x3c44, bl); }
  r.bx = (r.bx & 0xff00) | bl; lo(r, g[3]);
  h.charge(17);                                              // 16 moves, jmp draw
  return { t: 'draw' };
}

// ---------------------------------------------------------------- the key waits these handlers hold, and what a key does there

/** the return addresses of the handlers' `call wait_` (the engine's state while the game asks): rest's Y / N 0x6F2C, its "can't rest here" and "rested" waits
 *  0x6F0A / 0x700A (the same code as the shared wait 0x4A1C: the key goes to `inwait`), unlock's member pick 0x4AF9, order's pick 0x47E7, protect's Esc wait 0x498E */
export const EK_WAITS = { restAsk: 0x6f2c, restNo: 0x6f0a, rested: 0x700a, unlockPick: 0x4af9, orderPick: 0x47e7, protect: 0x498e } as const;
export const TRAP = 0x3749, ENCOUNTR = 0x45fd, HANG = 0x7100;

type Mainloop = { wait1(h: Host, r: MlRegs): MlStop; inwait(h: Host, r: MlRegs): MlStop; sharedWait(h: Host, r: MlRegs): MlStop; waitAt(h: Host, r: MlRegs, at: number): MlStop };

/** `call wait_` (counted) and the stop at `at` */
function ask(ml: Mainloop, h: Host, r: MlRegs, at: number): MlStop { return ml.waitAt(h, r, at); }
const set = (h: Host, a: number, v: number) => h.m.w8(a, v);
/** `mov [3BC3], row; mov [3BC4], col; mov [3BD4], text; call ph2` in whichever order: 3 instructions and the call */
function line(h: Host, r: MlRegs, row: number, col: number, text: number) {
  set(h, 0x3bc3, row); set(h, 0x3bc4, col); h.m.w16(0x3bd4, text); h.charge(3);
  callPort(h, r, x => x.ph2());
}
/** a member's record pointer to DS:0x3BD6 from the party table (bx = 2 x index) */
function charp(h: Host, bx: number) { h.m.w8(0x3bd6, h.m.r8(bx + 0x3ca8)); h.m.w8(0x3bd7, h.m.r8(bx + 0x3ca9)); }
/** the facing wall's door bit flipped in the cell's byte (DS:0x3DFA + cell) and DS:0x3C10: `mov bl, [3C3A]; mov bh, 0; mov al, [3C3D]; and al, 55h; xor al, [bx+3DFA]; mov [bx+3DFA], al; mov [3C10], al` */
function flipDoor(h: Host, r: MlRegs) {
  const m = h.m, bx = m.r8(0x3c3a), al = (m.r8(0x3c3d) & 0x55) ^ m.r8(bx + 0x3dfa);
  m.w8(bx + 0x3dfa, al); m.w8(0x3c10, al); r.bx = bx; lo(r, al); h.charge(7);
}
/** 0x4CA7: a trap on the door (bash, unlock): the message, DS:0x3C79 = getod(0x31), the first member as the victim, `noises(2)`, `trap` 0x3749 from the image */
function doorTrap(h: Host, r: MlRegs): MlStop {
  const m = h.m;
  hit('doorTrap');
  callPort(h, r, x => x.clrbtm2());
  line(h, r, 0x15, 9, 0x20fa);
  const al = getodSaved(h, r, 0x31);
  m.w8(0x3c79, al); r.ax = m.r16(0x3ca8); m.w16(0x3bd6, r.ax); h.charge(3);   // mov [3C79], al; mov ax, [3CA8]; mov [3BD6], ax
  noises(h, r, 2);
  h.charge(1);                                               // jmp trap
  return { t: 'image', entry: TRAP, regs: r, kind: 'explore' };
}

/** `bash` 0x4BE4: no door ahead -> `inwait` with 0x0D (a step); else the party's might against random(100) -> the door opens (getod(0x2D) the threshold),
 *  random(100) >= getod(0x30) -> the door trap, else a step through (`inwait` 0x0D) */
export function bash(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  const step = () => { lo(r, 0x0d); h.charge(2); return ml.inwait(h, r); };   // mov al, 0Dh; jmp inwait
  hit('bash');
  const blk = m.r8(0x3c10) & 0x55 & m.r8(0x3c3d); lo(r, blk); h.charge(4);
  if (!blk) return step();
  const w = m.r8(0x3c3c) & m.r8(0x3c3d); lo(r, w); h.charge(3);
  if (!w) return step();
  h.charge(2);                                               // and al, 55h; je
  if ((w & 0x55) === 0) { r.bx = 1; lo(r, 0); h.charge(2); }
  else { h.charge(4); if ((w & 0xaa) === 0) { r.bx = 0; lo(r, 0); h.charge(1); } else { r.bx = 2; lo(r, w & 0xaa); h.charge(2); } }
  const bx = r.bx;
  h.charge(2); r.bx = bx + 0x1e; callPort(h, r, x => x.getod(bx + 0x1e)); h.charge(1); r.bx = bx;
  h.charge(2);                                               // cmp al, 1; je
  if ((r.ax & 0xff) !== 1) return step();
  hit('bashDoor');
  noises(h, r, 1);
  r.ax = 0x3ca8; m.w16(0x1fe8, 0x3ca8); h.charge(2);        // mov ax, 3CA8h; mov [1FE8], ax
  lo(r, 0x64); h.charge(1); let al = rnd(h, r, 0x64);
  r.bx = 0; r.bp = 0x18; h.charge(2);
  for (;;) {
    const si = m.r16(0x1fe8), di = m.r16(si), s = al + m.r8((0x18 + di) & 0xffff);
    r.si = si; r.di = di; al = s & 0xff; lo(r, al); h.charge(5);    // clc; mov si; mov di, [si]; adc al, [bp+di]; jb
    if (s > 0xff) { al = 0xff; lo(r, al); h.charge(1); break; }
    const bl = (r.bx + 1) & 0xff; r.bx = bl; h.charge(3);    // inc bl; cmp bl, [3BC0]; je
    if (bl === m.r8(0x3bc0)) break;
    m.w16(0x1fe8, (si + 2) & 0xffff); h.charge(3);           // inc word x 2; jmp
  }
  h.charge(2);                                               // clc; push ax
  r.bx = 0x2d; h.charge(1); callPort(h, r, x => x.getod(0x2d));
  const t = r.ax & 0xff; r.bx = t; lo(r, al); h.charge(4);   // mov bl, al; pop ax; or bl, bl; je
  if (t !== 0) {
    h.charge(2);                                             // cmp al, bl; jae
    if (al >= t) { hit('bashOpen'); flipDoor(h, r); } else h.charge(1);   // jmp 0x4C8D
  }
  lo(r, 0x64); h.charge(1); const v = rnd(h, r, 0x64);
  const ax = r.ax, bx2 = r.bx;
  h.charge(2); r.bx = 0x30; h.charge(1); callPort(h, r, x => x.getod(0x30));
  const c = r.ax & 0xff; h.charge(1); r.bx = bx2; r.cx = r.ax; h.charge(1); h.charge(1); r.ax = ax;
  h.charge(2);                                               // cmp al, cl; jae
  if (v >= c) return doorTrap(h, r);
  return step();
}

/** `unlock` 0x4A6C: a locked door ahead (getod(0x1E + side) == 1); with more than one member the game asks who (0x4AF9) */
export function unlock(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  hit('unlock');
  const blk = m.r8(0x3c10) & 0x55 & m.r8(0x3c3d); lo(r, blk); h.charge(4);
  if (!blk) return ml.wait1(h, r);                           // 0x4A77 `jmp wait1` (counted by wait1)
  const w = m.r8(0x3c3c) & m.r8(0x3c3d); lo(r, w); h.charge(3);
  if (!w) return ml.wait1(h, r);                             // je 0x4A77 (its `jmp wait1` counted by wait1)
  h.charge(2);
  if ((w & 0x55) === 0) { r.bx = 1; lo(r, 0); h.charge(2); }
  else { h.charge(4); if ((w & 0xaa) === 0) { r.bx = 0; lo(r, 0); h.charge(1); } else { r.bx = 2; lo(r, w & 0xaa); h.charge(2); } }
  const bx = r.bx;
  h.charge(2); r.bx = bx + 0x1e; callPort(h, r, x => x.getod(bx + 0x1e)); h.charge(1); r.bx = bx;
  h.charge(2);                                               // cmp al, 1; je
  if ((r.ax & 0xff) !== 1) return ml.wait1(h, r);
  hit('unlockDoor');
  r.bx = 1; const n = m.r8(0x3bc0); lo(r, n); h.charge(4);   // mov bx, 1; mov al, [3BC0]; cmp al, 2; jb
  if (n < 2) return unlockMember(h, r, ml, 1);
  callPort(h, r, x => x.clrbtm2());
  line(h, r, 0x15, 4, 0x20d0);
  lo(r, n + 0x30); h.charge(3); callPort(h, r, x => x.ph2one(n + 0x30));   // mov al, [3BC0]; clc; adc al, 30h; call ph2one
  lo(r, 0x27); h.charge(1); callPort(h, r, x => x.ph2one(0x27));
  lo(r, 0x3f); h.charge(1); callPort(h, r, x => x.ph2one(0x3f));
  return unlockPrompt(h, r, ml);
}
/** 0x4AE3: the prompt line, then `call wait_` 0x4AF6 */
function unlockPrompt(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  line(h, r, 0x17, 0, 0x1fc0);
  return ask(ml, h, r, EK_WAITS.unlockPick);
}
/** 0x4B19 with BL = member + 1: an able member tries the lock (thievery DS:[CHARP]+0x6C against random(100) + 4 x getod(0x31)) */
function unlockMember(h: Host, r: MlRegs, ml: Mainloop, bl1: number): MlStop {
  const m = h.m;
  const bx = ((bl1 - 1) << 1) & 0xff;
  charp(h, bx);
  const di = m.r16(0x3bd6), cond = m.r8((0x3f + di) & 0xffff) & 0xe1;
  r.bx = bx; r.bp = 0x3f; r.di = di; lo(r, cond); h.charge(14);
  if (cond) { hit('unlockUnable'); noises(h, r, 2); h.charge(1); return unlockPrompt(h, r, ml); }   // jmp 0x4AE3
  const g = getodSaved(h, r, 0x31), b8 = (g << 2) & 0xff;
  m.w8(0x3bb8, b8); lo(r, b8); h.charge(3);                  // shl, shl, mov [3BB8], al
  lo(r, 0x64); h.charge(1); const v = rnd(h, r, 0x64);
  const al = (v + b8) & 0xff, skill = m.r8((0x6c + di) & 0xffff);
  lo(r, al); r.bp = 0x6c; r.di = di; h.charge(6);            // clc; adc; mov bp; mov di; cmp; jb
  if (al < skill) {
    hit('unlockOpen');
    flipDoor(h, r);
    callPort(h, r, x => x.clrbtm2());
    line(h, r, 0x15, 0x0b, 0x20f1);
    h.charge(2);                                             // jmp 0x4BAD; jmp 0x4A19
    return ml.sharedWait(h, r);
  }
  lo(r, 0x64); h.charge(1); const v2 = rnd(h, r, 0x64);
  const ax = r.ax, bx2 = r.bx;
  h.charge(2); r.bx = 0x30; h.charge(1); callPort(h, r, x => x.getod(0x30));
  const c = r.ax & 0xff; h.charge(1); r.bx = bx2; r.cx = r.ax; h.charge(1); h.charge(1); r.ax = ax;
  h.charge(2);                                               // cmp al, cl; jb
  if (v2 >= c) { flipDoor(h, r); h.charge(1); return doorTrap(h, r); }   // the door opens and the trap goes off (jmp 0x4CA7)
  hit('unlockFail');
  callPort(h, r, x => x.clrbtm2());
  line(h, r, 0x15, 8, 0x20e3);
  h.charge(1);                                               // jmp 0x4A19
  return ml.sharedWait(h, r);
}
/** a key at unlock's member pick 0x4AF9 */
function unlockKey(h: Host, r: MlRegs, ml: Mainloop, al: number): MlStop {
  h.charge(2);                                               // cmp 1Bh; jne
  if (al === 0x1b) { h.charge(1); callPort(h, r, x => x.clrbtm2()); return ml.wait1(h, r); }   // jmp 0x4BB0; call clrbtm2; jmp wait1
  h.charge(2); if (al < 0x31) return ask(ml, h, r, EK_WAITS.unlockPick);
  h.charge(2); if (al >= 0x37) return ask(ml, h, r, EK_WAITS.unlockPick);
  const d = al - 0x31; lo(r, d); h.charge(6);                // stc; cmc; sbb; clc; cmp; jae
  if (d >= h.m.r8(0x3bc0)) return ask(ml, h, r, EK_WAITS.unlockPick);
  r.bx = d + 1; h.charge(3);                                 // mov bl, al; mov bh, 0; inc bl
  return unlockMember(h, r, ml, d + 1);
}

/** `order` 0x4774 (its `call` counted by the dispatch): the pick table DS:0x3CDA cleared; with more than one member the game asks for each place in turn (0x47E7) */
export function order(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  hit('order');
  for (let b = 0; b < 0x12; b++) m.w8(0x3cda + b, 0);
  r.bx = 0x12; lo(r, 0); h.charge(2 + 4 * 0x12);
  lo(r, 1); h.charge(3);                                     // mov al, 1; cmp al, [3BC0]; jb
  if (m.r8(0x3bc0) <= 1) { h.charge(1); return ml.wait1(h, r); }   // ret; jmp wait1
  const three = (row: number, col: number, text: number) => { set(h, 0x3bc3, row); set(h, 0x3bc4, col); m.w16(0x3bd4, text); lo(r, col); h.charge(5); callPort(h, r, x => x.ph2()); };
  three(0x15, 0, 0x1efa); three(0x16, 0x11, 0x1f21); three(0x17, 0, 0x1fc0);
  set(h, 0x3bc3, 0x16); set(h, 0x3bc4, 0x15); r.bx = 0; h.charge(5);
  return orderPlace(h, r, ml);
}
/** 0x47D7: the next place: its marker, then the key wait */
function orderPlace(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  m.w8(0x3bba, r.bx & 0xff); lo(r, 0x5e); h.charge(2); callPort(h, r, x => x.ph2one(0x5e));
  m.w8(0x3bc4, m.r8(0x3bc4) - 1); h.charge(1);
  return ask(ml, h, r, EK_WAITS.orderPick);
}
function orderKey(h: Host, r: MlRegs, ml: Mainloop, al: number): MlStop {
  const m = h.m;
  h.charge(2);
  if (al === 0x1b) { h.charge(1); callPort(h, r, x => x.clrbtm2()); h.charge(1); return ml.wait1(h, r); }   // jmp 0x48BC; call clrbtm2; ret
  const d = (al - 0x30) & 0xff; lo(r, d); h.charge(5);       // stc; cmc; sbb al, 30h; cmp al, 1; jb
  if (d < 1) return ask(ml, h, r, EK_WAITS.orderPick);
  h.charge(2); if (d > m.r8(0x3bc0)) return ask(ml, h, r, EK_WAITS.orderPick);
  for (let i = 0; i < 5; i++) { h.charge(2); if (d === m.r8(0x3cda + i)) return ask(ml, h, r, EK_WAITS.orderPick); }
  const bl = m.r8(0x3bba); m.w8(0x3cda + bl, d); r.bx = bl;
  const c = d + 0x30; m.w8(0x3bb8, c); lo(r, 0x20); h.charge(7); callPort(h, r, x => x.ph2one(0x20));
  lo(r, c); h.charge(1); callPort(h, r, x => x.ph2one(c));
  m.w8(0x3bc4, m.r8(0x3bc4) + 1);
  const nb = (m.r8(0x3bba) + 1) & 0xff; r.bx = nb; h.charge(6);   // inc [3BC4]; mov bl, [3BBA]; mov bh, 0; inc bl; cmp; jb
  if (nb < m.r8(0x3bc0)) return orderPlace(h, r, ml);
  // 0x4847: the picks become indices, the party table is rebuilt in their order (six entries, whatever the party's size)
  for (let i = 0; i < 6; i++) m.w8(0x3cda + i, m.r8(0x3cda + i) - 1);
  h.charge(6 + 2);
  let bp = 0, b = 0;
  for (;;) {
    const x = (m.r8(0x3cda + b) << 1) & 0xff;
    m.w8(0x3bba, b);
    m.w8(0x3ce0 + bp, m.r8(x + 0x3ca8)); m.w8(0x3ce1 + bp, m.r8(x + 0x3ca9));
    bp = (bp + 2) & 0xff; b = (b + 1) & 0xff; h.charge(18);
    if (b < m.r8(0x3bc0)) continue;
    h.charge(1);                                             // jne
    if (b !== m.r8(0x3bc0)) continue;
    break;
  }
  r.bp = bp; h.charge(1);                                    // mov bx, 0
  for (let x = 0; x < 0x0c; x += 2) { m.w8(0x3ca8 + x, m.r8(0x3ce0 + x)); m.w8(0x3ca9 + x, m.r8(0x3ce1 + x)); h.charge(8); }
  r.bx = 0x0c; lo(r, m.r8(0x3ce1 + 0x0a));
  callPort(h, r, x => x.pnames());
  callPort(h, r, x => x.clrbtm2());
  h.charge(1);                                               // ret
  return ml.wait1(h, r);
}

/** `protect` 0x48C0 (its `call` counted by the dispatch): the party's protections DS:0x3C95..0x3CA6 on the text screen, then Esc */
export function protect(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m, P = 0x3c95;
  hit('protect');
  const nl = () => { m.w8(0x3bdc, 0); m.w8(0x3bdd, m.r8(0x3bdd) + 1); h.charge(1 + 3); };   // call 0x49D4
  const name = (b: number) => { const bx = (b << 1) & 0xffff; r.ax = m.r16(bx + 0x1fea); m.w16(0x3bd4, r.ax); r.bx = b; h.charge(4); callPort(h, r, x => x.ptext()); };
  const num = (b: number) => { const al = m.r8(P + b); m.w8(0x3c14, al); m.w8(0x3bba, b); lo(r, al); h.charge(2); callPort(h, r, x => x.pdec()); r.bx = m.r8(0x3bba); h.charge(2); };
  callPort(h, r, x => x.settext());
  callPort(h, r, x => x.home());
  m.w16(0x3bd4, 0x1f82); h.charge(1); callPort(h, r, x => x.ptext());
  nl();
  m.w8(0x3bdd, m.r8(0x3bdd) + 1); r.bx = 0; h.charge(2);
  let b = 0;
  for (; b < 7; b++) {
    const al = m.r8(P + b); lo(r, al); r.bx = b; h.charge(3);
    if (al) {
      h.charge(1 + 3);                                       // call 0x4993: mov al, [3BDD]; cmp al, 2; jne
      if (m.r8(0x3bdd) === 2) { m.w16(0x3bd4, 0x1fa4); h.charge(1); callPort(h, r, x => x.ptext()); }
      m.w8(0x3bdc, 0x11); h.charge(2);                       // mov [3BDC], 11h; ret
      name(b);
      h.charge(1);                                           // call 0x49A9
      m.w8(0x3bdc, 0x18); lo(r, 0x2b); h.charge(2); callPort(h, r, x => x.cout(0x2b));
      m.w8(0x3bdc, m.r8(0x3bdc) + 1); h.charge(1);
      h.charge(1); num(b);                                   // mov al, [bx+3C95] (+ the 2 of num: mov [3C14], al; mov [3BBA], bl)
      lo(r, 0x25); h.charge(1); callPort(h, r, x => x.cout(0x25));
      nl(); h.charge(1);                                     // ret
    }
    h.charge(3);                                             // inc bl; cmp bl, 7; jb
  }
  r.bx = 7;
  { const al = m.r8(P + 7); lo(r, al); h.charge(3);
    if (al) { name(7); h.charge(1); num(7); lo(r, 0x29); h.charge(1); callPort(h, r, x => x.cout(0x29)); nl(); } }
  b = 8; r.bx = 8; h.charge(1);                              // inc bl
  for (;;) {
    const al = m.r8(P + b); lo(r, al); h.charge(3);
    if (al) { name(b); nl(); }
    b++; r.bx = b; h.charge(3);                              // inc bl; cmp bl, 0Dh; jne
    if (b === 0x0d) nl();
    h.charge(2);                                             // cmp bl, 12h; jb
    if (b >= 0x12) break;
  }
  m.w8(0x3bdd, m.r8(0x3bdd) - 1); m.w8(0x3bdc, 0x0d); b = 0x11; r.bx = b;
  { const al = m.r8(P + b); lo(r, al); h.charge(6);
    if (al) { num(b); m.w8(0x3bdc, m.r8(0x3bdc) + 1); m.w16(0x3bd4, 0x1fb5); h.charge(2); callPort(h, r, x => x.ptext()); } }
  h.charge(1);                                               // call 0x49DE
  m.w16(0x3bd4, 0x1fc0); m.w8(0x3bdd, 0x17); m.w8(0x3bdc, 0x0c); h.charge(3); callPort(h, r, x => x.ptext());
  h.charge(1);                                               // ret
  return ask(ml, h, r, EK_WAITS.protect);
}
function protectKey(h: Host, r: MlRegs, ml: Mainloop, al: number): MlStop {
  h.charge(2);                                               // cmp 1Bh; jne
  if (al !== 0x1b) return ask(ml, h, r, EK_WAITS.protect);
  h.charge(1);                                               // ret
  callPort(h, r, x => x.setgraph());
  h.charge(1);                                               // jmp 0x4D7B
  return ml.wait1(h, r);
}

// ---------------------------------------------------------------- rest 0x6EE5

/** `rest` 0x6EE5 (reached by `jmp`): no rest on a cell with bit 3 of DS:0x3C10; else "rest? Y / N" (0x6F2C) */
export function rest(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  hit('rest');
  callPort(h, r, x => x.clrbtm2());
  const f = m.r8(0x3c10) & 8; lo(r, f); h.charge(3);
  if (f) {
    hit('restNo');
    noises(h, r, 2);
    m.w16(0x3bd4, 0x28af); set(h, 0x3bc4, 2); set(h, 0x3bc3, 0x15); lo(r, 0x15); h.charge(5); callPort(h, r, x => x.ph2());
    return ask(ml, h, r, EK_WAITS.restNo);
  }
  m.w16(0x3bd4, 0x28cf); set(h, 0x3bc4, 0); set(h, 0x3bc3, 0x15); lo(r, 0x15); h.charge(5); callPort(h, r, x => x.ph2());
  return ask(ml, h, r, EK_WAITS.restAsk);
}
function restKey(h: Host, r: MlRegs, ml: Mainloop, al: number): MlStop {
  const m = h.m;
  h.charge(2);
  if (al === 0x4e) { callPort(h, r, x => x.clrbtm2()); return ml.wait1(h, r); }
  h.charge(2);
  if (al !== 0x59) return ask(ml, h, r, EK_WAITS.restAsk);
  const g = getodSaved(h, r, 0x2c);
  r.bx = r.ax; h.charge(3);                                  // mov bx, ax; or al, al; je
  if (g) {
    const v = rnd(h, r, g); h.charge(2);                     // cmp al, bl; jne
    if (v === g) {
      // the ambush: everybody able but one random member falls asleep (bit 0 of the condition), then `encountr` from the image
      hit('restAmbush');
      callPort(h, r, x => x.clrbtm2());
      r.bx = 0; lo(r, m.r8(0x3bc0)); h.charge(2);
      const pick = rnd(h, r, m.r8(0x3bc0)); m.w8(0x3bba, pick); h.charge(1);
      for (let bl = 0; bl < m.r8(0x3bc0); bl++) {
        const bp = (bl << 1) & 0xff; charp(h, bp);
        const di = m.r16(0x3bd6), c = m.r8((0x3f + di) & 0xffff);
        r.bp = 0x3f; r.di = di; lo(r, c); h.charge(13);
        if (!(c & 0x80)) { h.charge(2); if (bl !== m.r8(0x3bba)) { m.w8((0x3f + di) & 0xffff, c | 1); lo(r, c | 1); h.charge(2); } }
        r.bx = bl + 1; h.charge(3);
      }
      h.charge(1);                                           // jmp encountr
      return { t: 'image', entry: ENCOUNTR, regs: r, kind: 'explore' };
    }
  }
  return okrest(h, r, ml);
}
/** `okrest` 0x6F98: protections cleared, each member recovers (0x7016), "rested", the party lines, then the key wait 0x700A */
function okrest(h: Host, r: MlRegs, ml: Mainloop): MlStop {
  const m = h.m;
  hit('okrest');
  for (let b = 0; b < 0x12; b++) m.w8(0x3c95 + b, 0);
  lo(r, 0); h.charge(1 + 5 * 0x12 + 2);                      // mov bx, 0; the loop; mov bx, 0; mov bp, 0
  let bl = 0, bp = 0;
  for (;;) {
    m.w8(0x3bba, bl); m.w8(0x3bb9, bp); m.w8(0x3bd6, m.r8(bp + 0x3ca8)); m.w8(0x3bd7, m.r8(bp + 0x3ca9));
    r.cx = bp; r.bp = bp + 1; r.bx = bl; h.charge(9 + 1);
    if (recover(h, r)) return { t: 'hang' };
    bl = (m.r8(0x3bba) + 1) & 0xff; bp = (m.r8(0x3bb9) + 2) & 0xff; r.bx = bl; r.bp = bp; h.charge(11);
    if (bl >= m.r8(0x3bc0)) break;
  }
  callPort(h, r, x => x.clrbtm2());
  m.w16(0x3bd4, 0x28e0); set(h, 0x3bc4, 0); set(h, 0x3bc3, 0x15); lo(r, 0x15); h.charge(5); callPort(h, r, x => x.ph2());
  callPort(h, r, x => x.pnames());
  return ask(ml, h, r, EK_WAITS.rested);
}
const dec = (v: number) => (v - 1) & 0xff;
/** 0x7016 (its `call` counted by the caller) for the member at DS:[0x3BD6]: true when the game hangs (an aged stat reached 0: the deliberate loop at 0x7100) */
function recover(h: Host, r: MlRegs): boolean {
  const m = h.m, di = m.r16(0x3bd6), at = (o: number) => (o + di) & 0xffff;
  r.di = di; r.bp = 0x3f; h.charge(5);
  if (m.r8(at(0x3f)) & 0x80) { h.charge(1); return false; }
  h.charge(1); spMax(h, r);
  h.charge(1); for (const o of [0x15, 0x17, 0x19, 0x1b, 0x1d, 0x1f, 0x21, 0x23, 0x2f]) m.w8(at(o + 1), m.r8(at(o))); h.charge(5 + 8 * 4 + 1);   // resetsts
  h.charge(1); resetac(h, r);
  h.charge(1);                                               // resetres: 0x58..0x67, each even byte to the odd one after it
  for (let o = 0x58; o < 0x68; o += 2) m.w8(at(o + 1), m.r8(at(o)));
  r.bp = 0x68; r.cx = 0x68; h.charge(1 + 10 * 8 + 1);
  m.w8(at(0x3f), m.r8(at(0x3f)) & 0x98); h.charge(5);
  h.charge(4);
  if (m.r8(at(0x33)) === 0) { h.charge(5); if (m.r8(at(0x34)) === 0) { m.w8(at(0x33), 1); h.charge(4); } }
  // age in days: the word at 0x26 / 0x25 counts up (0xFF when it wraps)
  h.charge(7);
  const d0 = m.r8(at(0x26)) + 1; m.w8(at(0x26), d0 & 0xff);
  if (d0 > 0xff) { h.charge(7); const d1 = m.r8(at(0x25)) + 1; m.w8(at(0x25), d1 & 0xff); if (d1 > 0xff) { m.w8(at(0x25), 0xff); h.charge(2); } }
  lo(r, 0x46); h.charge(1); const v = rnd(h, r, 0x46);
  const al = (v + 0x50) & 0xff; h.charge(6);                 // clc; adc al, 50h; mov bp, 25h; mov di; cmp; jb
  if (al < m.r8(at(0x25))) { hit('restOld'); m.w8(at(0x3f), 0xc0); h.charge(5); return false; }
  h.charge(1);                                               // jmp 0x709E
  // ageing: from 60 the might, endurance and speed fall by one, from 70 by two, from 80 by three; one of them at 0 hangs the game
  const age = m.r8(at(0x25)); h.charge(5);
  const down = (o: number, n: number) => { const x = dec(m.r8(at(o))); m.w8(at(o), x); h.charge(n); return x === 0; };
  if (age >= 0x3c) {
    hit('restAge');
    if (down(0x18, 10) || down(0x1c, 8) || down(0x1e, 8)) { hit('restHang'); return true; }
    h.charge(4);
    if (m.r8(at(0x25)) >= 0x46) {
      if (down(0x18, 10) || down(0x1c, 9) || down(0x1e, 8)) { hit('restHang'); return true; }
      h.charge(4);
      if (m.r8(at(0x25)) >= 0x50) { if (down(0x18, 9) || down(0x18, 7)) { hit('restHang'); return true; } }   // 0x712D, 0x713D: the might twice more
    } else h.charge(1);
  } else h.charge(1);
  // 0x7149: food
  r.bp = 0x3e; h.charge(5);
  const food = m.r8(at(0x3e));
  if (!food) { h.charge(1); return false; }
  m.w8(at(0x3e), food - 1); h.charge(10);
  if (!(m.r8(at(0x3f)) & 0x10)) {
    m.w8(at(0x37), m.r8(at(0x35))); m.w8(at(0x38), m.r8(at(0x36))); h.charge(9);
  } else {
    hit('restDiseased');
    const w = (m.r8(at(0x37)) | (m.r8(at(0x38)) << 8)) >> 1; m.w8(at(0x38), w >> 8); m.w8(at(0x37), w & 0xff); h.charge(10);
  }
  h.charge(5);
  if (!(m.r8(at(0x3f)) & 8)) {
    for (const [s, d] of [[0x37, 0x33], [0x38, 0x34], [0x2d, 0x2b], [0x2e, 0x2c]]) m.w8(at(d), m.r8(at(s)));
    h.charge(16);
  }
  h.charge(1);                                               // ret
  return false;
}
/** 0x71CD: the spell points' maximum from the caster's stat (intellect 0x16 or personality 0x1A by class) and level 0x24 */
function spMax(h: Host, r: MlRegs) {
  const m = h.m, di = m.r16(0x3bd6), at = (o: number) => (o + di) & 0xffff;
  m.w8(0x3c69, m.r8(at(0x16))); m.w8(0x3c6a, m.r8(at(0x1a))); m.w8(0x3c6b, m.r8(at(0x24)));
  m.w8(0x3c6c, 3); m.w8(0x3c6d, 0); m.w8(0x3c6e, 0); h.charge(4 + 3 + 3 + 5);
  h.charge(4);                                               // mov bp, 30h; mov al, [bp+di]; or al, al; jne
  let al: number | undefined;
  if (m.r8(at(0x30)) === 0) h.charge(1);                    // jmp 0x72C6: no spell level, no spell points
  else {
    const cls = m.r8(at(0x14)); h.charge(5);                 // mov bp, 14h; mov di; mov al; cmp al, 4; je 0x7237
    // 0x7231: mov al, [3C69]; jmp (2) - the intellect; 0x7237: mov al, [3C6A] (1) - the personality
    const pers = () => { al = m.r8(0x3c6a); h.charge(1); }, intel = () => { al = m.r8(0x3c69); h.charge(2); };   // (closures: TS cannot narrow `al` through them)
    if (cls === 4) pers();
    else {
      h.charge(2);                                           // cmp al, 5; je 0x7231
      if (cls === 5) intel();
      else {
        const lv = m.r8(0x3c6b); h.charge(3);                // mov al, [3C6B]; cmp al, 7; jae
        if (lv < 7) h.charge(1);                             // jmp 0x72C6
        else {
          m.w8(0x3c6b, lv - 6); h.charge(4 + 5);             // stc; cmc; sbb al, 6; mov [3C6B], al; mov bp, 14h; mov di; mov al; cmp al, 2; je
          if (m.r8(at(0x14)) === 2) pers(); else intel();
        }
      }
    }
  }
  if (al !== undefined) {
    const a: number = al;
    const T = [0x28, 0x23, 0x1e, 0x1b, 0x18, 0x15, 0x13, 0x11, 0x0f, 0x0d];
    const i = T.findIndex(t => a >= t);
    let adj: number;
    if (i >= 0) { adj = 10 - i; h.charge(2 * (i + 1) + adj + 1); }
    else if (a < 5) { adj = -3; h.charge(20 + 2 + 3); }
    else if (a < 7) { adj = -2; h.charge(20 + 4 + 2); }
    else if (a < 9) { adj = -1; h.charge(20 + 6 + 1); }
    else { adj = 0; h.charge(20 + 6 + 2); }
    m.w8(0x3c6c, (3 + adj) & 0xff);
    const n = m.r8(0x3c6b) || 0x100; h.charge(2);
    let w = m.r8(0x3c6d) | (m.r8(0x3c6e) << 8);
    for (let k = 0; k < n; k++) w = (w + m.r8(0x3c6c)) & 0xffff;
    m.w8(0x3c6d, w & 0xff); m.w8(0x3c6e, w >> 8); h.charge(9 * n);
    r.bx = 0; lo(r, w >> 8);
  }
  m.w8(at(0x2d), m.r8(0x3c6d)); m.w8(at(0x2e), m.r8(0x3c6e)); r.bp = 0x2e; r.di = di; lo(r, m.r8(0x3c6e)); h.charge(9);
}
/** `resetac` 0x732A: the armour class from the base 0x3C and the speed 0x1E */
function resetac(h: Host, r: MlRegs) {
  const m = h.m, di = m.r16(0x3bd6), at = (o: number) => (o + di) & 0xffff;
  let ac = m.r8(at(0x3c)); const spd = m.r8(at(0x1e));
  h.charge(4 + 2);
  const T = [0x28, 0x23, 0x1e, 0x19, 0x15, 0x13, 0x11, 0x0f, 0x0d];
  const i = T.findIndex(t => spd >= t);
  if (i >= 0) { ac += 9 - i; h.charge(2 * (i + 1) + (9 - i) + 1); }
  else {
    h.charge(18 + 2);
    if (spd >= 9) h.charge(1);
    else {
      h.charge(4);
      if (ac) {
        ac = dec(ac); h.charge(3);
        if (ac) { h.charge(2); if (spd < 7) { ac = dec(ac); h.charge(3); if (ac) { h.charge(2); if (spd < 5) { ac = dec(ac); h.charge(2); } } } }
      }
      r.bx = ac;
    }
  }
  ac &= 0xff;
  m.w8(0x3c86, ac); m.w8(at(0x3d), ac); lo(r, ac); r.bp = 0x3d; r.di = di; h.charge(5);
}

/** a key at one of the waits above (`wait_`'s end has run, AL = the key): the code after the wait, or undefined for another wait */
export function eKey(h: Host, at: number, r: MlRegs, al: number, ml: Mainloop): MlStop | undefined {
  switch (at) {
    case EK_WAITS.restAsk: return restKey(h, r, ml, al);
    case EK_WAITS.unlockPick: return unlockKey(h, r, ml, al);
    case EK_WAITS.orderPick: return orderKey(h, r, ml, al);
    case EK_WAITS.protect: return protectKey(h, r, ml, al);
  }
  return undefined;
}
