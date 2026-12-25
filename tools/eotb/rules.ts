/**
 * Eye of the Beholder (DOS) rules, ported from the user's own `EOB.EXE` (never from another reimplementation):
 * random numbers, party movement, passability, doors, wall clicks. Every function works on a byte image of the
 * game's data segment at the game's own offsets and is checked against the original code under Unicorn
 * (`rules_oracle/`, `__tests__/rules.test.ts`): same memory writes, same calls out, same result.
 * Calls into code that is not ported (graphics, sound, text, items, monsters, characters) go to the `Host`.
 * The script interpreter is in `script.ts`.
 */

/** offsets in the data segment (from disassembly of EOB.EXE; docs/eotb/dosvga/game-rules.md) */
export const A = {
  blocks: 0xb894,          // 1024 x 9: walls[4], flags u8, items u16, script offset u16
  dirStep: 0x1790,         // s8[4]: block offset per direction N E S W
  dirSide: 0x547e,         // s8[4]: side of the target block that faces a party moving in this direction
  wallVmp: 0x1879, wallShape: 0x18bf, wallSpecial: 0x1905, wallFlags: 0x194b, wallCount: 70,
  level: 0xfbc8, party: 0xfbca, dir: 0xfbcc, visited: 0xfbd0, levelFlags: 0xfbd4, globalFlags: 0xfc04,
  seed: 0x8784, clock: 0x8492,
  doorTimer: 0x5c68,       // timer 12: +4 interval, +8 due, +0xc block, +0xe direction, +0xf on
  redraw: 0xdf4c, redrawView: 0xefb2, clickFlags: 0xefd2, visibleBlocks: 0xa9c8,
  monsters: 0x8a82, chars: 0xf580, objects: 0xdd2c, items: 0x8dd2,
} as const;

/**
 * Where a game keeps what movement, turning, passability and the dice read, and how its records are laid out. The
 * default is the first game's; the second's is `tools/eotb2/remake/rules.ts`.
 */
export interface Profile {
  blocks: number; blockSize: number; dirStep: number;
  /** table of the side that meets a party moving in a direction; null: the direction xor 2 */
  dirSide: number | null;
  wallFlags: number; party: number; dir: number; seed: number; diceDivisor: number; redraw: number; redrawView: number;
  /** the item records (14 bytes each), the offset of a block record's item list, the current level's word */
  items: number; blockItems: number; level: number;
}
export const EOB1_PROFILE: Profile = {
  blocks: A.blocks, blockSize: 9, dirStep: A.dirStep, dirSide: A.dirSide, wallFlags: A.wallFlags,
  party: A.party, dir: A.dir, seed: A.seed, diceDivisor: 0x7fff, redraw: A.redraw, redrawView: A.redrawView,
  items: 0x8dd0, blockItems: 5, level: A.level,
};

/** calls into code that is not ported: a name and the 16-bit arguments the original pushes; the result is AX */
export interface Host { call(name: string, args: number[]): number }

export class Game {
  readonly d: Uint8Array;                 // the 64 KiB data segment
  script: Uint8Array = new Uint8Array(0); // the current level's decompressed .INF
  readonly host: Host;
  /** the segments the original would have: they appear only in the arguments of calls */
  readonly dsSeg = 0x312e;
  readonly scriptSeg = 0x8000;
  readonly p: Profile;
  constructor(host: Host, d: Uint8Array = new Uint8Array(0x10000), p: Profile = EOB1_PROFILE) { this.host = host; this.d = d; this.p = p; }

  u8(a: number) { return this.d[a & 0xffff]; }
  s8(a: number) { return (this.d[a & 0xffff] << 24) >> 24; }
  u16(a: number) { return this.u8(a) | (this.u8(a + 1) << 8); }
  s16(a: number) { return (this.u16(a) << 16) >> 16; }
  u32(a: number) { return (this.u16(a) | (this.u16(a + 2) << 16)) >>> 0; }
  w8(a: number, v: number) { this.d[a & 0xffff] = v & 0xff; }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  w32(a: number, v: number) { this.w16(a, v); this.w16(a + 2, v >>> 16); }
  call(name: string, ...args: number[]) { return this.host.call(name, args.map(v => v & 0xffff)) & 0xffff; }

