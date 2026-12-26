/**
 * The native functions Lands of Lore's scripts call (operation 14 of the interpreter; the table of 192 far pointers
 * at DS:2494 of `MAIN.EXE`). `NATIVE_INFO` says what each identified one does, in our words; `NATIVES` are those
 * ported here. `harness`: compared with the program's routine (`rules_oracle/oracle.py`, group `natives`);
 * `code`: read from the disassembly only; `hyp`: a guess from what it calls. A number without a port returns 0 in the
 * engine and is counted as missing.
 */
import type { EmcState } from './emc.ts';
import { L, type LolRules } from './rules.ts';

export type NativeGrade = 'harness' | 'code' | 'hyp';

export const NATIVE_INFO: Record<number, [name: string, grade: NativeGrade]> = {
  0: ['set a block\'s wall (one side or all four); a wall kind with bit 4 first removes monsters there', 'harness'],
  1: ['wall number on a side of a block', 'harness'],
  2: ['redraw the view', 'code'],
  3: ['dice', 'harness'],
  4: ['one of the pad and interface actions (step, turn) by number', 'code'],
  6: ['wait a number of ticks', 'code'],
  7: ['set or clear a game flag', 'harness'],
  8: ['test a game flag', 'harness'],
  12: ['delete the item in hand', 'code'],
  15: ['make an item', 'code'],
  17: ['make an item and put it into the level', 'code'],
  18: ['a property of an item', 'code'],
  28: ['the party\'s direction', 'harness'],
  33: ['is the pointer inside a rectangle', 'code'],
  48: ['set one of the game\'s variables by number (square, direction, item in hand, ...)', 'harness'],
  49: ['open or shut the door of a block', 'harness'],
  53: ['load a decoration record', 'code'],
  54: ['clear the walls\' decoration numbers', 'code'],
  69: ['set up to three answer buttons', 'code'],
  78: ['load a timed animation script (.TIM)', 'code'],
  79: ['run a timed animation script', 'hyp'],
  80: ['release a timed animation script', 'code'],
  83: ['the item in hand', 'harness'],
  87: ['play a sound effect', 'code'],
  94: ['a character says a line (text and speech)', 'code'],
  99: ['sound or music call', 'hyp'],
  100: ['sound or music call', 'hyp'],
  111: ['print a message', 'code'],
  148: ['load a named file (067a:084d)', 'hyp'],
};

export type NativeFn = (g: LolRules, s: EmcState) => number;

/** flag words at DS:804c */
const flagWord = (n: number) => (0x804c + 2 * (n >>> 4)) & 0xffff;

export const NATIVES: Record<number, NativeFn> = {
  0: (g, s) => {
    const b = s.arg(0), side = s.arg(1), wall = s.arg(2);
    if (g.u8(L.wallFlags + wall) & 4) g.call('killMonsters', b);
    if (side === 0xffff) {
      for (let i = 0; i < 4; i++) g.setWall(b, i, wall);
      const at = g.block(b) + 9;
      if (g.f8(L.wallAutomap + wall) === 0x11) g.w8(at, (g.u8(at) & 0xef) | 0x20);
      else g.w8(at, g.u8(at) & 0xdf);
    } else g.setWall(b, side, wall);
    g.call('visible', b);
    return 1;
  },
  1: (g, s) => ((g.wall(s.arg(0), s.arg(1) & 3) << 24) >> 24) & 0xffff,
  3: (g, s) => g.roll(s.arg(0), s.arg(1)),
  7: (g, s) => {
    const n = s.arg(0), at = flagWord(n), bit = 1 << (n & 15);
    g.w16(at, s.arg(1) ? g.u16(at) | bit : g.u16(at) & ~bit);
    return 1;
  },
  8: (g, s) => {
    const n = s.sarg(0);
    return n >= 0 && g.u16(flagWord(n)) & (1 << (n & 15)) ? 1 : 0;
  },
  28: g => g.u16(L.dir),
  48: (g, s) => {
    const which = s.arg(0), index = s.arg(1), v = s.arg(2);
    switch (which) {
      case 0: {
        g.w16(L.party, v);
        const [x, y] = g.coords(v, 0x80, 0x80);
        g.w16(L.partyX, x); g.w16(L.partyY, y);
        g.call('mapBlock', v);
        break;
      }
      case 1: g.w16(L.dir, v); break;
      case 2: g.w8(0x7fe5, v); break;
      case 3: g.call('setHand', v); break;
      case 4: g.w8(0x81dc, v); break;
      case 5: g.w16(0x81e0, v); break;
      case 6: g.w16(0x81e2 + 2 * index, v); break;
      case 8:
        g.w16(L.quiet, v);
        if (v === 1) {
          if (!g.u8(0x81fe) && !(g.f8(0x45) & 2)) g.call('timerOn', 1);
          g.call('timerOff', 2);
        } else g.call('timerStop', 2);
        break;
      case 9: g.w8(0x81dd, v); break;
      case 10: g.w8(L.redraw, v); g.call('highlight', 0, 0); break;
      case 11: g.w8(0x7fdd, index); break;            // these two store the second argument
      case 12: g.w8(0x7fde, index); break;
    }
    return 1;
  },
  49: (g, s) => {
    const b = s.arg(0);
    g.call('doorSwitch', b, g.flagsOf(g.wall(b, 0)) & 8 ? 0 : 1, s.arg(1));
    return 1;
  },
  83: g => g.u16(0x8048),
};
