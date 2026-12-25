/**
 * Eye of the Beholder (DOS) remake engine: walking, doors, wall switches, level scripts and items of the user's own
 * game. Rules are `../rules.ts` / `../script.ts` / `../items.ts` (harnessed against EOB.EXE); this file is the glue:
 * commands, level changes, the calls the rules make into unported code (turned into events), save and view.
 * Monsters move and strike (`../monsters.ts`), the party strikes back (`../combat.ts`); no spells or character creation yet (docs/eotb/remake-plan.md).
 */
import type { Engine, FileSet } from '../../remake/engine';
import { A, Game, clickWall } from '../rules.ts';
import { run } from '../script.ts';
import * as items from '../items.ts';
import { drawObjects, setupView, type DrawOp } from '../scene.ts';
import { bookAt, buttonRect, targetAt, CHARS, installShapes, shrunk, loadItems, partyFromSave, pressAt, standInParty, type Press, type Shape } from './play.ts';
import type { Gfx } from './levels.ts';
import { loadLevel, restoreLevel, storeLevel } from '../level.ts';
import { flyingStep, flyingUpdate, launch } from '../missiles.ts';
import * as spells from '../spells.ts';
import { eat, heal, status } from '../use.ts';
import { damageChar } from '../monsters.ts';
import { handFree, useHand } from '../combat.ts';
import { charFire, charTimer, hunger, partyExperience, ring, shuffle } from '../chars.ts';
import { monsterTurn, noticeAll, runTimers, scriptTimer, TIMER_FN } from '../monsters.ts';
import { readDataSegment, readStart } from './exe.ts';

export interface LevelFile { maze: Uint8Array; inf: Uint8Array }
export interface EotbWorld { ds: Uint8Array; start: { block: number; dir: number }; levels: LevelFile[]; gfx: Gfx | null; save: Uint8Array | null }
export type EotbCmd = Press
  /** a press on the 320 x 200 screen, resolved against the game's button records */
  | { kind: 'press'; x: number; y: number; right?: boolean }
  /** one line of the open spell book, its closing, and the member a spell goes to (-1 gives up) */
  | { kind: 'cast'; level: number; index: number } | { kind: 'book-close' } | { kind: 'target'; char: number };
export type EotbEvent =
  | { type: 'moved' } | { type: 'blocked' }
  | { type: 'message'; text: string }
  | { type: 'sound'; id: number }
  | { type: 'level'; level: number }
  | { type: 'unported'; what: string }
  | { type: 'error'; text: string };
export interface EotbState {
  g: Game; events: EotbEvent[]; stored: Record<number, { walls: string; monsters: string }>; world: EotbWorld;
  /** item names, the current level's shapes, the last messages and where the party came from */
  names: string[]; shapes: Map<number, Shape>; log: string[]; party: 'save' | 'stand-in' | 'none';
  /** what only the picture shows for a few ticks: a monster's attack pose, or its flash when hit; not saved */
  anim: { monster: number; pose: number; from: number; until: number }[];
  /** the open spell book, and whether a spell waits for its target */
  book: { char: number; cleric: boolean; level: number } | null; pick: boolean;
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
  held: number | null;
  /** the words a hand shows for a blow that did nothing, -1 to -4, one or two lines each; read from the executable */
  markWords: string[][];
  book: { char: number; cleric: boolean; level: number; spells: { level: number; index: number; spell: number; name: string }[] } | null;
  pick: boolean;
  log: string[];
  party: 'save' | 'stand-in' | 'none';
  /** the game's button rectangles by record number, for the screen layout */
  buttons: { x: number; y: number; w: number; h: number }[];
  /** the three parts of the compass for the way the party faces (679a:1ede) */
  compass: EotbPiece[];
}

/** calls that only draw, or feed code the engine does not have: silently ignored */
const SILENT = new Set(['text.open', 'text.close', 'print.color', 'objects.update', 'char.page', 'char.unhide', 'food.redraw', 'wall.hit', 'char.flash', 'timer.drop', 'spell.flash', 'spell.cone', 'spell.impact', 'party.check', 'text.build', 'text.show', '2414:0d63', '2aad:0480', 'screen.closeA', 'screen.closeB', 'screen.fade', 'screen.draw', 'level.leave']);

