/**
 * The script functions that the later levels add, and the monsters' breath (attack code 4). Compared with the program
 * in `rules_oracle/scripts29.py`. What a function has done by other ported routines goes through the host.
 */
import type { EmcState } from './emc.ts';
import type { LolRules } from './rules.ts';

export interface ScriptHost {
  /** `067a:0401`: an effect for the party; 0xffff stops one */
  sound(id: number): void;
  /** `067a:02f5`: an effect from a square */
  soundAt(id: number, block: number): void;
  /** `07bc:0367` */
  unlink(item: number, block: number): void;
  /** `0845:155d` */
  crush(block: number): void;
  /** `130a:0360` */
  setWall(block: number, side: number, wall: number): void;
  /** `070c:00cf` */
  experience(member: number, skill: number, amount: number): void;
  /** a byte of an item kind's 13-byte record */
  kindByte(kind: number, at: number): number;
  /** `0845:06f8` and the printer: a line with the numbers it takes */
  message(string: number, args: number[]): void;
  /** one turn of the movement pad */
  turn(dir: 'left' | 'right'): void;
  /** the program starts its closing program */
  finale(): void;
}

const MEMBERS = 0x362d, RECORD = 0x82, ITEMS = 0x1cfd, MONSTERS = 0x15fa, BLOCKS = 0x8203, ROW = 0x7fe6, DIR = 0x7fdf;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const member = (m: number) => MEMBERS + RECORD * m;

/** the champion whose place in the party picks the sound (functions 29 and 174): -1 when there is none */
function championSound(g: LolRules, byPlace: number): number {
  for (let m = 0; m < 4; m++) {
    if (g.f16(member(m)) & 1 && s16(g.f16(member(m) + 0x0e)) < 0) return m === 0 ? byPlace : 0xffff;
  }
  return 0xffff;
}

/** `130a:0d2b` (script function 165): where a thing of a kind is. The row answers 0; the members are searched only
 *  when no member is named (with one named the program looks at nobody) */
function whoHas(g: LolRules, row: number, who: number, kind: number): number {
  const kindOf = (item: number) => g.f16(ITEMS + 16 * item + 0x0c);
  if (!row) for (let i = 0; i < 0x30; i++) { const item = g.u16(ROW + 2 * i); if (item && kindOf(item) === kind) return 0; }
  if (who !== 0xffff) return 0xffff;
  for (let m = 0; m < 4; m++) {
    if (!(g.f16(member(m)) & 1)) continue;
    for (let slot = 0; slot < 11; slot++) { const item = g.f16(member(m) + 0x50 + 2 * slot); if (item && kindOf(item) === kind) return m; }
  }
  return 0xffff;
}

/** `0fbe:2922` (script function 136): the next thing on a square that lies at a place. DS:2794 is the cursor. The
 *  program follows the *block table* by the thing's number, not the thing's own link: kept as it is */
function thingAt(g: LolRules, block: number, x: number, y: number, restart: number): number {
  const list = (n: number) => g.u16((0x8207 + 10 * n) & 0xffff);
  const low = (v: number) => (v === 0xffff ? v : v & 0xff);
  const wantX = low(x), wantY = low(y);
  let cursor = g.u16(0x2794);
  cursor = list(restart || cursor === 0xffff ? block : cursor);
  g.w16(0x2794, cursor);
  for (let n = 0; cursor && n < 500; n++) {
    if (!(cursor & 0x8000)
      && (wantX === 0xffff || (g.f16(ITEMS + 16 * cursor + 7) & 0xff) === wantX)
      && (wantY === 0xffff || (g.f16(ITEMS + 16 * cursor + 9) & 0xff) === wantY)) return cursor;
    cursor = list(cursor & 0x7fff);
    g.w16(0x2794, cursor);
  }
  return 0;
}

/** the breath (`2da0:002a`, attack code 4): every member present in turn from a random one on. The program
 *  asks whether the member of a counter that runs past the party is present and hurts another: kept as it is */
