/**
 * Eye of the Beholder (DOS) remake engine: walking, doors, wall switches, level scripts and items of the user's own
 * game. Rules are `../rules.ts` / `../script.ts` / `../items.ts` (harnessed against EOB.EXE); this file is the glue:
 * commands, level changes, the calls the rules make into unported code (turned into events), save and view.
 * Monsters move and strike (`../monsters.ts`), the party strikes back (`../combat.ts`), casts (`../spells.ts`), camps (`../camp.ts`) and is made at the start of a new game (`../create.ts`).
 */
import { ambientSound, loopStart, turnUndead } from '../loop.ts';
import type { Engine, FileSet } from '../../remake/engine';
import { A, Game, clickWall, decorationHit, hitWall } from '../rules.ts';
import { run } from '../script.ts';
import * as items from '../items.ts';
import { drawObjects, setupView, type DrawOp } from '../scene.ts';
import { bookAt, buttonRect, targetAt, CHARS, installShapes, shrunk, loadItems, partyFromSave, pressAt, wallTakes, standInParty, type Press, type Shape } from './play.ts';
import type { Gfx } from './levels.ts';
import { loadLevel, restoreLevel, storeLevel, createMonster, leaveLevel } from '../level.ts';
import { flyingStep, flyingUpdate, launch } from '../missiles.ts';
import * as spells from '../spells.ts';
import { eat, heal, status } from '../use.ts';
import { damageChar, distance } from '../monsters.ts';
import { handFree, useHand } from '../combat.ts';
import { charFire, charTimer, hunger, partyExperience, ring, shuffle, dropTimer } from '../chars.ts';
import { monsterTurn, noticeAll, relocate, runTimers, scriptTimer, TIMER_FN } from '../monsters.ts';
import { readDataSegment, readStart } from './exe.ts';
import { actMeeting, meetingView, resumeMeeting, startMeeting, type Meeting, type MeetingView } from './meeting-screen.ts';
import { MEETINGS } from '../meetings.ts';
import { actCreate, createView, openCreation, type CreateScreen, type CreateView } from './create-screen.ts';
import * as draw from '../camp-draw.ts';
import { actCamp, campView, openCamp, restTick, spellName, type CampScreen, type CampView, type Resting } from './camp-screen.ts';

export interface LevelFile { maze: Uint8Array; inf: Uint8Array }
export interface EotbWorld { ds: Uint8Array; start: { block: number; dir: number }; levels: LevelFile[]; gfx: Gfx | null; save: Uint8Array | null }
export type EotbCmd = Press
  /** a press on the 320 x 200 screen, resolved against the game's button records */
  | { kind: 'press'; x: number; y: number; right?: boolean }
  /** one line of the open spell book, its closing, and the member a spell goes to (-1 gives up) */
  | { kind: 'cast'; level: number; index: number } | { kind: 'book-close' } | { kind: 'target'; char: number }
  /** make camp, and a line of the camp's window (the other button takes one back where that means something) */
  | { kind: 'camp' } | { kind: 'camp-line'; line: number; right?: boolean }
  /** the front end's answer to a slot the camp asked for (`view().slot`) */
  | { kind: 'slot-done'; ok: boolean }
  /** a typed key while a new member's name is asked */
  | { kind: 'name-key'; key: string };
export type EotbEvent =
  | { type: 'moved' } | { type: 'blocked' }
  | { type: 'message'; text: string }
  /** a sound number; `distance` is there for a request by distance (177d:0106), which sounds with the next such request or at the pass's end (`EotbMixer.flush`) */
  | { type: 'sound'; id: number; distance?: number }
  | { type: 'level'; level: number }
  | { type: 'unported'; what: string }
  | { type: 'error'; text: string };
export interface EotbState {
  g: Game; events: EotbEvent[]; stored: Record<number, { walls: string; monsters: string }>; world: EotbWorld;
  /** item names, the current level's shapes, the last messages and where the party came from */
  names: string[]; shapes: Map<number, Shape>; log: string[]; party: 'save' | 'stand-in' | 'made' | 'none';
  /** the screens that make a new party, and the line the keys stand on in them and in the camp */
  create: CreateScreen | null; cursor: number;
  /** the creation screens are being worked by the keys, so the remake marks the line the next press would take */
  createKeys: boolean;
  /** the member whose name was pressed first, and whether the inventory page shows the character's numbers */
  swap: number | null; info: boolean;
  /** a rest under way */
  rest: Resting | null;
  /** a meeting a level script called up (E6): one waiting for the step to end, and the one on screen */
  pending: number | null; meeting: Meeting | null;
  /** the last scene has run: the original leaves the program here, so nothing more is taken */
  won: boolean;
  /** the game's own end when nobody is left standing; a saved game takes it up again */
  lost: boolean;
  /** where the mouse stands while a press is being worked */
  pointer: { x: number; y: number } | null;
  /** what only the picture shows for a few ticks: a monster's attack pose, or its flash when hit; not saved */
  anim: { monster: number; pose: number; from: number; until: number }[];
  /** the open spell book, and whether a spell waits for its target */
  book: { char: number; cleric: boolean; level: number } | null; pick: boolean;
  camp: CampScreen | null;
  /** the camp's Save or Load Game waits for the front end's save slot; not part of a save */
  slot: 'save' | 'load' | null;
}
export interface EotbMember {
  name: string; hp: number; max: number; portrait: number; hands: (number | null)[];
  /** 0 to 100 (byte 0x23) */
  food: number;
  /** the damage just taken (the record's byte 0xe7), and what each hand's last use gave (bytes 0xe8, 0xe9; 0 = nothing) */
  hurt: number; marks: number[];
}
/** a rectangle of the DECORATE page and where on the screen it goes */
export interface EotbPiece { sx: number; sy: number; w: number; h: number; x: number; y: number }
export interface EotbView {
  level: number; wallSet: string; x: number; y: number; facing: 0 | 1 | 2 | 3;
  /** the program's words for a fallen party: the game is over and only a saved or a new one goes on */
  over: string | null;
  /** 1024 x 4 raw wall numbers and the level's wall number -> view type table */
  walls: Uint8Array; vmp: Uint8Array;
  /** the door on the block ahead: 0 closed .. 1 open; null = no door there */
  doorAhead: number | null;
  /** decorations, doors and floor items, in the game's draw order and column clips */
  ops: DrawOp[];
  shapes: Map<number, Shape>;
  /** six places; null = empty. Item pictures are icon numbers */
  members: (EotbMember | null)[];
  /** the inventory page of one member: the 27 slot icons */
  page: { char: number; icons: (number | null)[] } | null;
  /** the page's hit points and food bar as the game draws them (`../camp-draw.ts`); null without the pictures' data */
  bars: draw.CampOp[] | null;
  held: number | null;
  /** the words a hand shows for a blow that did nothing, -1 to -4, one or two lines each; read from the executable */
  markWords: string[][];
  book: { char: number; cleric: boolean; level: number; spells: { level: number; index: number; spell: number; name: string }[] } | null;
  pick: boolean;
  camp: CampView | null;
  slot: 'save' | 'load' | null;
  log: string[];
  party: 'save' | 'stand-in' | 'made' | 'none';
  /** the creation screen, when a party is being made */
  create: CreateView | null;
  meeting: MeetingView | null;
  /** the words over a member's box while a swap waits, and the second side of the inventory page */
  swap: { char: number; word: string } | null; info: string[] | null;
  /** the game's button rectangles by record number, for the screen layout */
  buttons: { x: number; y: number; w: number; h: number }[];
  /** the three parts of the compass for the way the party faces (679a:1ede) */
  compass: EotbPiece[];
}

