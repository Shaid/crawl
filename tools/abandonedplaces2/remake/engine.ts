/**
 * Abandoned Places 2 (Amiga) remake engine, first round: the game's own new-game start, walking, pits,
 * stairs, push squares, gates, wall mechanisms and their programs on all 28 dungeon levels, things on the
 * floor, chests and the characters' item places, the party generator (`chargen.ts`), with the game's own messages. Rules are `../amiga/world.ts`,
 * `items.ts` and `records.ts`, checked against `main`. This file is the glue: commands, level changes,
 * sheets, save and view.
 *
 * Monsters move, watch and attack (`monsters.ts`, every second frame); the party strikes with close weapons
 * and bare hands (`combat.ts`). Both are checked against `main`.
 *
 * Not in yet: thrown and shot weapons, spells, using or eating things, what the game does when all are dead. What the game does to the
 * generator's characters before the first step is taken from its recompute chain (code, not traced whole). Places the game shows as pictures (levels 28 and up) are not run.
 */
import type { Engine, FileSet } from '../../remake/engine';
import { Ap2World, type Party } from '../amiga/world.ts';
import { advance, derive, DESC_BYTES, FIELD, SAVE_BLOCK, THING_BYTES } from '../amiga/records.ts';
import { CHARACTER_HP, monsterFrame } from '../amiga/monsters.ts';
import { HANDS, COOLDOWN, recover, strike } from '../amiga/combat.ts';
import { chestAhead, chestClose, chestOpen, chestSwap, floorClick, gearPlace, gearSwap, GEAR_PLACES, CHEST_SLOTS, packOffset, PACK_PLACES, packSwap, SAY_THING } from '../amiga/items.ts';
import { adjust, cycle, generator, nameOf, ready, remaining, setName, startingParty, type Generator } from '../amiga/chargen.ts';
import { decodeLevel, itemChain, type ApLevel } from '../amiga/view-model.ts';
import { handIcon, type PackedArt, type ScreenMember } from '../amiga/screen.ts';
import { references, WORN } from '../amiga/sheet-screen.ts';
import { plainText, type Messages } from '../amiga/messages.ts';

/** `walker/levels.json` (export-walker.ts) */
export type Ap2LevelJson = Parameters<typeof decodeLevel>[0] & { id: number; raw: string; set: number; theme: number };
export interface Ap2WorldJson { programs: string; items: string; itemDesc: string; random: string; main: { at: number; b64: string }[] }
export interface Ap2EngineJson {
  art: PackedArt; messages: Messages[]; newGame: string; main: { at: number; b64: string }[];
  chargen: { tables: { at: number; b64: string }[]; names: string; abilities: string[] };
}
export interface Ap2Data { levels: Ap2LevelJson[]; world: Ap2WorldJson; engine: Ap2EngineJson }

export interface Ap2Game {
  data: Ap2Data; main: Uint8Array; programs: Uint8Array; itemDesc: Uint8Array; random: Uint8Array;
  messages: Messages; generator: Generator;
}
export interface Ap2State {
  game: Ap2Game; party: Party; level: number; items: Uint8Array;
  /** still in the party generator */
  create: boolean;
  /** the levels entered so far: the game writes a level back when it leaves it */
  worlds: Map<number, Ap2World>;
  log: string[]; sheet: number | null; frame: number;
  /** the six slots of the open chest (words, as the game keeps them), or null */
  chest: Uint8Array | null;
}
export type Ap2Cmd =
  | { kind: 'move'; rel: 0 | 1 | 2 | 3 } | { kind: 'turn'; by: 1 | -1 }
  /** what is faced: a wall switch, a keyhole, a gate lever, a chest */
  | { kind: 'click' }
  /** the floor: 0, 1 the party's square (left, right), 2, 3 the square in front */
  | { kind: 'floor'; k: 0 | 1 | 2 | 3 }
  /** a click on the 192 x 135 picture */
  | { kind: 'viewClick'; x: number; y: number }
  | { kind: 'chestSlot'; i: number } | { kind: 'chestClose' }
  /** a carried or worn place of the character whose sheet is open */
  | { kind: 'pack'; i: number } | { kind: 'gear'; i: number }
  /** the party generator */
  | { kind: 'cgCycle'; who: number; by: 1 | -1 } | { kind: 'cgAdjust'; who: number; ability: number; by: 1 | -1 }
  | { kind: 'cgName'; who: number; name: string } | { kind: 'cgStart' }
  | { kind: 'sheet'; char: number | null }
  /** the character at marching position 0..3 strikes with a hand */
  | { kind: 'strike'; position: 0 | 1 | 2 | 3; hand: 0 | 1 };
