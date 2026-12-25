/**
 * Abandoned Places 2 (Amiga): the message table, split from the user's `Game_xx.txt` and `Play_xx.txt` as
 * `main` 0x4516 does it (checked against that routine, `__tests__/messages.test.ts`). A message ends at the
 * two characters `\n`; a section ends at `\e`; the first file gives one section, the second seven. Line
 * breaks and runs of spaces become one space; other `\` codes stay in the string.
 */
const NEWLINE = 10, SPACE = 32, BACKSLASH = 92;
/** `\c` takes one more character (the table at `main` 0x13DAA); every other code is one. */
const CODE_BYTES: Record<string, number> = { c: 2 };

export interface Messages {
  /** the game's global message number is the index */
  list: string[];
  /** cumulative counts after each of the eight sections (the first seven are the game's words at 0x54DA) */
  bounds: number[];
}

export function splitMessages(game: Uint8Array, play: Uint8Array): Messages {
  const list: string[] = [];
  const bounds: number[] = [];
  const section = (b: Uint8Array, at: number): number => {
    let text = '', space = true;
    while (at < b.length) {
      let c = b[at++]!;
      if (c === NEWLINE) c = SPACE;
      if (c === SPACE) {
        if (space) continue;
        space = true;
      } else space = false;
      if (c !== BACKSLASH) { text += String.fromCharCode(c); continue; }
      space = true;
      const code = String.fromCharCode(b[at]!);
      if (code === 'e') return at + 1;
      if (code === 'n') { list.push(text); text = ''; at++; continue; }
      text += '\\';
      for (let i = 0; i < (CODE_BYTES[code] ?? 1); i++) text += String.fromCharCode(b[at++]!);
    }
    throw new Error('message file ends inside a section');
  };
  section(game, 0);
  bounds.push(list.length);
  for (let i = 0, at = 0; i < 7; i++) { at = section(play, at); bounds.push(list.length); }
  return { list, bounds };
}

/** A message as plain lines: `\l` breaks the line, `\s` is the substituted name, the rest is dropped. */
export function plainText(message: string, name = ''): string {
  return message.replace(/\\c./g, '').replace(/\\l/g, '\n').replace(/\\s/g, name).replace(/\\./g, '').trim();
}