  // ---- blocks ----
  block(b: number) { return (this.p.blocks + this.p.blockSize * b) & 0xffff; }
  wall(b: number, side: number) { return this.u8(this.block(b) + side); }
  blockFlags(b: number) { return this.u8(this.block(b) + 4); }
  /** wall property byte; wall numbers are read as signed bytes by the game */
  flagsOf(wall: number) { return this.u8(this.p.wallFlags + ((wall << 24) >> 24)); }

  // ---- random numbers (Borland rand, 1000:55b7) ----
  rand(): number {
    const s = (BigInt(this.u32(this.p.seed)) * 0x15a4e35n + 1n) & 0xffffffffn;
    this.w32(this.p.seed, Number(s));
    return Number(s >> 16n) & 0x7fff;
  }
  /** 182c:0458: `times` rolls of 1..pips plus `bonus`, all signed bytes; 0 rolls when times or pips is not positive */
  roll(times: number, pips: number, bonus: number): number {
    times = (times << 24) >> 24; pips = (pips << 24) >> 24; bonus = (bonus << 24) >> 24;
    let sum = 0;
    if (times > 0 && pips > 0) for (let i = 0; i < times; i++) {
      let r = (Math.trunc((this.rand() * pips) / this.p.diceDivisor) + 1);
      if (pips < r) r -= pips;
      sum = (sum + r) & 0xffff;
    }
    return (sum + bonus) & 0xffff;
  }

  // ---- movement ----
  /** 1d20:009a: the neighbouring block on the 32 x 32 torus */
  step(block: number, dir: number) { return (block + this.s8(this.p.dirStep + dir)) & 0x3ff; }
  /** the side of the block entered that faces a party moving towards `dir` */
  sideMet(dir: number) { return this.p.dirSide === null ? dir ^ 2 : this.s8(this.p.dirSide + dir); }
  /** 1d20:0040: the block the party would move to from `block` towards `dir`, or 0xffff when it may not */
  passable(block: number, dir: number): number {
    const t = this.step(block, dir);
    const w = this.wall(t, this.sideMet(dir));
    if (!(this.flagsOf(w) & 1)) return 0xffff;
    if (this.blockFlags(t) & 7) return 0xffff;   // monsters on the block
    return t;
  }
  /** 1acd:04f8 / 0529 / 05ba / 05ff: one step relative to the party's facing; true when it moved */
  move(how: 'forward' | 'back' | 'left' | 'right', run: (block: number, flags: number) => void): boolean {
    const d = this.u16(this.p.dir);
    const dir = how === 'forward' ? d & 0xff
      : how === 'back' ? (d + 2) % 4
        : how === 'left' ? ((((d - 1) << 16) >> 16) < 0 ? 3 : d - 1)
          : (d + 1) % 4;
    const t = this.passable(this.u16(this.p.party), (dir << 24) >> 24);
    if (t === 0xffff) { this.blocked(); return false; }
    this.moveTo(t, run);
    return true;
  }
  /** 1acd:0008 */
  blocked() { this.call('print', 0x3752, this.dsSeg); this.call('sound', 0x1d); this.call('2aad:0480'); }
  /** 222e:0001: the party leaves its block (script flag 2) and enters the new one (flag 1) */
  moveTo(block: number, run: (block: number, flags: number) => void) {
    this.call('monsters.update');
    const old = this.u16(A.party);
    this.w16(A.party, block);
    run(old, 2);
    run(block, 1);
    this.call('monsters.update');
    this.w16(0xf540, this.u16(0xf540) + 1);
    this.w8(A.redrawView, 0xff);
    this.w8(A.redraw, 1);
    this.call('print', 0x5ab5, this.dsSeg);
    this.call('2414:0d63');
  }
  /** 1acd:056c / 0593 */
  turn(how: 'left' | 'right') {
    if (how === 'left') {
      this.w16(A.dir, this.u16(A.dir) - 1);
      this.w8(A.redrawView, 0xff);
      if (this.s16(A.dir) < 0) this.w16(A.dir, 3);
    } else {
      this.w16(A.dir, this.u16(A.dir) + 1);
      this.w8(A.redrawView, 0xff);
      this.w16(A.dir, this.s16(A.dir) % 4);
    }
    this.w8(A.redraw, 1);
  }

