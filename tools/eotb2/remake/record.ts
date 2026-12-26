/**
 * Records what play runs, for `rules_oracle/replay.py` to run again with `START.EXE`'s own routines: each script run
 * and each hit on a wall, with the game state before it, the answers given to questions and the state after. The file
 * holds the user's level data: it belongs under `build/`.
 */
import { createHash } from 'node:crypto';
import { B, type Game2 } from './rules.ts';
import { S } from './script.ts';

/** the game state both sides are given, and the port's is kept of after: offset and length in the data segment */
export const STATE: [number, number][] = [
  [0xa360, 0x2800], [0x71ca, 8400], [0x2218, 0xa0], [0x6de1, 1], [0x6de2, 0x48], [0x6dce, 8], [0x6962, 4], [0x6dd6, 2], [0x6e2a, 900],
  [0xe608, 6 * 0x159], [0xcc32, 2], [0xdf2a, 2], [0x946c, 2], [0xe59e, 2], [0xe4d4, 40], [0xcc5c, 180], [0x5a28, 2], [0xe5c8, 2],
];
export interface Record { level: number; kind: 'script' | 'wall'; block: number; arg: number; flags: number; answer: number; answers: number[]; before: string; after: string; to: number | null }

export function recorder(max: number) {
  const records: Record[] = [], seen = new Set<string>();
  /** how many runs were seen, and how many of those of the same kind, place and state */
  let runs = 0;
  const attach = (g: Game2) => {
    // a press beside the thing answers a rectangle test with no: the replay answers yes, so such a run is left out
    let missed = 0, given: number[] = [];
    const inner = g.host.call.bind(g.host);
    g.host.call = (name, args) => {
      const r = inner(name, args);
      if (name.startsWith('hit') && !r) missed++;
      if (name === 'answered') given.push(args[0]!);
      return r;
    };
    g.tap = (kind, block, arg) => {
      runs++;
      const mine: number[] = [];                                 // a level loaded inside a run starts runs of its own
      given = mine;
      const level = g.u16(B.level), sub = g.u16(B.sub), flags = g.u16(B.clickFlags), before_ = missed;
      const take = () => Buffer.concat(STATE.map(([o, n]) => g.d.subarray(o, o + n))).toString('base64');
      const before = take();
      // once for each place, argument and state of the walls and level flags
      const walls = createHash('sha256').update(g.d.subarray(0xa360, 0xa360 + 0x2800)).update(g.d.subarray(0x6de2, 0x6de2 + 0x48)).digest('hex');
      const key = `${level}:${kind}:${block}:${arg}:${walls}`;
      if (seen.has(key) || records.length >= max) return () => {};
      return () => {
        // counted only once a run ends: one stopped at a question is run again with its answer
        if (missed !== before_ || seen.has(key)) return;
        seen.add(key);
        const now = g.u16(B.level), moved = now !== level || g.u16(B.sub) !== sub;
        records.push({ level, kind, block, arg, flags, answer: g.u8(S.answer), answers: mine, before, after: take(), to: moved ? now : null });
      };
    };
  };
  return { records, attach, get runs() { return runs; } };
}