/** calls that only draw, or feed code the engine does not have: silently ignored */
const SILENT = new Set(['text.open', 'text.close', 'print.color', 'objects.update', 'char.page', 'food.redraw', 'char.flash', 'spell.cone', 'spell.impact', 'text.build', 'text.show', '2aad:0480', 'screen.closeA', 'screen.closeB', 'screen.fade', 'screen.draw']);

const b64 = (a: Uint8Array) => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]!); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));


/** 1-based level number -> the header of its script */
function headerName(inf: Uint8Array, o: number) { let s = ''; for (let i = o; i < o + 12 && inf[i]; i++) s += String.fromCharCode(inf[i]!); return s; }

function store(st: EotbState) {
  const g = st.g, level = g.u16(A.level);
  const kept = storeLevel(g);
  st.stored[level] = { walls: b64(kept.walls), monsters: b64(kept.monsters) };
  g.w16(A.visited, g.u16(A.visited) | (1 << (level - 1)));
}

/** enter a level: the fresh load, then (for a level seen before) its stored walls and monsters */
function enter(st: EotbState, level: number) {
  const g = st.g, file = st.world.levels[level - 1];
  if (!file) throw new Error(`no level ${level}`);
  loadLevel(g, level, file.inf, file.maze);
  const old = st.stored[level];
  if (old) restoreLevel(g, { walls: unb64(old.walls), monsters: unb64(old.monsters) });
  g.w8(A.doorTimer + 0xf, 0);
  prepare(st, level);
  items.linkLevelItems(g);
}

/** the level's pictures, and what the original sets when it redraws */
function prepare(st: EotbState, level: number) {
  const g = st.g;
  st.shapes = st.world.gfx ? installShapes(g, st.world.levels[level - 1]!.inf, st.world.gfx) : new Map();
  redraw(g);
}

const redraw = (g: Game) => setupView(g, g.u16(A.party), g.u16(A.dir) & 3);