  // ---- doors ----
  /** which side of a door block carries the door: 0 (north/south) or 1 */
  private doorSide(b: number) { return this.flagsOf(this.wall(b, 0)) & 8 ? 0 : 1; }
  /** 2414:055b: (re)arm a timer with an argument block and a value */
  private armTimer(block: number, value: number) {
    const t = A.doorTimer;
    this.w8(t + 0xf, 1);
    this.w32(t + 8, (this.u32(A.clock) + this.u32(t + 4)) >>> 0);
    this.w16(t + 0xc, block);
    this.w8(t + 0xe, value);
  }
  private startDoor(block: number, value: number) { this.armTimer(block, value); this.doorStep(block); this.armTimer(block, value); }
  /** 2414:03b4, the door timer: one animation step (both faces) until the wall is fully open (0x10) or closed (0x20) */
  doorStep(block: number) {
    const dir = this.s8(A.doorTimer + 0xe);
    const side = this.doorSide(block);
    let f = this.flagsOf(this.wall(block, side));
    if ((dir === -1 && f & 0x20) || (dir === 1 && f & 0x10)) {   // 2414:05a4: timer off
      this.w8(A.doorTimer + 0xf, 0);
      this.w32(A.doorTimer + 8, (this.u32(A.clock) + this.u32(A.doorTimer + 4)) >>> 0);
      return;
    }
    const p = this.block(block) + side;
    this.w8(p, this.u8(p) + dir);
    this.w8(p + 2, this.u8(p + 2) + dir);
    f = this.flagsOf(this.u8(p));
    this.call('sound.door', f & 0x20 ? 5 : dir === -1 ? 4 : 3);
    for (let i = 0; i < 15; i++) if (this.u16(A.visibleBlocks + 2 * i) === block) { this.w8(A.redraw, 1); break; }
  }
  private doorBusy() { return this.u8(A.doorTimer + 0xf) !== 0; }
  /** 222e:0154 */
  openDoor(block: number) {
    if (this.doorBusy()) { if (this.u16(A.doorTimer + 0xc) === block) this.w8(A.doorTimer + 0xe, 1); return; }
    const side = this.doorSide(block);
    if (this.flagsOf(this.wall(block, side)) & 1) return;
    this.startDoor(block, 1);
  }
  /** 222e:01d9: not while a monster stands in the door */
  closeDoor(block: number) {
    if (this.blockFlags(block) & 7) return;
    if (this.doorBusy()) { if (this.u16(A.doorTimer + 0xc) === block) this.w8(A.doorTimer + 0xe, 0xff); return; }
    const side = this.doorSide(block);
    if (!(this.flagsOf(this.wall(block, side)) & 1)) return;
    this.startDoor(block, 0xff);
  }
  /** 222e:0271; `side` 0xffff = find the door side */
  toggleDoor(block: number, side: number) {
    if (this.doorBusy()) {
      if (this.u16(A.doorTimer + 0xc) === block) this.w8(A.doorTimer + 0xe, -this.s8(A.doorTimer + 0xe));
      return;
    }
    if (side === 0xffff) side = this.doorSide(block);
    const dir = this.flagsOf(this.wall(block, side)) & 1 ? -1 : 1;
    if (dir === -1 && this.blockFlags(block) & 1) return;
    this.startDoor(block, dir);
  }
}

// ---- clicks on the wall in front (222e:0933 -> 0896 -> handler by the wall's special type) ----
type Run = (block: number, flags: number) => void;

/**
 * 222e:0055, the pointer test of a wall's decoration: is (mx, my) on any picture of the chain that starts at the
 * 1-based record `first`? `size` gives a shape's width in 8-pixel columns and its height in rows.
 */
export function decorationHit(g: Game, first: number, mx: number, my: number, size: (shape: number) => { w: number; h: number } | undefined): boolean {
  let i = (first << 24) >> 24;
  for (let n = 0; i > 0 && n < 80; n++) {
    const rec = 0xe06a + 52 * (i - 1), sz = size(g.u8(rec + 1));
    if (sz) {
      const w = sz.w * 8 + 6, h = sz.h + 6, y = g.s16(rec + 0x22) - 3;
      let x = g.s16(rec + 0xe) - 3;
      if (g.u8(rec + 0xb) & 1) x = 0xb0 - x - w;
      if (mx >= x && mx <= x + w && my >= y && my <= y + h) return true;
    }
    i = g.s8(rec + 0xa);
  }
  return false;
}

