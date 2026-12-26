/**
 * The camp in play: which window stands, what a press or key does in it, and the picture, drawn by the program's own
 * calls (`../camp-draw.ts`). The rest is `../camp.ts`, memorising and scribing `../camp-spells.ts`. The order of the
 * windows and what each button does are read from the program's main loop (0x1BBF of the unit; code, not harnessed);
 * the marks for the keys on the member list and the drawing of the pointer's hits are ours.
 */
import { buttonAt, Draw, nothingShown, type Far, type Op } from '../camp-draw.ts';
import { restSteps, type RestStop } from '../camp.ts';
import * as spells from '../camp-spells.ts';
import type { Run } from '../monsters.ts';
import { present } from '../party.ts';
import { campDrop } from '../scenes.ts';
import type { Game2 } from './rules.ts';

/** the program's numbers for its words and questions */
const SAY = { waiting: 0x2c, healed: 0x2b, noScrolls: 0x32, nothingToScribe: 0x33 } as const;
const A = { sounds: 0x65fa, bars: 0xe4c5, waiting: 0x6d42 } as const;
const MENUS = ['menu', 'options', 'prefs'] as const;

export type Camp =
  | { at: 'menu' | 'options' | 'prefs'; cursor: number }
  | { at: 'message'; id: number; then: 'menu' | 'options' | 'close' }
  | { at: 'who'; job: spells.CampAsk | typeof DROP; offered: number[]; cursor: number }
  | { at: 'spells'; w: spells.SpellWindow }
  | { at: 'scribe'; member: number; scrolls: spells.ScrollEntry[]; cursor: number }
  | { at: 'rest'; hours: number; ask: number | null; cursor: number };

/** what the camp needs of its host */
export interface CampHost {
  g: Game2;
  /** script and monster calls made while resting */
  run: Run;
  say: (text: string) => void;
  /** the rest's generator, which is no part of a save */
  rest: Generator<RestStop, boolean, boolean> | null;
  /** a command has arrived while the party rests */
  key: boolean;
  camp: Camp | null;
  /** waiting for the front end's save slot */
  slot: 'save' | 'load' | null;
}
export type CampInput = { kind: 'up' | 'down' | 'left' | 'right' | 'take' | 'back' | 'give' } | { kind: 'press'; x: number; y: number; right?: boolean };

export function openCamp(h: CampHost): void {
  h.camp = { at: 'menu', cursor: 0 };
  h.rest = null;
  h.key = false;
}

/** the buttons of menu `n` (five bytes at DS:0B98) */
const buttonsOf = (g: Game2, n: number) => Array.from({ length: g.u8(0x0b98 + 5 * n + 3) }, (_, i) => g.u8(0x0b98 + 5 * n + 2) + i);
const inside = (far: Far, b: number, x: number, y: number) => { const r = buttonAt(far, b); return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h; };

function message(h: CampHost, id: number, then: 'menu' | 'options' | 'close' = 'menu'): void { h.camp = { at: 'message', id, then }; }
/** the program's line asking whom to drop, and the one saying that the party is too small (0x66F1A) */
const DROP = 0x35, TOO_FEW = 0x2d;
const menu = (h: CampHost, at: (typeof MENUS)[number] = 'menu', cursor = 0) => { h.camp = { at, cursor }; };
/** leaving the camp: spells still waiting for a rest are mentioned first */
function leave(h: CampHost): void {
  if (h.g.u8(A.waiting)) { h.g.w8(A.waiting, 0); message(h, SAY.waiting, 'close'); }
  else h.camp = null;
}

export function startRest(h: CampHost): void {
  h.key = false;
  h.rest = restSteps(h.g, h.run, () => h.key);
  h.camp = { at: 'rest', hours: 0, ask: null, cursor: 0 };
  resume(h, false);
}
/** run the rest to its next stop: an hour (the screen redraws), a question, or its end */
function resume(h: CampHost, answer: boolean): void {
  const c = h.camp, steps = h.rest;
  if (c?.at !== 'rest' || !steps) return;
  const r = steps.next(answer);
  if (!r.done) {
    if ('hours' in r.value) { c.hours = r.value.hours; c.ask = null; } else { c.ask = r.value.ask; c.cursor = 0; }
    return;
  }
  h.rest = null;
  if (c.hours) h.say(`Rested ${c.hours} ${c.hours === 1 ? 'hour' : 'hours'}.`);
  if (r.value) h.camp = null;                                    // broken off by something near: the camp is left
  else {
    h.g.w8(A.waiting, 0);
    menu(h);
  }
}
/** one tick of a rest: an hour passes */
export function restTick(h: CampHost): void {
  if (h.camp?.at === 'rest' && h.camp.ask === null) resume(h, false);
}

