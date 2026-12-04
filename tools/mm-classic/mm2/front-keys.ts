/**
 * The front end's key reads (CODE+0x22586, the raw reader: an ASCII byte as typed, Ctrl-letter = the letter's control code, Esc 0x1B, Enter 0x0D, Backspace 0x08;
 * the screens upper-case letters themselves where they compare them, game-rules 19) from a DOM `KeyboardEvent.code`. Null: not a key the game would read.
 */
export function frontKey(code: string, mod: { ctrl: boolean; shift: boolean }, key?: string): number | null {
  // the character the user's layout typed (DOM `key`) when it is printable ASCII: the reader returns the byte as typed (browser audit 2026-12-05: only '-' and '.'
  // of the punctuation reached a name; Ctrl-letters stay the control codes below)
  if (key && key.length === 1 && !mod.ctrl && key.charCodeAt(0) >= 0x20 && key.charCodeAt(0) <= 0x7e) return key.charCodeAt(0);
  const m = /^Key([A-Z])$/.exec(code);
  if (m) { const c = m[1].charCodeAt(0); return mod.ctrl ? c - 0x40 : mod.shift ? c : c + 0x20; }
  const d = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (d) return 0x30 + Number(d[1]);
  return ({ Escape: 0x1b, Enter: 0x0d, NumpadEnter: 0x0d, Space: 0x20, Backspace: 0x08, Minus: 0x2d, Period: 0x2e } as Record<string, number>)[code] ?? null;
}
