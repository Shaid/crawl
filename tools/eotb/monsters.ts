/**
 * The timer scheduler and the monsters of `EOB.EXE` (DOS), ported from the disassembly and compared with the original
 * under Unicorn (`rules_oracle/monsters.py`): unit 2414 (scheduler) and 18e6 / 19c4 (noticing, moving, turning,
 * special attacks, melee on the party, damage, death and drops, the script timer) and 1de8:09b9 (damage to a
 * character). docs/eotb/dosvga/game-rules.md section 11.
 *
 * The clock at DS:8492 counts BIOS timer ticks: it is advanced by a handler the game installs on interrupt 1Ch
 * (2d8f:0010 / 0055), 18.2 a second.
 */
import { A, type Game } from './rules.ts';
import { blockList, I, make, place } from './items.ts';

export const TIMERS = { base: 0x5ba8, size: 16, count: 0x5ca8 } as const;
/** a timer's routine, as the far pointer in the static table (segment relative to the load module) */
export const TIMER_FN = { door: 0x141403b4, monsters: 0x141405df, character: 0x141407ca, food: 0x14140c82, shuffle: 0x14140ce7, flying: 0x14140285 } as const;

const M = A.monsters, MSIZE = 0x1c, TYPES = 0x1a3b, TSIZE = 27, CHARS = 0xf580, CSIZE = 0xf3;
const s8 = (v: number) => (v << 24) >> 24;
const mon = (i: number) => M + MSIZE * i;
const type = (g: Game, m: number) => TYPES + TSIZE * g.s8(m);
const blockOf = (g: Game, m: number) => g.u16(m + 2);
const flags = (g: Game, b: number) => g.u8(g.block(b) + 4);
/** 1d1c:00da = 1d20:009a */
const step = (g: Game, b: number, d: number) => (b + g.s8(0x1790 + d)) & 0x3ff;
/** 1d1c:0006: a block in sight makes the view dirty */
export function visible(g: Game, block: number): number {
  for (let i = 0; i < 15; i++) if (g.u16(A.visibleBlocks + 2 * i) === block) { g.w8(A.redraw, 1); return 1; }
  return 0;
}

/** 27a6:0f61: half the shorter leg plus the longer */
export function distance(a: number, b: number): number {
  const dx = Math.abs((b & 0x1f) - (a & 0x1f)), dy = Math.abs(((b >> 5) & 0xff) - ((a >> 5) & 0xff));
  return (Math.min(dx, dy) >> 1) + Math.max(dx, dy);
}

/** 27a6:0314: the eight-way direction from `a` towards `b` (the game's table at DS:7FBC) */
export function direction(g: Game, a: number, b: number): number {
  const dy = ((a >> 5) & 0xff) - ((b >> 5) & 0xff), dx = (b & 0x1f) - (a & 0x1f);
  let i = 0;
  if (2 * dy >= Math.abs(dx)) i |= 8;
  if (-2 * dy >= Math.abs(dx)) i |= 4;
  if (2 * dx >= Math.abs(dy)) i |= 2;
  if (-2 * dx >= Math.abs(dy)) i |= 1;
  return g.u8(0x7fbc + i);
}

// ------------------------------------------------------------------ noticing
const fixedMode = (mode: number) => mode >= 7 && mode <= 10;
/** 18e6:000b: face the party and attack */
export function provoke(g: Game, m: number): void {
  const mode = g.s8(m + 8);
  if (mode === 7 || mode === 8 || mode === 10) return;
  g.w8(m + 8, 0);
  g.w8(m + 5, (direction(g, blockOf(g, m), g.u16(A.party)) ^ 4) >> 1);
  g.w8(m + 0x16, g.u8(m + 0x16) | 8);
}
/** 18e6:0055: wake every waiting monster (mode 8) */
export function alarm(g: Game): void {
  let last = -1;
  for (let i = 0; i < 30; i++) {
    const m = mon(i);
    if (g.s8(m + 8) !== 8) continue;
    g.w8(m + 8, 0);
    g.w16(m + 0x10, g.u16(A.party));
    last = m;
  }
  if (last < 0) return;                                  // the original reads an unset pointer here
  const t = g.u8(last);
  if (t === 7) g.w16(0xfc06, g.u16(0xfc06) | 4);
  if (t === 0xc) g.w16(0xfc06, g.u16(0xfc06) | 0x800);
}
/** 18e6:00c3: a monster close by, or behind the party's turn, starts to hunt */
export function notice(g: Game, m: number): void {
  if (fixedMode(g.s8(m + 8)) || g.s16(m + 0xe) <= 0) return;
  const party = g.u16(A.party), d = distance(blockOf(g, m), party);
  if (d >= 4) return;
  let turn = direction(g, blockOf(g, m), party) - 2 * g.s8(m + 5) - 3;
  if (turn < 0) turn += 8;
  if (turn <= 2 && d >= 2) return;
  g.w8(m + 8, 0);
  g.w16(m + 0x10, party);
}

