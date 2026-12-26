/**
 * The monsters' turn in Lands of Lore: the program's two timers (`0bbc:000a`, each for every other monster) and the
 * state switch `0d6c:189f` with what it calls: standing (`12fc`, `129f`), noticing the party (`0109`), guarding
 * (`13c5`), wandering (`1419`), stepping aside before a blow (`1050`), chasing (`1183`), walking (`089e`, `05f4`,
 * `059d`) and the fall (`1354`). Compared with the program as whole turns in `rules_oracle/turns.py`.
 *
 * The blow itself (`070c:044a` and on) and what a ranged attack sends out are host calls (`monster-blow.ts`,
 * `flying.ts`).
 */
import { direction, dropCarried, monsterAt, moveMonster, room, setState, type MonsterHost, type MonsterMemory } from './monsters.ts';
import { seenFrom } from './floor.ts';
import { view, BLOCKS } from './view-draw.ts';

export interface TurnHost extends MonsterHost {
  /** `0845:046c`: the square's picture changed */
  redraw?(block: number): void;
  /** `13e8:03e9`: a monster opens the door of a block */
  door(block: number): void;
  /** `067a:0401`: the sound of a monster's attack */
  cry?(id: number): void;
  /** a monster strikes: the program goes on with `070c:044a` (not ported) */
  blow?(at: number): void;
  /** a ranged attack of this code goes off; `facing` (of four) is the line in which the party was seen */
  shot?(at: number, code: number, facing: number): void;
}
export type TurnMemory = MonsterMemory;

/** what the turn keeps in the data segment: a save must hold these */
export const TURN_STATE: readonly (readonly [from: number, to: number])[] = [[0x20d3, 0x20d5], [0x247d, 0x2481], [0x3842, 0x3845], [0x4d5e, 0x4d62]];

const PARTY = 0x7fd0, PARTY_X = 0x7fd2, PARTY_Y = 0x7fd4;
const MONSTERS_ON = 0x206b;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const w = (g: TurnMemory, at: number, v: number) => { g.fw8(at, v); g.fw8(at + 1, v >> 8); };
const kindAt = (g: TurnMemory, at: number) => g.f16(at + 0x21);
const flags = (g: TurnMemory, at: number) => g.f16(kindAt(g, at) + 0x3e);
const blockOf = (g: TurnMemory, at: number) => g.f16(at + 5);
type Far = (seg: number, ofs: number) => number;

/** `2313:0000`: the generator of three bytes at DS:3842 */
export function random(g: TurnMemory): number {
  const ds = g.ds;
  let al = ds[0x3842]! >> 1, carry = al & 1;
  al >>= 1;
  for (const at of [0x3844, 0x3843]) { const v = ds[at]!; ds[at] = (v << 1) | carry; carry = v >> 7; }
  carry ^= 1;
  const diff = al - ds[0x3842]! - carry;
  al = diff & 0xff;
  carry = al & 1;
  ds[0x3842] = (carry << 7) | (ds[0x3842]! >> 1);
  return ds[0x3842]! ^ ds[0x3843]!;
}

/** `1aff:02d2`: how far apart two blocks are */
export function apart(a: number, b: number): number {
  const dx = Math.abs((a & 0x1f) - (b & 0x1f)), dy = Math.abs((((a << 3) >> 8) & 0xff) - (((b << 3) >> 8) & 0xff));
  return dx >= dy ? (dy >> 1) + dx : (dx >> 1) + dy;
}

/** `0d6c:0004`: the place one step on in one of the eight directions */
export function ahead(g: TurnMemory, x: number, y: number, dir: number): [number, number] {
  return [(x + g.u16(0x243a + 2 * dir)) & 0x1fff, (y + g.u16(0x244a + 2 * dir)) & 0x1fff];
}

const turn = (g: TurnMemory, at: number, d: number): void => {
  g.fw8(at + 0x17, d);
  if (!(d & 1) || s8(g.f8(at + 0x17)) - 2 * s8(g.f8(at + 0x18)) >= 2) g.fw8(at + 0x18, s8(g.f8(at + 0x17)) >> 1);
};

