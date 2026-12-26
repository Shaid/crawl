/**
 * EOB2's level script interpreter, ported from `START.EXE`'s own run loop (0x27AA9) and its 30 handlers (table
 * DS:5AB1, opcodes 0xFF..0xE2), and compared with them under Unicorn (`../rules_oracle/script.py`). What this round
 * has not got (monsters, characters, dialogue, special sequences) is never guessed: an instruction that only
 * acts on them is stepped over and reported (`skip:` host calls); one that asks about them, or the player, throws
 * `Unported`, which ends the script.
 */
import { launchSpell } from '../burst.ts';
import { F, scriptThrow, turnFlying } from '../flight.ts';
import { count, H, moveItems, scriptCreate, scriptDelete, scriptIdentify, takeFromParty } from '../items.ts';
import { allWarded, anyOfClass, anyOfRace, awardExperience, awardNextLevel, carrying, hasPortrait, heal, partySize, strike } from '../member.ts';
import { countType, createMonster, markMonster, moveMonsters } from '../monsters.ts';
import { present } from '../party.ts';
import { takeAll } from '../scenes.ts';
import { B, type Game2 } from './rules.ts';

export class Unported extends Error {}

/** places in the data segment the interpreter keeps its state */
export const S = {
  answer: 0x6d7c, block: 0xa2ce, trigger: 0xee22, abort: 0x946a, who: 0x931c, moved: 0xe5a6,
  triggerItem: 0xcc32, depth: 0xe59e, returns: 0xe4d6 - 2, stack: 0x92da, sp: 0x946c, levelFlags: 0x6de2, globalFlags: 0x6e26, mark: 0x6de1, earlier: 0xdf2a,
  seg: 0x9000,
} as const;

const bit = (n: number) => (1 << (n & 31)) >>> 0;
const s8 = (v: number) => (v << 24) >> 24;

class Cursor {
  private readonly g: Game2;
  off: number;
  constructor(g: Game2, off: number) { this.g = g; this.off = off; }
  u8() { const v = this.g.script[this.off] ?? 0; this.off = (this.off + 1) & 0xffff; return v; }
  s8() { return s8(this.u8()); }
  u16() { const a = this.u8(); return a | (this.u8() << 8); }
  skip(n: number) { this.off = (this.off + n) & 0xffff; }
}

/** string `n` of the level's texts (0x1E8E9 -> their table is the word the script data starts with) */
export function textAt(g: Game2, n: number): number {
  let at = (g.script[0] ?? 0) | ((g.script[1] ?? 0) << 8);
  for (let k = 0; k < n && at < g.script.length;) if (!g.script[at++]) k++;
  return at;
}

const skip = (g: Game2, what: string) => { g.call(`skip:${what}`); };
const stop = (what: string): never => { throw new Unported(what); };
const walls = (g: Game2, b: number, v: number) => { for (let s = 0; s < 4; s++) g.w8(g.block(b) + s, v); };
const flagAt = (g: Game2) => S.levelFlags + 4 * g.u16(B.level);
const or32 = (g: Game2, a: number, v: number) => g.w32(a, (g.u32(a) | v) >>> 0);
const and32 = (g: Game2, a: number, v: number) => g.w32(a, (g.u32(a) & v) >>> 0);

/** the zero-ended string at `at` */
function text(b: Uint8Array, at: number): string {
  let t = '';
  for (let i = at; b[i] && t.length < 80; i++) t += String.fromCharCode(b[i]!);
  return t;
}

