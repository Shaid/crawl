/**
 * The camp as the remake shows it: the steps are the game's (`../camp.ts`, harnessed), the window's layout is the
 * remake's and its words are the game's where it has them (`gfx.json`, extracted from the user's EOB.EXE).
 * A rest runs at once; a question it asks puts the data segment back and runs the rest again with the answers so far.
 */
import { A, type Game } from '../rules.ts';
import * as camp from '../camp.ts';
import { I } from '../items.ts';
import { SPELLS } from '../spells.ts';
import { memberName, type EotbCmd, type EotbState } from './engine.ts';

export type CampScreen =
  | { at: 'menu'; note?: number }
  | { at: 'who'; job: camp.CampJob; members: number[] }
  | { at: 'memorise'; w: camp.MemoriseWindow }
  | { at: 'scribe'; w: camp.ScribeWindow }
  | { at: 'ask'; id: number; answers: number[] };
export interface CampLine { text: string; right?: boolean }
export interface CampView { title: string[]; lines: CampLine[]; cursor: number; /** where the first line is */ top?: number; /** how many of the lines can be picked, when not all */ choices?: number; portrait?: number }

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
  g.w8(I.view, 0);
  st.book = null;
  for (let c = 0; c < 6; c++) {
    const o = A.chars + 0xf3 * c;
    if (g.u8(o + 1) & 1) for (const k of [0xe7, 0xe8, 0xe9]) g.w8(o + k, 0);   // 1acd of the camp: the marks go
  }
  st.camp = { at: 'menu' };
}

const MENU = [2, 3, 4, 5, 8] as const;                       // rest, memorise, pray, scribe, exit

export function campView(st: EotbState): CampView | null {
  const v = campLines(st);
  return v && { ...v, cursor: st.cursor };
}
function campLines(st: EotbState): Omit<CampView, 'cursor'> | null {
  const s = st.camp, g = st.g;
  if (!s) return null;
  if (s.at === 'menu') return { title: s.note ? textLines(text(st, s.note)) : ['Camp:'], lines: MENU.map(id => ({ text: text(st, id) })) };
  if (s.at === 'who') return { title: [text(st, s.job === 'scribe' ? 49 : 23), s.job === 'memorize' ? 'memorize spells?' : s.job === 'pray' ? 'pray for spells?' : 'to scribe?'].flatMap(textLines), lines: [...s.members.map(c => ({ text: memberName(g, c) })), { text: text(st, 8) }] };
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

class Asked extends Error {
  id: number;
  constructor(id: number) { super('the game asks'); this.id = id; }
}
function runRest(st: EotbState, answers: number[]): void {
  const g = st.g, before = g.d.slice(), events = st.events.length, anim = st.anim.length;
  let n = 0, hours = 0;
  const rested = st.events;
  try {
    const near = camp.rest(new Proxy(g, {
      get(t, k) {
        if (k === 'call') return (name: string, ...args: number[]) => {
          if (name === 'camp.hours') { hours = args[0]!; return 0; }
          if (name === 'camp.learnt') {
            const f = st.world.gfx?.text;
            rested.push({ type: 'message', text: fill((args[2] ? f?.prayed : f?.memorised) || '%s learns %s', memberName(g, args[0]!), spellName(g, args[1]!)) });
            return 0;
          }
          if (name === 'camp.healed') { rested.push({ type: 'message', text: fill(st.world.gfx?.text.healed || '%s heals %s', memberName(g, args[0]!), memberName(g, args[1]!)) }); return 0; }
          if (name === 'camp.done') { rested.push({ type: 'message', text: textLines(text(st, 43)).join(' ') }); return 0; }
          if (name === 'camp.monsters') { rested.push({ type: 'message', text: textLines(st.world.gfx?.text.camped ?? '').join(' ') || 'Monsters are near.' }); return 0; }
          return t.call(name, ...args);
        };
        const v = Reflect.get(t, k) as unknown;
        return typeof v === 'function' ? v.bind(t) : v;
      },
    }), { ask: id => { if (n < answers.length) return !!answers[n++]; throw new Asked(id); }, key: () => false });
    if (hours) rested.push({ type: 'message', text: `Rested ${hours} hours.` });
    st.camp = near ? null : { at: 'menu' };
  } catch (e) {
    if (!(e instanceof Asked)) throw e;
    g.d.set(before);
    st.events.length = events;
    st.anim.length = anim;
    st.camp = { at: 'ask', id: e.id, answers };
  }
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
  let k = keyLine(c);
  if (c.kind === 'press') {
    const line = campLineAt(c.x, c.y);
    k = line === null ? (c.right ? 'back' : null) : { line, right: c.right };
  }
  // the up and down keys move a cursor over the lines, the use key picks; the floor key X takes a spell back
  const lines = campView(st)!.lines.length;
  if (c.kind === 'move' && (c.dir === 'forward' || c.dir === 'back')) { st.cursor = (st.cursor + (c.dir === 'back' ? 1 : lines - 1)) % lines; return; }
  if (c.kind === 'click') k = { line: st.cursor };
  if (c.kind === 'floor' && c.sub === 1) k = { line: st.cursor, right: true };
  if (!k) return;
  if (s.at === 'menu') {
    if (k === 'back') st.camp = null;
    else if ('line' in k) {
      const id = MENU[k.line];
      if (id === 2) runRest(st, []);
      else if (id === 3) toMember(st, 'memorize', null);
      else if (id === 4) toMember(st, 'pray', null);
      else if (id === 5) {
        if (camp.scrolls(g).every(x => !x)) st.camp = { at: 'menu', note: 0x32 };
        else toMember(st, 'scribe', null);
      } else if (id === 8) st.camp = null;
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
    if (yes || no) runRest(st, [...s.answers, yes ? 1 : 0]);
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
