/**
 * The meetings the level scripts call up (opcode E6, numbers 0..7; 69a0:0924..119e of the overlay): who speaks, what
 * the party may answer and what follows. A meeting is a generator of the things the screen shows, so the host can play
 * it step by step; the value handed back to `next` answers a choice. Texts are numbers into `TEXT.DAT` and offsets into
 * the data segment; none is kept here. Numbers 8 and 9 are longer sequences and are not ported.
 */
import { A, type Game } from './rules.ts';
import { findItem, fit } from './camp.ts';
import { make, place, remove } from './items.ts';
import { armorClass, dropTimer, refreshTimers } from './spells.ts';
import { handFree } from './combat.ts';

export type Stop =
  | { at: 'clear' }
  | { at: 'say'; n: number; wait: boolean }
  /** a text of the data segment; `name` = the character record offset a `%s` in it stands for */
  | { at: 'print'; ds: number; name?: number }
  | { at: 'wait' }
  /** answers: far strings at `list`, or the offsets of names in `names`; hotkeys are the game's, from `first` */
  | { at: 'choose'; first: number; count: number; list?: number; names?: number[] }
  | { at: 'face'; npc: number };
export type Scene = Generator<Stop, void, number>;

const chr = (c: number) => (0xf580 + 0xf3 * c) & 0xffff;
const ITEMS = 0x8dd0, itemRec = (i: number) => (ITEMS + 14 * i) & 0xffff;
const CURRENT = 0xa99a, PARTY_LIST = 0xf4e6, PARTY_COUNT = 0xdde0;
/** character templates of the people to be met, one record each; the name is at its third byte */
export const NPC = 0x7298;
const flags = (g: Game) => g.u32(A.globalFlags);
const setFlags = (g: Game, v: number) => g.w32(A.globalFlags, (flags(g) | v) >>> 0);
const say = (n: number, wait: boolean): Stop => ({ at: 'say', n, wait });
const choose = (first: number, count: number, list: number): Stop => ({ at: 'choose', first, count, list });

/** an item lands on one of the two places of the party's square that it faces */
function toFloor(g: Game, item: number): void {
  const roll = (g.roll(1, 2, -1) << 16) >> 16;
  const b = g.u16(A.party);
  place(g, (g.block(b) + 5) & 0xffff, b, item, g.s8(0x1a1b + 4 * g.u16(A.dir) + roll));
}
const give = (g: Game, proto: number) => toFloor(g, make(g, proto));

/** 1d1c:01ca: every item of a type (and plus) leaves the party's packs; true if there was one */
export function takeAway(g: Game, type: number, plus: number): boolean {
  let found = false;
  for (let c = 0; c < 6; c++) {
    if (!fit(g, c, 1)) continue;
    for (let s = findItem(g, c, type, plus); s !== -1; s = findItem(g, c, type, plus)) {
      const at = (chr(c) + 0x77 + 2 * s) & 0xffff;
      g.w16(itemRec(g.u16(at)) + 6, 0xffff);
      g.w16(at, 0);
      found = true;
    }
  }
  return found;
}

/** 1d1c:035a: a member is sent away, what they carry stays on the floor */
export function sendAway(g: Game, c: number): void {
  const o = chr(c);
  g.w8(o + 1, 0);
  for (let s = 0; s < 27; s++) {
    const item = g.u16(o + 0x77 + 2 * s);
    if (s !== 16 && item) toFloor(g, item);
  }
  while (g.u16(o + 0x97)) toFloor(g, remove(g, (o + 0x97) & 0xffff, 0, 0xffff));
  if (g.s8(CURRENT) === c) g.w8(CURRENT, 0);
  refreshTimers(g);
}

/** 69a0:067b: room for one more; false when the player lets nobody go */
function* room(g: Game): Generator<Stop, boolean, number> {
  let n = 0;
  for (let c = 0; c < 6; c++) n += g.u8(chr(c) + 1) & 1;
  if (n <= 5) return true;
  yield { at: 'clear' };
  yield { at: 'print', ds: 0x7cbc };
  const answer = yield { at: 'choose', first: 2, count: 7, names: [0, 1, 2, 3, 4, 5].map(c => chr(c) + 2) };
  if (answer === 6) return false;
  sendAway(g, answer);
  return true;
}

