/**
 * The program's picker of saved games (`../save-picker.ts`) on the remake's screen, for the control panel's Load and the
 * title's: its page, buttons and click places come from the user's executable, the games are the shell's save slots.
 * The list is the shell's to know, so nothing of this is state. Ours: a slot made outside the game shows no level, and
 * the line for the chosen file's name repeats the slot's.
 */
import { buttonRects, type Rect } from '../frame.ts';
import { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';
import { PICKER_LISTS, PICKER_TABLE, PICKER_WINDOW, pickerKey, pickerText, type PickerState } from '../save-picker.ts';
import { readList, type Box } from './boxes.ts';
import { dataHunkOf } from './data-hunk.ts';
import { itemWords } from './item-boxes.ts';

export interface OfferedGame { name: string; level: number | null }
/** the program keeps ten games */
export const MOST = 10;
/** what a name's column holds: the level stands to the right of it */
const NAME_ROOM = 16;

export class SavePicker {
  private readonly exe: Uint8Array;
  private readonly games: OfferedGame[];
  private readonly mem = new ImageMem();
  private state: PickerState = { marked: -1, done: false };
  constructor(exe: Uint8Array, games: readonly OfferedGame[]) {
    this.exe = exe;
    this.games = games.slice(0, MOST);
    this.mem.bytes.set(dataHunkOf(exe));
  }
  get marked(): number { return this.state.marked; }

  box(): Box {
    const words = itemWords(this.exe);
    const [x, y, w, h, pen, , style, frame] = PICKER_WINDOW as [number, number, number, number, number, number, number, number];
    const shown = this.games.map(s => ({ name: s.name.slice(0, NAME_ROOM), level: s.level, file: s.name }));
    const lists = Object.fromEntries(PICKER_LISTS.map(d => [words.list(d), readList(this.mem, d, ['scroll.icn'])]));
    return { x, y, w, h, pen, style, frame: frame !== 0xffff, texts: [pickerText(words, shown, this.state.marked)], lists };
  }
  areas(): Rect[] { return buttonRects(this.mem, ...(PICKER_TABLE.map(d => g(d)) as [number, number, number, number])); }

  private step(key: number, clicked = false): string | null | undefined {
    this.state = pickerKey(this.state, key, this.games.length, clicked).state;
    return this.state.done ? this.games[this.state.marked]?.name ?? null : undefined;
  }
  /** the chosen game, `null` when none is wanted, `undefined` while it still asks */
  press(code: string): string | null | undefined {
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1];
    // L beside the program's S: our panel's letter for loading
    const keys: Record<string, number> = { Escape: 27, Enter: 13, NumpadEnter: 13, KeyS: 83, KeyL: 83, ArrowUp: 242, ArrowDown: 243, PageUp: 222, PageDown: 223 };
    const key = digit !== undefined ? 48 + Number(digit) : keys[code];
    return key === undefined ? undefined : this.step(key);
  }
  click(x: number, y: number): string | null | undefined {
    const n = this.areas().findIndex(([l, t, w, h]) => x >= l && x < l + w && y >= t && y < t + h);
    return n < 0 ? undefined : this.step(n, true);
  }
}