function host(st: () => EotbState) {
  return {
    call(name: string, args: number[]): number {
      const s = st(), g = s.g, ev = s.events;
      const script = (b: number, f: number) => run(g, b, f);
      // flying things, potions, poison
      if (name === 'script') { script(args[0]!, args[1]!); return 0; }
      // the niche is one of the wall click's handlers (type 10): it works with the click's flags set
      if (name === 'wall.special10') return items.nicheClick(g, args[0]!, args[1]! & 3, script);
      if (name === 'monster.throw' || name === 'object.throw') return launch(g, args[0]! << 16 >> 16, args[1]!, args[2]!, args[3]! & 0xff, args[4]! & 0xff, args[5]! & 0xff);
      // the same routine under its two names: after a monster's turn and after the party's step (2414:0d63)
      if (name === 'objects.update' || name === '2414:0d63') { flyingUpdate(g); return 0; }
      if (name === 'wall.hit') { hitWall(g, args[0]!, args[1]!, script); return 0; }      // a thing in flight strikes a face
      if (name === 'level.leave') { leaveLevel(g); return 0; }
      if (name === 'timer.drop') { dropTimer(g, args[0]!, args[1]!); return 0; }
      if (name === 'char.unhide') { g.w16(args[0]! + 0xe3, g.u16(args[0]! + 0xe3) & 0xfffb); return 0; }   // 1ef3:12a1
      // 1de8:093b: nobody is left standing
      if (name === 'party.check') {
        if (!s.lost && [0, 1, 2, 3, 4, 5].every(c => !(g.u8(A.chars + 0xf3 * c + 1) & 1) || g.s8(A.chars + 0xf3 * c + 0x1b) <= 0)) {
          s.lost = true;
          ev.push({ type: 'message', text: dsText(g, 0x5543) });
        }
        return 0;
      }
      // a line the program keeps whole (one built first has been said by 'text.build')
      if (name === 'text.show' && args[0] !== 0xfe6e) { ev.push({ type: 'message', text: dsText(g, args[0]!) }); return 0; }
      // spells
      if (name === 'monster.spell') { spells.launch(g, args[0]!, args[1]!, args[2]!, args[3]!, args[4]!); return 0; }
      if (name === 'attack.absorbed') return spells.absorb(g, args[0]!) ? 1 : 0;
      if (name === 'spell.expire') { spells.expire(g, args[0]!, args[1]!); return 0; }
      if (name === 'spell.end') { spells.endArmor(g, args[0]!); return 0; }
      if (name === 'spell.ask') { s.pick = true; ev.push({ type: 'message', text: dsText(g, 0x57a3) }); return 0; }
      if (name === 'spell.book') { s.book = { char: args[0]!, cleric: !!args[2], level: 0 }; return 0; }
      // the game's own words, from the data segment of the user's program
      const said = sayings(s, name, args);
      if (said !== null) { if (said) ev.push({ type: 'message', text: said }); return 0; }   // an empty answer: nothing is printed
      // the pictures the original draws on the spot, each for its eight ticks
      if (name === 'view.draw') {
        for (let i = 0; i < 30; i++) {
          const pose = g.u8(A.monsters + 0x1c * i + 0xa);
          if (!pose) continue;
          const from = Math.max(g.u32(A.clock), ...s.anim.filter(a => a.monster === i && a.pose).map(a => a.until));
          s.anim.push({ monster: i, pose, from, until: from + 8 });
        }
        return 0;
      }
      if (name === 'turn.flash' || name === 'spell.flash') { g.w16(0x849e, g.u16(0x849e) & 0xfffd); return 0; }     // the rest of 1ef3:06e7 draws
      if (name === 'monster.flash') { const i = Math.round((args[0]! - A.monsters) / 0x1c); s.anim.push({ monster: i, pose: 0, from: g.u32(A.clock), until: g.u32(A.clock) + 4 }); return 0; }
      if (name === 'char.status') { status(g, args[0]!, args[1]!, args[2]!, args[4]!, args[5]!, args[6]!, args[7]!); return 0; }
      if (name === 'damage.a') { heal(g, args[0]!, args[1]! << 16 >> 16); return 0; }
      if (name === 'damage.b') { damageChar(g, args[0]!, args[1]!); return 0; }
      if (name === 'party.experience') { partyExperience(g, args[0]!); return 0; }
      if (name === 'print') {
        if (args[1] === g.dsSeg) { const text = dsText(g, args[0]!).trim(); if (text) ev.push({ type: 'message', text }); }   // a bare line end is printed after a step
        else if (args[1] === g.scriptSeg) {
          let text = '';
          for (let i = args[0]!; i < g.script.length && g.script[i]; i++) text += String.fromCharCode(g.script[i]!);
          ev.push({ type: 'message', text });
        }
        return 0;
      }
      // DS:80E6 is the camp's "Sounds" switch; with it off the original neither plays nor stores a request
      if (name.startsWith('sound') && !g.u16(0x80e6)) return 0;
      if (name === 'sound') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      // at the party's square: the by-distance request with no distance
      if (name === 'sound.door' || name === 'sound.monster') { ev.push({ type: 'sound', id: args[0]! & 0xff, distance: 0 }); return 0; }
      if (name === 'monsters.update') { noticeAll(g); return 0; }
      if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, (args[1]! | args[2]! << 16) >>> 0, args[3]! & 0xff, args[4]! & 0xff); return 0; }
      if (name === 'party.xp') { partyExperience(g, args[0]!); return 0; }
      if (name === 'item.other') { ev.push({ type: 'unported', what: 'using that item' }); return 0; }
      if (name === 'sound.at') { ev.push({ type: 'sound', id: args[0]! & 0xff, distance: args[1] ? distance(g.u16(A.party), args[1]) : 0 }); return 0; }
      if (name === 'level.store') { store(s); return 0; }
      if (name === 'level.load') { const level = args[0]!; enter(s, level); ev.push({ type: 'level', level }); return 0; }
      // 222e:0055 under a press: is the pointer on the wall's picture? A command without a pointer means the thing ahead
      if (name === 'hit' && s.pointer) {
        const ahead = g.step(g.u16(A.party), g.u16(A.dir)), wall = g.s8(g.block(ahead) + ((g.u16(A.dir) ^ 2) & 3));
        return decorationHit(g, g.s8(A.wallShape + wall), s.pointer.x, s.pointer.y, shapeSize(s)) ? 1 : 0;
      }
      if (name === 'hit' || name === 'hit.door') return 1;
      if (name === 'char.test') return ring(g, args[0]!, args[1]!) ? 1 : 0;   // 1d1c:0163: the ring that saves from a fall
      // the routines the scripts call (list heads are data segment offsets)
      if (name === 'items.count') return items.count(g, args[0]!, args[2]!, args[3]!, args[4]!);
      if (name === 'items.remove') return items.remove(g, args[0]!, args[2]!, args[3]!);
      if (name === 'items.place') { items.place(g, args[0]!, args[2]!, args[3]!, args[4]!); return 0; }
      if (name === 'items.make') return items.make(g, args[0]!);
      if (name === 'items.delete') { items.deleteOnBlock(g, args[0]!, args[1]!); return 0; }
      if (name === 'items.identify') { items.identify(g, args[0]!); return 0; }
      if (name === 'items.deleteHand') return items.deleteHand(g, args[0]!, args[1]!);
      if (name === 'hand.item') return items.handItem(g);
      if (name === 'hand.set') { items.setHand(g, args[0]!); return 0; }
      if (name === 'char.recalc') { spells.armorClass(g, args[0]!, handFree); return 0; }
      if (name === 'char.redraw' || name === 'slot.redraw') return 0;
      // script opcode E6: 0..7 are meetings; 8 (through a portal) and 10 (on the way down) show pictures and change
      // nothing, so nothing is done for them; 9 is the last scene, which ends in the same words as the death of the
      // thing at the bottom ('game.end')
      if (name === 'special') {
        if (MEETINGS[args[0]!]) s.pending = args[0]!;
        else if (args[0] === 9) finish(s);
        else if (args[0] !== 8 && args[0] !== 10) ev.push({ type: 'unported', what: `scene ${args[0]}` });
        return 0;
      }
      if (name === 'game.end') { finish(s); return 0; }
      if (name === 'monsters.turn') { monsterTurn(g, args[0]!); return 0; }
      if (name === 'item.break') { items.breakItem(g, args[0]!); return 0; }
      if (name === 'msg.broke') {
        const [at, ch, item] = args as [number, number, number];
        const what = items.itemTitle(g, item, i => s.names[i] ?? '');
        ev.push({ type: 'message', text: [dsText(g, at, memberName(g, ch)), what, dsText(g, 0x3923)].filter(Boolean).join(' ') });
        return 0;
      }
      // a spell cast by the maze itself (1ef3:097b, the routine monsters cast with)
      if (name === 'object.spell') { spells.launch(g, args[0]!, args[1]!, args[2]!, args[3]!, args[4]!); return 0; }
      if (name === 'monster.create') { createMonster(g, ...(args as Parameters<typeof createMonster> extends [unknown, ...infer R] ? R : never)); return 0; }
      // script teleport of monsters: record, data segment, square, facing
      if (name === 'monster.move') { relocate(g, args[0]!, args[2]!, args[3]! << 16 >> 16); return 0; }
      if (!SILENT.has(name)) ev.push({ type: 'unported', what: name });
      return 0;
    },
  };
}

