/**
 * Eye of the Beholder II: walking the levels, with their scripts as far as `script.ts` goes, the floor and the niches,
 * and the party's panel and carried things. The rules are `rules.ts`, `script.ts`, `scene.ts`, `items.ts` and
 * `party.ts` (checked against START.EXE), the level entry `level.ts`. The party is made on the game's creation screens (`creation.ts`) or comes from its
 * saved game, or is taken over from the first game's (`transfer.ts`).
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { monsterCast } from '../burst.ts';
import { expireForces } from '../near.ts';
import { useThing } from '../use.ts';
import { AMBIENT, ambientSound, ambientStart } from '../loop.ts';
import { pictureBlits, pictureCalls, TALK, talkRows, type Blit } from '../picture.ts';
import { portalSteps, type PortalStep } from '../portal.ts';
import { choosable, choose, join, meeting, NOBODY, raise, raiseOffers } from '../scenes.ts';
import { farReader, readDataSegment, readStart } from './exe.ts';
import { readKinds, transferParty } from '../transfer.ts';
import { bookButton, button, handUnder, held, memberButton, newParty, panelCalls, pressParty, screenBytes } from './party-state.ts';
import { bookLine, bookPage, bookTab, chooseTarget, closeBook, endSpell, openBook, BOOK, SAY as SPELL_SAY } from '../spells.ts';
import { bookOps } from '../book-draw.ts';
import type { BookPaintOp } from './book-paint.ts';
import * as creation from './creation.ts';
import { createTables } from './create-render.ts';
import type { CreateTables } from '../create-draw.ts';
import type { DrawCall } from '../party-draw.ts';
import { buttonRect, decorationRects, DOORWAY, drawCompass, drawObjects, inside, setupView, type DrawOp } from '../scene.ts';
import { campInput, campOps, openCamp, restTick, slotDone, startRest, type Camp, type CampHost, type CampInput } from './camp-screen.ts';
import type { RestStop } from '../camp.ts';
import type { Op } from '../camp-draw.ts';
import { flyingStep, landFlying, throwHand } from '../flight.ts';
import { CH, floorClick, H, linkLevelItems, loadItems, nicheClick } from '../items.ts';
import { monsterAttack } from '../blow.ts';
import { useHand } from '../strike.ts';
import { charTimer, CLOCK, rearmTimers, runMemberTimers, special, TOUCH } from '../timers.ts';
import { clearMember } from '../member.ts';
import { closePage, present, recalcArmor } from '../party.ts';
import { M, monAt, noticeAll, runMonsterTimers, T, TIMERS, WANDER } from '../monsters.ts';
import { installShapes2, loadLevel2, scriptData, soundSet, type Shape } from './level.ts';
import { distance } from '../../eotb/monsters.ts';
import { run, S } from './script.ts';
import { B, Game2 } from './rules.ts';

export interface LevelFile { inf: Uint8Array; subs: { maze: Uint8Array; set: string }[] }
/** unpacked picture pages (320 x 200) and decoration tables, from `npm run eotb2:extract` */
export interface Eotb2Gfx { pages: Record<string, Uint8Array>; dats: Record<string, Uint8Array> }
export interface Eotb2World { tables: CreateTables; /** `TEXT.DAT`: the conversations' texts */ talkText: Uint8Array | null; /** `EOBDATA0.SAV`, when the user has one */ save: Uint8Array | null; /** `EOBDATA.SAV` of the first game, when the user has put one here */ first: Uint8Array | null; /** what each item kind does when a party is taken over */ kinds: number[]; far: (segment: number, offset: number) => number; gfx: Eotb2Gfx | null; items: Uint8Array; itemTypes: Uint8Array; ds: Uint8Array; start: { level: number; block: number; dir: number }; levels: LevelFile[] }
export interface Eotb2State {
  world: Eotb2World; g: Game2; events: Eotb2Event[]; log: string[]; tick: number; /** when the door timer next runs */ due: number;
  /** squares (walls and flags, 6 bytes each) of the levels that have been left, by `level.sub` */
  left: Record<string, Uint8Array>;
  /** who the party is: the saved game's, one made here, or stand-ins */
  members: 'saved' | 'made' | 'stand-ins' | 'transferred';
  /** the party is being made: nothing else happens until it stands */
  create: creation.Making | null;
  /** shape number -> where its picture is, for the current level */
  shapes: Map<number, Shape>;
  /** where the mouse is while a press is being handled; null for a key, which touches whatever is ahead */
  pointer: { x: number; y: number } | null;
  /** conversation screens waiting to be read or answered, and the answer the cursor stands on */
  talk: Talk[]; cursor: number;
  portal?: Portal;
  /** a script has asked: the game as it was before the command, the command, and the answers given so far. The command
   * is run again with them; `seen` = what the player has already been shown of it */
  asked: { before: Snapshot; cmd: Eotb2Cmd; answers: number[]; seen: Seen } | null;
  /** the camp: its window, the rest under way, whether a key has broken it off, and a save slot waited for */
  camp: Camp | null; rest: Generator<RestStop, boolean, boolean> | null; broken: boolean; slot: 'save' | 'load' | null;
  /** a cast spell waits for the member it is for */
  choosing: boolean;
  replay: { answers: number[]; next: number; skip: Seen; made: Seen };
  /** the game is won: no command is taken any more and the shell keeps its last autosave */
  won?: boolean;
}
export interface Talk { text: string; answers: string[]; picture?: Shown }
/** a conversation's pictures: what each step draws over the one before, and how long it stands (in the program's ticks);
 * `from` is the first step this page has not been shown before */
export interface Shown { steps: { blits: Blit[]; wait: number }[]; from: number }
/** the doorway animation, played once by the view: `n` counts them, `set` is the sound set of the level it began on;
 * no part of a save */
export interface Portal { n: number; set: string; steps: PortalStep[] }
interface Seen { messages: number; talk: number; sounds: number }
interface Snapshot { d: Uint8Array; script: Uint8Array; left: Record<string, Uint8Array>; shapes: Map<number, Shape>; log: string[]; due: number }
class Ask extends Error {}
export type Eotb2Cmd =
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' } | { kind: 'turn'; dir: 'left' | 'right' }
  | { kind: 'click' } | { kind: 'press'; x: number; y: number; right?: boolean } | { kind: 'use'; member: number; hand: number } | { kind: 'answer'; n: number } | { kind: 'name-key'; key: string }
  | { kind: 'camp' } | { kind: 'rest' } | { kind: 'slot-done'; ok: boolean }
  /** the front end's saved games of the first game, for a new game that takes its party over */
  | { kind: 'offer'; offers: creation.Offer[] };