/** `0d6c:059d`: is there room there for the monster itself? */
export function clearAt(g: TurnMemory, x: number, y: number, at: number): number {
  const state = g.f8(at + 0x14);
  g.fw8(at + 0x14, 0xf);
  const r = room(g, x, y, s8(g.f8(kindAt(g, at) + 1)), 7, flags(g, at) & 0x1000 ? 0x20 : 4);
  g.fw8(at + 0x14, state);
  return r;
}

/** `0d6c:05f4`: the direction of the next step towards a place, or -1 (a door may be opened on the way) */
function steer(g: TurnMemory, at: number, tx: number, ty: number, far: Far, h: TurnHost): number {
  g.w16(0x247f, g.u16(0x247f) + 1);
  if (s16(g.u16(0x247f)) > 10) { g.w16(0x247f, 0); g.w16(0x247d, g.u16(0x247d) ^ 1); }
  const table = g.u16(0x247d) ? 0x246d : 0x245d;
  let si = s8(g.f8(at + 0x17));
  const x = g.f16(at + 7), y = g.f16(at + 9);
  let d = direction(far, x, y, tx, ty);
  if (g.f16(at + 0x19) & 8) d ^= 4;
  const off = (d - si) & 7;
  if (off) si = (off >= 5 ? si - 1 : si + 1) & 7;
  for (let n = 7; n >= 0; n--) {
    si = (si + g.u16(table + 2 * n)) & 7;
    const [nx, ny] = ahead(g, x, y, si);
    const r = clearAt(g, nx, ny, at);
    if (r === 0) return si;
    if (r !== 1 || si & 1 || !(flags(g, at) & 0x80)) continue;
    const b = g.u16(0x4d5e);
    const wall = s8(g.u8((BLOCKS + 10 * b + ((si >> 1) ^ 2)) & 0xffff));
    const of = g.u8((0x531e + wall) & 0xffff);
    if (of & 0x20 && g.f8((0x56 + wall) & 0xffff) === 5) { h.door(b); return -1; }
    if (of & 8) return -1;
  }
  return -1;
}

/** `0d6c:089e`: a step towards the place the monster is making for */
function walk(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  if (flags(g, at) & 0x400) return;
  let d = steer(g, at, g.f16(at + 0xc), g.f16(at + 0xe), far, h);
  if (d !== -1) {
    turn(g, at, d);
    if (s8(g.f8(at + 0x25)) && apart(blockOf(g, at), g.u16(PARTY)) >= 2
      && sight(g, blockOf(g, at), s8(g.f8(at + 0x17)), 3, g.u16(PARTY), far) !== 5 && s8(g.f8(at + 0x27))) return;
  } else {
    if (clearAt(g, g.f16(at + 7), g.f16(at + 9), at) !== 1) return;
    g.w16(0x4d60, g.u16(0x4d60) ^ 4);
    d = g.u16(0x4d60);
    turn(g, at, d);
    d = g.u16(0x4d60);
  }
  const [nx, ny] = ahead(g, g.f16(at + 7), g.f16(at + 9), d);
  moveMonster(g, at, nx, ny, h);
}

/** `0d6c:156b`: from a block, facing `facing`, is the other block in a straight open line within `reach`? The facing
 *  found, or 5 */
function sight(g: TurnMemory, from: number, facing: number, reach: number, to: number, far: Far): number {
  if (s16(apart(from, to)) > reach) return 5;
  const d = direction(far, from & 0x1f, s16(from) >> 5, to & 0x1f, s16(to) >> 5);
  if (d & 1 || ((facing << 1) & 0xffff) !== d) return 5;
  if ((from & 0x1f) !== (to & 0x1f) && (from & 0xffe0) !== (to & 0xffe0)) return 5;
  let b = from;
  for (let i = 0; i < reach; i++) {
    b = g.u16(0x2236 + 2 * facing) + b & 0x3ff;
    if (b === to) return facing;
    if (g.u8((0x531e + s8(g.u8(BLOCKS + 10 * b + (facing ^ 2)))) & 0xffff) & 2) return 5;
    if (g.u16(BLOCKS + 10 * b + 4) & 0x8000) return 5;
  }
  return 5;
}