/** a decoration shape's width (8-pixel columns) and height, by the game's shape number */
const shapeSize = (st: EotbState) => (n: number) => st.shapes.get(st.g.u32(0xefd4 + 4 * n));

function fresh(world: EotbWorld): EotbState {
  const g: Game = new Game(host(() => st), world.ds.slice());   // the host reads `st` only when a rule calls out
  const st: EotbState = { g, events: [], stored: {}, world, names: [], shapes: new Map(), log: [], party: 'none', anim: [], book: null, pick: false, camp: null, slot: null, create: null, cursor: 0, createKeys: false, swap: null, info: false, rest: null, pending: null, meeting: null, won: false, lost: false, pointer: null };
  return st;
}

/**
 * 69a0:160a, the words of the ending: the story's text 0x33 (the pictures are not drawn). With all twelve special
 * quests done the original goes on to a contest screen with a password; that screen is left out, and the password is
 * neither worked out nor shown. The original then leaves the program.
 */
function finish(st: EotbState): void {
  if (st.won) return;
  st.won = true;
  const text = (st.world.gfx?.meetings.story[0x32] ?? '').replace(/\r/g, ' ').trim();
  if (text) st.events.push({ type: 'message', text });
}

/** a string of the data segment, without its colour codes (byte 6 and its value) and carriage returns */
export function dsText(g: Game, at: number, ...fill: string[]): string {
  let t = '';
  for (let i = at; g.u8(i) && t.length < 200; i++) {
    const c = g.u8(i);
    if (c === 6) i++;
    else if (c >= 32) t += String.fromCharCode(c);
    else if (c === 13) t += ' ';
  }
  let n = 0;
  return t.replace(/%s/g, () => fill[n++] ?? '').trim();
}

/** the messages the rules ask for by name: where the program keeps each one */
function sayings(st: EotbState, name: string, args: number[]): string | null {
  const g = st.g, who = () => memberName(g, args[0]!), spell = () => spellName(g, args[1]!);
  const plain: Record<string, number> = {
    'msg.already': 0x587a, 'msg.noEffect': 0x58bb, 'msg.notPoisoned': 0x58af, 'msg.handsFull': 0x5943, 'msg.twoActive': 0x596e,
    'msg.wandEmpty': 0x39c7, 'msg.wandFails': 0x39f0, 'msg.cloud': 0x58ed, 'msg.cannotPlace': 0x3991, 'msg.doesNotFit': 0x5b59,
    'msg.notArrow': 0x5b39, 'msg.notFood': 0x378c,
  };
  if (name in plain) return dsText(g, plain[name]!);
  const named: Record<string, number> = {
    'msg.cannotReach': 0x5809, 'msg.spellMiss': 0x57f1, 'msg.armorHigh': 0x5830, 'msg.dispel': 0x5859, 'msg.slain': 0x58d1,
    'msg.cannotEat': 0x376a, 'char.level': 0x55b0,
  };
  if (name in named) return dsText(g, named[name]!, who());
  if (name === 'msg.aidFails') return dsText(g, 0x5899);
  if (name === 'msg.casts') return dsText(g, 0x599d, who(), spell());
  if (name === 'msg.spellEnds') return dsText(g, 0x57d9, who(), spell());
  if (name === 'msg.classCannot') return `${who()} ${dsText(g, 0x39fc)}`;
  if (name === 'item.picked') return args[0] ? `${itemName(st, args[0])} ${dsText(g, 0x94)}` : '';
  if (name === 'status.shown') return dsText(g, 0x55da, who(), dsText(g, args[2]!));
  if (name === 'potion.text') {
    let at = 0x3893;                                        // a row of adjectives: the potion's number picks one
    for (let n = args[1]!; n > 0; n--) { while (g.u8(at)) at++; at++; }
    return dsText(g, 0x39b9, who(), dsText(g, at));
  }
  // what wears off a member (timer codes 7, 8, 9), and what a monster's spell announces
  if (name === 'text.build') {
    const format = args[2]! < 10 ? [0x5cbb, 0x5cdd, 0x5cfe][args[2]! - 7] : args[2]!;
    const at = args[2]! < 10 ? args[3]! : args[4]!;
    return format === undefined ? null : dsText(g, format, dsText(g, at));
  }
  return null;
}

