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
  21: ['load a set of wall decorations (pictures and records)', 'harness'],
  24: ['load the door pictures and set what each door stage lets through', 'harness'],
  28: ['the party\'s direction', 'harness'],
  33: ['is the pointer inside a rectangle', 'code'],
  35: ['set the eight words of one of a character\'s entries (16 bytes each, from +0x15)', 'harness'],
  45: ['read one of the level\'s 16 global words', 'harness'],
  46: ['set one of the level\'s 16 global words', 'harness'],
  47: ['read one of the game\'s variables by number', 'harness'],
  48: ['set one of the game\'s variables by number (square, direction, item in hand, ...)', 'harness'],
  49: ['open or shut the door of a block', 'harness'],
  36: ['a routine of the sound and speech unit (130a:0c28)', 'hyp'],
  53: ['load a decoration record', 'harness'],
  54: ['set the decoration number of the door walls', 'harness'],
  55: ['copy a rectangle of the screen', 'code'],
  56: ['place a monster', 'hyp'],
  60: ['change level: the new level, the square and the direction', 'harness'],
  69: ['set up to three answer buttons', 'code'],
  71: ['is the number at most the word at DS:81e0', 'harness'],
  73: ['make an item and put it in the empty hand', 'code'],
  78: ['load a timed animation script (.TIM)', 'code'],
  79: ['run a timed animation script', 'hyp'],
  80: ['release a timed animation script', 'code'],
  83: ['the item in hand', 'harness'],
  87: ['play a sound effect', 'code'],
  94: ['a character says a line (text and speech)', 'code'],
  99: ['sound or music call', 'hyp'],
  100: ['sound or music call', 'hyp'],
  98: ['a picture effect on the screen', 'hyp'],
  25: ['text or speech over a picture (2d5f:1135)', 'hyp'],
  26: ['animate a character\'s portrait', 'hyp'],
  27: ['free a loaded animation', 'code'],
  111: ['print a message', 'code'],
  124: ['set the word at DS:20d7', 'harness'],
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
  35: (g, s) => {
    const at = 0x4ef5 + s.arg(0) * 0xb5 + s.arg(1) * 16;
    for (let i = 0; i < 8; i++) g.w16((at + 2 * i) & 0xffff, s.arg(2 + i));
    return 0;
  },
  45: (g, s) => g.u16((0x8114 + 2 * s.arg(0)) & 0xffff),
  46: (g, s) => { g.w16((0x8114 + 2 * s.arg(0)) & 0xffff, s.arg(1)); return 1; },
  47: (g, s) => {
    const signed = (at: number) => ((g.u8(at) << 24) >> 24) & 0xffff;
    switch (s.arg(0)) {
      case 0: return g.u16(L.party);
      case 1: return g.u16(L.dir);
      case 2: return signed(0x7fe5);
      case 3: return g.u16(0x8048);
      case 4: return signed(0x81dc);
      case 5: return g.u16(0x81e0);
      case 6: return g.u16((0x81e2 + 2 * s.arg(1)) & 0xffff);
      case 8: return g.u16(0x7fd6);
      case 9: return g.u8(0x81dd);
      case 10: return signed(L.redraw);
      case 11: return signed(0x7fdd);
      case 12: return signed(0x7fde);
      case 13: return signed(0x81ff);
      case 14: return g.u16(0xabb8);
      default: return 0;
    }
  },
  60: (g, s) => {
    g.call('wait', 10);
    g.call('pointerOff');
    g.call('clearView', 0x70, 0, 0x120, 0x78);
    g.call('pointerOn');
    g.call('timerOff', 2);
    // eight records of 17 bytes at DS:4dcc with their first byte set are ended here (effects; none exist yet)
    g.call('clearMonsters');
    g.call('keepLevel');
    const square = s.arg(1);
    g.w16(L.party, square);
    g.w16(L.dir, s.arg(2));
    const [x, y] = g.coords(square, 0x80, 0x80);
    g.w16(L.partyX, x); g.w16(L.partyY, y);
    g.call('loadLevel', s.arg(0));
    g.call('timerStop', 2);
    s.ip = -1;                                           // the script ends here
    return 1;
  },
  71: (g, s) => +(s.sarg(0) <= (g.u16(0x81e0) << 16) >> 16),
  124: (g, s) => { g.w16(0x20d7, s.arg(0)); return 1; },
  21: (g, s) => { g.call('decoSet', s.arg(0), s.arg(1)); return 1; },
  24: (g, s) => {
    g.call('doorFile', s.arg(0));
    // a far pointer comes back, so the host is asked directly (`call` keeps 16 bits)
    const leaf0 = g.host.call('doorShape', [s.arg(1)]);
    const leaf1 = g.host.call('doorShape', [s.arg(2)]);
    for (const [at, v] of [[0x58a, leaf0], [0x58c, leaf0 >>> 16], [0x58e, leaf1], [0x590, leaf1 >>> 16]] as const) { g.fw8(at, v); g.fw8(at + 1, v >>> 8); }
    // the door walls (3 to 22, in two sets of ten): what each stage of a door lets through
    const flags = (n: number, f: (v: number) => number) => g.w8(0x5321 + n, f(g.u8(0x5321 + n)));
    for (let i = 0; i < 20; i++) {
      flags(i, v => v | 7);
      if (i % 5 === 4) flags(i, v => v & 0xf8);
      if (i % 5 === 3) flags(i, v => v & 0xfd);
    }
    if (s.arg(3)) for (let i = 0; i < 10; i++) flags(i, v => v & 0xfd);
    if (s.arg(4)) for (let i = 0; i < 10; i++) flags(10 + i, v => v & 0xfd);
    return 1;
  },
  53: (g, s) => g.call('decoration', s.arg(0)),
  54: (g, s) => {
    for (const from of [3, 13]) for (let i = 0; i < 5; i++) g.w8(L.wallShape + from + i, s.arg(0));
    return 1;
  },
  49: (g, s) => {
    const b = s.arg(0);
    g.call('doorSwitch', b, g.flagsOf(g.wall(b, 0)) & 8 ? 0 : 1, s.arg(1));
    return 1;
  },
  83: g => g.u16(0x8048),
};
