/** What a key means while a screen of the program's is up, a fight is on, or the party stands still: a player's keys only. */
import type { Mm3Cmd } from './engine';
import { PAGE_ENTER } from '../member.ts';
import { MOVE } from '../walk.ts';

/** the program's dispatcher codes behind the letters of a fight */
/** the keys of the member page's stat boxes, in the program's order (letters of ours; Q is the program's quick reference) */
export const STAT_KEYS = [...'ABCDFGHJKLMNOPRSTUVW'].map(c => `Key${c}`);

/** the keys of a command's screens, as the codes the program reads */
function screenKey(kind: string, code: string): number | null {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1];
  const member = /^F([1-8])$/.exec(code)?.[1];
  const enter = code === 'Enter' || code === 'NumpadEnter';
  if (kind === 'key') return 13;
  if (code === 'Escape') return 27;
  // the control panel: its letters and the asker's Y and N; every other key closes it
  if (kind === 'control') {
    const letter = /^Key([A-Z])$/.exec(code)?.[1];
    return letter ? letter.charCodeAt(0) : member ? 200 + Number(member) : digit !== undefined ? 48 + Number(digit) : enter ? 13 : code === 'Space' ? 32 : code === 'Tab' ? 9 : null;
  }
  // any key leaves these two
  if (kind === 'info' || kind === 'reference') return 13;
  if (kind === 'items') {
    // Y and N answer the throw-away question; digits pick a row, F1-F8 a member
    const keys: Record<string, number> = { KeyE: 69, KeyR: 82, KeyU: 85, KeyD: 68, KeyY: 89, KeyN: 78, PageUp: 242, PageDown: 243, Space: 13 };
    return member ? 200 + Number(member) : digit && digit !== '0' ? 48 + Number(digit) : enter ? 13 : keys[code] ?? null;
  }
  if (kind === 'stat' || kind === 'identify' || kind === 'detect') return enter || code === 'Space' ? 13 : null;
  // the page's twenty stat boxes by letter
  if (kind === 'page' && STAT_KEYS.includes(code)) return STAT_KEYS.indexOf(code);
  if (kind === 'page') {
    // the boxes' cursor: left and right step a column, up and down a box; Enter opens the box it stands on
    const keys: Record<string, number> = { KeyI: 73, KeyE: 69, KeyQ: 81, ArrowLeft: 240, ArrowRight: 241, ArrowUp: 242, ArrowDown: 243 };
    return member ? 200 + Number(member) : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : enter ? PAGE_ENTER : keys[code] ?? null;
  }
  if (kind === 'exchange') return member ? 200 + Number(member) : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : null;
  if (kind === 'number') return digit !== undefined ? 48 + Number(digit) : enter ? 13 : code === 'Backspace' ? 8 : null;
  if (kind === 'message') return enter || code === 'Space' ? 13 : null;
  if (kind === 'spell') return member ? 200 + Number(member) : digit && digit >= '1' && digit <= '8' ? 200 + Number(digit) : code === 'KeyC' ? 67 : code === 'KeyN' ? 78 : null;
  if (kind === 'book') return member ? 200 + Number(member) : digit !== undefined ? 48 + Number(digit) : enter ? 13 : code === 'KeyS' ? 83 : code === 'ArrowUp' ? 0 : code === 'ArrowDown' ? 1 : code === 'PageUp' ? 222 : code === 'PageDown' ? 223 : null;
  if (kind === 'member') return member ? 200 + Number(member) : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : null;
  if (kind === 'beacon') return code === 'KeyR' ? 82 : code === 'KeyS' ? 83 : null;
  if (kind === 'element') return ({ KeyF: 70, KeyE: 69, KeyC: 67, KeyA: 65 } as Record<string, number>)[code] ?? null;
  return code === 'KeyN' ? 78 : enter ? 13 : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : null;
}
const FIGHT_KEYS: Record<string, number> = { KeyF: 70, KeyA: 65, KeyB: 66, KeyR: 82, KeyC: 67, KeyU: 85, KeyO: 79, KeyI: 73, KeyQ: 81, Digit1: 49, Digit2: 50, Digit3: 51 };

export interface KeyState { ask: string | null; screen: string | null; fight: boolean }
/**
 * `undefined`: the key is not the panel's (the shell's key map takes it); `null`: the panel swallows it;
 * otherwise the command it gives.
 */