/** postfix up to 0xEE; 0 jumps to the u16 behind it. Numbers come as 0xD2 and a word; other bytes push nothing */
function evaluate(g: Game2, p: Cursor) {
  const push = (v: number) => { g.w16(S.stack + 2 * g.u16(S.sp), v); g.w16(S.sp, g.u16(S.sp) + 1); };
  const pop = () => { g.w16(S.sp, g.u16(S.sp) - 1); return g.s16(S.stack + 2 * g.u16(S.sp)); };
  const compare = (f: (a: number, b: number) => boolean) => { const top = pop(), second = pop(); push(f(second, top) ? 1 : 0); };
  for (let guard = 0; guard < 0x1000; guard++) {
    const t = p.s8();
    if (t === -18) {
      if (pop() !== 0) p.skip(2);
      else p.off = p.u16();
      return;
    }
    switch (t) {
      case -1: compare((a, b) => a === b); break;
      case -2: compare((a, b) => a !== b); break;
      case -3: compare((a, b) => a < b); break;
      case -4: compare((a, b) => a <= b); break;
      case -5: compare((a, b) => a > b); break;
      case -6: compare((a, b) => a >= b); break;
      case -7: compare((a, b) => a !== 0 && b !== 0); break;
      case -8: compare((a, b) => a !== 0 || b !== 0); break;
      case -9: push(g.s8(g.block(p.u16()))); break;
      case -15: {                                                // members who carry an item, or where the party stands
        if (p.u8() === 0xf5) { const type = p.u16(); push(carrying(g, type, p.u16())); }
        else push(g.u16(B.party) === p.u16() ? 1 : 0);
        break;
      }
      case -16: push(g.u32(S.globalFlags) & bit(p.u8()) ? 1 : 0); break;
      case -17: push(g.u32(flagAt(g)) & bit(p.u8()) ? 1 : 0); break;
      case -19: push(g.u16(B.dir)); break;
      case -23: { const side = p.u8(), b = p.u16(); push(g.s8(g.block(b) + s8(side))); break; }
      case -28: push(g.s8(S.answer)); break;
      case -32: push(g.u16(S.trigger)); break;
      case -37: { const n = p.u8(), pips = p.u8(), add = p.u8(); push(g.roll(n, pips, add)); break; }
      case -46: push(p.u16()); break;
      case -11: {                                                // how many on a block, of a type or of any
        const hidden = p.u8(), type = p.s8(), b = p.u16();
        push(count(g, g.block(b) + 6, 0xffff, type, 1, hidden));
        break;
      }
      case -14: { const item = p.u16(), b = p.u16(); push(count(g, g.block(b) + 6, item, 0xffff, 0)); break; }
      case -25: {                                                // the item on the pointer
        const item = g.u16(H.hand), rec = B.items + 14 * item, sub = p.s8();
        if (sub === -31) push(g.s8(rec + 4));
        else if (sub === -11) push(item);
        else if (sub === -10) push(g.s8(rec + 13));
        else if (sub === -48 || sub === -49) {                   // is this word part of its name?
          const length = p.u8(), word = text(g.script, p.off);
          p.skip(length);
          push((g.names[g.u8(rec + (sub === -48 ? 0 : 1))] ?? '').toUpperCase().includes(word.toUpperCase()) ? 1 : 0);
        }
        break;
      }
      case -41: {                                                // the item that set the script off
        const item = g.u16(S.triggerItem), rec = B.items + 14 * item, sub = p.s8();
        if (sub === -11) push(item);
        else if (sub === -31) push(g.s8(rec + 4));
        else if (sub === -10) push(g.s8(rec + 13));
        else if (sub === -36) push(g.u16(B.itemTypes + 16 * g.s8(rec + 4) + 14) & 0x7f);
        break;
      }
      case -13: {                                                // monsters on a square, or of the types listed
        if (p.u8() === 0xff) { push(g.u8(g.block(p.u16()) + 4) & 7); break; }   // the other marker byte is not read
        let n = 0;
        for (let guard = 0, t = p.u8(); t !== 0xff && guard < 32; guard++, t = p.u8()) n += countType(g, s8(t));
        push(n);
        break;
      }
      case -24: push(partySize(g)); break;
      case -33: push(g.s8(S.earlier)); break;
      case -35: push(anyOfRace(g, S.who, p.s8())); break;
      case -36: push(anyOfClass(g, S.who, p.s8())); break;
      case -38: push(allWarded(g)); break;
      case -50: push(hasPortrait(g, S.who, p.s8())); break;
      default: break;
    }
  }
}