function itemName(st: EotbState, id: number): string {
  return items.itemTitle(st.g, id, i => st.names[i] ?? '') || `item ${id}`;
}

/** items from `ITEM.DAT`, or the saved game's party and items */
function setUpParty(st: EotbState, party: 'create' | 'save' | 'stand-in') {
  const g = st.g, gfx = st.world.gfx;
  if (!gfx) return;
  st.names = loadItems(g, gfx);
  if (party === 'create') { openCreation(st); return; }
  if (party === 'save' && takeSavedParty(st)) return;
  standInParty(g);
  st.party = 'stand-in';
}

/** the party and items of the original's saved game, in place of one being made */
export function takeSavedParty(st: EotbState): boolean {
  const g = st.g;
  if (!st.world.save || !partyFromSave(g, st.world.save)) return false;
  clearClocks(g);
  st.create = null;
  st.party = 'save';
  return true;
}

/** a saved game's character clocks count from its own time: start with none running and both hands free */
function clearClocks(g: Game) {
  for (let c = 0; c < CHARS.count; c++) {
    const o = A.chars + CHARS.size * c;
    for (let k = 0xad; k < 0xdf; k++) g.w8(o + k, 0);
    for (const k of [0x1e, 0xe7, 0xe8, 0xe9]) g.w8(o + k, 0);
  }
}

function cString(g: Game, at: number): string {
  let s = '';
  for (let i = at; g.u8(i) && s.length < 20; i++) s += String.fromCharCode(g.u8(i));
  return s;
}
const icon = (g: Game, item: number) => (item ? items.itemAt(g, item).icon : null);

export function memberName(g: Game, c: number): string {
  let name = '';
  for (let i = 0; i < 11 && g.u8(A.chars + CHARS.size * c + CHARS.name + i); i++) name += String.fromCharCode(g.u8(A.chars + CHARS.size * c + CHARS.name + i));
  return name;
}

function members(g: Game): (EotbMember | null)[] {
  return Array.from({ length: CHARS.count }, (_, c) => {
    const o = A.chars + CHARS.size * c;
    if (!(g.u8(o + CHARS.flags) & 1)) return null;
    return { name: memberName(g, c), food: g.u8(o + 0x23), hurt: g.u8(o + 0xe7), marks: [g.s8(o + 0xe8), g.s8(o + 0xe9)], hp: g.s8(o + CHARS.hp), max: g.u8(o + CHARS.max), portrait: g.s8(o + CHARS.portrait), hands: [0, 1].map(k => icon(g, g.u16(items.invAddr(c, k)))) };
  });
}

function view(st: EotbState): EotbView {
  const g = st.g, level = g.u16(A.level), block = g.u16(A.party), facing = (g.u16(A.dir) & 3) as 0 | 1 | 2 | 3;
  const ahead = g.step(block, facing);
  let doorAhead: number | null = null;
  for (let s = 0; s < 4; s++) {
    const f = g.flagsOf(g.wall(ahead, s));
    if (!(f & 8)) continue;
    // count the animation steps between closed (flag 0x20) and open (flag 0x10) around the current wall number
    const w = g.wall(ahead, s);
    let lo = w, hi = w;
    while (lo > 1 && !(g.flagsOf(lo) & 0x20)) lo--;
    while (hi < A.wallCount - 1 && !(g.flagsOf(hi) & 0x10)) hi++;
    doorAhead = hi > lo ? (w - lo) / (hi - lo) : 0;
    break;
  }
  const vmp = new Uint8Array(256);
  vmp.set(g.d.subarray(A.wallVmp, A.wallVmp + A.wallCount));
  const header = (p: number, scale = 0) => shrunk(st.shapes.get(p) ?? { h: 0, w: 0 }, scale);
  const char = g.s8(items.I.current);
  const page = g.u8(items.I.view) === 1 ? { char, icons: Array.from({ length: 27 }, (_, k) => icon(g, g.u16(items.invAddr(char, k)))) } : null;
  // the pose and flash bytes are set for the draw only
  const now = g.u32(A.clock), kept: [number, number][] = [];
  for (const a of st.anim) {
    if (now < a.from || now >= a.until) continue;
    const at = A.monsters + 0x1c * a.monster + (a.pose ? 0xa : 0x16);
    kept.push([at, g.u8(at)]);
    g.w8(at, a.pose || g.u8(at) | 2);
  }
  const ops = st.shapes.size ? drawObjects(g, header) : [];
  for (const [at, v] of kept.reverse()) g.w8(at, v);
  const compass = [0, 1, 2].map(i => ({ sx: facing * 24, sy: g.u8(0x65c3 + i), w: 24, h: g.u8(0x65c0 + i), x: g.s16(0x728a + 2 * i), y: g.s16(0x7290 + 2 * i) }));
  return {
    over: st.lost ? dsText(g, 0x5543) : null,
    compass,
    level, wallSet: headerName(st.world.levels[level - 1]!.inf, 14), x: block & 31, y: block >> 5, facing, walls: storeLevel(g).walls, vmp, doorAhead,
    ops, shapes: st.shapes,
    members: members(g), page, bars: st.world.gfx?.camp && (page || g.u8(0xf43c)) ? hpBars(g, st.world.gfx, page ? char : null) : null, pick: st.pick,
    camp: campView(st), slot: st.slot, create: createView(st), meeting: meetingView(st),
    swap: st.swap === null ? null : { char: st.swap, word: dsText(g, 0x5d82) }, info: page && st.info ? infoLines(g, char) : null,
    markWords: [[0x5d61], [0x5d66], [0x5d6b, 0x5d71], [0x5d77, 0x5d7a]].map(lines => lines.map(at => cString(g, at))),
    book: st.book && { ...st.book, spells: spells.memorised(g, st.book.char, st.book.cleric) }, held: icon(g, g.u16(items.I.hand)), log: st.log.slice(), party: st.party,
    buttons: Array.from({ length: 90 }, (_, i) => buttonRect(g, i)),
  };
}