/** `0d6c:1630`: the ranged attack; true: the turn is spent on it */
function ranged(g: TurnMemory, at: number, far: Far, h: TurnHost): boolean {
  if (!g.f8(at + 0x25)) return false;
  if (s8(g.f8(at + 0x27)) > 0) { g.fw8(at + 0x27, g.f8(at + 0x27) - 1); return false; }
  const seen = sight(g, blockOf(g, at), s8(g.f8(at + 0x18)), 4, g.u16(PARTY), far);
  if (seen === 5) return false;
  const k = kindAt(g, at), count = g.f16(k + 0x44);
  let n: number;
  if (g.f16(k + 0x3e) & 0x10) n = (g.roll(1, count) - 1) & 0xffff;
  else {
    n = s8(g.f8(at + 0x26)) & 0xffff;
    g.fw8(at + 0x26, g.f8(at + 0x26) + 1);
    if (s8(g.f8(at + 0x26)) >= s16(count)) g.fw8(at + 0x26, 0);
  }
  const code = g.f16((k + 2 * ((n + 2) & 0xffff) + 0x42) & 0xffff);
  const gap = apart(blockOf(g, at), g.u16(PARTY));
  if (code & 0xc000) { if (gap > 1) h.shot?.(at, code, seen); }
  else if (!(code & 0x2000)) {
    if (gap >= 2 || (code !== 1 && code !== 3 && code !== 4)) return false;
    if (code === 3) for (let i = 0; i < 30; i++) {
      // the call for help: every monster within six blocks takes up the chase
      if (apart(blockOf(g, monsterAt(i)), blockOf(g, at)) <= 6) setState(g, at, 7, far, h);
    }
    h.shot?.(at, code, seen);
  }
  if (g.f8(at + 0x25) !== 0xff) g.fw8(at + 0x25, g.f8(at + 0x25) - 1);
  g.fw8(at + 0x27, ((8 * g.f16(g.f16(k + 0x14) + 8)) >>> 8));
  return true;
}

/** `0d6c:0109`: does the monster notice the party? It looks along its own facing, four blocks far */
function notice(g: TurnMemory, at: number, far: Far): boolean {
  if (flags(g, at) & 8) return true;
  const mx = (g.f16(at + 7) & 0xff00) | 0x80, my = (g.f16(at + 9) & 0xff00) | 0x80;
  const px = g.u16(PARTY_X), py = g.u16(PARTY_Y);
  let d: number;
  if (flags(g, at) & 1) d = s8(g.f8(at + 0x17)) >> 1;
  else {
    d = direction(far, mx, my, px, py);
    if (!(flags(g, at) & 2) && (s8(g.f8(at + 0x17)) ^ 4) === d) return false;
    d >>= 1;
  }
  const [dx, dy] = seenFrom(mx, my, px, py, d);
  const right = s8(dx >> 8), before = s8(dy >> 8);
  if (before < 0 || before > 3 || Math.abs(right) > before) return false;
  for (let i = 0; i < 18; i++) {
    const b = (blockOf(g, at) + s8(g.u8((0x2083 + d + i) & 0xffff))) & 0x3ff;
    g.w16(0x4d84 + 4 * i, BLOCKS + 10 * b);
    g.w16(0x4d86 + 4 * i, 0x3e2d);
  }
  // the view's own routine for the open columns of a square, and its cache: what the party's view left there counts
  const columns = view({ g: g as never, far, vmp: new Uint16Array(0), shape: () => ({ width: 0, height: 0 }) });
  const [x1, x2] = columns.span((s8(g.u8(0x2459 + before)) + right), 13);
  return x1 < x2;
}