/** one instruction; the cursor is behind the opcode */
function step(g: Game2, p: Cursor, op: number): void {
  switch (op) {
    case -1: {                                                   // set wall
      const sub = p.s8();
      if (sub === -23) { const b = p.u16(), side = p.s8(); g.w8(g.block(b) + side, p.u8()); g.seen(b); }
      else if (sub === -9) { const b = p.u16(); walls(g, b, p.u8()); g.seen(b); }
      else if (sub === -19) g.w16(B.dir, p.s8());
      return;
    }
    case -2: {                                                   // toggle wall / door
      const sub = p.s8();
      if (sub === -23) {
        const b = p.u16(), side = p.s8(), a = p.s8(), c = p.u8();
        const at = g.block(b) + side;
        g.w8(at, g.s8(at) === a ? c : a);
        g.seen(b);
      } else if (sub === -22) g.toggleDoor(p.u16());
      else if (sub === -9) { const b = p.u16(), a = p.s8(), c = p.u8(); walls(g, b, g.s8(g.block(b)) === a ? c : a); g.seen(b); }
      return;
    }
    case -3: g.openDoor(p.u16()); return;
    case -4: g.closeDoor(p.u16()); return;
    case -5: {                                                   // a monster appears: 14 bytes, the first unused
      p.skip(1);
      const group = p.s8(), block = p.u16(), place = p.s8(), dir = p.s8(), type = p.s8(), picture = p.s8(), mode = p.s8(), pause = p.s8();
      createMonster(g, { group, block, place, dir, type, picture, mode, pause, items: [p.u16(), p.u16()] }, (b, f) => run(g, b, f));
      return;
    }
    case -6: {                                                   // teleport
      const sub = p.s8();
      if (sub === -31 || sub === -11) {                          // items
        const type = sub === -31 ? p.u16() : 0xffff;
        const where = () => { const level = p.u8() === 0xeb ? g.u16(B.level) : p.u8(); return { level, block: p.u16() }; };   // another level is two bytes
        const from = where(), to = where();
        moveItems(g, type, from.level, from.block, to.level, to.block);
      } else {
        const from = p.u16(), to = p.u16();
        if (sub === -24) {
          const keep = [g.u8(S.answer), g.u16(S.block), g.u16(S.trigger), g.u8(S.abort), g.u8(S.who), g.u16(S.depth)] as const;
          g.moveTo(to, (b, f) => run(g, b, f));
          g.w8(S.answer, keep[0]); g.w16(S.block, keep[1]); g.w16(S.trigger, keep[2]); g.w8(S.abort, keep[3]); g.w8(S.who, keep[4]);
          if (!g.u16(S.moved)) g.w16(S.depth, keep[5]);
          g.w8(B.turned, 0);
        } else if (sub === -13) moveMonsters(g, from, to, (b, f) => run(g, b, f));
      }
      g.w8(B.redraw, 1);
      return;
    }
    case -7: { const who = p.s8(), b = p.u16(); takeFromParty(g, who, b, p.u8()); return; }
    case -8: {                                                   // message
      const text = p.u16();
      p.skip(2);
      // 0x262FD: whose name the text may use: the script's member, else the first living one from a random place on
      let who = g.u8(S.who);
      if (who === 0xff) {
        who = (g.roll(1, 6, 0xff) << 16) >> 16;
        for (let k = 0; k < 6 && !present(g, who, 3); k++) who = (who + 1) % 6;
      }
      g.call('print', textAt(g, text), 1, who); // the second word marks the script's own text
      g.call('print', 0x5bf9);
      return;
    }
    case -9: {                                                   // set flag
      const sub = p.s8();
      if (sub === -17) or32(g, flagAt(g), bit(p.u8()));
      else if (sub === -16) or32(g, S.globalFlags, bit(p.u8()));
      else if (sub === -13) { const i = p.s8(); markMonster(g, i, p.s8()); }
      else if (sub === -28) g.w8(S.answer, 1);
      else if (sub === -47) g.w8(S.mark, 0);
      return;
    }
    case -10: {                                                  // sound
      const sound = p.s8(), at = p.u16();
      if (at) g.call('sound.at', sound, at); else g.call('sound', sound);
      return;
    }
    case -11: {                                                  // clear flag
      const sub = p.s8(), n = p.u8();
      if (sub === -17) and32(g, flagAt(g), ~bit(n));
      else if (sub === -16) and32(g, S.globalFlags, ~bit(n));
      else if (sub === -28 || sub === -47) { g.w8(sub === -28 ? S.answer : S.mark, sub === -28 ? 0 : 1); p.skip(-1); }
      return;
    }
    case -12: {                                                  // hit points back (or gone), no questions
      const who = p.s8(), amount = p.s8();
      for (const c of who === -1 ? [0, 1, 2, 3, 4, 5] : [who]) heal(g, c, amount);
      return;
    }
    case -13: {                                                  // damage
      const who = p.s8(), times = p.s8(), pips = p.s8(), add = p.s8(), flags = p.s8(), save = p.s8(), onSave = p.s8();
      for (const c of who === -1 ? [0, 1, 2, 3, 4, 5] : [who]) strike(g, c, { times, pips, add, flags, save, onSave });
      return;
    }
    case -14: p.off = p.u16(); return;                           // jump
    case -15: g.w8(S.abort, 1); g.w16(S.depth, 0); return;       // end
    case -16: {                                                  // return
      if (!g.u16(S.depth)) { g.w8(S.abort, 1); return; }
      g.w16(S.depth, g.u16(S.depth) - 1);
      p.off = g.u16(S.returns + 4 * g.u16(S.depth));
      return;
    }
    case -17: {                                                  // call
      const to = p.u16();
      if (g.s16(S.depth) >= 10) return;
      const at = S.returns + 4 * g.u16(S.depth);
      g.w16(at, p.off);
      g.w16(at + 2, S.seg);
      g.w16(S.depth, g.u16(S.depth) + 1);
      p.off = to;
      return;
    }
    case -18: evaluate(g, p); return;
    case -19: {                                                  // delete items
      const mode = p.s8();
      scriptDelete(g, mode, mode === -1 ? 0 : p.u16());
      return;
    }
    case -20: {                                                  // another level, or monster pictures to load
      if (p.u8() !== 0xe5) { p.skip(15); return; }
      const level = p.u8(), sub = p.u8(), block = p.u16(), dir = p.u8();
      g.w16(B.party, block);
      if (dir !== 0xff) g.w16(B.dir, s8(dir));
      g.call('level.load', level, sub);
      g.moveTo(block, (b, f) => run(g, b, f));
      g.w8(S.abort, 1);
      g.w16(S.moved, 1);
      g.w8(B.redraw, 1);
      g.w16(S.depth, 0);
      return;
    }
    case -21: if (p.u8() === 0xe2) awardExperience(g, p.u16()); return;
    case -22: {                                                  // create item
      const proto = p.u16(), b = p.u16(), at = p.u8(), mask = p.u8();
      scriptCreate(g, proto, b, at, {
        ...(mask & 1 ? { value: p.u8() } : {}), ...(mask & 2 ? { flags: p.u8() } : {}), ...(mask & 4 ? { icon: p.u8() } : {}),
      });
      return;
    }
    case -23: {                                                  // an item (or a spell) is let fly
      if (p.u8() === 0xdf) {                                     // 0x25E61: a spell of the launch table, cast by nobody
        const spell = p.s8();
        p.skip(1);
        const block = p.u16(), dir = p.s8(), quarter = p.s8();
        launchSpell(g, -1, spell, block, g.s8(F.scriptFrom + 2 * dir + quarter), dir);
        return;
      }
      const proto = p.s8();
      p.skip(1);
      const block = p.u16(), dir = p.s8();
      scriptThrow(g, proto, block, dir, p.s8());
      return;
    }
    case -24: {                                                  // turn
      const sub = p.s8(), n = p.u8();
      if (sub === -15) { g.w16(B.dir, (g.u16(B.dir) + n) & 3); g.w8(B.redrawView, 0xff); g.w8(B.redraw, 1); }
      else if (sub === -11) turnFlying(g, g.u16(S.block), n);
      return;
    }
    case -25: scriptIdentify(g, p.u16()); return;
    case -26: {                                                  // conversations the program holds itself
      const kind = p.u8();
      if (kind <= 2) g.call('scene.meeting', kind);               // companions met (`../scenes.ts`)
      else if (kind === 0xfe) g.call('portal');                    // 0x6DA5A: an animation (`../portal.ts`)
      else if (kind === 0xff) skip(g, 'a check out of the manual is not asked'); // 0x695A1
      else stop(`a special scene (E6 kind ${kind})`);
      return;
    }
    case -27: g.call('picture.wait', p.u16()); return;            // wait
    case -28: return;                                            // draw the screen
    case -29: {                                                  // dialogue screens
      const sub = p.s8();
      if (sub === -43) { g.call('picture.open'); return; }        // the conversation opens
      if (sub === -44) { g.call('picture.close'); return; }       // and closes
      if (sub === -42) { g.call('picture.clear'); return; }      // the text is cleared
      if (sub === -45) {                                         // a picture (`../picture.ts`): name, place, x, y, flags
        const at = p.off, word = (k: number) => (g.script[at + k] ?? 0) | ((g.script[at + k + 1] ?? 0) << 8);
        g.call('picture', at, g.script[at + 13] ?? 0, word(14), word(16), word(18));
        p.skip(20); return;
      }
      if (sub === -8) { const n = p.u16(); g.call('dialogue.say', n, textAt(g, p.u16())); return; }   // a text of TEXT.DAT, one button
      if (sub === -40) {                                         // the same with two or three answers
        const n = p.u16(), labels = [p.u16(), p.u16(), p.u16()].map(t => (t === 0xffff ? 0 : textAt(g, t)));
        g.w8(S.answer, g.call('dialogue.ask', n, ...labels));
      }
      return;
    }
    case -30: {                                                  // scenes the program plays itself
      const kind = p.u16();
      if (kind === 0) { g.w8(0x62a5, 0); g.w8(B.redraw, 1); skip(g, 'the view shakes'); return; }
      if (kind === 6) { skip(g, 'an animation is shown'); return; }  // writes nothing of the game's (read, not run)
      if (kind === 3) { g.call('scene.raise'); return; }          // the dead are raised (`../scenes.ts`)
      if (kind === 5) { takeAll(g, 46, 5); takeAll(g, 46, 6); return; } // 0x27A59: two things leave the party
      if (kind === 1) { g.call('scene.choose'); return; }          // somebody is chosen (or nobody)
      if (kind === 2) { const c = g.s8(S.answer); if (c >= 0 && c < 6) awardNextLevel(g, c); return; } // 0x2797D
      if (kind === 4) { g.call('scene.return'); return; }          // 0x27A38: a companion joins from the bones
      stop(`a special scene (E2 kind ${kind})`); return;
    }
  }
}

/** 0x27AA9: run the script of `block` if it listens to one of `flags` */
export function run(g: Game2, block: number, flags: number, limit = 100_000): void {  // the pointer wraps in its segment
  const rec = g.block(block), start = g.u16(rec + 8);
  if (!start) return;
  if (!(flags & (((g.u16(rec + 4) & 0xfff8) >> 3) | 0xe0))) return;
  const ended = g.tap?.('script', block, flags);
  g.w8(S.answer, 0);
  g.w16(S.block, block);
  g.w16(S.trigger, flags);
  g.w8(S.abort, 0);
  g.w8(S.who, 0xff);
  g.w16(S.moved, 0);
  const p = new Cursor(g, start);
  try {
    do {
      if (limit-- <= 0) throw new Unported('a script that does not end');
      const op = p.s8();
      if (op < 0 && op > -31) step(g, p, op);
    } while (!g.u8(S.abort) && !g.u16(S.moved));
    ended?.();
  } catch (e) {
    if (!(e instanceof Unported) || !g.onStop) throw e;
    g.onStop(e.message);
  }
}