/** 222e:0055: script-only clicks (flags 0x40) need the pointer on the decoration; other callers always hit */
const onShape = (g: Game) => g.u16(A.clickFlags) !== 0x40 || g.call('hit') !== 0;

function wallScript(g: Game, block: number, side: number, delta: number, run: Run): number {
  if (!onShape(g)) return 0;
  if (delta) {
    const p = g.block(block) + side;
    g.w8(p, g.u8(p) + delta);
    g.w8(A.redraw, 1);
  }
  run(block, g.u16(A.clickFlags));
  return 1;
}
/** 222e:0847: a closed door without a button */
function stuckDoor(g: Game, block: number, side: number): number {
  if (g.call('hit.door') !== 0 && g.flagsOf(g.wall(block, side)) & 0x20) { g.call('print', 0x5b78, g.dsSeg); return 1; }
  return 0;
}
/** 222e:0325: the strongest member on their feet tries the door; the block opens if a die does not pass the strength's number */
export function forceDoor(g: Game, block: number, side: number): number {
  if (g.call('hit') === 0 && g.u16(A.clickFlags) === 0x40) return 0;
  const chr = (c: number) => A.chars + 0xf3 * c, str = (c: number) => g.s8(chr(c) + 0xd), pct = (c: number) => g.s8(chr(c) + 0xf);
  let best = -1;
  for (let c = 0; c < 6; c++) {
    if (!(g.u8(chr(c) + 1) & 1) || g.s8(chr(c) + 0x1b) <= 0) continue;
    // as compiled the newcomer's strength is taken with the standing one's percentage
    if (best < 0 || !(str(best) + pct(best) > str(c) + pct(best))) best = c;
  }
  if (best < 0) return 1;                                       // the program builds the line and does not show it
  if (((g.roll(1, 20, 0) << 16) >> 16) <= g.s16(0x59b0 + 2 * g.s8(chr(best) + 0xd))) {
    g.call('print', 0x5ada, g.dsSeg);
    const at = g.block(block), open = g.u8(at + side) === 0x1e ? 8 : 0x12;
    g.w8(at + side, open);
    g.w8(at + (side ^ 2), open);
    g.openDoor(block);
  } else g.call('print', 0x5b0b, g.dsSeg);
  return 1;
}
/** handlers by special type (the game's table at DS:5a18, types 1..10) */
export const WALL_HANDLERS: Record<number, (g: Game, block: number, side: number, run: Run) => number> = {
  1: (g, b, s) => {   // 222e:04ca door button
    const hit = g.call('hit') !== 0;
    if (!hit && g.u16(A.clickFlags) === 0x40) return stuckDoor(g, b, s);
    g.toggleDoor(b, s);
    g.call('sound', 6);
    return 1;
  },
  2: (g, b, s, run) => wallScript(g, b, s, 0, run),    // 222e:05df switch: run the block's script
  3: (g, b, s, run) => wallScript(g, b, s, 1, run),    // 222e:0620 switch: next wall picture, then script
  4: (g, b, s, run) => wallScript(g, b, s, -1, run),   // 222e:0678 switch: previous wall picture, then script
  5: forceDoor,
  6: (g, b, s) => stuckDoor(g, b, s),
};

/** 222e:0933: click on the wall ahead of the party. Special type 10 (niche) is the host's (`items.nicheClick`). */
export function clickWall(g: Game, run: Run): number {
  g.w16(A.clickFlags, 0x40);
  const dir = g.u16(A.dir);
  return hitWall(g, g.step(g.u16(A.party), (dir << 24) >> 24), dir, run);
}

/** 222e:0896: the wall face that looks back along `dir`, hit with the click flags already set (a hand, a thing in flight) */
export function hitWall(g: Game, b: number, dir: number, run: Run): number {
  const side = (dir ^ 2) & 0xffff;
  const wall = g.s8(g.block(b) + side);
  const type = g.s8(A.wallSpecial + wall);
  if (!type) return 0;
  const mask = ((g.blockFlags(b) & 0xf8) >> 3) | 0xe0;
  if (!(g.u16(A.clickFlags) & mask) || type - 1 < 0) return 0;
  const h = WALL_HANDLERS[type];
  const r = h ? h(g, b, side, run) : g.call(`wall.special${type}`, b, side);
  g.w16(A.clickFlags, 0);
  g.w8(A.redraw, 1);
  return r;
}