/** one tick of the game's clock (the BIOS timer, 18.2 a second) and the timers that are due (2414:04e7) */
function tick(st: EotbState, runner: (b: number, f: number) => void): void {
  const g = st.g, hp = () => Array.from({ length: CHARS.count }, (_, c) => g.s8(A.chars + CHARS.size * c + CHARS.hp));
  const before = hp();
  g.w32(A.clock, (g.u32(A.clock) + 1) >>> 0);
  st.anim = st.anim.filter(a => a.until > g.u32(A.clock));
  runTimers(g, (fn, arg) => {
    if (fn === TIMER_FN.door) g.doorStep(arg);
    else if (fn === TIMER_FN.monsters) monsterTurn(g, arg);
    else if (fn === TIMER_FN.character) charFire(g, arg);
    else if (fn === TIMER_FN.food) hunger(g);
    else if (fn === TIMER_FN.shuffle) shuffle(g);
    else if (fn === TIMER_FN.flying) { flyingStep(g); redraw(g); }
    // the screen's blinking and the teleporter's shimmer do not run
  }, () => { if (g.u8(g.block(0) + 4) & 0x20) scriptTimer(g, runner); });
  // the rest of the main loop's pass (0xE3BE-0xE43D): the background sound, the request that lets a stored sound out
  // (the player's `flush`), the turning of undead
  ambientSound(g);
  turnUndead(g);
  hp().forEach((v, c) => {
    if (v < before[c]!) st.events.push({ type: 'message', text: `${memberName(g, c)} takes ${before[c]! - v} damage.` });
  });
}


/** 1acd:02a8: two members change places, their clocks with them; the second one pressed stands highlighted */
export function swapMembers(g: Game, a: number, b: number): void {
  const at = (c: number) => A.chars + CHARS.size * c, one = g.d.slice(at(a), at(a) + CHARS.size);
  g.d.copyWithin(at(a), at(b), at(b) + CHARS.size);
  g.d.set(one, at(b));
  g.w8(items.I.current, b);
  spells.refreshTimers(g);
}

/** 2547:033f / 04a0: the page's bars, or each member's on the play screen; the colour behind an empty bar is 0x85 (VGA) */
function hpBars(g: Game, gfx: Gfx, page: number | null): draw.CampOp[] {
  const c = draw.campContext(g, gfx.camp!, () => '', draw.VGA_COLOURS);
  if (page !== null) draw.pageBars(c, page, 0x85);
  else for (let n = 0; n < 4; n++) if (g.u8(A.chars + 0xf3 * n + 1) & 1) draw.hitPoints(c, n, 0x85, false);
  return c.ops;
}
/** the numbers on the second side of the inventory page */
function infoLines(g: Game, ch: number): string[] {
  const o = A.chars + CHARS.size * ch, listed = (table: number, i: number) => dsText(g, g.u16(table + 4 * i));
  const levels = [0, 1, 2].map(i => g.u8(o + 0x24 + i)).filter(Boolean), xp = [0, 1, 2].slice(0, levels.length).map(i => g.u32(o + 0x27 + 4 * i));
  const pct = g.u8(o + 0xf);
  return [dsText(g, 0x5dbd), listed(0x11dd, g.s8(o + 0x20)), listed(0x1240, g.s8(o + 0x21)), listed(0x11ad, g.s8(o + 0x1f)),
    `STR ${g.u8(o + 0xd)}${pct ? `/${pct % 100}` : ''}`, `INT ${g.u8(o + 0x11)}  WIS ${g.u8(o + 0x13)}`, `DEX ${g.u8(o + 0x15)}  CON ${g.u8(o + 0x17)}`, `CHA ${g.u8(o + 0x19)}`,
    `${dsText(g, 0x5dcc)} ${g.s8(o + 0x1d)}`, `${dsText(g, 0x5ddc)} ${levels.join('/')}`, `${dsText(g, 0x5dd8)} ${xp.join('/')}`];
}