export function breath(g: LolRules, h: { roll(times: number, sides: number): number; sound(id: number): void; hurt(member: number, damage: number, by: number, skill: number, type: number): void }): void {
  g.w16(0x20d3, 1);
  h.sound(0x94);
  h.sound(0xac);
  const damage = (s8(g.u8(0x7fe5)) + 10) & 0xffff;
  let at = h.roll(1, 4) - 1;
  for (let n = 0; n < 4; n++) {
    const here = g.f16(member(at)) & 1;
    at++;
    if (!here) { at %= 4; continue; }
    h.hurt(n, damage, 0x8000, 2, 0x86);
  }
}

/** `1aff:03b4`: a point of a square (0 to 255 each way) as seen from side `dir` */
export function turnedPoint(x: number, y: number, dir: number): [number, number] {
  if (!dir) return [x, y];
  if (dir & 1) [x, y] = [y, x];
  if (dir !== 1) y = (0x100 - y) & 0xffff;
  if (dir !== 3) x = (0x100 - x) & 0xffff;
  return [x, y];
}

/** null for a number that is not one of these */
export function scriptNative(g: LolRules, k: number, e: EmcState, h: ScriptHost): number | null {
  switch (k) {
    case 10: case 22: case 86: return 1;                  // the grid and the wall set's files, taken out at export
    case 29: h.sound(championSound(g, 0x88)); return 1;
    case 174: h.sound(e.arg(0) === 1 ? 0xffff : championSound(g, 0x36)); return 1;   // with a shake of the view
    case 50: {                                           // `0fbe:0fe7`: has a member a thing of use 0 or 2 in places 0 to 3?
      for (let m = 0; m < 4; m++) {
        if (!(g.f16(member(m)) & 1)) continue;
        for (let slot = 0; slot < 4; slot++) {
          const item = g.f16(member(m) + 0x50 + 2 * slot);
          if (!item) continue;
          const use = h.kindByte(g.f16(ITEMS + 16 * item + 0x0c), 7);
          if (use === 0 || use === 2) return 1;
        }
      }
      return 0;
    }
    case 51: {                                           // `0fbe:313b`: the automap's mark of a square
      const at = BLOCKS + 10 * e.arg(0) + 9;
      g.w8(at, e.arg(1) ? (g.u8(at) & 0xef) | 0x20 : g.u8(at) & 0xdf);
      return 1;
    }
    // the colours fade out (57) or in (58, 166): the fade is not shown, the word that says which is kept
    case 57: g.w16(0x20d5, 1); return 1;
    case 58: case 166: g.w16(0x20d5, 0); return 1;
    case 96: h.soundAt(e.arg(0), e.arg(1) === 0xffff ? g.u16(0x7fd0) : e.arg(1)); return 1;
    case 101: h.crush(e.arg(0)); return 1;
    case 105: h.finale(); return 0;
    case 107: {                                          // `2d2c:00c5`: the lamp's level; the old one comes back
      const old = s8(g.u8(0x81dc)) & 0xffff;
      g.w8(0x81dc, e.arg(0));
      return old;
    }
    case 121: h.message(e.arg(0), [1, 2, 3, 4, 5, 6, 7].map(i => e.arg(i))); return 1;
    case 131: {                                          // `0fbe:2725`: how many monsters carry one of the tags
      let mask = 0;
      for (let i = 0; i < 16 && e.arg(i) !== 0xffff; i++) mask = (mask | (1 << (e.arg(i) & 31))) & 0xffff;
      let n = 0;
      for (let i = 0; i < 30; i++) {
        const a = MONSTERS + 0x2e * i;
        if (mask & ((1 << (g.f8(a + 0x20) & 31)) & 0xffff) && s8(g.f8(a + 0x14)) < 14) n++;
      }
      return n;
    }
    case 132: {                                          // `0fbe:2798`: a wall takes the next of a list of numbers
      const n = e.arg(3);
      if (n && n <= 0x61) h.setWall(e.arg(0), e.arg(1), e.arg(4 + (e.arg(2) % n)));
      return 0;
    }
    case 134: g.w16(0x4be0, e.arg(0)); return e.arg(0);
    case 136: return thingAt(g, e.arg(0), e.arg(1), e.arg(2), e.arg(3));
    case 137: h.unlink(e.arg(0), e.arg(1)); return 1;
    case 140: case 141: {                                // `2d5f:009d` / `00a2`: a scene takes the panels and gives them back
      const a = e.arg(0);
      if (k === 141) {
        if (!g.f8(0x46)) return 1;
        g.fw8(0x45, a);
        if (g.f8(0x45)) g.w16(0x7fd6, g.u16(0x7fd6) & 0xfffd);
        else if (g.u8(0x81fe)) g.w16(0x7fd6, g.u16(0x7fd6) & 0xfffd);
        g.fw8(0x46, 0);
        return 1;
      }
      if (a) g.w16(0x7fd6, g.u16(0x7fd6) | 2);
      else if (g.u8(0x81fe)) g.w16(0x7fd6, g.u16(0x7fd6) | 2);
      g.fw8(0x45, a);
      g.fw8(0x46, 1);
      return 1;
    }
    case 151: {                                          // `0fbe:2a97`: the monster of that number on a square, or the first
      const wanted = e.arg(1) | 0x8000;
      let id = g.u16((0x8207 + 10 * e.arg(0)) & 0xffff);
      for (let n = 0; id & 0x8000 && n < 40; n++) {
        if (wanted === 0xffff || id === wanted) return id & 0x7fff;
        id = g.f16((MONSTERS + 0x2e * (id & 0x7fff)) & 0xffff);
      }
      return 0xffff;
    }
    case 153: {                                          // `0fbe:2ba4`: a point of a square as seen from a side
      const [x, y] = turnedPoint(e.arg(0), e.arg(1), e.arg(2));
      return e.arg(3) ? x : y;
    }
    case 157: {                                          // `0fbe:2c12`: the members present, one a call
      let i = e.arg(0) ? 0 : (g.u16(0x2796) + 1) & 0xffff;
      for (; s16(i) < 4; i++) {
        g.w16(0x2796, i);
        if (g.f16(member(i)) & 1) return i;
      }
      g.w16(0x2796, i);
      return 0xffff;
    }
    case 160: {                                          // `0fbe:2cf4`: one thing of a kind is taken from the party
      const kind = e.arg(0), kindOf = (item: number) => g.f16(ITEMS + 16 * item + 0x0c);
      for (let i = 0; i < 0x30; i++) {
        const item = g.u16(ROW + 2 * i);
        if (item && kindOf(item) === kind) { g.w16(ROW + 2 * i, 0); return 1; }
      }
      for (let m = 0; m < 4; m++) {
        if (!(g.f16(member(m)) & 1)) continue;
        for (let slot = 0; slot < 11; slot++) {
          const at = member(m) + 0x50 + 2 * slot, item = g.f16(at);
          if (item && kindOf(item) === kind) { g.fw8(at, 0); g.fw8(at + 1, 0); return 1; }
        }
      }
      return 0;
    }
    case 163: {                                          // `0fbe:2e01`: a byte of an animation's slot, taken once
      const at = 0x4ef4 + 0xb5 * e.arg(0), v = s8(g.u8(at)) & 0xffff;
      g.w8(at, 0xff);
      return v;
    }
    case 165: return whoHas(g, e.arg(0), e.arg(1), e.arg(2));
    case 168: return s8(g.u8(0x7fe3)) & 0xffff;
    case 175: {                                          // `2d5f:00d4`: experience up to the next level of a skill
      const m = e.arg(0), skill = e.arg(1), dword = (a: number) => g.f16(a) | (g.f16(a + 2) << 16);
      const level = () => s8(g.f8(member(m) + 0x66 + skill)), was = level();
      h.experience(m, skill, (dword((4 * was) & 0xffff) - dword(member(m) + 0x6c + 4 * skill)) | 0);
      return (level() - was) & 0xffff;
    }
    case 183: return g.newBlock(e.arg(0), e.arg(1));
    case 186:                                            // `2d5f:0138`: the pointer's shape, and its bit
      g.w16(0x806a, e.arg(0) === 1 ? g.u16(0x806a) | 0x200 : g.u16(0x806a) & 0xfdff);
      return 1;
    case 4: {                                            // the numbers from 10 (`130a:0001`): turn to face a side
      const n = e.sarg(0);
      if (n < 10) return null;
      let turns = s16(n - 10 - g.u16(DIR));
      if (Math.abs(turns) > 2) turns = s16(-(turns ^ 2));
      for (; turns > 0; turns--) h.turn('right');
      for (; turns < 0; turns++) h.turn('left');
      return 1;
    }
    default: return null;
  }
}
