/**
 * The level script interpreter of `EOB.EXE` (run 222e:1da8, 26 opcodes, table DS:5a4d), ported from the
 * disassembly and checked against the original under Unicorn. Opcodes are negative bytes 0xFF..0xE6; any other
 * byte is skipped. Operand layouts: docs/eotb/dosvga/game-rules.md section 4.
 */
import { A, type Game } from './rules.ts';

/** cursor into the current level script */
export class Ptr {
  private readonly g: Game;
  off: number;
  constructor(g: Game, off: number) { this.g = g; this.off = off; }
  u8() { const v = this.g.script[this.off] ?? 0; this.off = (this.off + 1) & 0xffff; return v; }
  s8() { return (this.u8() << 24) >> 24; }
  u16() { const a = this.u8(); return a | (this.u8() << 8); }
  peek() { return this.g.script[this.off] ?? 0; }
}

export type Op = (g: Game, p: Ptr) => void;

const list = (g: Game, b: number) => (g.block(b) + 5) & 0xffff;    // the block's item list head
const ABORT = 0xa9ec, DEPTH = 0xf50e, RETSTACK = 0xf444, SCRIPTBLOCK = 0xb800, TRIGGER = 0xfb36;
const EVSTACK = 0xa95c, EVSP = 0xa9ee;
const char = (i: number) => A.chars + 0xf3 * i;
const bit = (n: number) => (n < 32 ? (1 << n) >>> 0 : 0);

function setAllWalls(g: Game, b: number, v: number) { for (let s = 0; s < 4; s++) g.w8(g.block(b) + s, v); }

/** eval operators: (second, top) -> 0/1 */
export const EVAL_OPS: Record<number, (a: number, b: number) => boolean> = {
  [-1]: (a, b) => a === b, [-2]: (a, b) => a !== b, [-3]: (a, b) => a < b, [-4]: (a, b) => a <= b,
  [-5]: (a, b) => a > b, [-6]: (a, b) => a >= b, [-7]: (a, b) => a !== 0 && b !== 0, [-8]: (a, b) => a !== 0 || b !== 0,
};

/** 222e:147f: `if`. Postfix tokens up to 0xEE; when the value is 0 jump to the u16 target that follows */
function evaluate(g: Game, p: Ptr) {
  const push = (v: number) => { g.w16(EVSTACK + 2 * g.u16(EVSP), v); g.w16(EVSP, g.u16(EVSP) + 1); };
  const pop = () => { g.w16(EVSP, g.u16(EVSP) - 1); return g.s16(EVSTACK + 2 * g.u16(EVSP)); };
  for (let guard = 0; guard < 0x10000; guard++) {
    const t = p.s8();
    if (t === -18) break;
    const bin = EVAL_OPS[t];
    if (bin) { const top = pop(), second = pop(); push(bin(second, top) ? 1 : 0); continue; }
    if (t >= 0) { push(t); continue; }
    switch (t) {
      case -9: push(g.s8(g.block(p.u16()))); break;                                        // wall of side 0
      case -11: { const type = p.s8(), b = p.u16(); push(g.call('items.count', list(g, b), g.dsSeg, 0xffff, type, 1)); break; }
      case -13: push(g.blockFlags(p.u16()) & 1); break;
      case -14: { const type = p.u16(), b = p.u16(); push(g.call('items.count', list(g, b), g.dsSeg, type, 0xffff, 0)); break; }
      case -15: push(g.u16(A.party) === p.u16() ? 1 : 0); break;
      case -16: push((g.u32(A.globalFlags) & bit(p.u8())) !== 0 ? 1 : 0); break;
      case -17: push((g.u32(A.levelFlags + 4 * g.u16(A.level)) & bit(p.u8())) !== 0 ? 1 : 0); break;
      case -19: push(g.u16(A.dir)); break;
      case -23: { const side = p.s8(), b = p.u16(); push(g.s8(g.block(b) + side)); break; }
      case -25: {   // the item in the pointer
        const item = g.call('hand.item');
        const what = p.peek();
        if (what === 0xf5) push(item);
        else push((g.s8(A.items + 14 * ((item << 16) >> 16) + (what === 0xe1 ? 2 : 11))) & 0xffff);
        p.u8();
        break;
      }
      case -32: push(g.u16(TRIGGER)); break;
      case -35: {   // a party member of race v
        const v = p.s8();
        let found = 0;
        for (let i = 0; i < 6 && !found; i++) if (g.u8(char(i) + 1) & 1 && (g.s8(char(i) + 0x1f) >> 1) === v) found = 1;
        push(found);
        break;
      }
      case -36: {   // a party member of a class in mask v
        const v = p.s8();
        let found = 0;
        for (let i = 0; i < 6 && !found; i++) if (g.u8(char(i) + 1) & 1 && (v & g.s8(0x1231 + g.s8(char(i) + 0x20))) & 0xffff) found = 1;
        push(found);
        break;
      }
      case -37: { const n = p.u8(), pips = p.u8(), add = p.u8(); push(g.roll(n, pips, add)); break; }
      case -38: {
        let found = 0;
        for (let i = 0; i < 6 && !found; i++) if (g.u8(char(i) + 1) & 1 && !(g.u16(char(i) + 0xe3) & 4)) found = 1;
        push(found ? 0 : 1);
        break;
      }
      default: break;   // other negative tokens are ignored
    }
  }
  const v = pop();
  if (v !== 0) p.off = (p.off + 2) & 0xffff;
  else p.off = p.u16();
}

