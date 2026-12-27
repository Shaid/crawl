/**
 * The closing program's palette routines and cross fade (`rules_oracle/finalefade.py`, `__tests__/finalefade.test.ts`;
 * dosvga/game-rules.md 4.25). Palettes are 768 numbers of 6 bits; pages are 320 x 200 palette numbers. Offsets in
 * comments are in the program's load image.
 */

/** `e856`: how a fade over `ticks` moves: `step` added to each gun at a time, `time` (ticks in 256ths) between steps */
export function fadeRate(current: Uint8Array, to: Uint8Array, ticks: number): { time: number; step: number } {
  let most = 0;
  for (let i = 0; i < 768; i++) most = Math.max(most, Math.abs(to[i]! - current[i]!));
  let t = ((ticks << 16) >> 16) << 8;
  if (most) t = Math.min(0x7fff, Math.trunc(t / most));
  const unit = t & 0xffff;
  let time = unit, step = 1;
  while (step <= most && ((time << 16) >> 16) < 0x100) { time = (time + unit) & 0xffff; step++; }
  return { time, step };
}

/** `e91e`: one step of `current` towards `to`; false when nothing was left to move */
export function fadeStep(current: Uint8Array, to: Uint8Array, step: number): boolean {
  let moved = false;
  for (let i = 0; i < 768; i++) {
    const c = current[i]!, t = to[i]!;
    if (c === t) continue;
    moved = true;
    current[i] = c > t ? Math.max(t, c - step) : Math.min(t, c + step);
  }
  return moved;
}

/**
 * `e79d`: a whole fade. Each value given out is a wait in ticks, after the step made before it; the sum of the waits is
 * how long the program stands in the routine.
 */
export function* fade(current: Uint8Array, to: Uint8Array, ticks: number): Generator<number, void, void> {
  const { time, step } = fadeRate(current, to, ticks);
  let acc = 0, moved = true;
  while (moved) {
    acc = (acc + time) & 0xffff;
    const wait = ((acc << 16) >> 16) >> 8;
    acc &= 0xff;
    moved = fadeStep(current, to, step);
    // (the step that finds nothing to move is not waited for)
    if (moved) yield Math.max(0, wait);
  }
}

/** `8a2a`, as the cross fade calls it (whole pages): every pixel becomes `table[picture * 256 + what is there]` */
export function blendPage(picture: Uint8Array, page: Uint8Array, table: Uint8Array): void {
  for (let i = 0; i < 64000; i++) page[i] = table[(picture[i]! << 8) | page[i]!]!;
}