/** `0d6c:0fea`: 0 when the monster has its block to itself and no other stands on the two sides and behind */
function flanked(g: TurnMemory, at: number): boolean {
  const first = (b: number) => { const id = g.u16(BLOCKS + 10 * b + 4); return id & 0x8000 ? id & 0x7fff : 0xffff; };
  const b = blockOf(g, at);
  if (g.f16(at) & 0x8000 || first(b) !== (s8(g.f8(at + 0x16)) & 0xffff)) return true;
  let d = s8(g.f8(at + 0x17)) >> 1;
  for (let i = 0; i < 3; i++) {
    d = (d + 1) & 3;
    if (first((g.u16(0x2236 + 2 * d) + b) & 0x3ff) !== 0xffff) return true;
  }
  return false;
}

/** `0d6c:1050`: stepping to the side before the next blow */
function sidestep(g: TurnMemory, at: number, h: TurnHost): void {
  const place = [g.f16(at + 7), g.f16(at + 9)];
  const axis = (s8(g.f8(at + 0x17)) >> 1) & 1;
  const aligned = !(place[axis]! & 0x7f);
  const wide = s8(g.f8(kindAt(g, at) + 1)) > 0x3f;
  const back = wide || (aligned && !flanked(g, at));
  if (aligned && back) return;
  const up = !!(place[axis]! & 0x80);
  place[axis] = (place[axis]! + (up !== back ? 0x20 : -0x20)) & 0xffff;
  const [x, y] = place as [number, number];
  if (clearAt(g, x, y, at)) return;
  const [right, before] = seenFrom(x, y, g.u16(PARTY_X), g.u16(PARTY_Y), s8(g.f8(at + 0x17)) >> 1);
  if (s16(before) > 0xa0 || Math.abs(s16(right)) > 0x50) return;
  moveMonster(g, at, x, y, h);
}

/** `0d6c:0f1e` up to the blow itself */
function attack(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  h.cry?.(g.f8(kindAt(g, at) + 0x51));
  h.blow?.(at);
  setState(g, at, 8, far, h);
}

/** `0d6c:1183`: chase the party, turn to it, strike */
function chase(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  if (!(g.f16(at + 0x19) & 8)) {
    const px = g.u16(PARTY_X), py = g.u16(PARTY_Y);
    const d = direction(far, g.f16(at + 7) & 0xff00, g.f16(at + 9) & 0xff00, px & 0xff00, py & 0xff00);
    const [right, before] = seenFrom(g.f16(at + 7), g.f16(at + 9), px, py, d >> 1);
    if (s16(before) <= 0xa0 && Math.abs(s16(right)) <= 0x50) {
      if (s8(g.f8(at + 0x17)) === d && s8(g.f8(at + 0x18)) === d >> 1) attack(g, at, far, h);
      else turn(g, at, d);
      return;
    }
  }
  if (g.f16(at + 7) === g.f16(at + 0xc) && g.f16(at + 9) === g.f16(at + 0xe)) {
    turn(g, at, s8(g.f8(at + 0x10)));
    setState(g, at, g.roll(1, 100) <= 50 ? 4 : 3, far, h);
    return;
  }
  walk(g, at, far, h);
}

/** `0d6c:129f`: go back to the post, then face the way it faced */
function idle(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  if (g.f16(at + 7) !== g.f16(at + 0xc) || g.f16(at + 9) !== g.f16(at + 0xe)) { walk(g, at, far, h); return; }
  if (g.f8(at + 0x17) === g.f8(at + 0x10)) return;
  const i = 4 * s8(g.f8(at + 0x18)) + (s8(g.f8(at + 0x10)) >> 1);
  turn(g, at, g.u16((0x241a + 2 * i) & 0xffff) << 1);
}