// ------------------------------------------------------------------ places on a block
/** 18e6:017e: the quarters taken on a block as a bit set; -2 when it holds four, -1 when a large one is there */
function taken(g: Game, block: number): number {
  let n = flags(g, block) & 7;
  if (n === 4) return -2;
  let mask = 0;
  for (let i = 0; i < 30; i++) {
    const m = mon(i);
    if (blockOf(g, m) !== block) continue;
    if (g.u8(type(g, m) + 0x15)) return -1;
    if (g.s8(m + 4) === 4) g.w8(m + 4, g.u8(0x31f2 + g.s8(m + 5)));
    mask |= 1 << g.u8(m + 4);
    if (--n === 0) break;
  }
  return mask;
}
/** 18e6:0218: the quarter a monster would take on `block`, -1 when there is none */
function quarter(g: Game, m: number, block: number): number {
  if (g.u8(type(g, m) + 0x15)) return -1;
  const mask = taken(g, block);
  if (mask < 0) return -1;
  const table = 0x31f6 + (g.s8(m + 5) & 1) * 4;
  for (let i = 0; i < 4; i++) {
    const p = s8(g.u8(m + 5) ^ g.u8(table + i));
    if (!(mask & (1 << (p & 0xff)) & 0xffff)) return p;
  }
  return -1;
}

/** 18e6:0297: put a monster on a block (0xffff = leave it) and turn it (-1 = leave it) */
export function relocate(g: Game, m: number, block: number, dir: number): void {
  let at = block;
  if (block !== 0xffff) {
    visible(g, blockOf(g, m));
    const old = g.block(blockOf(g, m)) + 4;
    if (g.u8(old) & 7) g.w8(old, g.u8(old) - 1);
    g.w16(m + 2, block);
    const now = g.block(block) + 4;
    g.w8(now, g.u8(now) + 1);
  }
  if (dir !== -1) { g.w8(m + 5, dir); at = blockOf(g, m); }
  visible(g, at);
}

/** 18e6:0309: try to go to `block` facing `dir` (-1 = as it faces); 1 when done */
export function tryStep(g: Game, m: number, block: number, dir: number): number {
  const from = blockOf(g, m);
  if (from !== block && block !== 0xffff) {
    if (dir === -1) dir = g.s8(m + 5);
    const wall = g.s8(g.block(block) + s8((dir ^ 2) & 0xff));
    if (!(g.u8(A.wallFlags + wall) & 4)) return 0;
    if (block === g.u16(A.party)) return 0;
    if (flags(g, block) & 7 && block !== 0) {
      const p = quarter(g, m, block);
      if (p === -1) return 0;
      g.w8(m + 4, p);
    }
    relocate(g, m, block, dir);
    dir = -1;
  }
  if (dir !== -1) g.w8(m + 5, dir);
  visible(g, from);
  if (!g.u8(0xf442)) g.call('sound.at', g.s8(type(g, m) + 0x17), blockOf(g, m));
  return 1;
}

/** 18e6:03fe: a monster that was hit hunts the party */
function retaliate(g: Game, m: number): void {
  if (!(g.u8(m + 0x16) & 1) || g.s8(m + 8) === 10) return;
  if (g.s8(m + 8) === 8) { alarm(g); return; }
  g.w8(m + 8, 0);
  g.w16(m + 0x10, g.u16(A.party));
}