const SPELL_WORDS: Record<string, string> = {
  'msg.cannotReach': '% cannot reach.', 'msg.spellMiss': '% misses.', 'msg.noEffect': 'The spell has no effect.',
  'msg.already': 'The spell is already at work.', 'msg.notPoisoned': '% is not poisoned.', 'msg.dispel': 'Magic is dispelled.',
  'msg.spellEnds': 'A spell wears off.', 'msg.casts': '% casts a spell.', 'msg.handsFull': '% needs a free hand.',
  'msg.wandEmpty': 'The wand is spent.', 'msg.wandFails': 'The wand does nothing.', 'msg.slain': '% is slain.', 'msg.cloud': '% chokes in the cloud.',
};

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
      if (name === 'monster.throw' || name === 'object.throw') return launch(g, args[0]! << 16 >> 16, args[1]!, args[2]!, args[3]! & 0xff, args[4]! & 0xff, args[5]! & 0xff);
      if (name === 'objects.update') { flyingUpdate(g); return 0; }
      // spells
      if (name === 'monster.spell') { spells.launch(g, args[0]!, args[1]!, args[2]!, args[3]!, args[4]!); return 0; }
      if (name === 'attack.absorbed') return spells.absorb(g, args[0]!) ? 1 : 0;
      if (name === 'spell.expire') { spells.expire(g, args[0]!, args[1]!); return 0; }
      if (name === 'spell.end') { spells.endArmor(g, args[0]!); return 0; }
      if (name === 'spell.ask') { s.pick = true; ev.push({ type: 'message', text: 'On whom?' }); return 0; }
      if (name === 'spell.book') { s.book = { char: args[0]!, cleric: !!args[2], level: 0 }; return 0; }
      // the game's own words are not read yet: these are the remake's
      if (name in SPELL_WORDS) {
        const who = args.length ? memberName(g, args[0]!) : '';
        ev.push({ type: 'message', text: SPELL_WORDS[name]!.replace('%', who) });
        return 0;
      }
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
      if (name === 'monster.flash') { const i = Math.round((args[0]! - A.monsters) / 0x1c); s.anim.push({ monster: i, pose: 0, from: g.u32(A.clock), until: g.u32(A.clock) + 4 }); return 0; }
      if (name === 'char.status') { status(g, args[0]!, args[1]!, args[2]!, args[4]!, args[5]!, args[6]!, args[7]!); return 0; }
      if (name === 'status.shown') { ev.push({ type: 'message', text: `${memberName(g, args[0]!)} is ${args[1] === 2 ? 'poisoned' : 'paralysed'}.` }); return 0; }
      if (name === 'potion.text') { ev.push({ type: 'message', text: `${memberName(g, args[0]!)} drinks a potion.` }); return 0; }
      if (name === 'msg.notFood') { ev.push({ type: 'message', text: 'That is not food.' }); return 0; }
      if (name === 'msg.cannotEat') { ev.push({ type: 'message', text: `${memberName(g, args[0]!)} cannot eat now.` }); return 0; }
      if (name === 'damage.a') { heal(g, args[0]!, args[1]! << 16 >> 16); return 0; }
      if (name === 'damage.b') { damageChar(g, args[0]!, args[1]!); return 0; }
      if (name === 'party.experience') { partyExperience(g, args[0]!); return 0; }
      if (name === 'print') {
        if (args[1] === g.scriptSeg) {
          let text = '';
          for (let i = args[0]!; i < g.script.length && g.script[i]; i++) text += String.fromCharCode(g.script[i]!);
          ev.push({ type: 'message', text });
        }
        return 0;
      }
      if (name === 'sound' || name === 'sound.door') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'sound.monster') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'monsters.update') { noticeAll(g); return 0; }
      if (name === 'char.timer') { charTimer(g, args[0]! & 0xff, (args[1]! | args[2]! << 16) >>> 0, args[3]! & 0xff, args[4]! & 0xff); return 0; }
      if (name === 'party.xp') { partyExperience(g, args[0]!); return 0; }
      if (name === 'char.level') { ev.push({ type: 'message', text: `${memberName(g, args[0]!)} gains a level.` }); return 0; }
      // the original's texts for what wears off are not used: these three are the remake's words
      if (name === 'text.build' && args[2]! < 10) {
        const who = memberName(g, Math.round((args[3]! - 0xf582) / CHARS.size));
        ev.push({ type: 'message', text: args[2] === 7 ? `${who}'s strength is as before.` : args[2] === 8 ? `${who} suffers from poison.` : `${who} can move again.` });
        return 0;
      }
      if (name === 'item.other') { ev.push({ type: 'unported', what: 'using that item' }); return 0; }
      if (name === 'sound.at') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'level.store') { store(s); return 0; }
      if (name === 'level.load') { const level = args[0]!; enter(s, level); ev.push({ type: 'level', level }); return 0; }
      if (name === 'hit' || name === 'hit.door') return 1;   // the press has already been matched to the thing ahead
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
      if (name === 'item.picked') { if (args[0]) ev.push({ type: 'message', text: `In hand: ${itemName(s, args[0])}` }); return 0; }
      // the game's own message texts are not used here: these four are the remake's words
      if (name === 'msg.classCannot') { ev.push({ type: 'message', text: 'That class cannot use it.' }); return 0; }
      if (name === 'msg.cannotPlace' || name === 'msg.doesNotFit') { ev.push({ type: 'message', text: 'It does not fit there.' }); return 0; }
      if (name === 'msg.notArrow') { ev.push({ type: 'message', text: 'There is no arrow there.' }); return 0; }
      if (name === 'char.recalc') { spells.armorClass(g, args[0]!, handFree); return 0; }
      if (name === 'char.redraw' || name === 'slot.redraw') return 0;
      if (!SILENT.has(name)) ev.push({ type: 'unported', what: name });
      return 0;
    },
  };
}