export type Ap2Event =
  | { type: 'moved' } | { type: 'message'; text: string } | { type: 'level'; level: number } | { type: 'unported'; what: string };

export interface Ap2Member { name: string; klass: number; level: number; abilities: number[]; hitPoints: number; maxHitPoints: number; hands: [string, string]; ready: [boolean, boolean]; carried: number; carryLimit: number }
export interface Ap2View {
  /** the level as `view-model.ts` draws it, with the live cells, gates, mechanisms and piles */
  map: ApLevel; level: number; x: number; y: number; facing: 0 | 1 | 2 | 3;
  party: Ap2Member[]; sheet: number | null; log: string[]; frame: number;
  /** names of the thing on the pointer, of the open chest's slots and of the open sheet's places */
  /** the generator's screen, while the party is being made */
  create: { name: string; abilities: number[]; left: number }[] | null; abilityNames: string[];
  /** marching order: the party index at each position */
  order: number[]; dead: boolean;
  held: string; heldIcon: number | null;
  /** for the game's own screen (`screen.ts`, `sheet-screen.ts`): the party by marching position, and of the open sheet */
  members: ScreenMember[]; record: Uint8Array | null;
  /** by `gear` index: the icon worn there and which of the sheet's eight places shows it */
  wornIcons: (number | null)[]; wornAt: number[]; packIcons: (number | null)[];
  chest: string[] | null; gear: { types: string; name: string }[]; pack: string[];
}

/** The game's floor click rectangles (of its view region table at 0x14BF8, entries 4..7). */
export function floorRects(game: Ap2Game): { x: number; y: number; w: number; h: number }[] {
  return [4, 5, 6, 7].map((i) => { const at = HUNK + 0x14bf8 + 8 * i; return { x: rd(game.main, at), y: rd(game.main, at + 2), w: rd(game.main, at + 4), h: rd(game.main, at + 6) }; });
}

/** A thing's name: the game's message of its description, after the eighth section. */
export function itemName(st: Ap2State, thing: number): string {
  if (!thing) return '';
  const d = rd(st.items, THING_BYTES * thing);
  return plainText(st.game.messages.list[st.game.messages.bounds[6]! + d - 1] ?? '') || `thing ${d}`;
}

/** dungeon files; higher level numbers are places the game handles apart */
export const LEVELS = 28;
/**
 * One pass of the game's main loop. A pass that draws the view waits until 6 interrupt ticks have gone by
 * since the last (main 0x67C2; the tick is taken to be the PAL vertical blank), so 120 ms is the shortest
 * the loop runs; a slow machine may take longer, and with a sheet open the game does not wait.
 */
export const FRAME_MS = 120;
/** every so many passes each character's level and hit points are worked out again (scheduler entry 0xB486) */
const RECOMPUTE_EVERY = 5;
const HUNK = 0x20;
const b64 = (a: Uint8Array): string => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]!); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = v >> 8; b[o + 1] = v & 0xff; };
/** frames between two monster frames (the game's scheduler table 0xB3AA) */
const MONSTER_EVERY = 2;
export const partyDead = (p: Party): boolean => p.characters.every((c) => !rd(c, CHARACTER_HP));
export const DEAD_MESSAGE = 'The party is dead. (The game\'s own ending is not in the remake; load a save.)';

export function buildGame(data: Ap2Data): Ap2Game {
  // a hunk image holding only the ranges of `main` the rules read
  const main = new Uint8Array(HUNK + 0x15000);
  for (const r of [...data.engine.main, ...data.world.main]) main.set(unb64(r.b64), HUNK + r.at);
  const tables = new Uint8Array(HUNK + 0x2800);
  for (const r of data.engine.chargen.tables) tables.set(unb64(r.b64), HUNK + r.at);
  return {
    generator: generator(tables, unb64(data.engine.chargen.names)),
    data, main, programs: unb64(data.world.programs), itemDesc: unb64(data.world.itemDesc), random: unb64(data.world.random),
    messages: data.engine.messages[0]!,
  };
}

/** Message `id` of the game's table; `refused` ids count from the end of its second section (0x15B2). */
export const messageText = (m: Messages, id: number, refused = false, name = ''): string => plainText(m.list[(refused ? m.bounds[1]! : 0) + id] ?? '', name);