/** 18e6:0430: one move towards `goal`, sidestepping by the pattern at DS:31FE / 320E */
export function approach(g: Game, m: number, goal: number): void {
  if (g.s8(m + 9) > 6) { g.w8(m + 9, 0); g.w16(0x321e, g.u16(0x321e) ^ 1); }
  const table = g.u16(0x321e) ? 0x320e : 0x31fe;
  let h = g.s8(m + 5) << 1;
  const cur = blockOf(g, m);
  let d = direction(g, cur, goal);
  if (d === 0xffff) return;
  if (g.u8(m + 0x16) & 8) d ^= 4;
  const rel = (d - h) & 7;
  if (!(d & 1) && ((cur + g.s8(0x1790 + (d >> 1))) & 0xffff) === g.u16(A.party)) {
    if (rel) h = rel < 5 ? g.s8(m + 5) + 1 : g.s8(m + 5) - 1;
    tryStep(g, m, 0xffff, h & 3);
    return;
  }
  if (rel) {
    if (d & 1) h += rel < 5 ? 1 : -1;
    else h += rel < 5 ? 2 : -2;
    h &= 7;
  }
  for (let k = 7; k > -1; k--) {
    h = (h + g.u16(table + 2 * k)) & 7;
    const next = h & 1 ? 0 : step(g, cur, h >> 1);
    if (next && tryStep(g, m, next, h >> 1)) return;
  }
}

/** 18e6:058a: settle on a quarter of its own block */
function regroup(g: Game, m: number): void {
  const b = blockOf(g, m);
  if ((flags(g, b) & 7) === 1) g.w8(m + 4, 4);
  else {
    const p = quarter(g, m, b);
    if (p < 0) return;
    g.w8(m + 4, p);
  }
  visible(g, blockOf(g, m));
}

// ------------------------------------------------------------------ the party is hit
const alive = (g: Game, ch: number) => !!(g.u8(CHARS + CSIZE * ch + 1) & 1) && g.s8(CHARS + CSIZE * ch + 0x1b) > -10;

/** 1de8:09b9: damage to a character; -10 hit points is death */
export function damageChar(g: Game, ch: number, amount: number): void {
  if (!alive(g, ch)) return;
  const c = CHARS + CSIZE * ch;
  if (g.u8(c + 0xe2)) g.w8(c + 0xe2, g.u8(c + 0xe2) - amount);
  g.w8(c + 0x1b, g.u8(c + 0x1b) - amount);
  g.w8(c + 0xe7, amount);
  const dead = g.s8(c + 0x1b) <= -10;
  if (dead) {
    g.w8(c + 0x1b, 0xf6);
    g.w8(c + 0xe2, 0);
    g.w16(c + 0xe3, g.u16(c + 0xe3) & 0xfffb);
    g.w8(c + 1, g.u8(c + 1) & 1);
  }
  g.call('sound', dead ? 0x16 : 0x15);
  if (g.s8(c + 0xdf) > 0) {
    g.w8(c + 0xdf, g.u8(c + 0xdf) - amount);
    if (g.s8(c + 0xdf) <= 0) { g.w8(c + 0xdf, 0); g.call('spell.end', c, g.dsSeg); }
  }
  g.call(g.u8(0xfb44) ? 'char.page' : 'char.redraw', ch);
  if (g.s8(c + 0x1b) <= -10) g.call('party.check');
  g.call('char.timer', ch, 0x12, 0, 6, 1);
}

/** 18e6:103d: does the quarter it stands in let this monster reach the party */
const inFront = (g: Game, m: number) => (g.s8(m + 4) === 4 ? 1 : g.s8(0x323b + 4 * g.s8(m + 5) + g.s8(m + 4)));

/** 18e6:106b: 1d20 against the type's number to hit armour class 0, less the armour class */
function hits(g: Game, m: number, ch: number): boolean {
  let roll = (g.roll(1, 20, 0) << 16) >> 16;
  const c = CHARS + CSIZE * ch;
  if (roll !== 20) {
    if (g.u16(c + 0xe3) & 0x200) roll -= 2;
    if (g.u8(0xfbd2) & 0x20) roll--;
  }
  const need = g.s8(type(g, m) + 1) - g.s8(c + 0x1d);
  return roll >= need || roll === 20;
}

