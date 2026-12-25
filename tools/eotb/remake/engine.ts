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
import { buttonRect, CHARS, installShapes, shrunk, loadItems, partyFromSave, pressAt, standInParty, type Press, type Shape } from './play.ts';
import type { Gfx } from './levels.ts';
import { loadLevel } from '../level.ts';
import { useHand } from '../combat.ts';
import { monsterTurn, noticeAll, runTimers, scriptTimer, TIMER_FN } from '../monsters.ts';
import { readDataSegment, readStart } from './exe.ts';

export interface LevelFile { maze: Uint8Array; inf: Uint8Array }
export interface EotbWorld { ds: Uint8Array; start: { block: number; dir: number }; levels: LevelFile[]; gfx: Gfx | null; save: Uint8Array | null }
export type EotbCmd = Press
  /** a press on the 320 x 200 screen, resolved against the game's button records */
  | { kind: 'press'; x: number; y: number; right?: boolean };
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
  /** hands still busy after a blow: the clock they are free again at */
  busy: { until: number; char: number; hand: number }[];
}
export interface EotbMember { name: string; hp: number; max: number; portrait: number; hands: (number | null)[] }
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
  log: string[];
  party: 'save' | 'stand-in' | 'none';
  /** the game's button rectangles by record number, for the screen layout */
  buttons: { x: number; y: number; w: number; h: number }[];
}

/** calls that only draw, or feed code the engine does not have: silently ignored */
const SILENT = new Set(['text.open', 'text.close', 'print.color', 'objects.update', 'view.draw', 'monster.flash', 'attack.absorbed', 'char.page', 'char.unhide', 'spell.end', 'party.check', 'text.build', 'text.show', '2414:0d63', '2aad:0480', 'screen.closeA', 'screen.closeB', 'screen.fade', 'screen.draw', 'level.leave']);

const b64 = (a: Uint8Array) => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]!); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const wallBytes = (g: Game) => Uint8Array.from({ length: 4096 }, (_, i) => g.u8(A.blocks + 9 * (i >> 2) + (i & 3)));

/** 1-based level number -> the header of its script */
function headerName(inf: Uint8Array, o: number) { let s = ''; for (let i = o; i < o + 12 && inf[i]; i++) s += String.fromCharCode(inf[i]!); return s; }

function store(st: EotbState) {
  const g = st.g, level = g.u16(A.level);
  st.stored[level] = { walls: b64(wallBytes(g)), monsters: b64(g.d.slice(A.monsters, A.monsters + 0x348)) };
  g.w16(A.visited, g.u16(A.visited) | (1 << (level - 1)));
}

/** enter a level: the fresh load, then (for a level seen before) its stored walls and monsters */
function enter(st: EotbState, level: number) {
  const g = st.g, file = st.world.levels[level - 1];
  if (!file) throw new Error(`no level ${level}`);
  loadLevel(g, level, file.inf, file.maze);
  const old = st.stored[level];
  if (old) {
    const walls = unb64(old.walls);
    for (let i = 0; i < 4096; i++) g.w8(A.blocks + 9 * (i >> 2) + (i & 3), walls[i]!);
    g.d.set(unb64(old.monsters), A.monsters);
    for (let i = 0; i < 30; i++) { const p = g.block(g.u16(A.monsters + 0x1c * i + 2)) + 4; g.w8(p, g.u8(p) + 1); }   // 65e5:109d
  }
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
      // the original frees the hand by a character timer (2414:05ed, not ported): the same delay, kept here
      if (name === 'char.timer') { if (args[3]! < 4) s.busy.push({ until: g.u32(A.clock) + args[1]!, char: args[0]! & 0xff, hand: args[3]! & 1 }); return 0; }
      if (name === 'item.ranged') { ev.push({ type: 'unported', what: 'launchers and thrown weapons' }); return 0; }
      if (name === 'item.other') { ev.push({ type: 'unported', what: 'using that item' }); return 0; }
      if (name === 'sound.at') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'level.store') { store(s); return 0; }
      if (name === 'level.load') { const level = args[0]!; enter(s, level); ev.push({ type: 'level', level }); return 0; }
      if (name === 'hit' || name === 'hit.door') return 1;   // the press has already been matched to the thing ahead
      if (name === 'char.test') return 1;                    // damage to characters is not ported, so nothing is hurt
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
      if (name === 'char.redraw' || name === 'slot.redraw' || name === 'char.recalc') return 0;
      if (!SILENT.has(name)) ev.push({ type: 'unported', what: name });
      return 0;
    },
  };
}