/** what the message words and the bars switch of the preferences read */
const prefs = (g: Game2): [boolean, boolean, boolean, boolean] => [false, g.u16(A.sounds) !== 0, g.u8(A.bars) !== 0, false];

function choose(h: CampHost, job: spells.CampAsk | typeof DROP, member?: number): void {
  const g = h.g;
  if (job === DROP) { campDrop(g, member!); menu(h, 'options'); return; }
  let offered: number[] = [];
  const r = spells.chooseMember(g, job, who => { offered = who; return member ?? -1; });
  if (member === undefined && offered.length > 1) { h.camp = { at: 'who', job, offered, cursor: 0 }; return; }
  if ('message' in r) { message(h, r.message); return; }
  if (r.member < 0) { menu(h); return; }
  if (job !== 0x31) { h.camp = { at: 'spells', w: spells.openSpells(g, r.member, job === 0x1a) }; return; }
  const scrolls = spells.partyScrolls(g);
  if (!scrolls.length) message(h, SAY.noScrolls);
  else if (!spells.offered(g, r.member, scrolls).length) message(h, SAY.nothingToScribe);
  else h.camp = { at: 'scribe', member: r.member, scrolls, cursor: 0 };
}

/** a main, options or preferences button, by its place in the program's table */
function choice(h: CampHost, button: number): void {
  const g = h.g;
  if (button === 0) startRest(h);
  else if (button === 1) choose(h, 0x17);
  else if (button === 2) choose(h, 0x1a);
  else if (button === 3) {
    if (!spells.partyScrolls(g).length) message(h, SAY.noScrolls);
    else choose(h, 0x31);
  } else if (button === 4) menu(h, 'prefs');
  else if (button === 5) menu(h, 'options');
  else if (button === 6) leave(h);
  else if (button === 7) h.slot = 'load';
  else if (button === 8) h.slot = 'save';
  else if (button === 9) {
    const there = [0, 1, 2, 3, 4, 5].filter(c => present(g, c, 1));
    if (there.length < 5) message(h, TOO_FEW, 'options');
    else h.camp = { at: 'who', job: DROP, offered: there, cursor: 0 };
  }
  else if (button === 10) h.say('To quit, close the page; the camp can save first.');
  else if (button === 11 || button === 14) menu(h);
  else if (button === 12) g.w16(A.sounds, g.u16(A.sounds) ? 0 : 1);
  else if (button === 13) g.w8(A.bars, g.u8(A.bars) ? 0 : 1);
}

/** the front end has saved or loaded (or could not) */
export function slotDone(h: CampHost, ok: boolean): void {
  const job = h.slot;
  h.slot = null;
  if (job) h.say(ok ? (job === 'save' ? 'Game saved.' : 'Game loaded.') : job === 'save' ? 'The game could not be saved.' : 'There is no saved game in the camp\'s slot.');
}

const step = (at: number, by: number, n: number) => (at + by + n) % n;
/** the codes of the window's keys, as `camp-spells.ts` takes them */
const SPELL = { up: 0x60, down: 0x62, left: 0x5c, right: 0x66, take: 0x61, give: 0x69, back: 0x6e } as const;