/** 18e6:10f3: one monster's melee against one character */
export function meleeAttack(g: Game, m: number): void {
  const t = type(g, m);
  let o = g.s8(0x324b + 4 * g.u16(A.dir) + g.s8(m + 5)) * 12;
  const wide = g.s8(m + 4) === 4 ? (g.roll(1, 2, -1) << 16) >> 16 : g.s8(0x328b + 4 * g.s8(m + 5) + g.s8(m + 4));
  if (wide) o += 6;
  let ch = -1;
  for (let i = o; i < o + 6; i++) {
    const c = g.s8(0x325b + i), rec = CHARS + CSIZE * c;
    if (!(g.u8(rec + 1) & 1) || g.s8(rec + 0x1b) <= -10) continue;
    if (g.u16(rec + 0xe3) & 4 && ((g.roll(1, 20, 0) << 16) >> 16) >= 5) continue;
    ch = c;
    break;
  }
  if (ch < 0) return;
  const rec = (CHARS + CSIZE * ch) & 0xffff;
  let total = 0;
  for (let i = 0, n = g.s8(t + 3); i < n; i++) {
    if (!hits(g, m, ch)) continue;
    total = (total + g.roll(g.u8(t + 4 + 3 * i), g.u8(t + 5 + 3 * i), g.u8(t + 6 + 3 * i))) & 0xffff;
    if (g.call('attack.absorbed', rec, g.dsSeg)) total = 0;
  }
  if (((total << 16) >> 16) <= 0) return;
  if (g.u8(t + 0xe) & 0x80) g.call('item.break', ch);
  damageChar(g, ch, total);
  if (g.u8(t + 0xe) & 0x10) {
    g.call('char.status', ch, 2, 0x3366, g.dsSeg, 0, 1, 8, 1);
    g.w16(rec + 0xe3, g.u16(rec + 0xe3) & 0xff7f);
  }
  if (g.u8(t + 0xe) & 0x20) g.call('char.status', ch, 4, 0x336f, g.dsSeg, 2, 5, 9, 1);
}

/** 18e6:05ea: the monster acts on the party ahead of it: close up into the front quarters, or strike */
export function engage(g: Game, m: number, block: number): number {
  if (block === 0xffff) block = step(g, blockOf(g, m), g.s8(m + 5));
  if (block !== g.u16(A.party)) return 0;
  if (!inFront(g, m)) { regroup(g, m); return 1; }
  g.w8(m + 0x16, g.u8(m + 0x16) ^ 4);
  if (!(g.u8(m + 0x16) & 4)) return 1;                   // every second turn
  const seen = visible(g, blockOf(g, m));
  const sound = () => g.call('sound.monster', g.s8(type(g, m) + 0x16));
  if (seen) {
    g.w16(0x849e, g.u16(0x849e) & 0xfffd);
    if (g.u8(m) === 4) sound();
    g.w8(m + 0xa, 0xfe);
    g.w16(0x849a, 0); g.w16(0x849c, 0);
    g.call('view.draw', 1);
    g.w8(m + 0xa, 0xff);
    if (g.u8(m) !== 4) sound();
    g.w16(0x849a, 8); g.w16(0x849c, 0);
    g.call('view.draw', 1);
  } else sound();
  meleeAttack(g, m);
  if (seen) {
    g.w8(m + 0xa, 0);
    g.w8(m + 6, g.u8(m + 6) ^ 1);
    g.w8(A.redraw, 1);
    g.w16(0x849e, g.u16(0x849e) | 2);
    g.w16(0x849a, 8); g.w16(0x849c, 0);
  }
  return 1;
}

// ------------------------------------------------------------------ special attacks
/** 18e6:073f */
const cast = (g: Game, m: number, spell: number) => g.call('monster.spell', 0xff, spell, blockOf(g, m), g.s8(m + 4), g.s8(m + 5));
/** 18e6:0765: a ranged or special attack down a clear line; 1 when the turn was used */
export function special(g: Game, m: number): number {
  const t = type(g, m);
  if (!(g.u8(t + 0xe) & 0x40) || !g.u8(m + 0x19)) return 0;
  if (g.u8(m + 0x18)) { g.w8(m + 0x18, g.u8(m + 0x18) - 1); return 0; }
  const party = g.u16(A.party), d = g.s8(m + 5);
  if (distance(blockOf(g, m), party) > 3) return 0;
  if (direction(g, blockOf(g, m), party) !== 2 * d) return 0;
  for (let p = step(g, blockOf(g, m), d), guard = 0; p !== party && guard < 1024; p = step(g, p, d), guard++) {
    if (!(g.u8(A.wallFlags + g.s8(g.block(p) + (d ^ 2))) & 3) || flags(g, p) & 7) return 0;
  }
  const at = () => blockOf(g, m);
  switch (g.s8(m)) {
    case 21: {
      const r = (g.roll(1, 4, 0xff) << 16) >> 16;
      if (r < 3) { cast(g, m, g.s8(0x3220 + r)); g.call('sound.at', g.s8(0x3223 + r), at()); break; }
      for (let ch = 0; ch < 6; ch++) {
        if (!alive(g, ch)) continue;
        g.call('text.build', 0xfe6e, g.dsSeg, 0x3303, g.dsSeg, CHARS + 2 + CSIZE * ch, g.dsSeg);
        g.call('text.show', 0xfe6e, g.dsSeg);
        damageChar(g, ch, g.roll(2, 8, 1));
        break;
      }
      g.call('sound.at', 0x6c, at());
      break;
    }
    case 4: cast(g, m, 9); g.call('sound.at', 0x1f, at()); break;
    case 14: {
      const spell = g.s8(0x3226 + g.s8(m + 0x19));
      g.call('sound.at', g.s8(0x322f + g.s8(m + 0x19)), at());
      cast(g, m, spell);
      break;
    }
    case 15: {
      const item = make(g, 0x3c);
      const rec = I.records + 14 * item;
      if (item && !g.call('monster.throw', 0xffff, item, at(), g.s8(m + 4), g.s8(m + 5), g.s8(rec + 4))) g.w16(rec + 6, 0xffff);
      break;
    }
    case 17: {
      g.call('sound.at', 0x53, at());
      g.call('text.show', 0x332f, g.dsSeg);
      for (let ch = 0; ch < 6; ch++) {
        if (!alive(g, ch)) continue;
        g.call('char.status', ch, 4, 0x335c, g.dsSeg, 1, 5, 9, 1);
        g.call('char.redraw', ch);
      }
      break;
    }
    case 16: cast(g, m, 0); g.call('sound.at', 0x55, at()); break;
  }
  g.call('view.draw', 1);
  g.w8(A.redraw, 0);
  if (g.u8(m + 0x19) !== 0xff) g.w8(m + 0x19, g.u8(m + 0x19) - 1);
  g.w8(m + 0x18, 5);
  return 1;
}

