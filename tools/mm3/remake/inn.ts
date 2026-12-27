/**
 * The inn's roster screen and character creation in the remake: the program's order of steps (`../roster.ts`) with our
 * own pages. A question goes through the command's replay, like every town service.
 */
import { createDraws, rosterDraws, type ScreenWords } from '../roster-windows.ts';
import { createAreas, diceShown, rosterAreas, Sheet, type InnArea, type InnPaper } from './inn-screen.ts';
import { createScreen, rosterScreen, ROSTER_SLOTS, OWN_SLOTS, type CreateState, type RosterView } from '../roster.ts';
import { g, type Mem } from '../rules-mem.ts';
import { CHAR0, CHAR_SIZE } from '../rules.ts';
import { maxHp, maxSp } from '../rules.ts';
import type { AskKind } from './squares.ts';

export const ROSTER_BYTES = ROSTER_SLOTS * CHAR_SIZE;
/** where the roster lies for the rules (ours: the program allocates it) */
export const ROSTER_AT = 0x600000;
const FRAME_AT = 0x3000000;

/** the program's memory with the roster beside it */
export class InnMem implements Mem {
  private readonly m: Mem;
  private readonly roster: Uint8Array;
  private readonly frame = new Uint8Array(0x20);
  constructor(m: Mem, roster: Uint8Array) { this.m = m; this.roster = roster; }
  private at(a: number): [Uint8Array, number] | null {
    return a >= FRAME_AT ? [this.frame, a - FRAME_AT] : a >= ROSTER_AT && a < ROSTER_AT + ROSTER_BYTES ? [this.roster, a - ROSTER_AT] : null;
  }
  r8(a: number) { const p = this.at(a); return p ? p[0][p[1]]! : this.m.r8(a); }
  r16(a: number) { return this.at(a) ? (this.r8(a) << 8) | this.r8(a + 1) : this.m.r16(a); }
  r32(a: number) { return this.at(a) ? ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0 : this.m.r32(a); }
  w8(a: number, v: number) { const p = this.at(a); if (p) p[0][p[1]] = v; else this.m.w8(a, v); }
  w16(a: number, v: number) { if (this.at(a)) { this.w8(a, (v >> 8) & 0xff); this.w8(a + 1, v & 0xff); } else this.m.w16(a, v); }
  w32(a: number, v: number) { if (this.at(a)) { this.w16(a, v >>> 16); this.w16(a + 2, v & 0xffff); } else this.m.w32(a, v); }
}

/** the program's words for a record's bytes, from the user's executable */
export interface InnWords { classes: string[]; races: string[]; sexes: string[]; aligns: string[] }
export const ATTRIBUTES = ['Might', 'Intellect', 'Personality', 'Endurance', 'Speed', 'Accuracy', 'Luck'];

export interface InnRow { place: number; name: string; cls: string; level: number; here: boolean }
export type InnView =
  | { screen: 'roster'; stage: RosterView['stage']; top: number; rows: InnRow[]; listed: number; gold: number; notes: string[] }
  | { screen: 'create'; stage: 'command' | 'swap' | 'name'; first: number; place: number; race: string; sex: string; stats: number[]; classes: { name: string; offered: boolean }[]; aligns: string[]; cls: number; align: number; column: number; cursor: number; notes: string[] }
  | { screen: 'member'; place: number; lines: string[] };

export interface InnHost {
  words: InnWords;
  /** show the page, then ask; answered keys come back in order when the command is played again */
  ask(kind: AskKind, label: string): number | string;
  panel(v: InnView | null): void;
  sound(n: number): void;
  /** the program's own pages, with the user's executable at hand: what stands on the screen at each wait */
  pages?: { words: ScreenWords; exe: Uint8Array; show(paper: InnPaper | null): void };
  /** the member's page of the program (`OV7+0x0A96`) for the member at place `i` of the party; false: not at hand */
  member?(i: number): boolean;
}
export const INN_LABEL = 'At the roster.';
export const NAME_LABEL = 'Name of the character (10 letters; Enter):';
const CONFIRM = { delete: 'Strike this character off the roster for good? (Y / N)', hire: 'Hire for this much? (Y / N)' };

const record = (place: number) => ROSTER_AT + place * CHAR_SIZE;
export const nameOf = (m: Mem, c: number) => {
  let out = '';
  for (let i = 0; i < 0x10 && m.r8(c + i); i++) out += String.fromCharCode(m.r8(c + i));
  return out;
};

/** what the roster's words say when something cannot be done (ours) */
const SAID = {
  hirelingKept: 'A hireling cannot be struck off.', carries: 'That one carries something the party needs.', alone: 'At least one of your own characters must go.',
  full: 'The roster of this inn is full.', noOwn: '', tooMany: 'No more than six of your own characters.', hirelingsFirst: 'One of your own must go first.', short: 'You do not have enough gold.',
};

