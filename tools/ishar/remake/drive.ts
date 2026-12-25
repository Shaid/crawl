/** A scripted player for tools and tests: clicks and keys at given video frames. */
import type { Machine } from './machine.ts';

export type Act = [tick: number, act: { click: [number, number] } | { key: number }];

/** through the logo and title to the language menu, English, into the game, two steps and a turn */
export const INTRO_TO_GAME: Act[] = [
  [6000, { click: [160, 100] }],
  [7000, { click: [160, 100] }],
  [9000, { key: 0x31 }],
  [9600, { click: [285, 82] }],
  [9700, { click: [285, 82] }],
  // turn left (the pad: top row sidesteps and steps forward, bottom row turns and steps back)
  [9800, { click: [266, 108] }],
];

/** run the machine to tick `to`; `before` is called ahead of each tick */
export function play(m: Machine, acts: Act[], to: number, before?: () => void): void {
  let release = -1;
  while (m.ticks < to && !m.halted) {
    for (const [at, act] of acts) {
      if (at !== m.ticks) continue;
      if ('key' in act) m.tap(act.key);
      else {
        [m.input.x, m.input.y] = act.click;
        m.input.buttons = 1;
        release = m.ticks + 6;
      }
    }
    if (m.ticks === release) m.input.buttons = 0;
    before?.();
    m.tick();
  }
}