/** The level's world, read on the first entry; every entry resets what the game's level reader resets. */
export function worldFor(st: Ap2State, level: number): Ap2World {
  let w = st.worlds.get(level);
  if (w) { w.enter(); return w; }
  const json = st.game.data.levels[level];
  if (!json) throw new Error(`no level ${level}`);
  w = new Ap2World({ level: unb64(json.raw), programs: st.game.programs, items: st.items, itemDesc: st.game.itemDesc, random: st.game.random, main: st.game.main }, st.party);
  st.worlds.set(level, w);
  return w;
}
export const currentWorld = (st: Ap2State): Ap2World => st.worlds.get(st.level)!;

/** The generator's characters as the game starts with them: derived values, level and hit points. */
function setOut(st: Ap2State): void {
  const files = { main: st.game.main, items: st.items, itemDesc: st.game.itemDesc };
  for (const c of st.party.characters) {
    derive(files, c);
    st.party.rnd = advance(files, c, st.game.random, st.party.rnd);
    derive(files, c);
    wr(c, CHARACTER_HP, rd(c, FIELD.maxHitPoints));
  }
  st.create = false;
}

/** `start: 'game'` skips the generator and sets out with its starting party. */
export function newGame(game: Ap2Game, seed: number, opts: { start?: 'create' | 'game' } = {}): Ap2State {
  const block = unb64(game.data.engine.newGame);
  const at = (a: number): number => rd(block, a - SAVE_BLOCK.address);
  const items = unb64(game.data.world.items);
  const party: Party = {
    x: at(0x8b3a), y: at(0x8b3c), facing: at(0x8b38) & 3, held: at(0x8b4e), levitating: false,
    flags: Uint16Array.from({ length: 64 }, (_, i) => at(0x8b50 + 2 * i)),
    characters: startingParty(game.generator), order: [0, 1, 2, 3].map((i) => at(0x8108 + 2 * i)), rnd: seed & 0x1ff,
  };
  const st: Ap2State = { game, party, level: at(0x8b40), create: true, items, worlds: new Map(), log: [], sheet: null, frame: 0, chest: null };
  worldFor(st, st.level).cell(party.x, party.y)[2]! |= 1;
  if (opts.start === 'game') setOut(st);
  return st;
}

function say(st: Ap2State, ev: Ap2Event[], e: Ap2Event): void {
  ev.push(e);
  if (e.type === 'unported') st.log = [...st.log, `(not yet in the remake: ${e.what})`].slice(-4);
  if (e.type === 'message') st.log = [...st.log, e.text].slice(-4);
}

/** Run one operation of the world and follow what it asked for: messages and level changes. */
function follow(st: Ap2State, ev: Ap2Event[], op: (w: Ap2World) => void): void {
  const w = currentWorld(st), p = st.party;
  const from = { x: p.x, y: p.y };
  op(w);
  const events = w.events;
  w.events = [];
  for (const e of events) {
    if (e.kind === 'say') say(st, ev, { type: 'message', text: messageText(st.game.messages, e.id, true, e.id === SAY_THING ? itemName(st, p.held) : nameOf(p.characters[0]!)) });
    else if (e.kind === 'message' || e.kind === 'refused') say(st, ev, { type: 'message', text: messageText(st.game.messages, e.id, e.kind === 'refused', nameOf(p.characters[0]!)) });
    else if (e.kind === 'level') {
      if (e.level >= LEVELS) {
        // the party stays where it was
        w.cell(p.x, p.y)[2]! &= ~1;
        p.x = from.x; p.y = from.y;
        w.cell(p.x, p.y)[2]! |= 1;
        const what = 'a place shown as a picture';
        if (st.log[st.log.length - 1] !== what) { st.log = [...st.log, what].slice(-4); ev.push({ type: 'unported', what }); }
        continue;
      }
      // the world marked the square of arrival in the level it left
      w.cell(p.x, p.y)[2]! &= ~1;
      st.level = e.level;
      worldFor(st, e.level).cell(p.x, p.y)[2]! |= 1;
      ev.push({ type: 'level', level: e.level });
    }
  }
}

/** What is faced is clicked; a chest opens. */
function click(st: Ap2State, ev: Ap2Event[]): void {
  follow(st, ev, (w) => {
    if (chestAhead(w)) {
      const slots = new Uint8Array(2 * CHEST_SLOTS);
      if (chestOpen(w, slots)) { st.chest = slots; st.sheet = null; }
      return;
    }
    w.clickSwitch(); w.clickKeyhole(); w.clickLever();
  });
}