export type Eotb2Event = { type: 'message' | 'unported' | 'error'; text: string } | { type: 'blocked' }
  /** a request for a sound of the level's set; `distance` is there for a request by square, which sounds with the next
   * such request or at the pass's end (`Eotb2Mixer.flush`) */
  | { type: 'sound'; set: string; id: number; distance?: number };
export interface Eotb2View {
  /** the camp's window as the program's drawing calls, null outside the camp */
  camp: Op[] | null; resting: boolean; slot: 'save' | 'load' | null;
  /** the open spell book's drawing calls, null when shut; whether a spell is asking for its member */
  book: BookPaintOp[] | null; choosing: boolean;
  level: number; wallSet: string; x: number; y: number; facing: number;
  walls: Uint8Array; vmp: Uint8Array; doors: boolean[];
  /** the door in the face ahead, null when there is none */
  doorAhead: 'open' | 'closed' | 'moving' | null;
  buttons: Record<number, { x: number; y: number; w: number; h: number }>;
  log: string[];
  /** set when nobody is left standing: only a saved or a new game goes on */
  over: string | null;
  /** set when the last monster of the game is dead: the front end plays the ending; `faces` are the portraits of the
   * members who see it (null where nobody stands) */
  won: { faces: (number | null)[] } | null;
  /** the icon of the item on the pointer (a cell of ITEMICN), null when it is empty */
  held: number | null;
  /** 0 the party panel, 1 a member's carried things, 2 the figures; and the program's drawing calls for it */
  page: number; panel: DrawCall[];
  /** the conversation screen on show, with its buttons and where they are */
  talk: { text: string; answers: { label: string; x: number; y: number; w: number; h: number; lit: boolean }[]; picture?: Shown } | null;
  portal?: Portal;
  /** the creation screens while the party is being made */
  create: creation.CreateView | null;
  /** the portrait number of each of the six places */
  portraits: number[];
  /** door leaves, buttons and decorations in the program's draw order and clips; the compass in screen pixels */
  ops: DrawOp[]; compass: { ptr: number; x: number; y: number }[]; shapes: Map<number, Shape>;
}

export { button };
/** the program's button records: 50-55 step and turn, 59 the view */
export const PAD: Record<number, Eotb2Cmd> = {
  50: { kind: 'move', dir: 'forward' }, 51: { kind: 'move', dir: 'back' }, 52: { kind: 'move', dir: 'left' },
  53: { kind: 'move', dir: 'right' }, 54: { kind: 'turn', dir: 'left' }, 55: { kind: 'turn', dir: 'right' }, 59: { kind: 'click' },
};
/** the program's button record for the camp, at the lower right */
const CAMP_BUTTON = 5;
/** text `n` (from 1) of TEXT.DAT: a table of word offsets, then zero-ended strings */
export function talkLine(file: Uint8Array | null, n: number): string {
  let t = '';
  if (file && n >= 1) for (let i = file[2 * n - 2]! | (file[2 * n - 1]! << 8); file[i] && t.length < 800; i++) t += file[i]! >= 32 ? String.fromCharCode(file[i]!) : ' ';
  return t;
}

const cstr = (b: Uint8Array, at: number) => { let s = ''; for (let i = at; b[i] && s.length < 80; i++) if (b[i]! >= 32 || b[i] === 13) s += String.fromCharCode(b[i]!); return s; };
/** the answers' buttons: columns from the program's table at DS:1484 (two answers use its entries 0-1, three 2-4); the row is ours */
/** one answer: the program's fixed button (DS:147C, DS:1480). More: under the text's last line (`0x6CC2A`), columns
 * from DS:1484, rows of three 12 lines apart */
function talkButtons(ds: Uint8Array, count: number, text: string) {
  const at = (o: number) => ds[o]! | (ds[o + 1]! << 8);
  if (count === 1) return [{ x: at(0x147c), y: at(0x1480), w: 0x5f, h: 9 }];
  const y = TALK.y + 4 + TALK.pitch * talkRows(text).length;
  // past three, rows of three; the program's table starts two answers at its first pair of columns, others at the next
  return Array.from({ length: count }, (_, i) => ({ x: ds[0x1484 + (count === 2 ? 0 : 2) + (i % 3)]!, y: Math.min(y + 12 * Math.floor(i / 3), 191), w: 0x5f, h: 9 }));
}

/** ticks between two steps of the doors: timer 12 of the program's table (DS:5CBC, function 0x27F68, interval 5) */
const DOOR_TICKS = 5;
/** button records of the two halves of the upper view: what the pointer holds is thrown (0x1BF7E) */
const UPPER = [57, 58];