/** one command; presses and keys end in the same routines */
function act(st: EotbState, c: EotbCmd, runner: (b: number, f: number) => void): void {
  const g = st.g;
  const member = (ch: number) => !!(g.u8(A.chars + CHARS.size * ch + CHARS.flags) & 1);
  const paged = () => g.u8(items.I.view) === 1;
  if (st.create) { actCreate(st, c); return; }
  if (st.meeting) { actMeeting(st, c); return; }
  if (st.camp) {                                                  // the camp is a window of its own
    const screen = () => st.camp && `${st.camp.at}${st.camp.at === 'memorise' ? st.camp.w.level : ''}`;
    const before = screen();
    actCamp(st, c);
    if (screen() !== before) st.cursor = 0;
    return;
  }
  switch (c.kind) {
    case 'name': {
      if (!member(c.char)) break;
      if (st.swap === null) { st.swap = c.char; break; }
      if (st.swap !== c.char) swapMembers(g, st.swap, c.char);
      st.swap = null;
      st.book = null;
      break;
    }
    case 'info': if (paged()) st.info = !st.info; break;
    case 'camp': if (!st.pick) { openCamp(st); st.cursor = 0; } break;
    case 'press': {
      if (st.pick) {                                        // a character's box is the target; the other button gives up
        const i = c.right ? -1 : targetAt(g, c.x, c.y);
        if (i !== null) act(st, { kind: 'target', char: i }, runner);
        break;
      }
      if (st.book) {
        const at = c.right ? 'close' : bookAt(g, c.x, c.y);
        if (at === 'close') st.book = null;
        else if (at && 'level' in at) st.book.level = at.level;
        else if (at) act(st, { kind: 'cast', level: st.book.level, index: at.line }, runner);
        if (at) break;                                      // the rest of the screen still works
      }
      // the pointer stands while the press is worked: the wall's routines test their picture against it
      st.pointer = { x: c.x, y: c.y };
      try {
        const p = pressAt(g, c.x, c.y, paged(), c.right, wallTakes(g, c.x, c.y, shapeSize(st)), st.info); if (p) act(st, p, runner);
      } finally { st.pointer = null; }
      break;
    }
    case 'book-close': st.book = null; break;
    case 'throw': {
      const item = g.u16(items.I.hand), dir = g.u16(A.dir);
      if (!item) break;
      if (launch(g, g.s8(0xa99a), item, g.u16(A.party), g.s8(0x1a1b + 4 * dir + c.side), dir, items.itemAt(g, item).type)) items.setHand(g, 0);
      redraw(g);
      break;
    }
    case 'cast': {
      if (!st.book || !member(st.book.char)) break;
      const { char, cleric } = st.book;
      st.book = null;
      spells.castMemorised(g, char, cleric, c.level, c.index);
      redraw(g);
      break;
    }
    case 'target': {
      if (!st.pick || (c.char >= 0 && !member(c.char))) break;
      st.pick = false;
      if (c.char < 0) st.events.push({ type: 'message', text: dsText(g, 0x57c8) });
      spells.castOn(g, c.char);
      redraw(g);
      break;
    }
    case 'use': {
      if (!member(c.char)) break;
      const o = A.chars + CHARS.size * c.char, was = g.u8(o + 0x1e);
      const held = g.u16(items.invAddr(c.char, c.hand));
      const use = g.u16(items.I.types + 16 * (held ? items.itemAt(g, held).type : g.u8(items.I.records + 4)) + 0xe) & 0x7f;
      useHand(g, c.char, c.hand);
      // only a blow reports a number; a shot without ammunition says so
      if (((g.u8(o + 0x1e) ^ was) & (1 << c.hand)) && (use === 1 || (use === 3 && g.s8(o + 0xe8 + c.hand) === -4))) {
        const res = g.s8(o + 0xe8 + c.hand), who = memberName(g, c.char);
        // the remake's words: the original draws the number on the hand
        st.events.push({ type: 'message', text: res > 0 ? `${who} hits for ${res}.` : res === -2 ? 'The wall gives way.' : res === -3 ? `${who} cannot reach.` : res === -4 ? `${who} has nothing to shoot.` : `${who} misses.` });
      }
      redraw(g);
      break;
    }
    case 'move': st.events.push({ type: g.move(c.dir, runner) ? 'moved' : 'blocked' }); redraw(g); break;
    case 'turn': g.turn(c.dir); redraw(g); break;
    case 'click': {
      clickWall(g, runner);
      break;
    }
    case 'floor': items.floorClick(g, c.sub, runner); break;
    case 'hand': if (member(c.char)) items.handSlotClick(g, c.char, c.slot); break;
    case 'open': if (member(c.char)) { g.w8(items.I.current, c.char); g.w8(items.I.view, 1); } break;
    case 'slot': if (paged()) items.inventoryClick(g, c.slot); break;
    case 'close': g.w8(items.I.view, 0); st.info = false; break;
    case 'eat': if (paged()) eat(g, g.s8(items.I.current)); break;
    case 'other-char': {
      if (!paged()) break;
      let ch = g.s8(items.I.current);
      for (let n = 0; n < CHARS.count; n++) { ch = (ch + c.delta + CHARS.count) % CHARS.count; if (member(ch)) break; }
      g.w8(items.I.current, ch);
      break;
    }
  }
}