/** 69a0:070e: a template becomes the member in the first free place */
function join(g: Game, npc: number): void {
  let di = 0;
  for (let c = 0; c < 6; c++) if (!(g.u8(chr(c) + 1) & 1)) { di = c; break; }
  const o = chr(di), picture = g.u32(o + 0x33), from = (NPC + 0xf3 * npc) & 0xffff;
  g.d.copyWithin(o, from, from + 0xf3);
  g.w32(o + 0x33, picture);
  armorClass(g, di, handFree);
  for (let s = 0; s < 25; s++) {
    const item = g.u16(o + 0x77 + 2 * s);
    if (item) g.w16(o + 0x77 + 2 * s, make(g, item));
  }
}

/** 69a0:0828: somebody asks to come along. `yes` -1 = only the line that says they join */
function* offer(g: Game, npc: number, text: number, yes: number, no: number): Scene {
  yield { at: 'clear' };
  yield say(text, false);
  const answer = yield choose(0, 2, 0x7b23);
  if (answer === 0) {
    if (yes !== -1) yield say(yes, true);
    else {
      yield { at: 'print', ds: 0x7d0e, name: NPC + 0xf3 * npc + 2 };
      yield { at: 'wait' };
    }
    takeAway(g, 0x21, npc + 1);                    // their bones, if the party carried them
    if (yield* room(g)) join(g, npc);
  } else if (answer === 1) yield say(no, true);
}

// 69a0:0924
function* first(g: Game): Scene {
  for (;;) {
    yield { at: 'clear' };
    yield say(8, false);
    let answer: number;
    if (g.u16(A.globalFlags) & 0x2000) {
      answer = yield choose(0, 2, 0x7bb2);
      if (answer === 1) answer = 2;
    } else answer = yield choose(2, 3, 0x7ba6);
    if (answer === 1) { yield say(1, true); setFlags(g, 0x2000); continue; }
    if (answer === 0) { yield* offer(g, 6, 0xc, 0x17, 2); setFlags(g, 0x4000); }
    return;
  }
}

// 69a0:0b58, with its three parts 09c5, 0ab1, 0b16
function* second(g: Game): Scene {
  let met = false;
  if (!(flags(g) & 0x10000)) {
    let goOn = true;
    if (!(g.u16(A.globalFlags) & 0x8000)) {
      setFlags(g, 0x8000);
      yield say(3, false);
      const answer = yield choose(0, 2, 0x7bba);
      if (answer === 0) yield say(4, false);
      else if (answer === 1) goOn = false;
    } else yield say(0xd, false);
    const answer = goOn ? yield choose(0, 2, 0x7bc2) : 1;
    if (answer === 0) {
      for (let i = 0; i < 6; i++) give(g, 0x37);
      give(g, 0x3e);
      setFlags(g, 0x10000);
      yield say(6, true);
      yield* offer(g, 7, 7, 0x1d, 0x1e);
    } else yield say(5, true);
    met = true;
  }
  if (!(flags(g) & 0x80000)) {
    for (let c = 0; c < 6; c++) {
      if (!(g.u8(chr(c) + 1) & 1) || g.u8(chr(c) + 0x22) !== 0xf7) continue;
      yield say(0x19, true);
      yield say(0x1a, true);
      setFlags(g, 0x80000);
      met = true;
      break;
    }
  }
  if (!(flags(g) & 0x100000) && takeAway(g, 6, -1)) {
    yield say(0x1c, true);
    give(g, 0x20);
    setFlags(g, 0x100000);
    met = true;
  }
  if (!met) {
    yield { at: 'print', ds: 0x7d77 };
    yield { at: 'wait' };
  }
}

/** 69a0:0bbe: the dead members and the bones carried, as the raising offers them */
function dead(g: Game): number {
  let n = 0;
  const add = (v: number) => g.w16(PARTY_LIST + 2 * n++, v & 0xffff);
  for (let c = 0; c < 6; c++) if (g.u8(chr(c) + 1) & 1 && g.u8(chr(c) + 0x1b) === 0xf6) add(c);
  for (let c = 0; c < 6; c++) {
    if (!(g.u8(chr(c) + 1) & 1)) continue;
    for (let s = 0; s < 25; s++) {
      const item = g.u16(chr(c) + 0x77 + 2 * s);
      if (!item) continue;
      const rec = itemRec(item), kind = g.s8(rec + 4);
      if ((g.u16((0xa9fe + 16 * kind) & 0xffff) & 0x7f) === 8) add(-g.s8(rec + 0xd));
    }
  }
  g.w16(PARTY_COUNT, n);
  return n;
}

