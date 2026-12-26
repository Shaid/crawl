/**
 * What INTERP.EXE's mouse, keyboard and timer handlers post into the event queue (0x15cc0, 0x15e60, 0x15bf0).
 * Read from the code, not run under the harness. A region notification names a pane in its parameter.
 */
import type { Events } from './events.ts';
import { EV_KEY, EV_MOUSE_MOVE, EV_TIMER } from './events.ts';
import type { Gfx } from './gfx.ts';

export interface Mouse { x: number; y: number; left: boolean; right: boolean }
const ENTER = 3, LEAVE = 4;

const inside = (g: Gfx, pane: number, m: Mouse): boolean =>
  g.edge(pane, 'x0') <= m.x && g.edge(pane, 'x1') >= m.x && g.edge(pane, 'y0') <= m.y && g.edge(pane, 'y1') >= m.y;

export function moveMouse(ev: Events, g: Gfx, m: Mouse, x: number, y: number): void {
  if (x === m.x && y === m.y) return;
  m.x = x;
  m.y = y;
  ev.postOver(EV_MOUSE_MOVE, (y << 16) | x);
  for (const l of ev.s.lists[ENTER] ?? []) {
    if (!inside(g, l.param, m)) l.flags = 0;
    else if (!l.flags) { l.flags = 1; ev.post(-1, ENTER, l.param); }
  }
  for (const l of ev.s.lists[LEAVE] ?? []) {
    if (inside(g, l.param, m)) l.flags = 1;
    else if (l.flags) { l.flags = 0; ev.post(-1, LEAVE, l.param); }
  }
}

const region = (ev: Events, g: Gfx, m: Mouse, type: number): void => {
  for (const l of ev.s.lists[type] ?? []) if (inside(g, l.param, m)) ev.post(-1, type, l.param);
};

/** a button going down or up: the machine's events, then those of the regions under the pointer */
export function setButton(ev: Events, g: Gfx, m: Mouse, which: 'left' | 'right', down: boolean): void {
  if (m[which] === down) return;
  m[which] = down;
  const up = down ? 0 : 1, right = which === 'right' ? 2 : 0;
  ev.post(-1, 9 + up, 0);
  ev.post(-1, 5 + right + up, 0);
  region(ev, g, m, 0x0b + right + up);
  region(ev, g, m, 0x0f + up);
}

/** `code` as the BIOS gives it: the character, or scan code << 8 for a key without one */
export const pressKey = (ev: Events, code: number): void => ev.post(-1, EV_KEY, code);

/** the timer's count, about 30 a second; one pending event carries the latest */
export const tick = (ev: Events, count: number): void => ev.postOver(EV_TIMER, count);