// ------------------------------------------------------------------ one turn of a monster
/** 18e6:0ab8, mode 0: hunt */
function hunt(g: Game, m: number): void {
  const ahead = step(g, blockOf(g, m), g.s8(m + 5));
  if (special(g, m) || engage(g, m, ahead)) return;
  g.w8(m + 0xa, 0);
  approach(g, m, g.u16(m + 0x10));
  if (g.u8(type(g, m) + 0xe) & 8) engage(g, m, 0xffff);
}
/** 18e6:0b34, modes 1-3: go on, and turn when the way is shut */
function patrol(g: Game, m: number, turn: number): void {
  if (tryStep(g, m, step(g, blockOf(g, m), g.s8(m + 5)), -1)) return;
  g.w8(m + 5, (g.u8(m + 5) + turn) & 3);
  tryStep(g, m, 0xffff, g.s8(m + 5));
}
/** 18e6:0b94, modes 5 and 6: keep a wall on one side */
function follow(g: Game, m: number, side: number): void {
  if (g.s8(m + 9) >= 0) {
    if (!g.u8(m + 9)) patrol(g, m, -side);
    const d = (g.s8(m + 5) + side) & 3;
    const open = g.u8(A.wallFlags + g.s8(g.block(step(g, blockOf(g, m), d)) + g.s8(0x1991 + d))) & 4;
    if (!g.u8(m + 9)) { if (!open) g.w8(m + 9, 0xff); return; }
    if (open) { tryStep(g, m, 0xffff, d); g.w8(m + 9, 0xff); return; }
  }
  if (tryStep(g, m, step(g, blockOf(g, m), g.s8(m + 5)), -1)) { g.w8(m + 9, 1); return; }
  tryStep(g, m, 0xffff, (g.s8(m + 5) - side) & 3);
  g.w8(m + 9, 0);
}

/** 18e6:0cc8: the turn of every monster of a group (its timer's routine) */
export function monsterTurn(g: Game, group: number): void {
  for (let i = 0; i < 30; i++) {
    const m = mon(i);
    if (g.s8(m + 1) !== group || g.s16(m + 0xe) <= 0) continue;
    notice(g, m);
    if (g.s8(m + 8) > 0) retaliate(g, m);
    const mode = g.u8(m + 8);
    // the game's jump table (DS of unit 18e6, +0DB4): 4, 8 and 9 do nothing
    if (mode === 0) hunt(g, m);
    else if (mode <= 3) patrol(g, m, g.s8(0x3237 + mode));
    else if (mode === 5 || mode === 6) follow(g, m, g.s8(0x3234 + mode));
    else if (mode === 7 || mode === 10) {
      if (g.u8(m + 0xb)) { g.w8(m + 0xb, g.u8(m + 0xb) - 1); if (!g.u8(m + 0xb)) g.w8(m + 8, 0); }
    }
    if (g.u8(m + 8) !== 4 && g.u8(m + 8) !== 7) g.w8(m + 6, g.u8(m + 6) ^ 1);
  }
  g.call('objects.update');
}