function fresh(world: EotbWorld): EotbState {
  const g: Game = new Game(host(() => st), world.ds.slice());   // the host reads `st` only when a rule calls out
  const st: EotbState = { g, events: [], stored: {}, world, names: [], shapes: new Map(), log: [], party: 'none', anim: [], book: null, pick: false };
  return st;
}

function itemName(st: EotbState, id: number): string {
  const r = items.itemAt(st.g, id);
  return st.names[r.flags & 0x40 ? r.name : r.nameUnid] ?? `item ${id}`;
}

/** items from `ITEM.DAT`, or the saved game's party and items */
function setUpParty(st: EotbState, standIn: boolean) {
  const g = st.g, gfx = st.world.gfx;
  if (!gfx) return;
  st.names = loadItems(g, gfx);
  if (!standIn && st.world.save && partyFromSave(g, st.world.save)) { clearClocks(g); st.party = 'save'; return; }
  standInParty(g);
  st.party = 'stand-in';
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

function memberName(g: Game, c: number): string {
  let name = '';
  for (let i = 0; i < 11 && g.u8(A.chars + CHARS.size * c + CHARS.name + i); i++) name += String.fromCharCode(g.u8(A.chars + CHARS.size * c + CHARS.name + i));
  return name;
}

function members(g: Game): (EotbMember | null)[] {
  return Array.from({ length: CHARS.count }, (_, c) => {
    const o = A.chars + CHARS.size * c;
    if (!(g.u8(o + CHARS.flags) & 1)) return null;
    return { name: memberName(g, c), food: g.u8(o + 0x23), hurt: g.u8(o + 0xe7), marks: [g.s8(o + 0xe8), g.s8(o + 0xe9)], hp: g.s8(o + CHARS.hp), max: g.u8(o + CHARS.max), portrait: g.u8(o + CHARS.portrait), hands: [0, 1].map(k => icon(g, g.u16(items.invAddr(c, k)))) };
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
    compass,
    level, wallSet: headerName(st.world.levels[level - 1]!.inf, 14), x: block & 31, y: block >> 5, facing, walls: storeLevel(g).walls, vmp, doorAhead,
    ops, shapes: st.shapes,
    members: members(g), page, pick: st.pick,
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
  hp().forEach((v, c) => {
    if (v < before[c]!) st.events.push({ type: 'message', text: `${memberName(g, c)} takes ${before[c]! - v} damage.` });
  });
}

/** one command; presses and keys end in the same routines */
function act(st: EotbState, c: EotbCmd, runner: (b: number, f: number) => void): void {
  const g = st.g;
  const member = (ch: number) => !!(g.u8(A.chars + CHARS.size * ch + CHARS.flags) & 1);
  const paged = () => g.u8(items.I.view) === 1;
  switch (c.kind) {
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
      const p = pressAt(g, c.x, c.y, paged(), c.right); if (p) act(st, p, runner); break;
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
      const block = g.step(g.u16(A.party), g.u16(A.dir)), side = g.s8(items.I.clickSide);
      if (g.u8(A.wallSpecial + g.wall(block, side)) === 10) items.nicheClick(g, block, side, runner);
      else clickWall(g, runner);
      break;
    }
    case 'floor': items.floorClick(g, c.sub, runner); break;
    case 'hand': if (member(c.char)) items.handSlotClick(g, c.char, c.slot); break;
    case 'open': if (member(c.char)) { g.w8(items.I.current, c.char); g.w8(items.I.view, 1); } break;
    case 'slot': if (paged()) items.inventoryClick(g, c.slot); break;
    case 'close': g.w8(items.I.view, 0); break;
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
      const o = (opts ?? {}) as { level?: number; block?: number; dir?: number; party?: 'stand-in' };
      setUpParty(st, o.party === 'stand-in');
      g.w32(A.seed, seed >>> 0);
      g.w16(A.party, o.block ?? world.start.block);
      g.w16(A.dir, o.dir ?? world.start.dir);
      enter(st, o.level ?? 1);
      return st;
    },
    step(st, cmds) {
      const g = st.g, runner = (b: number, f: number) => run(g, b, f);
      st.events = [];
      try {
        for (const c of cmds) act(st, c, runner);
        tick(st, runner);
      } catch (e) {
        st.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      for (const e of st.events) if (e.type === 'message') st.log.push(e.text);
      st.log.splice(0, st.log.length - 3);
      return st.events;
    },
    view,
    save(st) {
      // only what differs from the user's own data segment: the tables of the executable stay out of the save
      const base = st.world.ds, d = st.g.d, runs: [number, string][] = [];
      for (let i = 0; i < d.length; i++) {
        if (d[i] === base[i]) continue;
        let j = i + 1;
        while (j < d.length && d[j] !== base[j]) j++;
        runs.push([i, b64(d.subarray(i, j))]);
        i = j;
      }
      return new TextEncoder().encode(JSON.stringify({ v: 5, level: st.g.u16(A.level), runs, stored: st.stored, log: st.log, party: st.party, pick: st.pick }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; runs: [number, string][]; stored: EotbState['stored']; log: string[]; party: EotbState['party']; pick: boolean };
      if (s.v !== 5 || !world.levels[s.level - 1]) throw new Error('unknown EOB1 save');
      const st = fresh(world);
      // the records themselves are in the save; only the names are read again
      if (world.gfx) st.names = loadItems(new Game({ call: () => 0 }, new Uint8Array(0x10000)), world.gfx);
      for (const [o, b] of s.runs) st.g.d.set(unb64(b), o);
      st.stored = s.stored;
      st.log = s.log;
      st.party = s.party;
      st.pick = s.pick;
      st.g.script = world.levels[s.level - 1]!.inf;
      prepare(st, s.level);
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
      { area: 'party', grade: 'code', note: 'taken from the saved game in the data directory; creation is open' },
      { area: 'party melee (to hit, damage, the hand\'s delay)', grade: 'harness', note: 'the hand is freed by the character timer' },
      { area: 'character timers, food, experience and level gain', grade: 'harness', note: 'no camp or rest; poison and paralysis wear off by their timer' },
      { area: 'thrown weapons, bows, flying items, potions, food, saving throws', grade: 'harness', note: 'items and missiles in flight are drawn (draw calls harnessed)' },
      { area: 'spells: book, scroll, wand, spell missiles, their ends, armour class', grade: 'harness', note: 'no memorising until there is a camp; the messages are the remake\'s words; flashes and the cone are not drawn' },
    ],
  };
  return eng;
}