export function runInn(m: Mem, roster: Uint8Array, host: InnHost): void {
  const mem = new InnMem(m, roster), w = host.words;
  let notes: string[] = [];
  const take = () => { const n = notes; notes = []; return n; };
  const pages = host.pages, sheet = pages && new Sheet(mem, pages.exe);
  /** the program's page as it stands, for the question about to be asked */
  const shown = (areas: InnArea[] = [], dice?: InnPaper['dice'], prompt?: InnPaper['prompt']) => { if (sheet) pages.show(sheet.paper(areas, dice, prompt)); };
  /** a window over the page that any key closes */
  const waited = () => { shown([], undefined, 'any'); host.ask('key', 'Press a key.'); sheet!.close(); };
  const roster_ = sheet && rosterDraws(mem, pages.words, ROSTER_AT, sheet.emit);
  const inParty = (place: number) => Array.from({ length: mem.r8(g(-0x1672)) }, (_, i) => mem.r8(g(-0x1670) + i)).includes(place);
  const summary = (c: number): string[] => [
    `${nameOf(mem, c)}, level ${mem.r8(c + 0x23)}`,
    `${w.races[mem.r8(c + 0x11)] ?? ''} ${w.sexes[mem.r8(c + 0x10)] ?? ''} ${w.classes[mem.r8(c + 0x13)] ?? ''}`,
    `${w.aligns[mem.r8(c + 0x12)] ?? ''}`,
    ...ATTRIBUTES.map((a, i) => `${a} ${mem.r8(c + 0x14 + 2 * i)}`),
    `hp ${(mem.r16(c + 0x126) << 16) >> 16} of ${maxHp(mem, c)}, sp ${mem.r16(c + 0x128)} of ${maxSp(mem, c)}`,
  ];
  let view: RosterView = { stage: 'list', top: 0, listed: [] };
  const list = (v: RosterView) => {
    host.panel({
      screen: 'roster', stage: v.stage, top: v.top, listed: v.listed.length, gold: mem.r32(g(-0x1308)), notes: take(),
      rows: v.listed.slice(v.top, v.top + 4).map(place => ({ place, name: nameOf(mem, record(place)), cls: w.classes[mem.r8(record(place) + 0x13)] ?? '', level: mem.r8(record(place) + 0x23), here: inParty(place) })),
    });
  };

  const create = () => {
    let said: string[] = [];
    const page = (c: CreateState, stage: 'command' | 'swap' | 'name', first = -1) => host.panel({
      screen: 'create', stage, first, place: c.place, race: w.races[c.race] ?? '', sex: w.sexes[c.sex] ?? '', stats: c.stats.slice(),
      classes: w.classes.map((name, i) => ({ name, offered: !!c.offered[i] })), aligns: w.aligns.slice(), cls: c.cls, align: c.align, column: c.column, cursor: c.cursor, notes: said,
    });
    let now: CreateState | null = null;
    const draws = sheet && createDraws(mem, pages.words, sheet.emit);
    draws?.start();
    createScreen(mem, ROSTER_AT, {
      key: (c, want, first) => {
        now = c;
        // the program's notice waits for a key; without its pages it is a line of ours
        if (want === 'notice') { if (draws) { waited(); } return 0; }
        page(c, want, first);
        if (sheet) shown(createAreas(mem, want), diceShown(mem));
        const k = Number(host.ask('create', INN_LABEL));
        said = [];
        return k;
      },
      name: () => {
        page(now!, 'name');
        draws?.prompt('name');
        shown();
        const typed = String(host.ask('text', NAME_LABEL));
        draws?.closePrompt();
        return [...typed].map(ch => ch.charCodeAt(0)).filter(n => n >= 32 && n < 127).slice(0, 10);
      },
      sound: n => host.sound(n),
      ...(draws ? { pick: draws.pick, draw: draws.draw } : {}),
      unchosen: () => { said = ['Choose a class and an alignment first.']; draws?.prompt('unchosen'); },
    });
    if (sheet) { sheet.raw = undefined; sheet.draws = []; }
  };

  rosterScreen(mem, ROSTER_AT, {
    key: v => {
      view = v;
      list(v);
      if (sheet) shown(rosterAreas(mem, Math.min(4, v.listed.length - v.top), v.stage));
      return Number(host.ask('inn', INN_LABEL));
    },
    ...(roster_ ? { drawn: roster_.drawn, picking: roster_.picking } : {}),
    confirm: (what, who, price) => {
      list(view);
      host.panel({ screen: 'member', place: who, lines: [...summary(record(who)).slice(0, 3), ...(what === 'hire' ? [`Named price: ${price} gold`] : [])] });
      roster_?.confirm(what, who, price);
      shown();
      const yes = Number(host.ask('yesno', CONFIRM[what])) !== 0;
      sheet?.close();
      return yes;
    },
    say: s => {
      notes.push(SAID[s.what]);
      if (!sheet) return;
      list(view);
      if (s.what === 'short') sheet.short();
      else if (s.what !== 'noOwn') roster_!.say(s);
      waited();
    },
    sound: n => host.sound(n),
    member: i => {
      if (host.member?.(i)) return;
      const c = g(CHAR0) + i * CHAR_SIZE;
      host.panel({ screen: 'member', place: mem.r8(g(-0x1670) + i), lines: summary(c) });
      host.ask('inn', INN_LABEL);
    },
    create: () => { roster_?.leaving(); create(); },
    store: () => {},                              // the roster is part of the saved game
  });
  roster_?.exit();
  pages?.show(null);
  // the fighting order is the order of the party list
  for (let i = 0; i < 8; i++) m.w8(g(-0xc81) + i, i);
  host.panel(null);
}

export const OWN_PLACES = OWN_SLOTS;
