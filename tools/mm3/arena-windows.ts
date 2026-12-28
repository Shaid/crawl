/**
 * The arena's windows (`OV5+0x2858`): the door (`OV5+0x206` in its form for this place, the question beside a picture), the
 * words that answer yes or no in the same window, and the speaker (`OV5+0x23B2`) after a fight, won or not over. Every word is the
 * user's: format strings of overlay 5 and the square's own texts. Compared with the program on made-up strings
 * (rules_oracle/rules43.py).
 */
import { cformat } from './cformat.ts';
import type { ArenaStage } from './arena.ts';
import { PANEL, PICTURE, type ServiceWindow } from './service-windows.ts';
import { g, type Mem } from './rules-mem.ts';

export interface ArenaWords {
  /** a string of overlay 5 */
  string(at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
  /** the square script's string */
  square(i: number): string;
  /** what `%8x` prints for a draw list: our own name for it */
  list(disp: number): number;
}
/** an item of the picture's draw list; the places the routine does not set are the file's own */
export interface ArenaPicture { file: string; x: number; y: number; flags: number; frame: number }
export interface ArenaWindow extends ServiceWindow {
  picture: [ArenaPicture, ArenaPicture];
  /** two buttons in the panel, or any key */
  asks: boolean;
}

/** overlay 5's strings */
const AT = { file: 0x4b4, frame: 0x4bb, door: 0x4d5, buttons: 0x4eb, face: 0x25cd, talkFrame: 0x25db, talk: 0x25ea, unfinished: 0x2ecc, won: 0x2ed6, reply: 0x2eeb } as const;
const OPEN = [8, 8, 0xd8, 0x84, 1, 0x96, 4, 0x18];
/** the place's number among the doors, the speaker's face, the names of the doors' pictures */
const PLACE = 7, FACE = 8, NAMES = -0x436e;

export function arenaWindow(m: Mem, s: ArenaStage, w: ArenaWords): ArenaWindow {
  const word = (o: number) => m.r16(g(PICTURE) + o);
  /** the frame, then what it holds; `frame` 0 where the picture stands still or begins */
  const picture = (frame: string, file: string, first: number): ArenaWindow['picture'] => [
    { file: frame, x: 1, y: 1, flags: word(10), frame: 0 }, { file, x: word(20), y: 7, flags: word(24), frame: first },
  ];
  if (s.at === 'door' || s.at === 'reply') {
    const texts = [cformat(w.string(AT.door), [w.square(0), w.list(PICTURE)]), cformat(w.string(AT.buttons), [w.list(PANEL)])];
    if (s.at === 'reply') texts.push(cformat(w.string(AT.reply), [w.square(s.yes ? 2 : 1), w.list(PICTURE)]));
    return { open: OPEN, texts, asks: s.at === 'door', picture: picture(w.string(AT.frame), cformat(w.string(AT.file), [w.name(NAMES + 4 * PLACE)]), 1) };
  }
  const said = s.at === 'won' ? cformat(w.square(3), [s.wins, s.wins * 1000]) : w.square(4);
  return {
    open: OPEN, asks: false, picture: picture(w.string(AT.talkFrame), cformat(w.string(AT.face), [FACE]), 0),
    texts: [cformat(w.string(AT.talk), [w.string(s.at === 'won' ? AT.won : AT.unfinished), said, w.list(PICTURE)])],
  };
}
