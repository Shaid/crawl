/**
 * The control panel `OV4+0xB90C`: loading, saving, the music and effects switches, the delay, leaving the program and the
 * wizard's help. One key at a time, with what the program draws and asks of the rest of itself in order; compared with the
 * program as whole runs on made-up strings (rules_oracle/rules40.py). Every word is read from the user's executable.
 * Left out: a hidden letter sequence of the program's, whose only effect is cleared again on the way out, and the byte
 * `A4-0x32DD` (held at 0 over a question and cleared on the way out), which no port here reads.
 */
import { cformat } from './cformat.ts';
import { confirmOf, notice, type ItemWords } from './item-windows.ts';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';

/** what the panel waits for a key on */
export type PanelAt = 'buttons' | 'noLoad' | 'noSave' | 'noSaveHere' | 'saved' | 'quit' | 'wizard';
/** what the panel draws (`w` open, `p` print, `c` close) and what it asks for */
export type PanelOp =
  | ['w', number[], string] | ['p', string] | ['c', number]
  | ['song'] | ['write'] | ['list'] | ['save'] | ['load'] | ['pick'] | ['exit']
  | ['cue', number] | ['tomap', number] | ['entrance'] | ['entered'] | ['turned', number];

export interface PanelHost {
  words: ItemWords;
  /** the name of the game being played */
  game: string;
  emit(op: PanelOp): void;
  /** how many saved games there are */
  saves(): number;
  /** the program's picker of saved games: false = left without one */
  pick(): boolean;
}

/** `R+0x188A`'s eight words (`OV4+0xB9D6`) */
export const PANEL_WINDOW = [0x50, 0x1c, 0xb0, 0x78, 1, 0x96, 4, 0x18];
/** the panel's draw list: two of its frames follow the switches */
export const PANEL_LIST = -0x2d40;
/** the delay button's own list is built on the stack; our own handle for it */
export const DELAY_LIST = -0x2;
/** the click places: four tables of the data segment; a place's number is its key */
export const PANEL_TABLE = [-0x3032, -0x3022, -0x301b, -0x3014] as const;
export const EFFECTS = -0x1664, MUSIC = -0x1663, DELAY = -0x1662;
const ON = -0x52b2, OFF = -0x52ae, MODE = -0x104a;
/** the map record's byte that allows saving (`OV4+0x14B24`), of the block the party stands in */
const mayNotSave = (m: Mem) => !m.r8(g(-0xde) + 0x30c + 0x340 * ((m.r8(g(0xdb9)) << 24) >> 24));

/** what `R+0x85DE` composes: the buttons, the two switches' words and the delay */
export function statusText(w: ItemWords, effects: number, music: number, delay: number): string {
  return cformat(w.string(0, 0x865f), [w.list(PANEL_LIST), w.name(effects ? ON : OFF), w.name(music ? ON : OFF), delay]);
}

export function panelWindow(w: ItemWords, effects: number, music: number, delay: number, game: string): ServiceWindow {
  return { open: PANEL_WINDOW, texts: [cformat(w.string(4, 0xbccb), [statusText(w, effects, music, delay), game]), w.string(4, 0xbd75)] };
}

/** the refusals in a fight (`R+0xBEF6`) */
export const panelNotice = (w: ItemWords, at: 'noLoad' | 'noSave'): ServiceWindow => notice(w, w.string(4, at === 'noLoad' ? 0xbd88 : 0xbdb6));
/** the save routine's own refusal on a map that does not allow it */
export const noSaveHere = (w: ItemWords): ServiceWindow => notice(w, w.string(4, 0x14d12));
/** the save routine's own window: it says it is saving, then that the game is saved, and waits for a key */
export const savingWindow = (w: ItemWords, game: string): ServiceWindow =>
  ({ open: [0x63, 0x3b, 0x8a, 0x52, 1, 0x96, 4, 0x18], texts: [cformat(w.string(4, 0x14d75), [game]), cformat(w.string(4, 0x14d93), [game])] });
/** the two questions (`R+0x8A40`) */
export const panelAsk = (w: ItemWords, at: 'quit' | 'wizard'): ServiceWindow => confirmOf(w, w.string(4, at === 'quit' ? 0xbdd3 : 0xbdf2));