function create(st: Ap2State, c: Ap2Cmd): void {
  const chars = st.party.characters;
  if (c.kind === 'cgCycle') cycle(st.game.generator, chars, c.who, c.by);
  else if (c.kind === 'cgAdjust') adjust(st.game.generator, chars[c.who]!, c.ability, c.by);
  else if (c.kind === 'cgName') setName(chars[c.who]!, c.name);
  else if (c.kind === 'cgStart' && ready(chars)) setOut(st);
}

function command(st: Ap2State, ev: Ap2Event[], c: Ap2Cmd): void {
  if (st.create) { create(st, c); return; }
  if (partyDead(st.party)) return;
  const chest = st.chest;
  if (chest) {
    // the chest covers the view until it is closed
    if (c.kind === 'chestSlot') follow(st, ev, (w) => chestSwap(w, chest, c.i));
    else if (c.kind === 'chestClose' || (c.kind === 'sheet' && c.char === null)) { follow(st, ev, (w) => chestClose(w, chest)); st.chest = null; }
    return;
  }
  const who = st.sheet;
  if (c.kind === 'sheet') st.sheet = st.sheet === c.char ? null : c.char;
  else if (c.kind === 'pack' || c.kind === 'gear') {
    if (who === null) return;
    follow(st, ev, (w) => (c.kind === 'pack' ? packSwap : gearSwap)(w, who, c.i));
    derive({ main: st.game.main, items: st.items, itemDesc: st.game.itemDesc }, st.party.characters[who]!);
  } else if (c.kind === 'strike') {
    const name = nameOf(st.party.characters[st.party.order[c.position]!]!);
    follow(st, ev, (w) => {
      const r = strike(w, st.level, c.position, c.hand);
      const text = r.kind === 'hit' ? `${name} hits${r.killed ? ' and kills' : ''}.` : r.kind === 'miss' ? `${name} misses.`
        : r.kind === 'air' ? `${name} strikes at nothing.` : r.kind === 'class' ? `${name} cannot use that.` : null;
      if (text) say(st, ev, { type: 'message', text });
      else if (r.kind === 'unported') say(st, ev, { type: 'unported', what: r.what });
    });
  } else if (c.kind === 'move') follow(st, ev, (w) => w.step(c.rel));
  else if (c.kind === 'turn') follow(st, ev, (w) => w.turn(c.by));
  else if (c.kind === 'floor') follow(st, ev, (w) => floorClick(w, c.k));
  else if (c.kind === 'viewClick') {
    const k = floorRects(st.game).findIndex((r) => c.x >= r.x && c.x < r.x + r.w && c.y >= r.y && c.y < r.y + r.h);
    if (k >= 0) follow(st, ev, (w) => floorClick(w, k as 0)); else click(st, ev);
  } else if (c.kind === 'click') click(st, ev);
}

/** 0x10442 for every character: derived values, and a level gained from experience with its die. */
function recompute(st: Ap2State, ev: Ap2Event[]): void {
  const files = { main: st.game.main, items: st.items, itemDesc: st.game.itemDesc };
  for (const c of st.party.characters) {
    const level = rd(c, FIELD.level);
    derive(files, c);
    st.party.rnd = advance(files, c, st.game.random, st.party.rnd);
    // the wording is the remake's
    if (rd(c, FIELD.level) > level) say(st, ev, { type: 'message', text: `${nameOf(c)} gains a level.` });
  }
}

export function step(st: Ap2State, cmds: Ap2Cmd[]): Ap2Event[] {
  const ev: Ap2Event[] = [];
  const p = st.party;
  const before = `${st.level},${p.x},${p.y},${p.facing}`;
  for (const c of cmds) command(st, ev, c);
  if (!st.create && !partyDead(p)) {
    follow(st, ev, (w) => w.tick(true));
    if (st.frame % MONSTER_EVERY === 0) follow(st, ev, (w) => {
      for (const e of monsterFrame(w, st.level)) {
        if (e.kind === 'hit') say(st, ev, { type: 'message', text: `${nameOf(p.characters[e.who]!)} is hit.` });
      }
    });
    recover(p.characters);
    if (st.frame % RECOMPUTE_EVERY === 0) recompute(st, ev);
    if (partyDead(p)) say(st, ev, { type: 'message', text: DEAD_MESSAGE });
  }
  st.frame++;
  if (before !== `${st.level},${p.x},${p.y},${p.facing}`) ev.push({ type: 'moved' });
  return ev;
}

