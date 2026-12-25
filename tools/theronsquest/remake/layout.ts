/** Where the remake's own screen puts things, in 320x200 pixels. Not the game's screen. */
import type { COMMANDS } from '../pcecd/play.ts';

export type Command = keyof typeof COMMANDS;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const within = (r: Rect, x: number, y: number): boolean => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;

export const VIEW_AT: Rect = { x: 48, y: 4, width: 224, height: 136 };

const button = (column: number, row: number, command: Command, label: string) => ({
  command,
  label,
  rect: { x: 100 + column * 40, y: 146 + row * 25, width: 38, height: 23 } as Rect,
});

const BUTTONS = [
  button(0, 0, 'left', 'turn L'),
  button(1, 0, 'forward', 'ahead'),
  button(2, 0, 'right', 'turn R'),
  button(0, 1, 'sidestepLeft', 'left'),
  button(1, 1, 'back', 'back'),
  button(2, 1, 'sidestepRight', 'right'),
];

export const layout = () => BUTTONS;

/** The seven dungeons of the first screen. */
export const PICK: Rect[] = Array.from({ length: 7 }, (_, i) => ({ x: 90, y: 34 + i * 22, width: 140, height: 19 }));