// ------------------------------------------------------------------ damage and death of a monster
/** 18e6:0ec3: its two items fall, experience is given, the record leaves the map */
export function kill(g: Game, m: number): void {
  let pos = g.s8(m + 4);
  if (pos === 4) pos = (g.roll(1, 4, 0xff) << 16) >> 16;
  const b = blockOf(g, m);
  const drop = (o: number) => {
    const item = make(g, g.u16(m + o));
    place(g, blockList(g, b), b, item, pos);
  };
  if (g.u16(m + 0x12) && g.roll(1, 2, 0) === 1) drop(0x12);
  if (g.u16(m + 0x14)) drop(0x14);
  g.call('party.xp', g.u16(type(g, m) + 0x13));
  relocate(g, m, 0, -1);
  if (g.u8(m) === 0x15) g.call('game.end');
  if (g.s8(m + 8) === 8) alarm(g);
}

/** 18e6:0fbe */
export function damageMonster(g: Game, m: number, amount: number): void {
  g.w16(0xdd10, 1);
  g.w16(m + 0xe, g.u16(m + 0xe) - amount);
  g.w8(m + 0x16, g.u8(m + 0x16) & 0xf7);
  let seen = 0;
  if (!g.u16(0xf518)) g.call('monster.flash', m, g.dsSeg);
  else if ((seen = visible(g, blockOf(g, m)))) g.w8(m + 0x16, g.u8(m + 0x16) | 2);
  g.w8(m + 0x16, g.u8(m + 0x16) | 1);
  if (g.s16(m + 0xe) <= 0 && (!g.u16(0xf518) || !seen)) kill(g, m);
}

// ------------------------------------------------------------------ the scheduler
/** 18e6:1410 (listed as 19c4:0630): the level's script timer (flags 0x20 on block 0); when it fires with no dead record, a far monster goes */
export function scriptTimer(g: Game, run: (block: number, flags: number) => void): void {
  // as compiled: mode 1 runs after its time, mode 2 after its steps, mode 3 after its steps or BEFORE its time
  const mode = g.u8(0xf51b), steps = g.s16(0xf540) >= g.s16(0xfb32), now = g.u32(A.clock), due = g.u32(0xf512);
  if (!((mode === 1 && due < now) || (mode === 2 && steps) || (mode === 3 && (steps || due >= now)))) return;
  run(0, 0x20);
  let dead = 0;
  for (let i = 1; i < 30; i++) if (g.s16(mon(i) + 0xe) <= 0) dead++;
  if (!dead) for (let i = 1; i < 30; i++) {
    if (distance(g.u16(mon(i) + 2), g.u16(A.party)) <= 3) continue;
    kill(g, mon(i));
    break;
  }
  g.w32(0xf512, (g.u32(A.clock) + g.s16(0xf510)) >>> 0);
  g.w16(0xf540, 0);
}

/** 2414:04e7: every active timer whose time has come runs once and is set again from now */
export function runTimers(g: Game, call: (fn: number, arg: number) => void, script: () => void): void {
  for (let i = 0; i < g.u16(TIMERS.count); i++) {
    const t = TIMERS.base + TIMERS.size * i;
    if (!g.u8(t + 0xf) || g.u32(t + 8) >= g.u32(A.clock)) continue;
    call(g.u32(t), g.u16(t + 0xc));
    if (g.u8(t + 0xf)) g.w32(t + 8, (g.u32(A.clock) + g.u32(t + 4)) >>> 0);
  }
  script();
}

/**
 * 65e5:0a7c after the monster pictures: the level's intervals for the four monster timers (pairs of picture slot and
 * ticks, two timers each), and their first times: the odd ones half an interval out of step.
 */
export function monsterTimers(g: Game, pairs: [number, number][]): void {
  for (const [slot, ticks] of pairs) {
    for (let k = 0; k < 2; k++) g.w32(TIMERS.base + TIMERS.size * (2 + 2 * slot + k) + 4, s8(ticks) >>> 0);
  }
  for (let i = 0; i < 4; i++) {
    const t = TIMERS.base + TIMERS.size * (2 + i);
    const interval = g.u32(t + 4);
    g.w32(t + 8, (g.u32(A.clock) + (i & 1 ? interval >>> 1 : interval)) >>> 0);
  }
}

/** 18e6:0150: every monster looks for the party (run after a step) */
export function noticeAll(g: Game): void {
  for (let i = 0; i < 30; i++) notice(g, mon(i));
}