export function panelKey({ ask, screen, fight }: KeyState, code: string): Mm3Cmd | null | undefined {
  const cmd = (n: number | null): Mm3Cmd | null => (n === null ? null : { kind: 'fight', code: n });
  // a command's screen takes every key, so none of them walks or turns
  if (!ask && screen) return cmd(screenKey(screen, code));
  // the program's key for its control panel
  if (!ask && code === 'Tab') return cmd(9);
  // in a fight the letters are commands, not steps
  if (fight && !ask && code in FIGHT_KEYS) return cmd(FIGHT_KEYS[code]!);
  // out of a fight: C casts, R rests, F1-F8 or 1-8 open a member's page
  if (!fight && !ask) {
    const n = /^(?:F|Digit)([1-8])$/.exec(code)?.[1];
    if (code === 'KeyI') return cmd(73);
    // the panel's other buttons; the program's D for dismissing is a side step here, so that is X (ours)
    const button = ({ KeyB: 66, KeyX: 68, KeyV: 86, KeyM: 77 } as Record<string, number>)[code];
    if (button) return cmd(button);
    if (code === 'KeyC' || code === 'KeyR' || n) return cmd(n ? 200 + Number(n) : code === 'KeyR' ? 82 : 67);
  }
  // the choice of a member: the program's own F keys (the digits are in the shell's key map)
  if (ask === 'pick') {
    const n = /^F([1-8])$/.exec(code)?.[1];
    return n ? { kind: 'pick', who: Number(n) - 1 } : undefined;
  }
  // the hand-out, the warnings and the reports take any key
  if (ask === 'key') return cmd(13);
  if (ask === 'shop') {
    // the item screen's keys, and the letters of the shelves and the deals
    const letter = /^Key([WAMSFI])$/.exec(code)?.[1];
    // the guild's spell list also takes 0 for the tenth row and the arrows
    const extra = code === 'Digit0' ? 48 : code === 'ArrowUp' ? 0 : code === 'ArrowDown' ? 1 : null;
    return cmd(letter ? letter.charCodeAt(0) : extra ?? screenKey('items', code) ?? (code === 'Enter' ? 13 : null));
  }
  if (ask === 'inn') {
    // the roster screen: 1-4 the listed, F1-F8 the party; C create, D delete, R remove, E leave; the arrows scroll
    const n = /^F([1-8])$/.exec(code)?.[1], d = /^(?:Digit|Numpad)([1-8])$/.exec(code)?.[1], letter = /^Key([CDREX])$/.exec(code)?.[1];
    return cmd(n ? 200 + Number(n) : d ? (screen === 'pickRemove' ? 200 : 48) + Number(d) : letter ? letter.charCodeAt(0)
      : code === 'ArrowUp' ? 242 : code === 'ArrowDown' ? 243 : code === 'Escape' ? 27 : code === 'Space' ? 32 : null);
  }
  if (ask === 'create') {
    const letter = /^Key([RCMIPESAL])$/.exec(code)?.[1];
    const keys: Record<string, number> = { Escape: 27, Enter: 13, NumpadEnter: 13, Tab: 9, Space: 32, ArrowUp: 240, ArrowDown: 241, ArrowLeft: 242, ArrowRight: 243 };
    return cmd(letter ? letter.charCodeAt(0) : keys[code] ?? null);
  }
  if (ask === 'svc') {
    const n = /^(?:F|Digit|Numpad)([1-8])$/.exec(code)?.[1], letter = /^Key([A-Z])$/.exec(code)?.[1];
    return cmd(n ? 200 + Number(n) : code === 'Escape' ? 27 : letter ? letter.charCodeAt(0) : code === 'Space' || code === 'Enter' ? 32 : null);
  }
  return undefined;
}

/** the shell's key map for what `panelKey` leaves to it */
const move = (code: number) => ({ cmd: { kind: 'move', code } as Mm3Cmd, repeat: true });
const pick = (who: number) => ({ cmd: { kind: 'pick', who } as Mm3Cmd, repeat: false });
export const MM3_KEYMAP: Record<string, { cmd: Mm3Cmd; repeat: boolean }> = {
  KeyW: move(MOVE.forward), ArrowUp: move(MOVE.forward), KeyS: move(MOVE.back), ArrowDown: move(MOVE.back),
  KeyQ: move(MOVE.left), ArrowLeft: move(MOVE.left), KeyE: move(MOVE.right), ArrowRight: move(MOVE.right),
  KeyA: move(MOVE.strafeLeft), KeyD: move(MOVE.strafeRight), Space: move(MOVE.wait),
  KeyY: { cmd: { kind: 'yes', yes: true }, repeat: false }, KeyN: { cmd: { kind: 'yes', yes: false }, repeat: false },
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`Digit${i + 1}`, pick(i)])), Escape: pick(-1),
};
