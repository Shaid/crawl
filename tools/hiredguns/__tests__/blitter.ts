/**
 * Minimal Amiga blitter (area mode: no fill, no line) replayed from the oracle's custom-register
 * log, so the pixels the game's draw routine asks for can be compared with the port's.
 */
import type { ChipWrite } from '@seer-project/m68k-oracle';

export function replayBlits(mem: Uint8Array, log: ChipWrite[]): number {
  const r = new Map<number, number>();
  const reg = (a: number) => r.get(a) ?? 0;
  const ptr = (a: number) => ((reg(a) << 16) | reg(a + 2)) >>> 0;
  const setPtr = (a: number, v: number) => { r.set(a, (v >>> 16) & 0xffff); r.set(a + 2, v & 0xffff); };
  const s16 = (v: number) => ((v & 0xfffe) << 16) >> 16;
  let blits = 0;
  for (const w of log) {
    if (w.size === 4) { r.set(w.reg, w.value >>> 16); r.set(w.reg + 2, w.value & 0xffff); }
    else r.set(w.reg, w.value & 0xffff);
    if (w.reg !== 0x58) continue;
    blits++;
    const h = w.value >> 6 || 1024, wd = w.value & 63 || 64;
    const con0 = reg(0x40), con1 = reg(0x42);
    const desc = (con1 & 2) !== 0;
    if (con1 & 0x19) throw new Error('blitter: line or fill mode');
    const step = desc ? -2 : 2;
    const ash = con0 >> 12, bsh = con1 >> 12;
    const use = { a: con0 & 0x800, b: con0 & 0x400, c: con0 & 0x200, d: con0 & 0x100 };
    let pa = ptr(0x50), pb = ptr(0x4c), pc = ptr(0x48), pd = ptr(0x54);
    const mod = (a: number) => (desc ? -s16(reg(a)) : s16(reg(a)));
    let aPrev = 0, bPrev = 0;
    const rd = (p: number) => (mem[p]! << 8) | mem[p + 1]!;
    const shift = (prev: number, cur: number, n: number) =>
      (desc ? (((cur << 16) | prev) >>> (16 - n)) : (((prev << 16) | cur) >>> n)) & 0xffff;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < wd; x++) {
        let a = reg(0x74);
        if (use.a) { a = rd(pa); pa += step; }
        if (x === 0) a &= reg(0x44);
        if (x === wd - 1) a &= reg(0x46);
        let b = reg(0x72);
        if (use.b) { b = rd(pb); pb += step; }
        let c = reg(0x70);
        if (use.c) { c = rd(pc); pc += step; }
        const sa = shift(aPrev, a, ash), sb = shift(bPrev, b, bsh);
        aPrev = a; bPrev = b;
        let out = 0;
        for (let m = 0; m < 8; m++) {
          if (!((con0 >> m) & 1)) continue;
          out |= (m & 4 ? sa : ~sa) & (m & 2 ? sb : ~sb) & (m & 1 ? c : ~c);
        }
        if (use.d) { mem[pd] = (out >>> 8) & 255; mem[pd + 1] = out & 255; pd += step; }
      }
      if (use.a) pa += mod(0x64);
      if (use.b) pb += mod(0x62);
      if (use.c) pc += mod(0x60);
      if (use.d) pd += mod(0x66);
    }
    setPtr(0x50, pa); setPtr(0x4c, pb); setPtr(0x48, pc); setPtr(0x54, pd);
  }
  return blits;
}
