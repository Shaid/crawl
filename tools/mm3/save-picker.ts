/**
 * The program's picker of saved games `R+0xAE44`: up to ten names with the highest level in each, one marked, loaded with
 * Enter or S. One key at a time; compared with the program as whole runs on made-up strings and games
 * (rules_oracle/rules42.py, __tests__/panel-buttons.test.ts). Every word is read from the user's executable.
 *
 * The program holds ten games at most (`R+0x8200`), so its scrolling never moves; it is ported as it stands, but a list
 * longer than ten is cut by the caller.
 */
import { cformat } from './cformat.ts';
import type { ItemWords } from './item-windows.ts';
import type { ServiceWindow } from './service-windows.ts';

export interface SavedGame { name: string; /** the highest level in the party; null = not known (ours: no level is printed) */ level: number | null; /** what the program shows as the file's name */ file: string }
/** `marked` -1 = none; `done` once the picker has closed */
export interface PickerState { marked: number; done: boolean }

export const PICKER_WINDOW = [0x1b, 6, 0xb4, 0x88, 1, 0x96, 4, 0x18];
/** its two draw lists: the arrows and the buttons; and the four tables of its click places (a place's number is its key) */
export const PICKER_LISTS = [-0x32ae, -0x32d6] as const;
export const PICKER_TABLE = [-0x328a, -0x3268, -0x3258, -0x3248] as const;
const ROWS = 10, MARK = 0x1f;

export function pickerText(w: ItemWords, games: readonly SavedGame[], marked: number): string {
  const rows = Array.from({ length: ROWS }, (_, i) => {
    const s = games[i], name = s?.name ?? '';
    // a game without a name is a blank line, whatever its level
    return [i === marked ? MARK : 0, name, name && s!.level !== null ? cformat(w.string(0, 0xb4c3), [s!.level]) : ''] as const;
  });
  return cformat(w.string(0, 0xb4da), [...PICKER_LISTS.map(d => w.list(d)), ...rows.flat(), games[marked]?.file ?? '']);
}
export const pickerWindow = (w: ItemWords, games: readonly SavedGame[], marked: number): ServiceWindow => ({ open: PICKER_WINDOW, texts: [pickerText(w, games, marked)] });

/** one key; `drawn` tells whether the program prints its page again. `clicked`: 13 is a click place too, a page up */
export function pickerKey(s: PickerState, key: number, count: number, clicked = false): { state: PickerState; drawn: boolean } {
  const still = { state: s, drawn: false }, again = { state: s, drawn: true };
  const take = s.marked === -1 ? still : { state: { ...s, done: true }, drawn: false };
  if (key === 12 || key === 27) return { state: { marked: -1, done: true }, drawn: false };
  if (key === 15 || key === 83) return take;
  if (key === 13) return clicked ? again : take;
  if (key === 0 || key === 1 || key === 14 || key === 222 || key === 223 || key === 242 || key === 243) return again;
  // the places 2 to 11 are the rows; the digits too, with 0 for the tenth
  const row = key >= 2 && key <= 11 ? key - 2 : key === 48 ? 9 : key >= 49 && key <= 57 ? key - 49 : -1;
  if (row < 0 || row >= count) return still;
  return { state: { ...s, marked: s.marked === row ? -1 : row }, drawn: true };
}