export function makeEotb1Engine(levels: LevelFile[] | null, gfx: Gfx | null = null): Engine<EotbWorld, EotbState, EotbCmd, EotbEvent, EotbView> {
  const eng: Engine<EotbWorld, EotbState, EotbCmd, EotbEvent, EotbView> = {
    id: 'eotb1',
    timing: { tickMs: 55 },   // the BIOS tick: the clock the game's timers count
    detect(files: FileSet) {
      const names = ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'];
      if (!names.every(n => files.has(n))) return null;
      return { engine: 'eotb1', variant: 'dosvga', title: 'Eye of the Beholder', evidence: names.map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('EOB.EXE');
      if (!exe) throw new Error('EOB.EXE is missing');
      if (!levels) throw new Error('EOB1 levels are not extracted: run `npx tsx tools/eotb/remake/extract.ts`');
      return { ds: readDataSegment(exe), start: readStart(exe), levels, gfx, save: (files.has('EOBDATA.SAV') && files.read('EOBDATA.SAV')) || null };
    },
    newGame(world, seed, opts) {
      const st = fresh(world), g = st.g;
      const o = (opts ?? {}) as { level?: number; block?: number; dir?: number; party?: 'create' | 'save' | 'stand-in' };
      const party = o.party ?? 'create';
      g.w32(A.seed, seed >>> 0);
      g.w16(A.party, o.block ?? world.start.block);
      g.w16(A.dir, o.dir ?? world.start.dir);
      setUpParty(st, party);
      enter(st, o.level ?? 1);
      return st;
    },
    step(st, cmds) {
      const g = st.g, runner = (b: number, f: number) => run(g, b, f);
      st.events = [];
      if (st.won || st.lost) return st.events;
      try {
        if (!st.create && !g.u32(0xfc5a)) loopStart(g);      // once, before the loop's first pass
      for (const c of cmds) act(st, c, runner);
        if (st.meeting) { /* the game waits for the meeting */ }
        else if (!st.camp && !st.create) tick(st, runner);  // the game waits while the camp or the creation is open
        else restTick(st);
        // a meeting begins when the script that called for it has run out
        if (st.pending !== null && !st.meeting) { const n = st.pending; st.pending = null; startMeeting(st, n); }
      } catch (e) {
        st.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      for (const e of st.events) if (e.type === 'message') st.log.push(e.text);
      st.log.splice(0, st.log.length - 3);
      return st.events;
    },
    view,
    over: st => st.lost,
    save(st) {
      // only what differs from the user's own data segment: the tables of the executable stay out of the save
      // during a meeting: the segment as it was before it, and the answers given
      const base = st.world.ds, d = st.meeting?.before ?? st.g.d, runs: [number, string][] = [];
      for (let i = 0; i < d.length; i++) {
        if (d[i] === base[i]) continue;
        let j = i + 1;
        while (j < d.length && d[j] !== base[j]) j++;
        runs.push([i, b64(d.subarray(i, j))]);
        i = j;
      }
      return new TextEncoder().encode(JSON.stringify({ v: 8, lost: st.lost, meeting: st.meeting && { n: st.meeting.n, answers: st.meeting.answers, top: st.meeting.top }, camp: st.camp, create: st.create, cursor: st.cursor, swap: st.swap, info: st.info, level: st.g.u16(A.level), runs, stored: st.stored, log: st.log, party: st.party, pick: st.pick, won: st.won }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; runs: [number, string][]; stored: EotbState['stored']; log: string[]; party: EotbState['party']; pick: boolean; camp: CampScreen | null; create: CreateScreen | null; cursor: number;
  /** the creation screens are being worked by the keys, so the remake marks the line the next press would take */
  createKeys: boolean; swap: number | null; info: boolean; meeting: { n: number; answers: number[]; top: number } | null; won?: boolean; lost?: boolean };
      if ((s.v !== 7 && s.v !== 8) || !world.levels[s.level - 1]) throw new Error('unknown EOB1 save');
      const st = fresh(world);
      // the records themselves are in the save; only the names are read again
      if (world.gfx) st.names = loadItems(new Game({ call: () => 0 }, new Uint8Array(0x10000)), world.gfx);
      for (const [o, b] of s.runs) st.g.d.set(unb64(b), o);
      st.stored = s.stored;
      st.log = s.log;
      st.party = s.party;
      st.pick = s.pick;
      st.won = !!s.won;
      st.lost = !!s.lost;
      st.rest = null;
      st.camp = s.camp && (s.camp.at === 'rest' || s.camp.at === 'ask') ? { at: 'menu' } : s.camp;
      st.create = s.create && s.v === 7 ? { at: 'pick' } : s.create;   // v7 kept a party half made another way
      st.cursor = s.cursor;
      st.swap = s.swap;
      st.info = s.info;
      st.g.script = world.levels[s.level - 1]!.inf;
      prepare(st, s.level);
      if (s.meeting) { resumeMeeting(st, s.meeting.n, s.meeting.answers, s.meeting.top); st.cursor = s.cursor; }
      return st;
    },
    coverage: () => [
      { area: 'random numbers, dice', grade: 'harness' },
      { area: 'step, strafe, turn, blocked', grade: 'harness' },
      { area: 'level scripts (26 opcodes, conditions)', grade: 'harness', note: 'calls into unported code are events' },
      { area: 'doors, wall switches', grade: 'harness' },
      { area: 'decorations, door leaves, floor items in the view', grade: 'harness', note: 'draw calls; which picture a number is cut from is read off the loaders' },
      { area: 'timer scheduler and its clock', grade: 'harness', note: 'the 18.2 Hz rate is read off the interrupt handler; the unported timers (food, regeneration, effects) do not run' },
      { area: 'monsters: noticing, moving, turning, melee on the party, damage and death routines', grade: 'harness', note: 'their spell attacks fly as spell missiles' },
      { area: 'level entry, first visit', grade: 'harness' },
      { area: 'return to a visited level', grade: 'code' },
      { area: 'items, niches, floor places, hands, inventory', grade: 'harness', note: 'using an item (weapons, food, potions) is open' },
      { area: 'play screen and buttons', grade: 'code', note: 'rectangles from the executable; panels and texts are the remake\'s own layout' },
      { area: 'party creation: rolls, starting gear, mages\' spells', grade: 'harness', note: 'class and alignment limits are read from the code; the menu screens are the remake\'s; abilities cannot be edited by hand' },
      { area: 'camp: who may study, memorising, praying, scribing, resting', grade: 'harness', note: 'a rest runs at once; a key cannot interrupt it' },
      { area: 'party melee (to hit, damage, the hand\'s delay)', grade: 'harness', note: 'the hand is freed by the character timer' },
      { area: 'character timers, food, experience and level gain', grade: 'harness', note: 'no camp or rest; poison and paralysis wear off by their timer' },
      { area: 'thrown weapons, bows, flying items, potions, food, saving throws', grade: 'harness', note: 'items and missiles in flight are drawn (draw calls harnessed)' },
      { area: 'spells: book, scroll, wand, spell missiles, their ends, armour class', grade: 'harness', note: 'no memorising until there is a camp; the messages are the remake\'s words; flashes and the cone are not drawn' },
    ],
  };
  return eng;
}