/** The icon of a thing on the game's screen. */
function iconOf(st: Ap2State, thing: number): number | null {
  if (!thing) return null;
  return handIcon(thing, rd(st.game.itemDesc, DESC_BYTES * rd(st.items, THING_BYTES * thing) + 2), 0);
}
/** Which of the sheet's places (main 0x2036) shows the record offset `offset`. */
function wornAt(main: Uint8Array, offset: number): number {
  for (let i = 0; i < WORN.length; i++) if (rd(main, HUNK + 0x2036 + 4 * i) === offset) return rd(main, HUNK + 0x2036 + 4 * i + 2) - 39;
  return -1;
}
function screenMember(st: Ap2State, c: Uint8Array): ScreenMember {
  const hand = (side: 0 | 1): number => iconOf(st, rd(c, HANDS[side])) ?? handIcon(0, 0, side);
  const g = (now: number, max: number) => ({ now: rd(c, now), max: rd(c, max) });
  return {
    head: rd(c, 0), dead: !rd(c, CHARACTER_HP), hands: [hand(0), hand(1)], busy: [!!rd(c, COOLDOWN[0]), !!rd(c, COOLDOWN[1])],
    gauges: [g(0x126, 0x110), g(0x124, 0x10e), g(0x122, 0x10c), g(0x11e, 0x108)],
  };
}
function sheetRecord(st: Ap2State): Uint8Array | null {
  if (st.sheet === null) return null;
  const record = st.party.characters[st.sheet]!.slice();
  references(st.game.main, record);
  return record;
}

export function view(st: Ap2State): Ap2View {
  const w = currentWorld(st), json = st.game.data.levels[st.level]!;
  const map = decodeLevel(json);
  map.cells = w.grid();
  w.gateRecords().forEach((g, i) => { if (map.gates[i]) map.gates[i]!.state = rd(g, 6); });
  w.mechanisms().filter((m) => rd(m, 0)).forEach((m, i) => { if (map.mechs[i]) map.mechs[i]!.flags = rd(m, 18); });
  map.monsters = w.monsterRecords().filter((m) => rd(m, 0)).map((m) => ({ type: rd(m, 0), x: rd(m, 0x12), y: rd(m, 0x14), facing: rd(m, 0x16), quad: rd(m, 0x18), anim: rd(m, 0x0e) }));
  const desc = st.game.itemDesc;
  map.items = [];
  for (let i = 0; i < map.w * map.h; i++) {
    const head = rd(map.cells, 8 * i + 6);
    if (head) map.items.push({ x: i % map.w, y: Math.floor(i / map.w), chain: itemChain(st.items, desc, head) });
  }
  return {
    map, level: st.level, x: st.party.x, y: st.party.y, facing: st.party.facing as 0 | 1 | 2 | 3,
    party: st.party.characters.map((c) => ({
      name: nameOf(c), klass: rd(c, FIELD.klass), level: rd(c, FIELD.level), abilities: [0, 1, 2, 3, 4].map((a) => rd(c, FIELD.ability + 2 * a)),
      hitPoints: rd(c, CHARACTER_HP), maxHitPoints: rd(c, FIELD.maxHitPoints),
      hands: [itemName(st, rd(c, HANDS[0])), itemName(st, rd(c, HANDS[1]))] as [string, string],
      ready: [!rd(c, COOLDOWN[0]), !rd(c, COOLDOWN[1])] as [boolean, boolean], carried: rd(c, FIELD.carried), carryLimit: rd(c, FIELD.carryLimit),
    })),
    sheet: st.sheet, log: st.log, frame: st.frame,
    create: st.create ? st.party.characters.map((c) => ({ name: nameOf(c), abilities: [0, 1, 2, 3, 4].map((a) => rd(c, FIELD.abilityBase + 2 * a)), left: remaining(st.game.generator, c) })) : null,
    abilityNames: st.game.data.engine.chargen.abilities,
    order: st.party.order.slice(), dead: !st.create && partyDead(st.party),
    held: itemName(st, st.party.held), heldIcon: iconOf(st, st.party.held),
    members: st.party.order.map((i) => screenMember(st, st.party.characters[i]!)),
    record: sheetRecord(st),
    wornIcons: st.sheet === null ? [] : Array.from({ length: GEAR_PLACES }, (_, i) => iconOf(st, rd(st.party.characters[st.sheet!]!, gearPlace(w, i).offset))),
    wornAt: Array.from({ length: GEAR_PLACES }, (_, i) => wornAt(st.game.main, gearPlace(w, i).offset)),
    packIcons: st.sheet === null ? [] : Array.from({ length: PACK_PLACES }, (_, i) => iconOf(st, rd(st.party.characters[st.sheet!]!, packOffset(w, i)))),
    chest: st.chest && Array.from({ length: CHEST_SLOTS }, (_, i) => itemName(st, rd(st.chest!, 2 * i))),
    gear: st.sheet === null ? [] : Array.from({ length: GEAR_PLACES }, (_, i) => {
      const place = gearPlace(w, i);
      return { types: place.types.join(','), name: itemName(st, rd(st.party.characters[st.sheet!]!, place.offset)) };
    }),
    pack: st.sheet === null ? [] : Array.from({ length: PACK_PLACES }, (_, i) => itemName(st, rd(st.party.characters[st.sheet!]!, packOffset(w, i)))),
  };
}