/** 69a0:0c9d: a few healing spells, each member healed up before the next */
function heal(g: Game): void {
  let left = (g.roll(1, 3, 2) << 16) >> 16;
  for (let c = 0; left && c < 6;) {
    if (!fit(g, c, 3)) { c++; continue; }
    const o = chr(c);
    g.w8(o + 1, g.u8(o + 1) & 0xf9);
    g.w16(o + 0xe3, g.u16(o + 0xe3) & 0xff7f);
    dropTimer(g, c, -34);
    if (g.s8(o + 0x1b) >= g.s8(o + 0x1c)) { c++; continue; }
    left--;
    const amount = (g.roll(1, 8, 9) << 16) >> 16;
    g.w8(o + 0x1b, g.s8(o + 0x1b) + amount > g.s8(o + 0x1c) ? g.u8(o + 0x1c) : g.u8(o + 0x1b) + amount);
  }
}

/** 69a0:0dbb: one of the dead is raised */
function* raise(g: Game): Scene {
  yield { at: 'clear' };
  yield { at: 'print', ds: 0x7d9e };
  const n = g.s16(PARTY_COUNT), entry = (i: number) => g.s16(PARTY_LIST + 2 * i);
  const names = Array.from({ length: n }, (_, i) => entry(i) < 0 ? NPC + 0xf3 * -entry(i) + 2 - 0xf3 : chr(entry(i)) + 2);
  const answer = yield { at: 'choose', first: 2, count: g.u8(PARTY_COUNT), names };
  const v = entry(answer);
  if (v >= 0) { g.w8(chr(v) + 0x1b, g.u8(chr(v) + 0x1c)); return; }
  const npc = -v - 1;
  takeAway(g, 0x21, npc + 1);
  g.w16(0xefc6, npc);
  yield { at: 'face', npc };
  yield* offer(g, npc, 0x20 + 2 * npc, -1, 0x21 + 2 * npc);
}

// 69a0:0eb9
function* third(g: Game): Scene {
  if (!(flags(g) & 0x10000)) { yield say(0x18, true); return; }
  if (flags(g) & 0x20000) { yield say(0xb, true); return; }
  yield say(9, false);
  let answer: number;
  if (dead(g)) answer = yield choose(2, 3, 0x7bd2);
  else {
    answer = yield choose(0, 2, 0x7bca);
    if (answer === 1) answer = 2;
  }
  if (answer === 0) { heal(g); setFlags(g, 0x20000); }
  else if (answer === 1) { yield* raise(g); setFlags(g, 0x20000); }
}

// 69a0:0f77
function* fourth(g: Game): Scene {
  yield say(0x12, false);
  const answer = yield choose(0, 2, 0x7bde);
  if (answer === 0) {
    setFlags(g, 0x8400000);
    for (let i = 0; i < 30; i++) {
      const at = A.monsters + 0x1c * i + 8;
      if (g.u8(at) === 8) g.w8(at, 5);
    }
  } else if (answer === 1) {
    if (takeAway(g, 0x31, -1)) { yield say(0x14, true); setFlags(g, 0x400000); }
    else yield say(0x13, true);
  }
}

// 69a0:102c
function* fifth(g: Game): Scene {
  yield say(0xe, false);
  const answer = yield choose(2, 3, 0x7be6);
  if (answer === 0) setFlags(g, 0x200000);
  else if (answer === 1) yield say(0xf, true);
  setFlags(g, 0x800000);
}

// 69a0:1087
function* sixth(g: Game): Scene {
  yield say(0x15, true);
  setFlags(g, 0x1000000);
}

// 69a0:10a6
function* seventh(g: Game): Scene {
  yield say(0x10, false);
  if ((yield choose(0, 2, 0x7bf2)) === 0) {
    yield say(0x11, true);
    for (let c = 0; c < 6; c++) for (let h = 0; h < 2; h++) {   // the hands are emptied, but for the holy things
      const at = (chr(c) + 0x77 + 2 * h) & 0xffff, item = g.u16(at);
      if (!item) continue;
      const kind = g.s8(itemRec(item) + 4);
      if (kind >= 0x33 && kind <= 0x38) continue;
      g.w16(at, 0);
      toFloor(g, item);
    }
  }
  setFlags(g, 0x2000000);
}

// 69a0:119e
function* eighth(g: Game): Scene {
  yield say(0x16, false);
  const answer = yield choose(2, 3, 0x7bfa);
  if (answer === 0) yield* offer(g, 8, 0x1b, 0x2c, 0x2d);
  else if (answer === 1) yield say(0x1f, true);
  else return;                                             // the third answer leaves the matter open
  setFlags(g, 0x4000000);
}

export const MEETINGS: ((g: Game) => Scene)[] = [first, second, third, fourth, fifth, sixth, seventh, eighth];
