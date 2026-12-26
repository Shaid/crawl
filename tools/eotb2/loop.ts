/**
 * What `START.EXE`'s main loop does beside input, timers and drawing: the background sound (0x1CA4C). Compared with the
 * program under Unicorn (`rules_oracle/ambient.py`).
 */
import { B, type Game2 } from './remake/rules.ts';

/** data segment: the clock, and the clock of the next sound */
export const AMBIENT = { clock: 0x6684, next: 0xef2a } as const;

const nextTime = (g: Game2) => g.w32(AMBIENT.next, (g.u32(AMBIENT.clock) + 18 * ((g.roll(1, 10, 3) << 16) >> 16)) >>> 0);
/** 0x1C9DF: before the loop's first pass */
export const ambientStart = (g: Game2): void => { nextTime(g); };

/** when the time has passed: the next one 4 to 13 seconds on, and one of two sounds up to eleven squares along the row */
export function ambientSound(g: Game2): void {
  const now = g.u32(AMBIENT.clock);
  if (g.u32(AMBIENT.next) >= now) return;
  nextTime(g);
  const id = (g.roll(1, 2, -1) & 0xffff) ? 0x1b : 0x1c;
  g.call('sound.at', id, (g.u16(B.party) + g.roll(1, 12, -1)) & 0xffff);
}