/** what a save keeps of the data segment: everything this round's rules can change, and the wall tables */
export const KEPT: [number, number][] = [
  [B.blocks, 0x2800], [B.items, 14 * 600], [B.wallVmp, 0x140], [B.doors, 9], [B.force, 30], [B.level, 8], [B.seed, 4], [B.footstep, 2], [B.steps, 2],
  [S.levelFlags, 0x48], [S.depth, 2], [S.returns, 40], [S.mark, 1], [H.hand, 2],
  [0xe608, 6 * 0x159], [0x6ddc, 4], [0x79a, 4], [0xcb64, 14], [0xcc18, 14], [0x6c72, 2], [0xcb78, 2], [0x6288, 2], [0x1e2c, 0x40], [0x9317, 1], [0xee3a, 1], [0xee20, 1], [0xe4c5, 1], [0xe5a4, 1],
  // monsters, their types, their timers, the step pattern's counter, the noise interval
  [M.base, M.size * M.count], [T.base, T.size * T.count], [TIMERS.base + TIMERS.size * TIMERS.first, TIMERS.size * 10], [CLOCK, 4], [WANDER.which, 4], [0xee1e, 2],
  // timer 1 and the things in flight
  [TIMERS.base + TIMERS.size, TIMERS.size], [0xcc5c, 0x12 * 10],
  // added with the camp, at the end so that older saves still load: its sounds switch and its waiting mark
  [0x65fa, 2], [0x6d42, 1],
  // added with casting: whether the book is open, whose it is and where, and the spell waiting for its member
  [BOOK.open, 1], [BOOK.priest, 1], [BOOK.member, 1], [BOOK.level, 1], [BOOK.line, 1], [BOOK.page, 1], [BOOK.spell, 1],
  [AMBIENT.next, 4],                                          // last, so that older saves still load
];
const b64 = (a: Uint8Array) => btoa(Array.from(a, c => String.fromCharCode(c)).join(''));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function makeEotb2Engine(levels: LevelFile[] | null, gfx: Eotb2Gfx | null = null): Engine<Eotb2World, Eotb2State, Eotb2Cmd, Eotb2Event, Eotb2View> {
  /** 0x1FF51: nobody is in the party, above 0 hit points and neither held nor turned to stone */
  const fallen = (st: Eotb2State) => !st.create && [0, 1, 2, 3, 4, 5].every(c => !present(st.g, c, 0xd));
  const memberName = (st: Eotb2State, c: number) => {
    let t = '';
    for (let i = CH.records + CH.size * c + 2; st.g.u8(i) && t.length < 11; i++) t += String.fromCharCode(st.g.u8(i));
    return t || 'A member';
  };
  /** a line of casting in the user's words: the program's string with the names put in */
  const spellLine = (st: Eotb2State, args: number[]) => {
    const [at, ...names] = args as [number, ...number[]], of = (p: number) => cstr(st.g.d, p);
    let i = 0;
    const line = at === SPELL_SAY.onTarget ? of(names[0]!) + cstr(st.world.ds, at) : cstr(st.world.ds, at).replace(/%s/g, () => of(names[i++]!));
    return line.replace(/\s+/g, ' ').trim();
  };
  const fresh = (world: Eotb2World): Eotb2State => {
    const st = { world, events: [] as Eotb2Event[], log: [] as string[], tick: 0, due: 0, left: {}, shapes: new Map(), pointer: null, members: 'saved', create: null, talk: [], cursor: 0, asked: null, camp: null, rest: null, broken: false, slot: null, choosing: false, replay: { answers: [], next: 0, skip: { messages: 0, talk: 0, sounds: 0 }, made: { messages: 0, talk: 0, sounds: 0 } } } as unknown as Eotb2State;
    const header = (p: number) => st.shapes.get(p) ?? { h: 0, w: 0 };
    /** does the pointer touch what the handler asks about? A key (no pointer) always does */
    const hit = (name: string, args: number[]) => {
      const p = st.pointer, g = st.g;
      if (!p) return true;
      if (name === 'hit') return g.u16(B.clickFlags) !== 0x40 || decorationRects(g, args[0]!, header).some(r => inside(r, p.x, p.y));
      if (name === 'hit.door') return inside(DOORWAY, p.x, p.y);
      const facing = g.u16(B.dir) & 3, ahead = g.step(g.u16(B.party), facing);
      return inside(buttonRect(g, g.s8(g.block(ahead) + (facing ^ 2)), header), p.x, p.y);
    };
    const text = (b: Uint8Array, at: number, name = 'someone') => {
      let t = '';
      for (let i = at; b[i] && t.length < 400; i++) if (b[i]! >= 32) t += String.fromCharCode(b[i]!);
      return t.replace(/%s/g, name);
    };
    const skipped = (what: string) => st.events.push({ type: 'unported', text: what });
    /** a command run again after an answer must not show a second time what it showed the first */
    const say = (message: string) => {
      if (written && message.trim()) written.push(message.trim());
      const r = st.replay;
      r.made.messages++;
      if (r.skip.messages) r.skip.messages--;
      else st.events.push({ type: 'message', text: message });
    };
    // the pictures of the conversation under way: made anew as a command is run again, so no part of the state
    let reel: Shown = { steps: [], from: 0 }, loaded: string | null = null;
    // and the text window of an open conversation (null when none is): what is printed there stays until cleared (-42)
    let written: string[] | null = null;
    const window = (t: string): string => {
      if (!written) return t;
      if (t.trim()) written.push(t.trim());
      return written.slice(-9).join('\n');
    };
    /** the pictures for a page, and from here on they count as seen */
    const shownNow = (): { picture?: Shown } => {
      const picture = { steps: [...reel.steps], from: reel.from };
      reel.from = reel.steps.length;
      return picture.steps.length ? { picture } : {};
    };
    const page = (t: Talk) => {
      const r = st.replay, held = { ...t, text: window(t.text), ...shownNow() };
      r.made.talk++;
      if (r.skip.talk) r.skip.talk--;
      else st.talk.push(held);
    };
    /** the answer given before (from 1), or the question is put and the command stops to run again with it */
    const ask = (t: string, answers: string[]): number => {
      const r = st.replay, given = r.answers[r.next];
      if (given !== undefined) { r.next++; reel.from = reel.steps.length; st.g.call('answered', given); return given; }   // (noted by `record.ts`)
      st.talk.push({ text: window(t), answers, ...shownNow() });
      throw new Ask();
    };
    const label = (at: number) => (at ? text(st.g.script, at) : '');
    const named = (c: number) => text(st.g.d, CH.records + CH.size * c + 2);
    /** 0x6CE67: the party is full: whom to drop (the program's line and its way out, DS:1598 and DS:14A0) */
    const whom = () => ask(cstr(world.ds, 0x1598), [...[0, 1, 2, 3, 4, 5].map(named), cstr(world.ds, 0x14a0)]) - 1;
    /** 0x2CA9A (no block) and 0x2A314: nothing is asked for with the camp's Sounds preference off */
    const sound = (id: number, block?: number) => {
      const r = st.replay, l = st.world.levels[st.g.u16(B.level) - 1];
      if (!st.g.u16(0x65fa) || !l) return;
      r.made.sounds++;
      if (r.skip.sounds) { r.skip.sounds--; return; }
      st.events.push({ type: 'sound', set: soundSet(l.inf), id: (id << 24) >> 24, ...(block === undefined ? {} : { distance: block ? distance(st.g.u16(B.party), block) : 0 }) });
    };
    st.g = new Game2({
      call: (name, args) => {
        // messages in the user's own words: a script's, and the program's for a door that will not give (DS:5BD2)
        // 'sound.door' alone is 0x2A300, a request by square at the party's; with a square it is 0x2A314 itself
        if (name === 'sound') sound(args[0]!);
        else if (name === 'picture.open' || name === 'picture.close') {
          // pictures nobody has seen get a page of their own before the conversation closes
          if (name === 'picture.close' && reel.from < reel.steps.length) page({ text: '', answers: [cstr(world.ds, 0x1641)] });
          reel = { steps: [], from: 0 }; loaded = null;
          written = name === 'picture.open' ? [] : null;
        } else if (name === 'picture.clear') { if (written) written = [];
        } else if (name === 'picture') {
          const [at, place, x, y, flags] = args as [number, number, number, number, number];
          const file = text(st.g.script, at).slice(0, 12);
          reel.steps.push({ blits: pictureBlits(world.ds, pictureCalls(world.ds, loaded, file, { place, x, y, flags }), file), wait: 0 });
          loaded = file;
        } else if (name === 'portal') {
          const l = st.world.levels[st.g.u16(B.level) - 1];
          if (l) st.portal = { n: (st.portal?.n ?? 0) + 1, set: st.g.u16(0x65fa) ? soundSet(l.inf) : '', steps: portalSteps(world.ds) };
        } else if (name === 'picture.wait') { const last = reel.steps.at(-1); if (last) last.wait += args[0]!; }
        else if (name === 'game.won') st.won = true;                  // 0x71070 and 0x72396 follow, then the program ends
        else if (name === 'monster.reborn') sound(0x38);              // the change's animation (0x68A3E) is not ported
        else if (name === 'sound.at' || name === 'sound.door') sound(args[0]!, args[1] ?? st.g.u16(B.party));
        else if (name === 'print' && args[1] === 1) say(text(st.g.script, args[0]!, text(st.g.d, CH.records + CH.size * args[2]! + 2)));
        else if (name === 'scene.meeting') {
          // texts of TEXT.DAT, answers from the program's strings
          const word = (at: number) => cstr(world.ds, world.ds[at]! | (world.ds[at + 1]! << 8));
          const show = (n: number) => page({ text: talkLine(world.talkText, n), answers: [cstr(world.ds, 0x15f3)] });
          meeting(st.g, world.far, args[0]!, {
            ask: (n, at) => ask(talkLine(world.talkText, n), [word(at), word(at + 4)]), show,
            whom,
          });
        } else if (name === 'scene.raise') {                          // 0x6D835
          const offers = raiseOffers(st.g, world.far, cstr(world.ds, 0x1661));
          const chosen = offers[ask('', offers.map(o => o.name)) - 1]!;
          raise(st.g, world.far, chosen.code, whom);
        } else if (name === 'scene.choose') {                         // 0x6D41D
          const places = choosable(st.g);
          const n = ask('', [...places.map(named), cstr(world.ds, 0x163b)]);
          choose(st.g, places[n - 1] ?? NOBODY);
        } else if (name === 'scene.return') join(st.g, world.far, 4, whom); // 0x27A38
        else if (name === 'dialogue.say') page({ text: talkLine(world.talkText, args[0]!), answers: [label(args[1]!) || 'more'] });
        else if (name === 'dialogue.ask') {
          return ask(talkLine(world.talkText, args[0]!), args.slice(1).filter(a => a).map(label));
        } else if (name === 'print' && [0x5bd2, 0x5b55, 0x5b6c].includes(args[0]!)) say(text(world.ds, args[0]!).replace(/[\r\n]+/g, ' ').trim());
        else if (name === 'say' && args[0] !== 0x55cf) {              // (0x55cf: said by the touch itself)
          const at = CH.records + CH.size * args[1]! + 2;
          say(text(world.ds, args[0]!).replace(/%s/g, text(st.g.d, at)).replace(/[\r\n]+/g, ' ').trim());
        } else if (name === 'timer.on') st.due = st.tick + DOOR_TICKS;
        else if (name === 'level.load') change(st, args[0]!, args[1]!);
        else if (name === 'monsters.update') noticeAll(st.g);
        else if (name === 'monsters.attack') monsterAttack(st.g, args[0]!);
        else if (name === 'char.timer') charTimer(st.g, args[0]! & 0xff, args[1]! + 0x10000 * args[2]!, args[3]! & 0xff, args[4]! & 0xff);
        else if (name === 'member.die') { clearMember(st.g, args[0]!); rearmTimers(st.g); st.events.push({ type: 'message', text: `${memberName(st, args[0]!)} has fallen.` }); }
        else if (name === 'member.special') {
          const c = args[0]!, mask = args[1]!, was = st.g.u8(CH.records + CH.size * c + 1);
          special(st.g, c, mask);
          if (st.g.u8(CH.records + CH.size * c + 1) !== was) st.events.push({ type: 'message', text: `${memberName(st, c)}: ${['poisoned', 'paralysed', 'turned to stone'][Object.keys(TOUCH).indexOf(String(mask))]}.` });
        } else if (name === 'script') run(st.g, args[0]!, args[1]!);
        else if (name === 'print' && [0x5571, 0x3951, 0x396a, 0x5d31, 0x3146, 0x3993].includes(args[0]!)) say(text(world.ds, args[0]!).replace(/[\r\n]+/g, ' ').trim());
        else if (name === 'item.other') {
          // 0x1DE5B: a mage's book (5) or a priest's symbol (6) used on the party panel opens the spell book; scrolls,
          // wands, potions and the like are `use.ts`
          if (args[2] === 5 || args[2] === 6) { if (!st.g.u8(0xee3a)) openBook(st.g, args[0]!, args[2] === 6); }
          else if ([7, 9, 10, 14, 18, 19, 20].includes(args[2]!)) { if (useThing(st.g, world.far, args[0]!, args[1]!, args[2]!)) st.choosing = true; }
          else skipped('using that is not in the remake yet');
        } else if (name === 'spell.end') endSpell(st.g, world.far, args[0]!, args[1]!, !!args[2]);
        else if (name === 'spell.say') say(spellLine(st, args));
        else if (name === 'potion.say') {                             // the strings at DS:3720 stand back to back
          let at = 0x3720;
          for (let k = 0; k < args[2]!; k++) { while (st.g.d[at]) at++; at++; }
          const of = [memberName(st, args[1]!), cstr(st.g.d, at)];
          let i = 0;
          say(cstr(world.ds, args[0]!).replace(/%s/g, () => of[i++]!).replace(/\s+/g, ' ').trim());
        }
        else if (name === 'camp.learnt') say(`${memberName(st, args[0]!)} has ${args[2] ? 'prayed for' : 'memorised'} a spell.`);
        else if (name === 'camp.healed') say(`${memberName(st, args[0]!)} heals ${memberName(st, args[1]!)}.`);
        else if (name === 'camp.message') say(args[0] === 0x2b ? 'The party is healed.' : text(world.ds, args[0]!).replace(/[\r\n]+/g, ' ').trim());
        else if (name === 'camp.dream') skipped('a rest on this level brings a scene of its own');
        else if (name === 'camp.after') return 0;                          // a story event after a long rest: not ported
        else if (name === 'member.disarm') {                          // the program's two lines around the thing's name
          const at = CH.records + CH.size * args[0]!, rec = 0x71ca + 14 * args[1]!;
          const thing = st.g.names[st.g.u8(rec + (st.g.u8(rec + 2) & 0x40 ? 1 : 0))] ?? '';
          const line = text(world.ds, st.g.u8(at + 0x21) & 1 ? 0x3796 : 0x37a7).replace(/%s/g, text(st.g.d, at + 2));
          say(`${line}${thing}${text(world.ds, 0x37b8)}`.replace(/[\r\n]+/g, ' ').trim());
        } else if (name === 'burst.show') st.events.push({ type: 'message', text: 'The monster bursts.' });
        else if (name === 'armor.end') recalcArmor(st.g, args[1]!);
        else if (name === 'page.close') closePage(st.g);
        else if (name === 'monsters.cast') monsterCast(st.g, world.far, monAt(args[0]!), (args[1]! << 24) >> 24);
        else if (name === 'burst') st.events.push({ type: 'message', text: 'The spell bursts.' });
        else if (name === 'party.redraw') return 0;
        else if (name.startsWith('skip:')) skipped(`${name.slice(5)}: not in the remake`);
        else if (name.startsWith('hit')) return hit(name, args) ? 1 : 0;
        else if (name === 'wall.special10') return nicheClick(st.g, args[0]!, args[1]!, (b, f) => run(st.g, b, f));
        else if (name.startsWith('wall.special')) skipped(`what this wall does (special type ${name.slice(12)}) is not in the remake`);
        return 0;
      },
    }, world.ds.slice());
    st.g.far = world.far;
    st.g.onStop = what => skipped(`the script stops at ${what}`);
    st.g.w16(0x71c6, S.seg);                                     // the far pointer to the script data: its segment
    st.g.names = loadItems(st.g, world.items, world.itemTypes);
    screenBytes(st.g);
    return st;
  };
  const shapes = (st: Eotb2State, inf: Uint8Array, sub: number) => {
    const g = st.world.gfx;
    st.shapes = g ? installShapes2(st.g, inf, sub, n => g.dats[n] ?? new Uint8Array(4)) : new Map();
  };
  /** walls, tables and script data of a level; squares left behind come back as they were */
  const enter = (st: Eotb2State, level: number, sub = 0) => {
    const l = st.world.levels[level - 1], s = l?.subs[sub];
    if (!l || !s) throw new Error(`EOB2 has no level ${level} sub-level ${sub}`);
    st.g.d.set(st.world.ds.subarray(B.wallVmp, B.wallVmp + 0x140), B.wallVmp);
    // a level's monsters are shared by its sub-levels; one been on before gets its own back
    const monsters = st.left[`m${level}`];
    loadLevel2(st.g, level, l.inf, s.maze, sub, undefined, !monsters, st.tick);
    if (monsters) st.g.d.set(monsters, M.base);
    st.g.w16(B.steps, 0);
    shapes(st, l.inf, sub);
    const kept = st.left[`${level}.${sub}`];
    if (kept) for (let b = 0; b < 1024; b++) st.g.d.set(kept.subarray(6 * b, 6 * b + 6), st.g.block(b));
    // 0x6A6C9: the lists are built anew from the records that lie on this level
    for (let b = 0; b < 1024; b++) st.g.w16(st.g.block(b) + 6, 0);
    linkLevelItems(st.g);
  };
  const change = (st: Eotb2State, level: number, sub: number) => {
    const g = st.g;
    for (let i = 0; i < 64 && [0, 1, 2].some(k => g.u16(B.doors + 3 * k)); i++) g.doorStep();   // doors come to rest
    landFlying(g, (b, f) => scripted(st, b, f));
    const kept = new Uint8Array(6 * 1024);
    for (let b = 0; b < 1024; b++) kept.set(g.d.subarray(g.block(b), g.block(b) + 6), 6 * b);
    st.left[`${g.u16(B.level)}.${g.u16(B.sub)}`] = kept;
    st.left[`m${g.u16(B.level)}`] = g.d.slice(M.base, M.base + M.size * M.count);
    enter(st, level, sub);
  };
  /** a press: the pad, then the wall ahead where it takes it (its picture), then the floor places */
  /** a member uses a hand (the squares in view are what a blow flashes and marks for redrawing) */
  const use = (st: Eotb2State, c: number, hand: number) => {
    setupView(st.g, st.g.u16(B.party), st.g.u16(B.dir) & 3);
    useHand(st.g, c, hand, (b, f) => run(st.g, b, f));
  };
  /** a press on the open spell book; false when it is not the book's */
  const pressBook = (st: Eotb2State, x: number, y: number) => {
    const g = st.g, b = g.u8(BOOK.open) ? bookButton(st.world.ds, g.u8(0xee3a), x, y) : null;
    if (!b) return false;
    if (b.what === 'tab') bookTab(g, b.arg);
    else if (b.what === 'page') bookPage(g);
    else if (b.what === 'close') closeBook(g);
    else if ('arg' in b) {
      setupView(g, g.u16(B.party), g.u16(B.dir) & 3);
      st.choosing = bookLine(g, st.world.far, b.arg);
    }
    return true;
  };
  const press = (st: Eotb2State, x: number, y: number, right = false) => {
    if (right) {
      const at = handUnder(st.g, st.world.ds, x, y);
      if (at) use(st, at.c, at.hand);
      return;
    }
    const g = st.g, on = (i: number) => { const r = button(st.world.ds, i); return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h; };
    if (pressBook(st, x, y)) return;
    if (pressParty(g, st.world.ds, x, y)) return;
    if (on(CAMP_BUTTON)) { closeBook(g); return openCamp(campHost(st)); }
    for (const [i, cmd] of Object.entries(PAD)) if (cmd.kind !== 'click' && on(Number(i))) return act(st, cmd);
    if (on(59) && g.click((b, f) => run(g, b, f))) return;
    const facing = g.u16(B.dir) & 3;
    g.w8(H.side, st.world.ds[0x22b8 + facing]!);                 // the side the view shows (0x60000)
    for (let i = 6; i <= 9; i++) if (on(i)) return floorClick(g, i - 6, (b, f) => run(g, b, f));
    for (const i of UPPER) if (on(i)) return throwHand(g, button(st.world.ds, i).arg);
  };
  /** a command while the party is being made */
  const make = (st: Eotb2State, c: Eotb2Cmd) => {
    const dir = { forward: 'up', back: 'down', left: 'left', right: 'right' } as const;
    if (c.kind === 'offer') {
      const own = st.world.first ? [{ label: 'EOBDATA.SAV', save: b64(st.world.first) }] : [];
      st.create!.offers = [...own, ...c.offers].slice(0, 8);
      return;
    }
    const input: creation.Input | null = c.kind === 'move' ? { key: dir[c.dir] } : c.kind === 'turn' ? { key: c.dir }
      : c.kind === 'click' ? { key: 'take' } : c.kind === 'press' ? { press: [c.x, c.y] } : c.kind === 'name-key' ? (c.key === 'Escape' ? { key: 'back' } : { char: c.key }) : null;
    if (!input) return;
    const done = creation.input(st.g, st.world.tables, st.world.far, st.create!, input);
    if (!done) return;
    st.create = null;
    if (typeof done === 'object') {
      const lost = transferParty(st.g, { far: st.world.far, kinds: st.world.kinds }, done.save, done.chosen);
      st.members = 'transferred';
      if (lost) st.events.push({ type: 'message', text: `${lost} thing${lost > 1 ? 's' : ''} of the party had no match here and stayed behind.` });
    } else st.members = done === 'made' ? 'made' : newParty(st.g, st.world.save, st.world.far);
  };
  /** the camp's host: its window and rest are fields of the state, its calls are answered as a script's are */
  const campHost = (st: Eotb2State): CampHost => ({
    g: st.g, run: (block, flags) => scripted(st, block, flags), say: text => st.events.push({ type: 'message', text }),
    get camp() { return st.camp; }, set camp(v) { st.camp = v; },
    get rest() { return st.rest; }, set rest(v) { st.rest = v; },
    get key() { return st.broken; }, set key(v) { st.broken = v; },
    get slot() { return st.slot; }, set slot(v) { st.slot = v; },
  });
  /** a command while the camp stands */
  const camping = (st: Eotb2State, c: Eotb2Cmd) => {
    const h = campHost(st), kinds = { forward: 'up', back: 'down', left: 'left', right: 'right' } as const;
    const input: CampInput | null = c.kind === 'move' ? { kind: kinds[c.dir] } : c.kind === 'turn' ? { kind: c.dir }
      : c.kind === 'click' ? { kind: 'take' } : c.kind === 'press' ? { kind: 'press', x: c.x, y: c.y, ...(c.right ? { right: true } : {}) }
        : c.kind === 'name-key' ? (c.key === 'Escape' ? { kind: 'back' } : c.key === 'Backspace' ? { kind: 'give' } : null)
          : c.kind === 'camp' ? { kind: 'back' } : null;
    if (c.kind === 'slot-done') slotDone(h, c.ok);
    else if (input) {
      setupView(st.g, st.g.u16(B.party), st.g.u16(B.dir) & 3);
      campInput(h, st.world.far, input);
    }
  };
  /** a command while a spell asks for whom: a member's box, or Escape to call it off (the spell stays spent) */
  const choosing = (st: Eotb2State, c: Eotb2Cmd) => {
    const who = c.kind === 'press' ? memberButton(st.world.ds, c.x, c.y) : c.kind === 'name-key' && c.key === 'Escape' ? -1 : null;
    if (who === null) return;
    setupView(st.g, st.g.u16(B.party), st.g.u16(B.dir) & 3);
    st.choosing = chooseTarget(st.g, st.world.far, who);
  };
  const act = (st: Eotb2State, c: Eotb2Cmd): void => {
    const g = st.g, script = (b: number, f: number) => run(g, b, f);
    if (c.kind === 'move') { if (!g.move(c.dir, script)) st.events.push({ type: 'blocked' }); }
    else if (c.kind === 'turn') g.turn(c.dir);
    else if (c.kind === 'click') g.click(script);
    else if (c.kind === 'name-key') return;
    else if (c.kind === 'camp' || c.kind === 'rest') {
      closeBook(g);
      openCamp(campHost(st));
      if (c.kind === 'rest') startRest(campHost(st));
    } else if (c.kind === 'slot-done') return;
    else if (c.kind === 'use') use(st, c.member, c.hand);
    else if (c.kind === 'press') {
      st.pointer = { x: c.x, y: c.y };
      press(st, c.x, c.y, c.right);
      st.pointer = null;
    }
  };
  const snapshot = (st: Eotb2State): Snapshot => ({ d: st.g.d.slice(), script: st.g.script, left: { ...st.left }, shapes: st.shapes, log: [...st.log], due: st.due });
  const back = (st: Eotb2State, s: Snapshot) => { st.g.d.set(s.d); st.g.script = s.script; st.left = { ...s.left }; st.shapes = s.shapes; st.log = [...s.log]; st.due = s.due; };
  /** run a command; if a script asks for an answer it has not got, the game stays where it asked */
  const attempt = (st: Eotb2State, cmd: Eotb2Cmd, before: Snapshot, answers: number[], seen: Seen) => {
    st.replay = { answers, next: 0, skip: { ...seen }, made: { messages: 0, talk: 0, sounds: 0 } };
    st.asked = null;
    try {
      act(st, cmd);
    } catch (e) {
      if (!(e instanceof Ask)) throw e;
      st.asked = { before, cmd, answers, seen: { ...st.replay.made } };
      st.cursor = 0;
    } finally {
      st.pointer = null;
    }
  };
  /** a script started by a timer cannot hold a conversation here: it ends where it would ask */
  const scripted = (st: Eotb2State, b: number, f: number) => {
    try { run(st.g, b, f); } catch (e) { if (!(e instanceof Ask)) throw e; st.talk.pop(); st.events.push({ type: 'unported', text: 'a question a monster or a thrown thing set off is not asked' }); }
  };
  /** the things in flight (timer 1), the monsters' timers, and the level's script that runs every so many steps (0x1A0D1 = DS:EE1E) */
  const monsters = (st: Eotb2State) => {
    const g = st.g, script = (b: number, f: number) => scripted(st, b, f);
    st.replay = { answers: [], next: 0, skip: { messages: 0, talk: 0, sounds: 0 }, made: { messages: 0, talk: 0, sounds: 0 } };
    g.w32(CLOCK, st.tick);
    setupView(g, g.u16(B.party), g.u16(B.dir) & 3);             // the squares in view, which an attack looks at
    const flight = TIMERS.base + TIMERS.size;
    if (g.u8(flight + 0xf) && g.u32(flight + 8) < st.tick) {
      flyingStep(g, script);
      g.w32(flight + 8, (st.tick + g.u32(flight + 4)) >>> 0);
    }
    runMonsterTimers(g, st.tick, script);
    runMemberTimers(g, st.tick);
    expireForces(g);                                            // walls of force whose time is past (0x280CE)
    if (g.u16(0xee1e) && g.s16(B.steps) > g.s16(0xee1e)) { script(0, 0x20); g.w16(B.steps, 0); }
  };
  /** a command while a conversation screen is up: left and right move the cursor, use or a button answers */
  const converse = (st: Eotb2State, c: Eotb2Cmd) => {
    const count = st.talk[0]!.answers.length;
    let chosen = 0;
    if ((c.kind === 'move' || c.kind === 'turn') && (c.dir === 'left' || c.dir === 'right')) st.cursor = (st.cursor + (c.dir === 'left' ? count - 1 : 1)) % count;
    else if (c.kind === 'click') chosen = st.cursor + 1;
    else if (c.kind === 'answer') chosen = c.n >= 1 && c.n <= count ? c.n : 0;
    else if (c.kind === 'press') chosen = 1 + talkButtons(st.world.ds, count, st.talk[0]!.text).findIndex(b => c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h);
    if (!chosen) return;
    st.talk.shift();
    st.cursor = 0;
    const asked = st.asked;
    if (st.talk.length || !asked) return;                        // the last screen of a question is the question
    back(st, asked.before);
    attempt(st, asked.cmd, asked.before, [...asked.answers, chosen], asked.seen);
  };
  return {
    id: 'eotb2',
    timing: { tickMs: 55 },
    detect(files: FileSet) {
      const names = ['START.EXE', 'LEVEL4.INF', 'LEVEL4.MAZ'];
      if (!names.every(n => files.has(n))) return null;
      return { engine: 'eotb2', variant: 'dosvga', title: 'Eye of the Beholder II', evidence: names.map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('START.EXE');
      if (!exe) throw new Error('START.EXE is missing');
      if (!levels) throw new Error('EOB2 levels are not extracted: run `npm run eotb2:extract`');
      const items = files.read('ITEM.DAT'), itemTypes = files.read('ITEMTYPE.DAT');
      if (!items || !itemTypes) throw new Error('ITEM.DAT and ITEMTYPE.DAT are needed');
      return { gfx, items, itemTypes, ds: readDataSegment(exe), start: readStart(exe), levels, save: files.read('EOBDATA0.SAV') ?? null, first: files.read('EOBDATA.SAV') ?? null, kinds: readKinds(exe), far: farReader(exe), tables: createTables(farReader(exe)), talkText: files.read('TEXT.DAT') ?? null };
    },
    newGame(world, seed, opts) {
      // `party: 'ready'` skips the screens: the saved party, or stand-ins without one (tests and tools)
      const st = fresh(world), g = st.g, o = (opts ?? {}) as { level?: number; block?: number; dir?: number; party?: 'ready' };
      enter(st, o.level ?? world.start.level);
      g.w32(B.seed, seed >>> 0);
      g.w16(B.party, o.block ?? world.start.block);
      g.w16(B.dir, o.dir ?? world.start.dir);
      if (o.party === 'ready') st.members = newParty(g, world.save, world.far);
      else st.create = creation.openCreation(g, !!world.save);
      return st;
    },
    step(st, cmds) {
      st.events = [];
      // 0x1A9DE shows a struck monster white for a moment, then takes the mark away: here one frame
      for (let i = 0; i < M.count; i++) st.g.w8(M.base + M.size * i + 0x16, st.g.u8(M.base + M.size * i + 0x16) & 0xfd);
      try {
        for (const c of cmds) {
          if (fallen(st) || st.won) break;
          if (st.create) make(st, c);
          else if (st.talk.length) converse(st, c);
          else if (st.camp) camping(st, c);
          else if (st.choosing) choosing(st, c);
          else if (c.kind !== 'answer') attempt(st, c, snapshot(st), [], { messages: 0, talk: 0, sounds: 0 });
        }
        if (st.camp) {
          if (!cmds.length) restTick(campHost(st));                 // an hour passes in a tick
          if (st.camp) st.tick = st.g.u32(CLOCK);
        } else if (!st.talk.length && !st.create && !fallen(st) && !st.won) {
          if (++st.tick >= st.due) { st.g.doorStep(); st.due = st.tick + DOOR_TICKS; }
          monsters(st);
          // the loop's own sound, every 4 to 13 seconds (none yet set: the loop is starting)
          if (st.g.u32(AMBIENT.next)) ambientSound(st.g);
          else ambientStart(st.g);
        }
        // the book shuts when its member falls, is held or turns to stone (0x20B09, 0x20BD7)
        const reader = CH.records + CH.size * st.g.u8(BOOK.member);
        if (st.g.u8(BOOK.open) && (st.g.s16(reader + 0x1b) <= 0 || st.g.u8(reader + 1) & 0xc)) closeBook(st.g);
      } catch (e) {
        st.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      for (const e of st.events) {
        // a picture left out changes nothing a player must act on: it is told in the shell's log only
        if (e.type === 'unported' && !e.text.startsWith('a picture')) st.log.push(`${e.text[0]!.toUpperCase()}${e.text.slice(1)}.`);
        else if (e.type === 'message') st.log.push(e.text);
      }
      st.log.splice(0, st.log.length - 2);
      return st.events;
    },
    view(st) {
      const g = st.g, party = g.u16(B.party), facing = g.u16(B.dir) & 3, level = g.u16(B.level);
      const ahead = g.step(party, facing), wall = g.s8(g.block(ahead) + (facing ^ 2)), flags = g.flagsOf(wall);
      setupView(g, party, facing);
      const ops = st.shapes.size ? drawObjects(g, p => st.shapes.get(p) ?? { h: 0, w: 0 }) : [];
      return {
        ops, compass: drawCompass(g), shapes: st.shapes,
        camp: st.camp ? campOps(campHost(st), st.world.far) : null, resting: st.camp?.at === 'rest', slot: st.slot,
        held: held(g), page: g.u8(0xee3a), panel: panelCalls(g),
        book: g.u8(BOOK.open) ? bookOps(g).map((o): BookPaintOp => (o[0] === 'text' ? ['text', cstr(g.d, o[1]), o[2], o[3], o[4], o[5]] : o)) : null, choosing: st.choosing,
        create: st.create ? creation.createView(g, st.world.tables, st.create) : null,
        portal: st.portal,
        talk: st.talk[0] ? { text: st.talk[0].text, picture: st.talk[0].picture, answers: talkButtons(st.world.ds, st.talk[0].answers.length, st.talk[0].text).map((b, i) => ({ ...b, label: st.talk[0]!.answers[i]!, lit: i === st.cursor })) } : null,
        portraits: [0, 1, 2, 3, 4, 5].map(c => g.s8(CH.records + CH.size * c + 0x24)),
        level, wallSet: st.world.levels[level - 1]!.subs[g.u16(B.sub)]!.set, x: party & 31, y: party >> 5, facing,
        walls: Uint8Array.from({ length: 4096 }, (_, i) => g.u8(g.block(i >> 2) + (i & 3))),
        vmp: g.d.slice(B.wallVmp, B.wallVmp + 256), doors: Array.from({ length: 256 }, (_, w) => (g.flagsOf(w) & 8) !== 0),
        doorAhead: !(flags & 8) ? null : flags & 0x10 ? 'open' : flags & 0x20 ? 'closed' : 'moving',
        buttons: Object.fromEntries(Object.keys(PAD).map(i => [Number(i), button(st.world.ds, Number(i))])),
        log: [...st.log],
        over: fallen(st) && !st.won ? 'The party has fallen. Load a saved game or start again.' : null,
        won: st.won ? { faces: [0, 1, 2, 3, 4, 5].map(c => (present(g, c, 1) ? g.s8(CH.records + CH.size * c + 0x24) : null)) } : null,
      };
    },
    over: st => fallen(st) || !!st.won,
    save(st) {
      // a game saved at a question is saved as it was before the command, with what is needed to ask again
      const a = st.asked, from = a?.before ?? { d: st.g.d, left: st.left, log: st.log, due: st.due };
      const data = KEPT.map(([at, n]) => b64(from.d.subarray(at, at + n)));
      const left = Object.fromEntries(Object.entries(from.left).map(([k, v]) => [k, b64(v)]));
      const asked = a ? { cmd: a.cmd, answers: a.answers, waiting: st.talk.length } : null;
      const won = st.won || undefined;
      return new TextEncoder().encode(JSON.stringify({ game: 'eotb2', v: 9, create: st.create && { ...st.create, offers: undefined }, members: st.members, tick: st.tick, choosing: st.choosing, due: from.due, log: from.log, data, left, asked, talk: a ? [] : st.talk, won }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { game: string; v: number; members: Eotb2State['members']; create: creation.Making | null; tick: number; due: number; log: string[]; data: string[]; left: Record<string, string>; talk: Talk[]; asked: { cmd: Eotb2Cmd; answers: number[] } | null; choosing?: boolean; won?: boolean };
      if (s.game !== 'eotb2' || s.v !== 9) throw new Error('not an EOB2 save of this version');
      const st = fresh(world);
      s.data.forEach((d, i) => st.g.d.set(unb64(d), KEPT[i]![0]));
      st.g.script = scriptData(world.levels[st.g.u16(B.level) - 1]!.inf);
      shapes(st, world.levels[st.g.u16(B.level) - 1]!.inf, st.g.u16(B.sub));
      st.left = Object.fromEntries(Object.entries(s.left).map(([k, v]) => [k, unb64(v)]));
      st.members = s.members;
      st.choosing = !!s.choosing;
      st.won = !!s.won;
      st.tick = s.tick;
      st.due = s.due;
      st.log = s.log;
      st.talk = s.talk;
      st.create = s.create;
      if (s.asked) attempt(st, s.asked.cmd, snapshot(st), s.asked.answers, { messages: 0, talk: 0, sounds: 0 });
      st.events = [];
      return st;
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'Stepping, turning, passability, walls of force', grade: 'harness' },
        { area: 'Level entry: walls, square flags, wall tables, sub-levels', grade: 'harness' },
        { area: 'Walls of the view', grade: 'harness', note: 'the tile map' },
        { area: 'Doors: buttons, moving, switches that change a wall', grade: 'harness', note: 'clicks test the program\'s own rectangles' },
        { area: 'Door leaves, buttons, decorations, wall of force, compass', grade: 'harness', note: 'draw calls; no pixels compared' },
        { area: 'Teleporter sparkle', grade: 'open', note: 'not drawn' },
        { area: 'Level scripts: walls, doors, flags, messages, teleports, stairs', grade: 'harness' },
        { area: 'Script questions and instructions about items', grade: 'harness' },
        { area: 'Script questions and instructions about the members: healing, damage, saving throws, experience and levels', grade: 'harness' },
        { area: 'Conversations: what the script shows and asks', grade: 'harness', note: 'the calls; the screen\'s layout and keys are read from the code' },
        { area: 'A companion joining, raising the dead', grade: 'harness', note: 'what changes; the screens are ours' },
        { area: 'Script questions and instructions about monsters: count, create, move, mark', grade: 'harness' },
        { area: 'Special scenes', grade: 'open', note: 'the script stops and says so' },
        { area: 'Squares kept when a level is left', grade: 'code', note: 'the program\'s own storing is not ported' },
        { area: 'Monsters: records, types, timer intervals as a level is entered', grade: 'harness' },
        { area: 'Monsters in the view', grade: 'harness', note: 'draw calls; no pixels compared, the variants\' colours are from the code' },
        { area: 'Monsters\' turn: noticing, moving, turning, doors, places on a square', grade: 'harness', note: 'on made-up monsters' },
        { area: 'A monster\'s attack: whom it picks, hit, damage, a member\'s fall', grade: 'harness', note: 'on made-up members; the mark is the panel\'s own, timed in shell ticks' },
        { area: 'The party\'s blows with what a hand holds, monsters\' death, drops, experience and levels', grade: 'harness', note: 'on made-up state' },
        { area: 'Poison, paralysis and stone from a touch; the members\' own clocks', grade: 'harness', note: 'potions running out are not ported' },
        { area: 'Knocking a thing from a hand, throwing and shooting, monsters\' spells', grade: 'open', note: 'said in the log' },
        { area: 'Items on the floor and in niches: the files, the lists, their pictures', grade: 'harness', note: 'draw calls; no pixels compared' },
        { area: 'Picking up and putting down on the floor and in niches', grade: 'harness' },
        { area: 'Throwing, things in flight', grade: 'open' },
        { area: 'Party panel and character pages: what is drawn', grade: 'harness', note: 'drawing calls; no pixels compared, the shape of frames and letters is ours' },
        { area: 'Hands, pack, quiver, swapping members, armour class', grade: 'harness' },
        { area: 'Which button a press hits', grade: 'code', note: 'the program\'s records and lists' },
        { area: 'The saved party of EOBDATA0.SAV', grade: 'harness', note: 'members and what they carry, in a fresh world; the saved levels are not resumed' },
        { area: 'Character creation: rolls, gear, first spells', grade: 'harness' },
        { area: 'Creation screens: what is drawn, the face row, changing the numbers, the lists', grade: 'harness', note: 'drawing calls; no pixels compared' },
        { area: 'Creation screens: their order, clicks and keys', grade: 'code', note: 'the first question and the key mark on the sheet buttons are the remake\'s' },
        { area: 'Using and eating things', grade: 'open' },
        { area: 'Camp: resting, memorising, praying, scribing', grade: 'harness', note: 'on made-up state' },
        { area: 'Camp windows: what is drawn', grade: 'harness', note: 'drawing calls; no pixels compared, frames painted by ours' },
        { area: 'Camp windows: their order, buttons and keys', grade: 'code', note: 'the member marks are ours' },
        { area: 'The spell book, and the 31 spells that act at once on the party or a member, with their end', grade: 'harness', note: 'on made-up state' },
        { area: 'Attack spells, scrolls, wands, potions', grade: 'open', note: 'a spell not ported says so and is not used up' },
        { area: 'Sound: the driver and what a request comes to', grade: 'harness', note: 'clips through our own OPL2 model; not listened to; no background sound' },
      ];
    },
  };
}
