/**
 * The kinds of item: the program's start-up script `ONETIME.INF` sets them up with functions 13 (how many) and 14
 * (one kind), `2d50` (code). A kind is the program's 13 bytes: +0 name, +2 picture class, +3 flags, +5 a word,
 * +7 the kind's own script, +8..10 three values (the first is what the hand icon asks for), +11 a word.
 */
import { EmcState, loadEmc } from '../emc.ts';

export function itemKinds(script: Uint8Array): Uint8Array[] {
  const kinds: Uint8Array[] = [];
  const e = new EmcState(loadEmc(script));
  e.reset();
  if (!e.start(0)) return kinds;
  const step = () => e.step((k, s) => {
    if (k !== 14) return 1;
    const r = new Uint8Array(13), v = new DataView(r.buffer);
    v.setUint16(0, s.arg(1), true); r[2] = s.arg(2); v.setUint16(3, s.arg(8), true); v.setUint16(5, s.arg(3), true);
    r[7] = s.arg(4); r.set([s.arg(5), s.arg(6), s.arg(7)].map(x => x & 0xff), 8); v.setUint16(11, s.arg(9), true);
    kinds[s.arg(0)] = r;
    return 1;
  });
  for (let n = 0; n < 100000 && step(); n++);
  return kinds;
}
