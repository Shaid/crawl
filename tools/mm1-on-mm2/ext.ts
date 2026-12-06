/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.6, 7.2): the extension-call host. A script's `0D x` with x >= 0x80 reaches the engine's
 * hook H1 (`Mm2WorldExt.call`), which runs entry x - 0x80 of the screen's extension table (built by translate/events.ts; integers). Remake-only, clearly
 * marked: none of this is MM2 code. State (hook H2, saved with the game, `Mm2State.ext`):
 *
 *   [0x000, 0x100)  registers (values a script keeps across opcodes that change the condition byte; R3: 256)
 *   [0x100, 0x430)  the quest shadow: MM1 record bytes +0x6D..+0x7D, 17 per MM2 roster record (48), by roster index (the party slot's record)
 *   0x430           the screen whose scratch is loaded, + 1 (0 = none)
 *   [0x431, 0xA31)  the screen scratch: the per-visit overlay data (DS:0xC940..), refilled from the user's overlay when the party enters another screen
 *                   (hook H4: MM1 reloads the overlay at every `loadnext`; a same-screen move keeps it)
 *   [0xA31, 0xA54)  R3: the last fixed fight's MM1 parameters (FIGHT): flags (DS:3C19), level total (3C1C), count, 15 levels, 15 types; for R4's
 *                   conversion (MM1's top-up below the party's budget, groups over 11) and the differential check
 *   [0xA54, 0xA5C)  R3: the chest bytes a handler filled (CHEST: MM1 DS:3C78..3C7F), for the search bridge (R4)
 *   [0xA5C, 0xA60)  R3: the ending's rating (24 bits) and worthy count (ENDING)
 *   0xA60           R3: the extension table page the script selected (`0D EXT_PAGE_OP + p`; translate/emit.ts)
 */
import type { Mem } from '../mm2/rules-mem.ts';
import { g } from '../mm2/rules-mem.ts';
import { randRange } from '../mm2/rules.ts';
import { EV } from '../mm2/rules7.ts';
import { EXT, SRC_NPARTY, REGS_N as EMIT_REGS, EXT_PAGE, EXT_PAGE_OP, type ExtEntry } from './translate/emit.ts';
import { QUEST_LO, QUEST_HI } from './translate/lift.ts';
import { OVR_DATA } from '../mm1/ovr.ts';
import { xrun } from './translate/expr.ts';
import { fieldRow, readField, writeField, MM2_REC, MM2_ROSTER, FIELD_ROWS } from './tables/fields.ts';
import { mm2Item } from './tables/items.ts';

export const REGS = 0, REGS_N = 0x100, QUEST = REGS + REGS_N, QUEST_N = QUEST_HI - QUEST_LO + 1, ROSTER_N = 48, OD_TAG = QUEST + ROSTER_N * QUEST_N, OD = OD_TAG + 1, OD_LEN = 0x600;
export const FIGHT = OD + OD_LEN, FIGHT_LEN = 3 + 2 * 15;
/** R3: MM1's chest bytes DS:3C78..3C7F a handler filled (state, level, three items, gold word, gems), for the search bridge (R4) */
export const CHEST = FIGHT + FIGHT_LEN, CHEST_LEN = 8;
/** R3: the ending's rating (3 bytes, MM1's 24-bit sum) and the worthy count, kept for R4's display */
export const ENDING = CHEST + CHEST_LEN, ENDING_LEN = 4;
export const PAGE = ENDING + ENDING_LEN;
/** R5e (`m1m2-hp-option`): the player's HP-per-level setting chosen at new game (hp-option.ts: 0 Normal, 1 Hardy foes, 2 MM1 attrition). A save made
 *  before R5e has a state one byte shorter: the byte reads as undefined = Normal */
export const HPOPT = PAGE + 1;
export const STATE_LEN = HPOPT + 1;
if (EMIT_REGS !== REGS_N) throw new Error('mm1-on-mm2: emitter and host disagree on the register count');
const PSLOTS = -31082, PSIZE = -31066, PX = -31217, PY = -31216, CELLS = -21690;

export interface ExtCtx {
  mem: Mem;
  state: Uint8Array;
  screen: number;
  /** a key (may throw the engine's NeedInput: the interpreter is replayed from its snapshot with the answers so far) */
  key(which: number): number;
  /** the map transition the interpreter's opcode 0x0C makes (the engine's 'goto' host call) */
  goto(screen: number, x: number, y: number): void;
  /** a log line (the untranslated handler's) */
  log(what: string, d: Record<string, number>): void;
}

export const newExtState = () => new Uint8Array(STATE_LEN);
/** H4: the screen scratch for `screen` from the user's overlay data (and zeroed bss), when the party comes from another screen */
export function fillScratch(state: Uint8Array, screen: number, od: Uint8Array | null, bss: number): void {
  if (state[OD_TAG] === screen + 1) return;
  if (od && od.length + bss > OD_LEN) throw new Error(`mm1-on-mm2: screen ${screen}'s overlay data (${od.length + bss} bytes) exceeds the scratch`);
  state.fill(0, OD, OD + OD_LEN);
  if (od) state.set(od, OD);
  state[OD_TAG] = screen + 1;
}

const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
/** party slot k's MM1 record as the bridge sees it (tables/fields.ts rows from the MM2 record, the quest shadow +0x6D..+0x7D), for a by-reference run */
export function mm1Record(m: Mem, state: Uint8Array, k: number): Uint8Array {
  const out = new Uint8Array(0x80), r = rosterOf(m, k);
  if (r < 0) return out;
  for (const row of FIELD_ROWS) out[row[0]] = readField(m, g(MM2_ROSTER) + r * MM2_REC, row);
  for (let off = QUEST_LO; off <= QUEST_HI; off++) out[off] = state[QUEST + r * QUEST_N + off - QUEST_LO];
  return out;
}
/**
 * The ending's XP on MM2's curve (R3 rule, design 8): MM1 awards 500,000 XP, which takes a member of MM1's slower classes from nothing to level 11 as MM1
 * counts (MM1 training CODE+0x2A92: base 2000 doubled for levels 2..8, then +200,000 per level: 2000 * 2^7 + 2 * 200,000 = 656,000 for level 11) in
 * the proportion 500,000 / 656,000. The MM2 award keeps that proportion of what MM2 asks for level 11 (CODE+0x20796 `xpNeeded`, first class row:
 * the table entry for level 10 + 0x2EE00), read from the user's MM2 image at run time: award = floor(500,000 * need2(11) / 656,000).
 */
export const MM1_ENDING_XP = 500000, MM1_NEED_L11 = 2000 * 2 ** 7 + 2 * 200000;
export function endingXp(m: Mem): number {
  const need2 = (m.r32(g(-25998) + 8 * 4) + 0x2ee00) >>> 0;
  return Math.floor((MM1_ENDING_XP * need2) / MM1_NEED_L11);
}
/** the party's square and facing (0..3 N E S W) on the MM2 side */
export const partyAt = (m: Mem) => ({ cell: (m.r8(g(PY)) << 4) | m.r8(g(PX)), facing: Math.max(0, [0x4e, 0x45, 0x53, 0x57].indexOf(m.r8(g(-31153)))), nparty: m.r8(g(PSIZE)) });
/** MM2's condition byte (the gate's match bit) */
export const setCondByte = (m: Mem, v: number) => m.w8(g(EV.cond), v & 0xff);
const rosterOf = (m: Mem, k: number) => { const w = s16(m.r16(g(PSLOTS) + 2 * k)); return w >= 0 && w < ROSTER_N ? w : -1; };
const toupper = (c: number) => (c >= 0x61 && c <= 0x7a ? c - 32 : c);

/** the entry an extension call `0D 0x80 + id` names (null: a page switch, done here; or no such entry) */
export function extEntryOf(table: ExtEntry[], id: number, state: Uint8Array): ExtEntry | null {
  if (id >= EXT_PAGE_OP - 0x80) { state[PAGE] = id - (EXT_PAGE_OP - 0x80); return null; }
  return table[state[PAGE] * EXT_PAGE + id] ?? null;
}
/** run one extension entry */
export function runExt(e: ExtEntry, c: ExtCtx): void {
  const m = c.mem, cond = g(EV.cond);
  const setCond = (v: number) => m.w8(cond, v & 0xff);
  const value = (a: number[], st: Uint8Array) => (a[0] === 0 ? a[1] : a[0] === 1 ? a[2 + st[REGS + a[1]]] : xrun(a.slice(1), r => st[REGS + r]) & 0xff);
  // a member's MM1 field through the bridge (tables/fields.ts): the MM2 record of the party slot's roster index
  const fieldAt = (k: number, off: number) => {
    const r = rosterOf(m, k), row = fieldRow(off);
    return r < 0 || !row ? null : { rec: g(MM2_ROSTER) + r * MM2_REC, row };
  };
  switch (e[0]) {
    case EXT.STORE: c.state[REGS + e[1]] = m.r8(cond); return;
    case EXT.TEST: setCond(e.slice(2).includes(c.state[REGS + e[1]]) ? 1 : 0); return;
    case EXT.INSET: setCond(e.slice(1).includes(m.r8(cond)) ? 1 : 0); return;
    case EXT.KEY: {
      const any = e[1], n = e[2], keys = e.slice(3, 3 + n), codes = e.slice(3 + n, 3 + 2 * n);
      for (;;) {
        const k = toupper(c.key(1) & 0xff), i = keys.indexOf(k);
        if (i >= 0) { setCond(codes[i]); return; }
        if (any) { setCond(0); return; }
      }
    }
    case EXT.LOAD: if (e[1] === SRC_NPARTY) setCond(s16(m.r16(g(PSIZE)))); return;
    case EXT.ODGET: setCond(c.state[OD + e[1] - OVR_DATA]); return;
    case EXT.ODSET: c.state[OD + e[1] - OVR_DATA] = value(e.slice(2), c.state); return;
    case EXT.QGET: { const r = rosterOf(m, e[1]); setCond(r < 0 ? 0 : c.state[QUEST + r * QUEST_N + e[2] - QUEST_LO]); return; }
    case EXT.QSET: { const r = rosterOf(m, e[1]); if (r >= 0) c.state[QUEST + r * QUEST_N + e[2] - QUEST_LO] = value(e.slice(3), c.state); return; }
    case EXT.ERASE: {
      const at = g(CELLS) + (m.r8(g(PY)) << 4) + m.r8(g(PX));
      m.w8(at, m.r8(at) & 0x7f);
      m.w8(g(EV.cell), m.r8(g(EV.cell)) & 0x7f);
      return;
    }
    case EXT.GOTO: m.w8(g(PX), e[2]); m.w8(g(PY), e[3]); c.goto(e[1], e[2], e[3]); m.w8(g(EV.rerun), 1); return;
    case EXT.LOG: c.log(e[1] === 1 ? 'gate' : 'untranslated', { screen: e[2], handler: e[3] }); return;
    case EXT.RAND: setCond(randRange(m, 1, e[1])); return;
    case EXT.EVAL: setCond(xrun(e.slice(1), r => c.state[REGS + r]) ? 1 : 0); return;
    case EXT.FGET: { const f = fieldAt(e[1], e[2]); setCond(f ? readField(m, f.rec, f.row) : 0); return; }
    case EXT.FSET: { const f = fieldAt(e[1], e[2]); if (f) writeField(m, f.rec, f.row, value(e.slice(3), c.state)); return; }
    case EXT.CSET: {
      // MM1's chest byte i into the block, and the loot bytes into MM2's found buffer (opcode 0x2A's layout, rules7): items 2..4 -> A4-16156.. (the
      // MM2 id, its instance flags at A4-16153.., no charges: MM1's chest item has none either; tables/items.ts), gold word 5/6 -> the u32 at A4-16144, gems 7 -> the u16 at A4-16146; state / level (0, 1) stay in the block
      const i = e[1], v = value(e.slice(2), c.state) & 0xff;
      c.state[CHEST + i] = v;
      if (i >= 2 && i <= 4) { const it = mm2Item(v); m.w8(g(-16156) + i - 2, it.id); m.w8(g(-16150) + i - 2, 0); m.w8(g(-16153) + i - 2, it.flags); }
      else if (i === 5 || i === 6) m.w32(g(-16144), c.state[CHEST + 5] | (c.state[CHEST + 6] << 8));
      else if (i === 7) m.w16(g(-16146), v);
      return;
    }
    case EXT.SEARCH: m.w8(g(-31052), 0xfe); return;
    case EXT.ENDING: {
      // ASTRAL f5EA (code): per member, +0x7D bit 7 set -> counted; else bit 6 set -> MM1 adds 500,000 XP, +0x7D = 0xFF, counted. The XP is scaled to MM2's
      // curve (`endingXp`). The rating: MM1 sums bytes +0x10..+0x7D of each member into the 24-bit word DS:CE4D (from the overlay scratch), +1 to its high
      // byte for a member with +0x7D != 0; kept in the extension state (MM2 has no script number print: R4)
      let count = 0;
      let rating = c.state[OD + 0xce4d - OVR_DATA] | (c.state[OD + 0xce4e - OVR_DATA] << 8) | (c.state[OD + 0xce4f - OVR_DATA] << 16);
      const award = endingXp(m);
      for (let k = 0; k < m.r8(g(PSIZE)); k++) {
        const r = rosterOf(m, k);
        if (r < 0) continue;
        const qa = QUEST + r * QUEST_N + 0x7d - QUEST_LO, q = c.state[qa];
        if (q & 0x80) count++;
        else if (q & 0x40) {
          const xa = g(MM2_ROSTER) + r * MM2_REC + 0x62;
          m.w32(xa, Math.min(0xffffffff, m.r32(xa) + award) >>> 0);
          c.state[qa] = 0xff; count++;
        }
        const rec = mm1Record(m, c.state, k);
        for (let off = 0x10; off < 0x7e; off++) rating += rec[off];
        if (rec[0x7d]) rating += 0x10000;
      }
      c.state[ENDING] = rating & 0xff; c.state[ENDING + 1] = (rating >> 8) & 0xff; c.state[ENDING + 2] = (rating >> 16) & 0xff; c.state[ENDING + 3] = count;
      setCond(count ? 1 : 0);
      return;
    }
    case EXT.MULTI: for (let i = 1; i < e.length; i += 1 + e[i]) runExt(e.slice(i + 1, i + 1 + e[i]), c); return;
    case EXT.FIGHT: {
      const n = e[3];
      c.state.fill(0, FIGHT, FIGHT + FIGHT_LEN);
      c.state[FIGHT] = e[1]; c.state[FIGHT + 1] = e[2]; c.state[FIGHT + 2] = n;
      for (let i = 0; i < n; i++) { c.state[FIGHT + 3 + i] = e[4 + i]; c.state[FIGHT + 18 + i] = e[4 + n + i]; }
      return;
    }
    default: throw new Error(`mm1-on-mm2: unknown extension op ${e[0]}`);
  }
}
