/**
 * The camp as the remake shows it: the steps are the game's (`../camp.ts`, harnessed), the window's layout is the
 * remake's and its words are the game's where it has them (`gfx.json`, extracted from the user's EOB.EXE).
 * A rest passes hour by hour on the timer; any key or click breaks it off, as the game's key check does. The game runs
 * no monster turns while resting: monsters stop a rest only by being near when it looks.
 */
import { A, type Game } from '../rules.ts';
import * as camp from '../camp.ts';
import * as items from '../items.ts';
import { preference } from '../camp-draw.ts';
import { SPELLS } from '../spells.ts';
import { campHitAt, campWindow, type CampWindow } from './camp-window.ts';
import { dsText, memberName, type EotbCmd, type EotbState } from './engine.ts';

export type CampScreen =
  | { at: 'menu'; note?: number }
  | { at: 'who'; job: camp.CampJob; members: number[] }
  | { at: 'memorise'; w: camp.MemoriseWindow }
  | { at: 'scribe'; w: camp.ScribeWindow }
  | { at: 'ask'; id: number }
  | { at: 'rest' }
  /** the game's two other menus, the question before a save, a load or leaving, and whom to drop */
  | { at: 'options'; note?: number }
  | { at: 'prefs' }
  | { at: 'confirm'; id: number; job: 'save' | 'load' | 'quit' }
  | { at: 'drop'; members: number[] };
export interface CampLine { text: string; right?: boolean }
export interface CampView { title: string[]; lines: CampLine[]; cursor: number; /** where the first line is */ top?: number; /** how many of the lines can be picked, when not all */ choices?: number; portrait?: number; /** the game's own drawing of the camp's window */ window?: CampWindow }

/** where the lines of the window are on the 320 x 200 screen */
export const CAMP_PANEL = { x: 0, y: 0, w: 176, h: 170, top: 48, step: 9 } as const;
export const campLineAt = (x: number, y: number, top: number = CAMP_PANEL.top): number | null =>
  x >= CAMP_PANEL.x && x < CAMP_PANEL.w && y >= top && y < CAMP_PANEL.h ? Math.floor((y - top) / CAMP_PANEL.step) : null;

const text = (st: EotbState, id: number): string => st.world.gfx?.text.messages[id] || `message ${id}`;
/** a game message as lines: they end with a carriage return */
export const textLines = (s: string): string[] => s.split('\r').map(l => l.trim()).filter(Boolean);
export function spellName(g: Game, spell: number): string {
  let s = '';
  for (let p = g.u16(SPELLS + 19 * spell); g.u8(p) && s.length < 30; p++) s += String.fromCharCode(g.u8(p));
  return s;
}
/** the two `%s` of a resting message */
export const fill = (format: string, a: string, b: string) => { let n = 0; return format.replace(/%s/g, () => (n++ ? b : a)).replace(/\r/g, ' ').trim(); };

export function openCamp(st: EotbState): void {
  const g = st.g;
  g.w8(items.I.view, 0);
  st.book = null;
  for (let c = 0; c < 6; c++) {
    const o = A.chars + 0xf3 * c;
    if (g.u8(o + 1) & 1) for (const k of [0xe7, 0xe8, 0xe9]) g.w8(o + k, 0);   // 1acd of the camp: the marks go
  }
  st.camp = { at: 'menu' };
}

const MENU = [2, 3, 4, 5, 6, 7, 8] as const;   // rest, memorise, pray, scribe, preferences, game options, exit
const OPTIONS = [9, 10, 11, 12, 8] as const;    // load, save, drop a character, quit, exit
const PREFS = [17, 18, 19, 20, 8] as const;
const present = (g: Game) => [0, 1, 2, 3, 4, 5].filter(c => g.u8(A.chars + 0xf3 * c + 1) & 1);