export function campInput(h: CampHost, far: Far, input: CampInput): void {
  const c = h.camp, g = h.g;
  if (!c) return;
  const at = input.kind === 'press' ? (b: number) => inside(far, b, input.x, input.y) : () => false;
  if (c.at === 'rest') {
    if (c.ask === null) { h.key = true; return; }                // any key breaks the rest off
    if (input.kind === 'left' || input.kind === 'right') c.cursor ^= 1;
    else if (input.kind === 'take') resume(h, c.cursor === 0);
    else if (input.kind === 'back') resume(h, false);
    else if (at(32)) resume(h, true);
    else if (at(33)) resume(h, false);
  } else if (c.at === 'menu' || c.at === 'options' || c.at === 'prefs') {
    const buttons = buttonsOf(g, MENUS.indexOf(c.at));
    if (input.kind === 'up' || input.kind === 'down') c.cursor = step(c.cursor, input.kind === 'up' ? -1 : 1, buttons.length);
    else if (input.kind === 'take') choice(h, buttons[c.cursor]!);
    else if (input.kind === 'back') { if (c.at === 'menu') leave(h); else menu(h); }
    else for (const b of buttons) if (at(b)) { c.cursor = buttons.indexOf(b); choice(h, b); return; }
  } else if (c.at === 'message') {
    if (c.then === 'close') h.camp = null; else menu(h, c.then);
  } else if (c.at === 'who') {
    const exit = buttonsOf(g, 3)[0]!;
    if (input.kind === 'up' || input.kind === 'left') c.cursor = step(c.cursor, -1, c.offered.length);
    else if (input.kind === 'down' || input.kind === 'right') c.cursor = step(c.cursor, 1, c.offered.length);
    else if (input.kind === 'take') choose(h, c.job, c.offered[c.cursor]!);
    else if (input.kind === 'back' || at(exit)) menu(h);
    else for (const m of c.offered) if (at(exit + 1 + m)) { choose(h, c.job, m); return; }
  } else if (c.at === 'spells') {
    let key: number | null = input.kind === 'press' ? null : SPELL[input.kind];
    if (input.kind === 'press') {
      const buttons = buttonsOf(g, 4);
      const b = buttons.slice(0, 9).find(i => at(i) && i !== 24);
      if (b !== undefined) key = 0x8001 + b;
      else if (input.x >= 6 && input.x < 0xa8 && input.y >= 0x32 && input.y < 0x32 + 72) {
        const row = Math.floor((input.y - 0x32) / 9);
        if (row < g.s8(0x6c9a + 11 * c.w.level)) {
          c.w.cursor = c.w.drawn = row;
          key = input.right ? SPELL.give : SPELL.take;
        }
      }
    }
    if (key !== null && !spells.spellKey(g, c.w, key)) { spells.commitSpells(g, c.w); menu(h); }
  } else if (c.at === 'scribe') {
    const list = spells.offered(g, c.member, c.scrolls), exit = buttonsOf(g, 6)[0]!;
    let pick: number | null = null;
    if (input.kind === 'up') c.cursor = step(c.cursor, -1, list.length);
    else if (input.kind === 'down') c.cursor = step(c.cursor, 1, list.length);
    else if (input.kind === 'take') pick = c.cursor;
    else if (input.kind === 'back' || at(exit)) menu(h);
    else if (input.kind === 'press' && input.x >= 6 && input.x < 0xa8 && input.y >= 0x32) pick = Math.floor((input.y - 0x32) / 9);
    const s = pick === null ? undefined : list[pick];
    if (s) {
      spells.scribe(g, c.member, s);
      c.scrolls = c.scrolls.filter(x => x !== s);
      c.cursor = 0;
      if (!spells.offered(g, c.member, c.scrolls).length) menu(h);
    }
  }
}

/** the window as drawing calls, composed whole from the state */
export function campOps(h: CampHost, far: Far): Op[] {
  const c = h.camp, g = h.g;
  if (!c) return [];
  const d = new Draw(g, far);
  d.preferences(prefs(g));
  const listed = (n: number, cursor: number) => { const b = d.menu(n); d.button(b[cursor]!, false, true, true); };
  if (c.at === 'menu' || c.at === 'options' || c.at === 'prefs') {
    g.w8(0x0b98, 0x38); g.w8(0x0b9d, 0x3a); g.w8(0x0ba2, 0x39);   // the titles the program writes into the records
    listed(MENUS.indexOf(c.at), c.cursor);
  } else if (c.at === 'message') { d.menu(c.then === 'options' ? 1 : 0); d.message(c.id); }
  else if (c.at === 'who') {
    const blocked = [0, 1, 2, 3, 4, 5].filter(m => !c.offered.includes(m) && g.u8(0xe608 + 0x159 * m + 1) & 1);
    d.chooser(c.job, blocked);
    // 0x1E791: the pointed member's box, its table at DS:545C. The program flashes it through the colours listed at
    // DS:23CC; the camp has no clock here, so it stands in the list's first
    const m = c.offered[c.cursor]!, at = (o: number) => g.s16(0x545c + 8 * m + o);
    const colour = g.u8(0x23cc), [x1, y1, x2, y2] = [at(0), at(2), at(4), at(6)];
    for (const [a, b, z, w] of [[x1, y1, x2, y1], [x1, y2, x2, y2], [x1, y1, x1, y2], [x2, y1, x2, y2]] as const) d.ops.push(['fill', a, b, z, w, colour]);
  } else if (c.at === 'spells') { d.menu(4); d.spells(c.w, nothingShown()); }
  else if (c.at === 'scribe') d.scrolls(spells.offered(g, c.member, c.scrolls).map(s => s.spell), c.cursor);
  else if (c.at === 'rest') {
    d.menu(0);
    if (c.ask !== null) d.ask(c.ask, c.cursor);
    else { d.select(10); d.hours(c.hours, true); }
  }
  return d.ops;
}
