/**
 * Black Crypt (Amiga): the PARTY REORDER `+0x1017E` (name-bar click, hotspot ids 0xA-0xD). HARNESS (pass 12, family `reorder`, rules_oracle/make_vectors_reorder.py): the real routine runs in musashi from the point
 * after its first picker (`G 0x101B0 0x10368`, D2 = the first position, the second picker `+0x10852` hooked to return the second position); every changed A4 byte is compared with `reorder` (test
 * `rules-reorder.test.ts`, null controls).
 *
 * The routine runs the mode-10 picker (`+0x10852`) twice: the first pick d2 (4 = cancel), then every other character's state byte A4+0x1A07+k is set to 3 while the second is picked (d4, 4 = cancel); afterwards the
 * state byte of any character whose word A4+0x1A0C+2k == 7 is cleared again. With both picks real (neither 4) the two POSITIONS swap in the order array A4+0x1E74 and in the state byte A4+0x1A07 / word A4+0x1A0C
 * arrays (the word keeps only its low byte on the way: `d5 = byte +1`), and the array A4+0x19F8 (indexed by the character in that position) swaps its two entries after the order swap; then redraw `+0x148C8(1, 1)`,
 * `+0x203A0`, `+0x24A34`. The pickers themselves are UI loops (clicks on the portraits / name bars, ids 0-3 pick, 4 cancels): `BcSim` takes the two positions as a command.
 */
import { A4Mem } from './rules-spell';

export function reorder(a: A4Mem, d2: number, pickSecond: () => number, h: { ui?: (off: number, args: number[]) => void } = {}): void {
  a.setB(0x1a05, 0); a.setB(0x1a04, 0);
  let d4 = 0;
  if (d2 !== 4) {
    a.setB(0x1a07 + d2, 0);
    for (let k = 0; k < 4; k++) if (k !== d2) a.setB(0x1a07 + k, 3);
    a.setW(0x1a00, 0x9); a.setW(0x1a02, 0xd6dd);
    d4 = pickSecond();
    a.setB(0x1a07 + d2, 3);
    for (let k = 0; k < 4; k++) if (a.w(0x1a0c + 2 * k) === 7) a.setB(0x1a07 + k, 0);
  }
  if (d2 === 4 || d4 === 4) return;
  const d5 = a.b(0x1a0c + 2 * d2 + 1), d6 = a.b(0x1a07 + d2);
  a.setW(0x1a0c + 2 * d2, a.w(0x1a0c + 2 * d4)); a.setB(0x1a07 + d2, a.b(0x1a07 + d4));
  a.setW(0x1a0c + 2 * d4, d5); a.setB(0x1a07 + d4, d6);
  const o2 = a.w(0x1e74 + 2 * d2), o4 = a.w(0x1e74 + 2 * d4);
  a.setW(0x1e74 + 2 * d4, o2); a.setW(0x1e74 + 2 * d2, o4);
  // after the order swap position d2 holds o4 and position d4 holds o2
  const keep = a.w(0x19f8 + 2 * o4);
  a.setW(0x19f8 + 2 * o4, a.w(0x19f8 + 2 * o2)); a.setW(0x19f8 + 2 * o2, keep);
  h.ui?.(0x148c8, [1, 1]);
}