export function campView(st: EotbState): CampView | null {
  const v = campLines(st);
  if (!v) return null;
  const window = campWindow(st, st.camp!, st.cursor, v.title.join(' '));
  return { ...v, cursor: st.cursor, ...(window ? { window } : {}) };
}
function campLines(st: EotbState): Omit<CampView, 'cursor'> | null {
  const s = st.camp, g = st.g;
  if (!s) return null;
  const listed = (title: number, ids: readonly number[], note?: number) => ({ title: textLines(text(st, note ?? title)), lines: ids.map(id => ({ text: id >= 17 && id <= 20 ? preference(g, id, n => text(st, n)) : text(st, id) })) });
  if (s.at === 'menu') return listed(56, MENU, s.note);
  if (s.at === 'options') return listed(58, OPTIONS, s.note);
  if (s.at === 'prefs') return listed(57, PREFS);
  if (s.at === 'confirm') return { title: textLines(text(st, s.id)), lines: [{ text: text(st, 38) }, { text: text(st, 39) }] };
  if (s.at === 'drop') return { title: textLines(text(st, 53)), lines: [...s.members.map(c => ({ text: memberName(g, c) })), { text: text(st, 8) }] };
  if (s.at === 'who') return { title: [text(st, s.job === 'scribe' ? 49 : 23), s.job === 'memorize' ? 'memorize spells?' : s.job === 'pray' ? 'pray for spells?' : 'to scribe?'].flatMap(textLines), lines: [...s.members.map(c => ({ text: memberName(g, c) })), { text: text(st, 8) }] };
  if (s.at === 'rest') return { title: [dsText(st.g, 0x7f80).replace(/%-?\d*d/, String(st.rest?.hours ?? 0))], lines: [] };
  if (s.at === 'ask') return { title: textLines(text(st, s.id)), lines: [{ text: text(st, 38) }, { text: text(st, 39) }] };
  if (s.at === 'memorise') {
    const w = s.w;
    return {
      title: [`${memberName(g, w.ch)}  level ${w.level + 1}`, `${camp.slotsLeft(g, w.have, w.level)} of ${w.have[w.level]} Remaining.`],
      lines: [{ text: `< level ${w.level + 1} of 5 >`, right: true },
        ...camp.windowLines(g, w.level).map(l => ({ text: `${spellName(g, l.spell + (w.cleric ? 25 : 0)).slice(0, 22)} ${l.count || ''}`, right: true })),
        { text: text(st, 36) }, { text: text(st, 8) }],
    };
  }
  return {
    title: textLines(text(st, 48)),
    lines: [...s.w.lines.map(l => ({ text: spellName(g, l.spell) })), { text: text(st, 8) }],
  };
}

/** choose a member (or take the only one) and open the job's window */
function toMember(st: EotbState, job: camp.CampJob, chosen: number | null): void {
  const g = st.g;
  if (chosen === null) {
    const who = camp.eligible(g, job);
    if (who.length > 1) { st.camp = { at: 'who', job, members: who }; return; }
  }
  const got = camp.chooseMember(g, job, chosen);
  if (got.ch < 0) { st.camp = { at: 'menu', ...(got.text ? { note: got.text } : {}) }; return; }
  if (job === 'scribe') {
    const w = camp.openScribe(g, got.ch, camp.scrolls(g));
    st.camp = 'text' in w ? { at: 'menu', note: w.text } : { at: 'scribe', w };
    return;
  }
  st.camp = { at: 'memorise', w: camp.openMemorise(g, got.ch, job === 'pray') };
}

/** a rest under way: not saved, so a game saved during one comes back with the camp's menu */
export interface Resting { steps: ReturnType<typeof camp.restSteps>; wait: number; hours: number; stop: boolean }
/** the game shows each hour for 10 frames of 70 a second (2a16:000b): 3 of the timer's ticks */
const HOUR_TICKS = 3;