function fresh(world: EotbWorld): EotbState {
  const g: Game = new Game(host(() => st), world.ds.slice());   // the host reads `st` only when a rule calls out
  const st: EotbState = { g, events: [], stored: {}, world, names: [], shapes: new Map(), log: [], party: 'none', busy: [] };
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
  if (!standIn && st.world.save && partyFromSave(g, st.world.save)) { st.party = 'save'; return; }
  standInParty(g);
  st.party = 'stand-in';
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
    return { name: memberName(g, c), hp: g.s8(o + CHARS.hp), max: g.u8(o + CHARS.max), portrait: g.u8(o + CHARS.portrait), hands: [0, 1].map(k => icon(g, g.u16(items.invAddr(c, k)))) };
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
  return {
    level, wallSet: headerName(st.world.levels[level - 1]!.inf, 14), x: block & 31, y: block >> 5, facing, walls: wallBytes(g), vmp, doorAhead,
    ops: st.shapes.size ? drawObjects(g, header) : [], shapes: st.shapes,
    members: members(g), page, held: icon(g, g.u16(items.I.hand)), log: st.log.slice(), party: st.party,
    buttons: Array.from({ length: 87 }, (_, i) => buttonRect(g, i)),
  };
}

/** one tick of the game's clock (the BIOS timer, 18.2 a second) and the timers that are due (2414:04e7) */
function tick(st: EotbState, runner: (b: number, f: number) => void): void {
  const g = st.g, hp = () => Array.from({ length: CHARS.count }, (_, c) => g.s8(A.chars + CHARS.size * c + CHARS.hp));
  const before = hp();
  g.w32(A.clock, (g.u32(A.clock) + 1) >>> 0);
  st.busy = st.busy.filter(b => {
    if (b.until >= g.u32(A.clock)) return true;
    const o = A.chars + CHARS.size * b.char;
    g.w8(o + 0x1e, g.u8(o + 0x1e) & ~(1 << b.hand));
    g.w8(o + 0xe8 + b.hand, 0);
    return false;
  });
  runTimers(g, (fn, arg) => {
    if (fn === TIMER_FN.door) g.doorStep(arg);
    else if (fn === TIMER_FN.monsters) monsterTurn(g, arg);
    // the other timers (regeneration, spell effects, food) are not ported: their routines do not run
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
    case 'press': { const p = pressAt(g, c.x, c.y, paged(), c.right); if (p) act(st, p, runner); break; }
    case 'use': {
      if (!member(c.char)) break;
      const o = A.chars + CHARS.size * c.char, was = g.u8(o + 0x1e);
      useHand(g, c.char, c.hand);
      if ((g.u8(o + 0x1e) ^ was) & (1 << c.hand)) {
        const res = g.s8(o + 0xe8 + c.hand), who = memberName(g, c.char);
        // the remake's words: the original draws the number on the hand
        st.events.push({ type: 'message', text: res > 0 ? `${who} hits for ${res}.` : res === -2 ? 'The wall gives way.' : res === -3 ? `${who} cannot reach.` : `${who} misses.` });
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
      return new TextEncoder().encode(JSON.stringify({ v: 3, level: st.g.u16(A.level), runs, stored: st.stored, log: st.log, party: st.party, busy: st.busy }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; runs: [number, string][]; stored: EotbState['stored']; log: string[]; party: EotbState['party']; busy?: EotbState['busy'] };
      if ((s.v !== 2 && s.v !== 3) || !world.levels[s.level - 1]) throw new Error('unknown EOB1 save');
      const st = fresh(world);
      // the records themselves are in the save; only the names are read again
      if (world.gfx) st.names = loadItems(new Game({ call: () => 0 }, new Uint8Array(0x10000)), world.gfx);
      for (const [o, b] of s.runs) st.g.d.set(unb64(b), o);
      st.stored = s.stored;
      st.log = s.log;
      st.party = s.party;
      st.busy = s.busy ?? [];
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
      { area: 'monsters: noticing, moving, turning, melee on the party, damage and death routines', grade: 'harness', note: 'ranged and spell attacks are named events only' },
      { area: 'level entry, first visit', grade: 'harness' },
      { area: 'return to a visited level', grade: 'code' },
      { area: 'items, niches, floor places, hands, inventory', grade: 'harness', note: 'using an item (weapons, food, potions) is open' },
      { area: 'play screen and buttons', grade: 'code', note: 'rectangles from the executable; panels and texts are the remake\'s own layout' },
      { area: 'party', grade: 'code', note: 'taken from the saved game in the data directory; creation is open' },
      { area: 'party melee (to hit, damage, the hand\'s delay)', grade: 'harness', note: 'the delay after a blow is kept by the engine, not by the original\'s character timer; no experience is given' },
      { area: 'launchers, thrown weapons, potions, food, scrolls, spells', grade: 'open' },
    ],
  };
  return eng;
}