const show = (host: PanelHost, win: ServiceWindow) => {
  host.emit(['w', [...win.open], win.texts[0]!]);
  for (const t of win.texts.slice(1)) host.emit(['p', t]);
};

export function openPanel(m: Mem, host: PanelHost): void {
  show(host, panelWindow(host.words, m.r8(g(EFFECTS)), m.r8(g(MUSIC)), m.r8(g(DELAY)), host.game));
}

/** one key at a wait; the next wait, or null when the panel has gone */
export function panelKey(m: Mem, at: PanelAt, key: number, host: PanelHost): PanelAt | null {
  const w = host.words, fight = m.r8(g(MODE)) === 2;
  const status = () => host.emit(['p', statusText(w, m.r8(g(EFFECTS)), m.r8(g(MUSIC)), m.r8(g(DELAY)))]);
  if (at === 'noLoad' || at === 'noSave') { host.emit(['c', 1]); return 'buttons'; }
  if (at === 'noSaveHere' || at === 'saved') { host.emit(['c', 1]); host.emit(['write']); return 'buttons'; }
  if (at === 'quit' || at === 'wizard') {
    // the asker takes its two buttons, Y, N and Esc, and ignores every other key
    const yes = key === 0 || key === 89;
    if (!yes && key !== 1 && key !== 27 && key !== 78) return at;
    host.emit(['c', 1]);
    if (!yes) return 'buttons';
    if (at === 'quit') { host.emit(['exit']); return null; }
    wizardHelp(m, host);
    return null;
  }
  switch (key) {
    case 0: case 69: // effects
      m.w8(g(EFFECTS), m.r8(g(EFFECTS)) ^ 1);
      status(); host.emit(['song']);
      return 'buttons';
    case 1: case 77: // music
      m.w8(g(MUSIC), m.r8(g(MUSIC)) ^ 1);
      host.emit(['song']); status(); host.emit(['song']);
      return 'buttons';
    case 2: case 68: { // delay, 0 to 9 and round
      const next = (m.r8(g(DELAY)) + 1) & 0xff;
      m.w8(g(DELAY), next > 9 ? 0 : next);
      host.emit(['p', cformat(w.string(4, 0xbd77), [w.list(DELAY_LIST), m.r8(g(DELAY))])]);
      status(); host.emit(['song']);
      return 'buttons';
    }
    case 3: case 76: { // load
      if (fight) { show(host, panelNotice(w, 'noLoad')); return 'noLoad'; }
      host.emit(['c', 1]); host.emit(['write']); host.emit(['list']);
      const n = host.saves();
      // with no saved game the program goes on waiting with its window closed
      if (!n) return 'buttons';
      if (n > 1) {
        host.emit(['pick']);
        if (!host.pick()) { openPanel(m, host); return 'buttons'; }
      }
      host.emit(['load']);
      return null;
    }
    case 4: case 83: { // save
      if (fight) { show(host, panelNotice(w, 'noSave')); return 'noSave'; }
      host.emit(['write']);
      if (mayNotSave(m)) { show(host, noSaveHere(w)); return 'noSaveHere'; }
      const done = savingWindow(w, host.game);
      host.emit(['w', [...done.open], done.texts[0]!]); host.emit(['save']); host.emit(['p', done.texts[1]!]);
      return 'saved';
    }
    case 5: case 81: show(host, panelAsk(w, 'quit')); return 'quit';
    case 6: case 87: show(host, panelAsk(w, 'wizard')); return 'wizard';
    // G and R leave the panel open (they belong to the sequence that is left out)
    case 71: case 82: return 'buttons';
    default: // every other key closes the panel
      host.emit(['c', 1]);
      return null;
  }
}

/**
 * The wizard's help (`OV4+0xBB36`): the panel closes, the party is put at the entrance of the first town and every member
 * above the first level loses one.
 */
export function wizardHelp(m: Mem, host: Pick<PanelHost, 'emit'>): void {
  host.emit(['c', 1]);
  host.emit(['cue', 0x33]);
  host.emit(['tomap', 1]);
  host.emit(['entrance']);
  host.emit(['entered']);
  for (let i = 0; i < m.r8(g(-0x1672)); i++) {
    const level = g(CHAR0) + i * CHAR_SIZE + 0x23;
    if (m.r8(level) > 1) m.w8(level, m.r8(level) - 1);
  }
  host.emit(['turned', 1]);
}