function startRest(st: EotbState): void {
  const g = st.g;
  const rest: Resting = { steps: null as never, wait: 0, hours: 0, stop: false };
  const say = (text: string) => st.events.push({ type: 'message', text });
  const proxy = new Proxy(g, {
    get(t, k) {
      if (k === 'call') return (name: string, ...args: number[]) => {
        const f = st.world.gfx?.text;
        if (name === 'camp.hours') return 0;
        if (name === 'camp.learnt') say(fill((args[2] ? f?.prayed : f?.memorised) || '%s learns %s', memberName(g, args[0]!), spellName(g, args[1]!)));
        else if (name === 'camp.healed') say(fill(f?.healed || '%s heals %s', memberName(g, args[0]!), memberName(g, args[1]!)));
        else if (name === 'camp.done') say(textLines(text(st, 43)).join(' '));
        else if (name === 'camp.monsters') say(textLines(f?.camped ?? '').join(' ') || 'Monsters are near.');
        else return t.call(name, ...args);
        return 0;
      };
      const v = Reflect.get(t, k) as unknown;
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  rest.steps = camp.restSteps(proxy, () => rest.stop);
  st.rest = rest;
  st.camp = { at: 'rest' };
  goOn(st, false);
}

/** run the rest to its next stop; `answer` is for the question it stood at */
function goOn(st: EotbState, answer: boolean): void {
  const rest = st.rest!, r = rest.steps.next(answer);
  if (r.done) {
    st.rest = null;
    st.camp = r.value ? null : { at: 'menu' };
  } else if ('ask' in r.value) st.camp = { at: 'ask', id: r.value.ask };
  else {
    rest.hours = r.value.hours;
    rest.wait = HOUR_TICKS;
    st.camp = { at: 'rest' };
  }
}

/** one tick of the timer with a rest under way */
export function restTick(st: EotbState): void {
  if (st.rest && st.camp?.at === 'rest' && --st.rest.wait <= 0) goOn(st, false);
}

const keyLine = (c: EotbCmd): { line: number; right?: boolean } | 'back' | { turn: 1 | -1 } | null => {
  if (c.kind === 'camp-line') return c;
  if (c.kind === 'close' || c.kind === 'camp') return 'back';
  if (c.kind === 'open') return { line: c.char };              // the digit keys name the first four lines
  if (c.kind === 'move' && (c.dir === 'left' || c.dir === 'right')) return { turn: c.dir === 'left' ? -1 : 1 };
  if (c.kind === 'turn') return { turn: c.dir === 'left' ? -1 : 1 };
  return null;
};

/** one command with the camp open */
export function actCamp(st: EotbState, c: EotbCmd): void {
  const g = st.g, s = st.camp;
  if (!s) return;
  if (c.kind === 'slot-done') {                                // 62a9:2034..: saved, or why not
    const job = st.slot;
    st.slot = null;
    if (job === 'save') st.camp = { at: 'options', note: c.ok ? 14 : 15 };
    else if (job === 'load' && !c.ok) st.camp = { at: 'options', note: 16 };
    return;
  }
  if (s.at === 'rest') {                                       // any key or click is the game's "stop"
    if (c.kind !== 'name-key' && st.rest) st.rest.stop = true;
    return;
  }
  let k = keyLine(c);
  if (c.kind === 'press') {
    const window = campView(st)!.window;
    if (window) {
      const h = campHitAt(window, c.x, c.y);
      if (h?.level !== undefined) {
        if (s.at === 'memorise') camp.memoriseKey(g, s.w, camp.MEMORISE.level + h.level);
        return;
      }
      k = h?.line === undefined ? (c.right ? 'back' : null) : { line: h.line, right: c.right };
      if (h?.line !== undefined && (s.at === 'memorise' || s.at === 'scribe')) st.cursor = h.line;   // the mark follows the press
    } else {
      const line = campLineAt(c.x, c.y);
      k = line === null ? (c.right ? 'back' : null) : { line, right: c.right };
    }
  }
  // the up and down keys move a cursor over the lines, the use key picks; the floor key X takes a spell back
  const lines = campView(st)!.lines.length || 1;
  if (c.kind === 'move' && (c.dir === 'forward' || c.dir === 'back')) { st.cursor = (st.cursor + (c.dir === 'back' ? 1 : lines - 1)) % lines; return; }
  if (c.kind === 'click') k = { line: st.cursor };
  if (c.kind === 'floor' && c.sub === 1) k = { line: st.cursor, right: true };
  if (!k) return;
  if ((s.at === 'menu' || s.at === 'options') && s.note && c.kind === 'press') { st.camp = { at: s.at }; return; }   // the message goes first
  /** 62a9:20db: leaving while spells wait to be learnt says so */
  const leave = () => {
    if (g.u16(0xfe2c)) st.events.push({ type: 'message', text: textLines(text(st, 44)).join(' ') });
    st.camp = null;
  };
  if (s.at === 'menu') {
    if (k === 'back') leave();
    else if ('line' in k) {
      const id = MENU[k.line];
      if (id === 2) startRest(st);
      else if (id === 3) toMember(st, 'memorize', null);
      else if (id === 4) toMember(st, 'pray', null);
      else if (id === 5) {
        if (camp.scrolls(g).every(x => !x)) st.camp = { at: 'menu', note: 0x32 };
        else toMember(st, 'scribe', null);
      } else if (id === 6) st.camp = { at: 'prefs' };
      else if (id === 7) st.camp = { at: 'options' };
      else if (id === 8) leave();
    }
    return;
  }
  if (s.at === 'options') {
    const id = k === 'back' ? 8 : 'line' in k ? OPTIONS[k.line] : undefined;
    if (id === 9) st.camp = { at: 'confirm', id: 55, job: 'load' };
    else if (id === 10) st.camp = { at: 'confirm', id: 54, job: 'save' };
    else if (id === 11) st.camp = present(g).length < 5 ? { at: 'options', note: 45 } : { at: 'drop', members: present(g) };
    else if (id === 12) st.camp = { at: 'confirm', id: 46, job: 'quit' };
    else if (id === 8) st.camp = { at: 'menu' };
    return;
  }
  if (s.at === 'prefs') {
    const id = k === 'back' ? 8 : 'line' in k ? PREFS[k.line] : undefined;
    if (id === 17) g.w16(0x80e8, g.u16(0x80e8) ? 0 : 1);
    else if (id === 18) g.w16(0x80e6, g.u16(0x80e6) ? 0 : 1);
    else if (id === 19) g.w8(0xf43c, g.u8(0xf43c) ? 0 : 1);
    else if (id === 20) { if (g.u16(0x8148)) g.w16(0x814a, g.u16(0x814a) ? 0 : 1); }
    else if (id === 8) st.camp = { at: 'menu' };
    return;
  }
  if (s.at === 'confirm') {
    const yes = k !== 'back' && 'line' in k && k.line === 0, no = k === 'back' || ('line' in k && k.line === 1);
    if (!yes && !no) return;
    st.camp = { at: 'options' };
    if (yes && s.job === 'quit') st.events.push({ type: 'message', text: 'Use New game or close the page to leave.' });   // the remake's line: a page cannot exit
    else if (yes) st.slot = s.job as 'save' | 'load';                    // the front end's slot: it answers with `slot-done`
    return;
  }
  if (s.at === 'drop') {
    if (k === 'back') st.camp = { at: 'options' };
    else if ('line' in k) {
      const ch = s.members[k.line];
      if (ch !== undefined) {
        camp.dropMember(g, ch, {
          place: (head, block, item, pos) => items.place(g, head, block, item, pos),
          take: head => items.remove(g, head, 0, 0xffff),
        });
      }
      if (ch !== undefined || k.line === s.members.length) st.camp = { at: 'options' };
    }
    return;
  }
  if (s.at === 'who') {
    if (k === 'back') st.camp = { at: 'menu' };
    else if ('line' in k) {
      if (k.line < s.members.length) toMember(st, s.job, s.members[k.line]!);
      else if (k.line === s.members.length) st.camp = { at: 'menu' };
    }
    return;
  }
  if (s.at === 'ask') {
    const yes = k !== 'back' && 'line' in k && k.line === 0, no = k === 'back' || ('line' in k && k.line === 1);
    if (yes || no) goOn(st, yes);
    return;
  }
  if (s.at === 'memorise') {
    const w = s.w, key = (cmd: number) => { if (camp.memoriseKey(g, w, cmd)) st.camp = { at: 'menu' }; };
    if (k === 'back') key(camp.MEMORISE.close);
    else if ('turn' in k) key(k.turn > 0 ? camp.MEMORISE.next : camp.MEMORISE.previous);
    else {
      const spells = camp.windowLines(g, w.level).length;
      if (k.line === 0) key(k.right ? camp.MEMORISE.previous : camp.MEMORISE.next);
      else if (k.line <= spells) { w.line = k.line - 1; key(k.right ? camp.MEMORISE.remove : camp.MEMORISE.add); }
      else if (k.line === spells + 1) key(camp.MEMORISE.clear);
      else if (k.line === spells + 2) key(camp.MEMORISE.close);
    }
    return;
  }
  if (k === 'back') { st.camp = { at: 'menu' }; return; }
  if ('line' in k) {
    if (k.line < s.w.lines.length) {
      s.w.line = k.line;
      if (camp.scribeKey(g, s.w, camp.SCRIBE.write)) st.camp = { at: 'menu' };
    } else if (k.line === s.w.lines.length) st.camp = { at: 'menu' };
  }
}