/** `0d6c:13c5`: waiting until the party is seen or stands next to it */
function guard(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  if (notice(g, at, far)) setState(g, at, 7, far, h);
  for (let d = 0; d < 4; d++) {
    if (((g.u16(0x2236 + 2 * d) + blockOf(g, at)) & 0x3ff) === g.u16(PARTY)) setState(g, at, 7, far, h);
  }
}

/** `0d6c:1419`: wandering about */
function wander(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  const next = (d: number) => ahead(g, g.f16(at + 7), g.f16(at + 9), d);
  if (!g.f8(at + 0x15)) {
    g.fw8(at + 0x17, g.f8(at + 0x17) & 6);
    const [x, y] = next(s8(g.f8(at + 0x17)));
    if (!clearAt(g, x, y, at)) { moveMonster(g, at, x, y, h); return; }
    g.fw8(at + 0x15, g.u8(0x2480 + g.roll(1, 2)));
    g.fw8(at + 0x17, (g.f8(at + 0x17) + g.f8(at + 0x15)) & 6);
    return;
  }
  const bend = s8(g.f8(at + 0x15));
  let number = s8(g.f8(at + 0x16)) & 0xffff;
  let d = (s8(g.f8(at + 0x17)) - bend) & 6;
  for (let tries = 0; ;) {
    const [x, y] = next(d);
    if (!clearAt(g, x, y, at)) {
      moveMonster(g, at, x, y, h);
      turn(g, at, d);
      if (tries) return;
      number = (number + 1) & 0xffff;
      // (the program means to keep the number in the byte's high half: it is lost)
      if (s16(number) > 3) g.fw8(at + 0x15, 0);
      return;
    }
    d = (d + s8(g.f8(at + 0x15))) & 6;
    if (++tries >= 7) { setState(g, at, 3, far, h); return; }
  }
}

/** `070c:05fa`: the fallen monster leaves the level */
export function fall(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  setState(g, at, 14, far, h);
  dropCarried(g, at, h);
  h.redraw?.(blockOf(g, at));
  // `2d1b:005c`: a square with a bare first wall keeps the trace
  const b = blockOf(g, at), record = BLOCKS + 10 * b, wall = s8(g.u8(record));
  if (!g.u8((0x53be + wall) & 0xffff) && !g.u8((0x536e + wall) & 0xffff) && !(g.u8(record + 9) & 0x40) && !(flags(g, at) & 0x1000)) {
    g.ds[(record + 9) & 0xffff]! |= 0x80;
  }
  moveMonster(g, at, 0, 0, h);
}