export function save(st: Ap2State): Uint8Array {
  const p = st.party;
  return new TextEncoder().encode(JSON.stringify({
    v: 1, level: st.level, create: st.create, chest: st.chest && b64(st.chest), frame: st.frame, log: st.log, items: b64(st.items),
    party: { x: p.x, y: p.y, facing: p.facing, held: p.held, levitating: p.levitating, flags: Array.from(p.flags), characters: p.characters.map(b64), order: p.order, rnd: p.rnd },
    worlds: [...st.worlds].sort((a, b) => a[0] - b[0]).map(([id, w]) => ({ id, level: b64(w.level), missiles: b64(w.missiles), push: w.pushPhase })),
  }));
}

export function restore(game: Ap2Game, bytes: Uint8Array): Ap2State {
  const j = JSON.parse(new TextDecoder().decode(bytes));
  if (j.v !== 1) throw new Error(`unknown save version ${j.v}`);
  const party: Party = { ...j.party, flags: Uint16Array.from(j.party.flags), characters: j.party.characters.map(unb64) };
  const st: Ap2State = { game, party, level: j.level, create: j.create, items: unb64(j.items), worlds: new Map(), log: j.log, sheet: null, frame: j.frame, chest: j.chest ? unb64(j.chest) : null };
  for (const s of j.worlds) {
    const w = worldFor(st, s.id);
    w.level.set(unb64(s.level));
    w.missiles.set(unb64(s.missiles));
    w.pushPhase = s.push;
  }
  return st;
}

export function makeAp2Engine(game: Ap2Game | null): Engine<Ap2Game, Ap2State, Ap2Cmd, Ap2Event, Ap2View> {
  return {
    id: 'ap2',
    timing: { tickMs: FRAME_MS },
    detect(files: FileSet) {
      if (!files.has('data/ap2.dir') || !files.has('data/ap2.000')) return null;
      return { engine: 'ap2', variant: 'amiga', title: 'Abandoned Places 2', evidence: [`ap2.dir ${files.size('data/ap2.dir')}`, `ap2.000 ${files.size('data/ap2.000')}`] };
    },
    load() {
      if (!game) throw new Error('Abandoned Places 2 needs the generated assets: npm run assets (tools/abandonedplaces2/amiga/export-walker.ts)');
      return game;
    },
    newGame: (world, seed, opts) => newGame(world, seed, opts as { start?: 'create' | 'game' }),
    step,
    view,
    save,
    restore,
    coverage: () => [
      { area: 'movement, pits, stairs, push squares, gates', grade: 'harness' },
      { area: 'plates, switches, levers, programs', grade: 'harness', note: 'no missile flight' },
      { area: 'floor, chests, item places', grade: 'harness' },
      { area: 'messages', grade: 'harness', note: 'the splitter; the box they are drawn in is the shell\'s' },
      { area: 'frame rate and timers', grade: 'code', note: '6 ticks a pass at least; level every 5 passes' },
      { area: 'party generator, level and hit points', grade: 'harness', note: 'the hand-over to the game is by its code' },
      { area: 'monsters: movement, watching, attacks, death', grade: 'harness', note: 'every second pass, by the scheduler table' },
      { area: 'the party\'s blows with close weapons and bare hands', grade: 'harness' },
      { area: 'thrown and shot weapons, using things, spells, missile flight, party death', grade: 'open' },
    ],
  };
}