/** index = -(opcode) - 1. Runs one instruction with `p` behind the opcode byte; leaves `p` at the next one. */
export const OPCODES: Op[] = [
  // FF set wall
  (g, p) => {
    const sub = p.s8();
    if (sub === -9) { const b = p.u16(); setAllWalls(g, b, p.u8()); }
    else if (sub === -23) { const b = p.u16(), side = p.s8(); g.w8(g.block(b) + side, p.u8()); }
    else if (sub === -19) g.w16(A.dir, p.s8());
  },
  // FE toggle wall / door
  (g, p) => {
    const sub = p.s8();
    if (sub === -22) g.toggleDoor(p.u16(), 0xffff);
    else if (sub === -9) { const b = p.u16(), a = p.s8(), c = p.s8(); setAllWalls(g, b, g.s8(g.block(b)) === a ? c : a); }
  },
  (g, p) => g.openDoor(p.u16()),                        // FD
  (g, p) => g.closeDoor(p.u16()),                       // FC
  // FB create monster
  (g, p) => {
    p.u8();
    const unit = p.s8(), block = p.u16();
    const rest = [p.s8(), p.s8(), p.s8(), p.s8(), p.s8(), p.s8()];
    const item1 = p.u16(), item2 = p.u16();
    g.call('monster.create', unit, block, ...rest, item1, item2);
  },
  // FA teleport
  (g, p) => {
    const sub = p.s8();
    const from = sub !== -15 ? p.u16() : 0;
    const to = p.u16();
    if (sub === -24) g.moveTo(to, (b, f) => run(g, b, f));
    else if (sub === -13) {
      for (let i = 0; i < 30; i++) {
        const m = A.monsters + 0x1c * i;
        if (g.u16(m + 2) === from) g.call('monster.move', m, g.dsSeg, to, g.s8(m + 4) & 0xffff);   // its quarter goes in as the facing
      }
    } else if (sub === -11) {
      for (let guard = 0; guard < 600; guard++) {
        const item = g.call('items.count', list(g, from), g.dsSeg, 0xffff, 0xffff, 0);
        if (!item) break;
        const pos = g.s8(A.items + 14 * ((item << 16) >> 16) + 3);
        g.call('items.remove', list(g, from), g.dsSeg, 0, item);
        g.call('items.place', list(g, to), g.dsSeg, to, item, pos);
      }
      for (let i = 0; i < 10; i++) {
        const o = A.objects + 0x12 * i;
        if (g.u8(o) === 1 && g.u16(o + 4) === from) g.w16(o + 4, to);
      }
    }
    g.w8(A.redraw, 1);
  },
  // F9 take an item from a character to a block
  (g, p) => {
    let c: number = p.s8();
    const block = p.u16(), pos = p.s8();
    if (c === -1) c = (g.roll(1, 6, -1) << 16) >> 16;
    for (let guard = 0; guard < 12 && g.u8(char(c) + 1) === 0; guard++) { c++; if (c > 5) c = 0; }
    if (g.u8(0xfb44) !== 0 && g.s8(0xa99a) === c) return;
    let slot = (g.roll(1, 0x1b, 0) << 16) >> 16;
    let item = 0, n = 0;
    for (; n < 0x1b; n++) {
      if ((g.u8(0xfb44) !== 0 || slot > 1) && slot !== 0x10) {
        item = g.u16(char(c) + 0x77 + 2 * slot);
        if (item && g.s8(0x181f + g.s8(A.items + 14 * ((item << 16) >> 16) + 1)) >= 0xf) break;
      }
      slot++;
      if (slot >= 0x1b) slot = 0;
    }
    if (n >= 0x1b || !item) return;
    g.w16(char(c) + 0x77 + 2 * slot, 0);
    g.call('items.place', list(g, block), g.dsSeg, block, item, pos);
  },
  // F8 message: text to NUL, then two colour bytes
  (g, p) => {
    const text = p.off;
    for (let guard = 0; guard < 0x10000 && p.u8() !== 0; guard++);
    const c1 = p.u8(), c2 = p.u8();
    g.call('text.open');
    g.call('print.color', c1, c2);
    g.call('print', text, g.scriptSeg);
    g.call('print.color', g.u8(0x811d), g.u8(0x811b));
    g.call('print', 0x5b9f, g.dsSeg);
    g.call('text.close');
  },
  // F7 set flag
  (g, p) => {
    const sub = p.s8();
    if (sub === -17) { const a = A.levelFlags + 4 * g.u16(A.level); g.w32(a, (g.u32(a) | bit(p.u8())) >>> 0); }
    else if (sub === -16) g.w32(A.globalFlags, (g.u32(A.globalFlags) | bit(p.u8())) >>> 0);
    else if (sub === -13) {
      const m = A.monsters + 0x1c * p.s8(), n = p.u8();
      g.w8(m + 0x16, g.u8(m + 0x16) | (1 << (n & 7)));
      g.w8(m + 8, 0);
    } else if (sub === -28) g.w8(0xfb76, 1);
  },
  // F6 sound, at a block or everywhere
  (g, p) => {
    const snd = p.s8(), block = p.u16();
    if (block) g.call('sound.at', snd, block); else g.call('sound', snd);
  },
  // F5 clear flag
  (g, p) => {
    const sub = p.s8(), n = p.u8();
    if (sub === -17) { const a = A.levelFlags + 4 * g.u16(A.level); g.w32(a, (g.u32(a) & ~bit(n)) >>> 0); }
    else if (sub === -16) g.w32(A.globalFlags, (g.u32(A.globalFlags) & ~bit(n)) >>> 0);
  },
  // F4 damage: character (-1 = all), amount
  (g, p) => {
    const c = p.s8(), amount = p.s8();
    if (c === -1) for (let i = 0; i < 6; i++) g.call('damage.a', i, amount);
    else g.call('damage.a', c, amount);
  },
  // F3 damage by dice: character (-1 = all), dice, sides, bonus (sides 0 = a fixed amount)
  (g, p) => {
    const c = p.s8(), n = p.s8(), sides = p.s8(), add = p.s8();
    const amount = () => (sides !== 0 ? g.roll(n, sides, add) : n);
    if (c === -1) {
      for (let i = 0; i < 6; i++) {
        const v = amount();
        if (!g.call('char.test', i, 3)) g.call('damage.b', i, v);
      }
    } else {
      amount();
      g.call('damage.b', c, n);   // as the game does: one character gets the dice COUNT, not the roll
    }
  },
  (_g, p) => { p.off = p.u16(); },                        // F2 jump
  (g, p) => { g.w8(ABORT, 1); p.off = (p.off + 1) & 0xffff; },   // F1 end
  // F0 return
  (g, p) => {
    if (!g.u16(DEPTH)) return;
    g.w16(DEPTH, g.u16(DEPTH) - 1);
    p.off = g.u16(RETSTACK + 4 * g.u16(DEPTH));
  },
  // EF call (10 levels; a deeper call is skipped)
  (g, p) => {
    const target = p.u16();
    if (g.s16(DEPTH) >= 10) return;
    const a = RETSTACK + 4 * g.u16(DEPTH);
    g.w16(a, p.off);
    g.w16(a + 2, g.scriptSeg);
    g.w16(DEPTH, g.u16(DEPTH) + 1);
    p.off = target;
  },
  evaluate,                                              // EE
  // ED delete items
  (g, p) => {
    const mode = p.s8();
    if (mode === -1) g.call('items.deleteHand', 0, 0xffff);
    else { const b = p.u16(); g.call('items.delete', b, mode === -2 ? 0xffff : mode); }
  },
  // EC go to another level
  (g, p) => {
    if (g.u8(0xfb44)) g.call('screen.closeA', 0xf542, g.dsSeg);
    if (g.u8(0xf3b9)) g.call('screen.closeB', 0xf542, g.dsSeg);
    p.u8();
    const level = p.s8(), block = p.u16(), dir = p.u8();
    g.w16(A.party, block);
    if (dir !== 0xff) g.w16(A.dir, (dir << 24) >> 24);
    g.call('level.leave');
    g.call('level.store', g.u16(A.level));
    g.call('level.load', level);
    g.call('screen.fade', 0x5ba1, g.dsSeg, 0, 0x3067, 5, 3, 2);
    g.call('screen.draw');
    g.moveTo(block, (b, f) => run(g, b, f));
    g.w8(ABORT, 1);
  },
  // EB experience
  (g, p) => { if (p.u8() === 0xe2) g.call('party.experience', p.u16()); },
  // EA create item
  (g, p) => {
    const proto = p.u16(), block = p.u16();
    const item = g.call('items.make', proto);
    if (item) {
      if (block === 0xffff && g.u16(0xfbce) === 0) g.call('hand.set', item);
      else g.call('items.place', list(g, block), g.dsSeg, block, item, (p.peek() << 24) >> 24);
    }
    p.u8();
  },
  // E9 launch an object (0xDF = a spell)
  (g, p) => {
    const spell = p.u8() === 0xdf;
    const what = p.s8();
    p.u8();
    const block = p.u16(), dir = p.s8(), sub = p.s8();
    const where = g.s8(0x5a40 + 2 * dir + sub);
    if (!spell) {
      const item = g.call('items.make', what);
      if (!item) return;
      const rec = A.items + 14 * ((item << 16) >> 16);
      if (!g.call('object.throw', 0xffff, item, block, where, dir, g.s8(rec + 2))) g.w16(rec + 4, 0xffff);
    } else {
      const keep = g.u8(0xf43d);
      g.w8(0xf43d, 0);
      g.call('object.spell', 0xff, what, block, where, dir);
      g.w8(0xf43d, keep);
    }
  },
  // E8 turn the party or the flying objects
  (g, p) => {
    const sub = p.s8(), n = p.s8();
    if (sub === -15) {
      g.w16(A.dir, (g.u16(A.dir) + n) & 3);
      g.w8(A.redrawView, 0xff);
      g.w8(A.redraw, 1);
    } else if (sub === -11) {
      for (let i = 0; i < 10; i++) {
        const o = A.objects + 0x12 * i;
        if (g.u8(o) !== 0 && g.u16(o + 4) === g.u16(SCRIPTBLOCK)) g.w8(o + 7, (g.u8(o + 7) + n) & 3);
      }
    }
  },
  // E7 identify the items on a block (and the party's, when it stands there)
  (g, p) => {
    const block = p.u16();
    if (block === g.u16(A.party)) {
      for (let c = 0; c < 6; c++) {
        if (!(g.u8(char(c) + 1) & 1)) continue;
        for (let i = 0; i < 0x1b; i++) {
          const item = g.u16(char(c) + 0x77 + 2 * i);
          if (item) { const a = A.items + 14 * ((item << 16) >> 16); g.w8(a, g.u8(a) | 0x40); }
        }
        g.call('items.identify', char(c) + 0x97, g.dsSeg);
      }
    }
    g.call('items.identify', list(g, block), g.dsSeg);
  },
  (g, p) => { g.call('special', p.s8()); },              // E6
];

/**
 * 222e:1da8: run the script of `block` if the trigger `flags` are among the ones the block listens to
 * (the block's flag bits 3..7, plus 0x20 0x40 0x80 always).
 */
export function run(g: Game, block: number, flags: number, limit = 10000): void {
  const rec = g.block(block);
  const start = g.u16(rec + 7);
  if (!start) return;
  if (!(flags & (((g.u8(rec + 4) & 0xf8) >> 3) | 0xe0))) return;
  g.w8(0xfb76, 0);
  g.w16(SCRIPTBLOCK, block);
  g.w16(TRIGGER, flags);
  g.w8(ABORT, 0);
  const p = new Ptr(g, start);
  do {
    if (limit-- <= 0) throw new Error(`script at block ${block} does not end`);
    const c = p.s8();
    if (c < 0 && c > -27) OPCODES[-(c + 1)](g, p);
  } while (g.u8(ABORT) === 0);
}