/** `0d6c:189f`: one monster's turn */
export function monsterTurn(g: TurnMemory, at: number, far: Far, h: TurnHost): void {
  const stateNow = () => s8(g.f8(at + 0x14));
  if (stateNow() > 14) return;
  const what = s8(g.u8((0x2483 + stateNow()) & 0xffff));
  const count = s8(g.f8(at + 0x1f));
  g.fw8(at + 0x1f, g.f8(at + 0x1f) + 1);
  const k = kindAt(g, at);
  if (count < s8(g.f8(k + 0x3c)) && !(what & 4)) return;
  g.fw8(at + 0x1f, 0);
  if (g.f16(k + 0x3e) & 0x40) {
    w(g, at + 0x1d, g.f16(at + 0x1d) + g.roll(1, 8));
    if (s16(g.f16(at + 0x1d)) > s16(g.f16(k + 0x3a))) w(g, at + 0x1d, g.f16(k + 0x3a));
  }
  if (g.f16(at + 0x19) & 8) { w(g, at + 0xc, g.u16(PARTY_X)); w(g, at + 0xe, g.u16(PARTY_Y)); }
  if ((what & 2 && notice(g, at, far)) || (what & 1 && g.f16(at + 0x19) & 0x10)) setState(g, at, 7, far, h);
  const redraw = () => h.redraw?.(blockOf(g, at));
  if (stateNow() !== 11 && stateNow() !== 14 && !(random(g) & 3)) { g.fw8(at + 0xb, (g.f8(at + 0xb) + 1) & 0xf); redraw(); }
  const countDown = () => { g.fw8(at + 0x15, g.f8(at + 0x15) - 1); return s8(g.f8(at + 0x15)); };
  switch (stateNow()) {
    case 0: case 1:
      if (g.f16(at + 0x19) & 0x10) {
        for (let i = 0; i < 30; i++) if (g.f8(monsterAt(i) + 0x14) === 1) setState(g, monsterAt(i), 7, far, h);
      } else if (stateNow() === 1) idle(g, at, far, h);
      break;
    case 2: idle(g, at, far, h); break;
    case 3: guard(g, at, far, h); break;
    case 4: wander(g, at, far, h); break;
    case 5:
      g.w16(0x20d3, 1);
      if (countDown() <= 0
        || ((Math.abs(s16(g.u16(PARTY_X) - g.f16(at + 7))) + Math.abs(s16(g.u16(PARTY_Y) - g.f16(at + 9)))) & 0xffff) > 0x100
        || g.f16(at + 0x19) & 8) setState(g, at, 7, far, h);
      else sidestep(g, at, h);
      break;
    case 6: if (countDown() <= 0) setState(g, at, 7, far, h); break;
    case 7:
      if (!ranged(g, at, far, h)) chase(g, at, far, h);
      redraw();
      break;
    case 8: {
      g.fw8(at + 0x15, g.f8(at + 0x15) + 1);
      if (s8(g.f8(at + 0x15)) > 2) {
        setState(g, at, 5, far, h);
        const pace = g.f16(g.f16(kindAt(g, at) + 0x14) + 8);
        g.fw8(at + 0x15, pace ? Math.floor(0x800 / pace) : 0);
        const difficulty = (g.u16(0x7fda) & 0x30) >> 4;
        g.fw8(at + 0x15, (((s8(g.f8(at + 0x15)) & 0xffff) * g.f16(0x38 + 2 * difficulty)) >>> 8));
      }
      redraw();
      break;
    }
    case 9:
      if (!countDown()) { setState(g, at, 7, far, h); w(g, at + 0x19, g.f16(at + 0x19) & 0xfff7); }
      else chase(g, at, far, h);
      break;
    case 12:
      g.fw8(at + 0x15, g.f8(at + 0x15) + 1);
      redraw();
      if (s8(g.f8(at + 0x15)) > 13) h.blockScript(0x404, 0xffff, s8(g.f8(at + 0x16)) & 0xffff);
      break;
    case 13:
      g.fw8(at + 0x15, g.f8(at + 0x15) + 1);
      if (s8(g.f8(at + 0x15)) > 2) fall(g, at, far, h);
      redraw();
      break;
    case 14: w(g, at + 0x1b, 0); return;
  }
  const hit = g.f16(at + 0x1b);
  if (hit) {
    w(g, at + 0x1b, hit & 0x8000 ? hit & 0x7fff : 0);
    redraw();
  }
  w(g, at + 0x19, g.f16(at + 0x19) & 0xffef);
}

/** `0bbc:000a`: a timer's run, every other monster from `first` */
export function monsterTimer(g: TurnMemory, first: number, far: Far, h: TurnHost): void {
  if (!g.u16(MONSTERS_ON)) return;
  for (let i = first; i < 30; i += 2) monsterTurn(g, monsterAt(i), far, h);
}

/** the program's timer records 1 and 2 (DS:2298): a period of 6 of its 60 Hz ticks, the second three ticks later */
export const MONSTER_TIMERS = { period: 6, first: [0, 3] } as const;

/** `58bb:00f9`: a level starts with all thirty records empty, in a state the turn passes over */
export function clearMonsters(g: TurnMemory): void {
  for (let i = 0; i < 30; i++) {
    for (let n = 0; n < 0x2e; n++) g.fw8(monsterAt(i) + n, 0);
    g.fw8(monsterAt(i) + 0x14, 0x10);
  }
}
