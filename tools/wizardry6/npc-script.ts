/**
 * Wizardry 6 (Amiga): the NPC module's script processor and event triggers (game-rules section 23, pass 18). Original TypeScript derived
 * from the disassembly only, diffed against the game under Unicorn (oracle/npc.py script -> oracle/npc-script-vectors.json,
 * __tests__/npc-script.test.ts).
 *
 *  - `runScript`: LAB_1848(member, script) (CODE+0x421ba). The script number indexes the NPC record's 13-word table (+64, A4-8894) for a
 *    section-6 record of 8 entries {word operand, byte argument, byte case}, run in order through a 45-case jump table (CODE+0x433c4).
 *    Case 0 ends the script (0); cases 2, 3, 8, 39, 40 and 41 end the meeting's pass (1); the gates (18-24, 29) end the script (0); the
 *    calls (6, 12, 25-29, 31, 34, 38) run another script and pass a 1 up. After the eighth entry the routine returns whatever D0 held
 *    (`d0` below: the last case's left-over register; the presentation callees count as 0, as the harness stubs them).
 *  - the item helpers it runs: LAB_1812 give (CODE+0x41adc), LAB_1827 find (CODE+0x41e40), LAB_17FE remove (CODE+0x417b0), LAB_180D use
 *    one (CODE+0x419d6), LAB_180F row weight (CODE+0x41a3e), LAB_17F5 charges (CODE+0x41552);
 *  - `closingText`: LAB_1835(msg, arg) (CODE+0x41fdc), case 41: a text window of messages msg, msg+1, ... until one is missing, a blinking
 *    key wait, then arg 0..2 sets bit arg of every member's +408 and puts the party at a fixed place (state 6), arg 3 ends the meeting;
 *  - `eventTrigger`: LAB_18A5(member, event, w, b1, b2) (CODE+0x4343c): the NPC record's 8 triggers (+16, 6 bytes each) for an event
 *    (1 talk-like, 2 a gift: the sum A4-8812 against a threshold, 6 after a fight, 7 after leaving, ...).
 *
 * Presentation stays effects named as the oracle logs them (message boxes LAB_17B4 / LAB_17B7 / LAB_17B9, the scene LAB_1764 / LAB_1709 /
 * LAB_1774, delays and waits LAB_1796 / LAB_179C, the message window LAB_182F / LAB_1830 / LAB_173F / LAB_1831, member lines LAB_1749,
 * the hand reset LAB_17F8, the talk unit's JT -32184 / -32190, LoadMessage jt-32676, the substitution jt-32682, the window and key JTs of
 * LAB_1835). The talk unit's reply JT -32172 (a script number) is the caller's (`ScriptIO.talk`, round 3).
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import { testBit } from './planner';
import { setBit } from './scripted';
import { resolveRegion } from './entities2';
import { TURNED_AWAY } from './npc-talk';
import { canAct, poolGold, type NpcCtx, type NpcInput, type NpcWait } from './npc';

const s16 = (v: number) => (v << 16) >> 16;
const s32 = (v: number) => v | 0;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
const hex32 = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');

export interface ScriptIO {
  /** ReadSection: section 6 (32-byte scripts) and section 1 (74-byte items) */
  read(sec: number, idx: number): Uint8Array;
  /** JT -32172(member, operand, arg): the talk unit's reply, a script number (npc-talk.ts `talkReply`) */
  talk(member: number, operand: number, arg: number): number | Generator<NpcWait, number, NpcInput>;
  /** the talk unit's message window and printers on the engine's screen (npc-talk.ts); absent: only logged */
  ui?: {
    open(): void;
    close(): void;
    /** JT -32184 = LAB_1AA0(msg) */
    print(msg: number): Generator<NpcWait, void, NpcInput>;
    /** JT -32190 = LAB_1A8E(text at addr, colour), then LAB_173F */
    printAt(addr: number, colour: number): Generator<NpcWait, void, NpcInput>;
    /** the closing text's own window, lines and key wait (npc-talk.ts `closingScreen`); absent: only logged */
    closing?: { open(): void; line(msg: number): void; wait(): Generator<NpcWait, void, NpcInput>; close(): void };
  };
  /** LoadMessage of `id` into `addr` (null: a buffer on the routine's stack). The harness leaves memory alone; the engine writes the text */
  message?(id: number, addr: number | null): void;
  /** the message reader found `id` (A4-22718 = 0 after LoadMessage) */
  found(id: number): boolean;
  /** LAB_1835's key wait: JT -32604 (a key or click ended it), -32538 (input ready), -32532 (the key) */
  poll(name: 'jt-32604' | 'jt-32538' | 'jt-32532'): number;
  /** the handle JT -32748 returns for LAB_1835's window (the harness's stub: 0) */
  window?(): number;
  /** an engine guard against scripts that call themselves for ever (the game has none: its stack would overflow) */
  depth?: number;
  /** LAB_17B4(msg, mode): the greeting box (npc-scene.ts `greetingBox`); absent: only logged */
  box?(msg: number, mode: number): Generator<NpcWait, void, NpcInput>;
}

const A = (c: NpcCtx, d: number) => c.a4 + d;
const P = (c: NpcCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const W = (c: NpcCtx, d: number) => s16(c.m.u16(A(c, d)));
const row = (c: NpcCtx, i: number, s: number) => P(c, i) + 64 + 8 * s16(s);
const stackable = (c: NpcCtx, kind: number) => c.m.u8(A(c, -31716) + kind) === 1;
const word = (r: Uint8Array, o: number) => (r[o]! << 8) | r[o + 1]!;
const ctx2 = (c: NpcCtx) => ({ m: c.m as any, a4: c.a4, rng: { random: c.random } as any });

function readSec(io: ScriptIO, fx: Effect[], sec: number, idx: number): Uint8Array {
  fx.push(['read', hex16(sec) + hex16(idx)]);
  return io.read(sec, idx & 0xffff);
}
function message(_c: NpcCtx, io: ScriptIO, fx: Effect[], id: number, addr: number | null): void {
  fx.push(['jt-32676', hex16(id)]);
  io.message?.(id & 0xffff, addr);
}
function w32(m: W6Bytes, a: number, v: number): void { m.w16(a, v >>> 16); m.w16(a + 2, v); }
function strlen(m: W6Bytes, a: number): number { let n = 0; while (m.u8(a + n)) n++; return n; }

// ---- the item helpers ----------------------------------------------------------------------------------------------------------------------
/** LAB_17F5(base, count, sides): base + count x (Random(sides) + 1) */
export function charges(c: NpcCtx, base: number, count: number, sides: number): number {
  let v = base & 0xffff;
  for (let n = count & 0xff; n > 0; n--) v = (v + c.random(sides & 0xff) + 1) & 0xffff;
  return s16(v);
}
/** LAB_180F(slot, member): the row's weight word (+2) times its count when the kind stacks (at least 1) */
function rowWeight(c: NpcCtx, slot: number, who: number): number {
  const r = row(c, who, slot);
  let mult = 1;
  if (stackable(c, c.m.u8(r + 4))) { mult = c.m.u8(r + 6); if (mult < 1) mult = 1; }
  return Math.imul(s16(c.m.u16(r + 2)), mult);
}
/** LAB_1827(member, id) (CODE+0x41e40): the first carried row (0..9, then 10..21) holding item `id`, or -1 */
export function findItem(c: NpcCtx, who: number, id: number): number {
  const { m } = c, p = P(c, who);
  for (let d = 0; d < m.u8(p + 428); d++) if (m.u16(row(c, who, d)) === (id & 0xffff)) return d;
  for (let d = 0; d < m.u8(p + 429); d++) if (m.u16(row(c, who, d + 10)) === (id & 0xffff)) return d + 10;
  return -1;
}
/**
 * LAB_1812(member, id, qty) (CODE+0x41adc): give item `id` (section 1); qty -1 rolls the item's charges. A stack of the same stackable
 * item with room (count + qty <= 250) takes it, else a new row in the first list (up to 10) or the second (up to 12); -1 when both are
 * full. The weight word +32 is summed again.
 */
export function giveItem(c: NpcCtx, io: ScriptIO, fx: Effect[], who: number, id: number, qty: number): number {
  const { m } = c, p = P(c, who);
  const rec = readSec(io, fx, 1, id);
  if (s16(qty) === -1) qty = charges(c, word(rec, 20), rec[22]!, rec[23]!);
  let mode = 1, at = m.u8(p + 428);
  const fits = (s: number) => m.u16(row(c, who, s)) === (id & 0xffff) && stackable(c, m.u8(row(c, who, s) + 4))
    && ((m.u8(row(c, who, s) + 6) + qty) & 0xffff) <= 0xfa;
  for (let d = m.u8(p + 428) - 1; d >= 0; d--) if (fits(d)) { at = d; mode = 0; }
  if (at >= 10) {
    mode = 2;
    at = m.u8(p + 429) + 10;
    for (let d = m.u8(p + 429) - 1; d >= 0; d--) if (fits(d + 10)) { at = d + 10; mode = 0; }
    if (at >= 0x16) return -1;
  }
  const r = row(c, who, at);
  if (mode > 0) {
    m.w8(r + 6, 0);
    if (mode === 1) m.w8(p + 428, m.u8(p + 428) + 1); else m.w8(p + 429, m.u8(p + 429) + 1);
  }
  m.w16(r, id); m.w8(r + 4, rec[60]!); m.w8(r + 5, rec[61]!); m.w16(r + 2, word(rec, 30));
  m.w8(r + 6, m.u8(r + 6) + qty);
  m.w8(r + 7, 0);
  const f = rec[59]!;
  for (const [from, to] of [[3, 2], [2, 3], [4, 4], [5, 5], [1, 6]] as const) if (f & (1 << from)) m.w8(r + 7, m.u8(r + 7) | (1 << to));
  m.w16(p + 32, 0);
  for (let d = 0; d < m.u8(p + 428); d++) m.w16(p + 32, m.u16(p + 32) + rowWeight(c, d, who));
  for (let d = 0; d < m.u8(p + 429); d++) m.w16(p + 32, m.u16(p + 32) + rowWeight(c, d + 10, who));
  return 0;
}
/**
 * LAB_17FE(member, slot) (CODE+0x417b0): drop a carried row. In the first list the equipment slots pointing at it are reset (the hands
 * through LAB_17F8, slot 2 clears +354, slots 3..7 take +352 back) and later rows move down with their pointers; the second list only
 * moves down. Returns the loop's last index (the D0 the caller may see).
 */
export function removeRow(c: NpcCtx, fx: Effect[], who: number, slot: number): number {
  const { m } = c, p = P(c, who);
  let d = s16(slot);
  if (d < 10) {
    for (let k = 0; k < 8; k++) {
      if (m.u8(p + 272 + k) !== (slot & 0xffff)) continue;
      if (k < 2) { fx.push(['LAB_17F8', hex16(who) + hex16(k)]); c.hand?.(who, k); }
      else if (k === 2) m.w8(p + 354, 0);
      else m.w8(p + 352 + k, m.u8(p + 352));
      m.w8(p + 272 + k, 0xff);
    }
    m.w16(row(c, who, slot), 0);
    m.w8(p + 428, m.u8(p + 428) - 1);
    for (; (d & 0xffff) < m.u8(p + 428); d++) {
      for (let b = 0; b < 8; b++) m.w8(row(c, who, d) + b, m.u8(row(c, who, d + 1) + b));
      for (let k = 0; k < 8; k++) if (m.u8(p + 272 + k) === d + 1) m.w8(p + 272 + k, d);
    }
    return d & 0xffff;
  }
  m.w8(p + 429, m.u8(p + 429) - 1);
  for (; (d & 0xffff) < m.u8(p + 429) + 10; d++) for (let b = 0; b < 8; b++) m.w8(row(c, who, d) + b, m.u8(row(c, who, d + 1) + b));
  return d & 0xffff;
}
/** LAB_180D(member, slot) (CODE+0x419d6): one unit of a stack used; the row goes at 0 */
export function useOne(c: NpcCtx, fx: Effect[], who: number, slot: number): number {
  const off = (Math.imul(s16(who), 0x1b0) + s16(slot) * 8) | 0;
  const a = row(c, who, slot) + 6;
  if (c.m.u8(a) > 0) {
    c.m.w8(a, c.m.u8(a) - 1);
    if (c.m.u8(a) === 0) return removeRow(c, fx, who, slot);
  }
  return off;
}

// ---- the closing text (case 41) ------------------------------------------------------------------------------------------------------------
/** LAB_1835(msg, arg) (CODE+0x41fdc) */
export function* closingText(c: NpcCtx, io: ScriptIO, fx: Effect[], msg: number, arg: number): Generator<NpcWait, number, NpcInput> {
  const { m } = c;
  m.w16(A(c, -10900), 0); m.w16(A(c, -10898), 0);
  let reopen = false;
  if (m.u32(A(c, -7876)) !== 0) { fx.push(['LAB_1830', '']); io.ui?.close(); reopen = true; }
  fx.push(['jt-32748', [1, 1, 0x26, 0x17, 0x1e, 1, 0, 1].map(hex16).join('')]);
  const h = (io.window?.() ?? 0) >>> 0;
  m.w16(A(c, -7876), h >>> 16); m.w16(A(c, -7874), h);
  m.w16(A(c, -8800), 0x15);
  io.ui?.closing?.open();
  let id = msg & 0xffff;
  for (;;) {
    message(c, io, fx, id, null);
    if (!io.found(id)) break;
    fx.push(['LAB_1831', '']);
    io.ui?.closing?.line(id);
    id = (id + 1) & 0xffff;
  }
  let ph = 3, cnt = 0, go = true;
  fx.push(['jt-32526', '']);
  do {
    if (cnt === 10) {
      cnt = 0;
      fx.push(['jt-32730', hex32(h) + hex16(0x25) + hex16(m.u16(A(c, -8800)))]);
      if (ph < 2) fx.push(['jt-32562', hex32(h) + hex16(0x20) + hex16(1)]); else fx.push(['jt-32556', hex32(h) + hex16(0x7e) + hex16(1)]);
      ph = (ph + 1) % 4;
    } else { cnt++; fx.push(['jt-32514', ''], ['jt-32514', '']); }
    fx.push(['jt-32604', '']);
    if (s16(io.poll('jt-32604')) !== 0) go = false;
    fx.push(['jt-32538', hex16(1)]);
    if (s16(io.poll('jt-32538')) === 1) {
      fx.push(['jt-32532', hex16(1)]);
      if ((io.poll('jt-32532') & 0xff) === 0x0d) go = false;
    }
  } while (go);
  if (io.ui?.closing) { yield* io.ui.closing.wait(); io.ui.closing.close(); }
  fx.push(['LAB_1830', '']);
  if (reopen) { fx.push(['LAB_182F', '']); io.ui?.open(); }
  m.w16(A(c, -8800), 4);
  const a = s16(arg);
  if (a >= 0 && a <= 2) {
    for (const [d, v] of [[-18338, 0x89], [-18336, 0x97], [-18334, 1], [-18332, 4], [-18330, 2], [-18340, 0x0c], [-18328, 2]] as const) m.w16(A(c, d), v);
    for (let j = 0; j < W(c, -15306); j++) setBit(ctx2(c), P(c, j) + 408, a, 1);
    m.w16(A(c, -18610), 6); m.w16(A(c, -18608), 0x12);
    return 1;
  }
  return a === 3 ? 1 : 0;
}

// ---- the script processor ------------------------------------------------------------------------------------------------------------------
/** the region resolver JT -32388 on the party's place, then the cell's entity index A4-18148 (cases 8 and 37) */
function placeParty(c: NpcCtx): void {
  const { m } = c;
  const f = resolveRegion(ctx2(c), m.u16(A(c, -18330)), m.u16(A(c, -18338)), m.u16(A(c, -18336)));
  if (f) { m.w16(A(c, -18334), f.x); m.w16(A(c, -18332), f.y); m.w16(A(c, -18330), f.r); }
  m.w16(A(c, -18148), m.u8(m.u32(A(c, -18458)) + W(c, -18330) + 1728));
}
const levelFlags = (c: NpcCtx, base: number) => A(c, base) + 10 * W(c, -18340);

/** LAB_1848(member, script) (CODE+0x421ba). Returns the routine's D0 word (1 ends the meeting's pass) */
export function* runScriptGen(c: NpcCtx, io: ScriptIO, fx: Effect[], who: number, script: number, depth = 0): Generator<NpcWait, number, NpcInput> {
  const { m } = c;
  if (io.depth !== undefined && depth > io.depth) return 0;
  const idx = m.u16(A(c, -8894) + 2 * s16(script));
  const rec = readSec(io, fx, 6, idx);
  const sub = (s: number) => runScriptGen(c, io, fx, who, s, depth + 1);
  const np = () => W(c, -15306);
  let d0 = 0;
  for (let k = 0; k < 8; k++) {
    const op = s16(word(rec, 4 * k)), arg = rec[4 * k + 2]!, cs = rec[4 * k + 3]!;
    switch (cs) {
      case 0: return 0;
      case 1:                                        // a message: the talk unit's printer, or a message box (arg - 1)
        if (arg === 0) {
          if (m.u32(A(c, -7876)) === 0) {
            fx.push(['LAB_182F', ''], ['jt-32184', hex16(op)]);
            if (io.ui) { io.ui.open(); yield* io.ui.print(op); io.ui.close(); }
            fx.push(['LAB_1830', '']);
          } else { fx.push(['jt-32184', hex16(op)]); if (io.ui) yield* io.ui.print(op); }
        } else { fx.push(['LAB_17B4', hex16(op) + hex16(arg - 1)]); if (io.box) yield* io.box(op & 0xffff, (arg - 1) & 0xffff); }
        d0 = 0; break;
      case 2:                                        // the NPC attacks: the fight against record +134
        fx.push(['LAB_17B9', hex16(0x605) + hex16(1)]);
        m.w16(A(c, -15102), m.u8(A(c, -8824))); m.w16(A(c, -15100), 1); m.w16(A(c, -15128), 0); m.w16(A(c, -8806), 0);
        m.w16(A(c, -18610), 10); m.w16(A(c, -18608), 0x12);
        return 1;
      case 3:                                        // the NPC leaves
        if (arg === 0) fx.push(['LAB_17B9', hex16(0x606) + hex16(0)]);
        m.w16(A(c, -8806), 1); m.w16(A(c, -18610), 5); m.w16(A(c, -18608), 0x12);
        return 1;
      case 4: {                                      // the scene: picture arg at column x, row y (operand = y * 256 + x)
        const y = Math.trunc(op / 256), x = op % 256;
        if (arg > 0) {
          fx.push(['LAB_1764', hex16(arg) + hex16(y)]);
          c.scene?.load?.(arg, y);
          m.w16(A(c, -15160) + 2 * x, y);
          fx.push(['LAB_1709', hex16(y) + hex16(x)], ['LAB_1774', '']);
          c.scene?.init?.(y, x); c.scene?.frame?.(m);
        } else { m.w16(A(c, -15160) + 2 * x, 0); fx.push(['LAB_1774', '']); c.scene?.frame?.(m); }
        d0 = 0; break;
      }
      case 5: fx.push(['LAB_1796', hex16(arg)]); c.scene?.pause?.(arg); d0 = 0; break;
      case 6: {                                      // the talk unit's reply: a script to run, else the next message
        const open = m.u32(A(c, -7876)) === 0;
        if (open) { fx.push(['LAB_182F', '']); io.ui?.open(); }
        fx.push(['jt-32172', hex16(who) + hex16(op) + hex16(arg)]);
        const tv = io.talk(who, op, arg);
        const v = s16(typeof tv === 'number' ? tv : yield* tv);
        if (open) { fx.push(['LAB_1830', '']); io.ui?.close(); }
        d0 = 0;
        // Esc at a question asked until it is answered (remake addition, npc-talk.ts): the meeting ends as in case 8, the engine puts the party back
        if (v === TURNED_AWAY) { m.w16(A(c, -18610), 5); m.w16(A(c, -18608), 0x12); return 1; }
        if (v > 1) {
          const r = yield* sub(v);
          if (s16(r) === 1) return 1;
          d0 = r;
        } else if (m.u32(A(c, -7876)) !== 0) {
          message(c, io, fx, op + 1, A(c, -10836));
          const n = strlen(m, A(c, -10836));
          d0 = n;
          if (n > 0) {
            fx.push(['jt-32190', hex32(A(c, -10836)) + hex16(5)], ['LAB_173F', hex32(m.u32(A(c, -7876)))]);
            if (io.ui) yield* io.ui.printAt(A(c, -10836), 5);
            d0 = 0;
          }
        }
        break;
      }
      case 7: fx.push(['LAB_179C', '']); d0 = 0; break;
      case 8: {                                      // one step back (against the facing), turned round
        const f = W(c, -18328);
        if (f === 0) m.w16(A(c, -18336), m.u16(A(c, -18336)) - 1);
        else if (f === 1) m.w16(A(c, -18338), m.u16(A(c, -18338)) - 1);
        else if (f === 2) m.w16(A(c, -18336), m.u16(A(c, -18336)) + 1);
        else if (f === 3) m.w16(A(c, -18338), m.u16(A(c, -18338)) + 1);
        m.w16(A(c, -18328), (W(c, -18328) + 2) % 4);
        placeParty(c);
        m.w16(A(c, -18610), 5); m.w16(A(c, -18608), 0x12);
        return 1;
      }
      case 9: {                                      // give an item: this member, else the first with room
        let got = giveItem(c, io, fx, who, op, -1), to = who;
        for (let j = 0; j < np() && got === -1; j++) { got = giveItem(c, io, fx, j, op, -1); to = j; }
        if (got === -1) return 0;
        d0 = 4 * k;
        if (arg === 1) {
          message(c, io, fx, 0x60b, A(c, -10836));
          fx.push(['jt-32682', hex32(A(c, -10836)) + hex32(P(c, to)) + hex16(0x5e)], ['LAB_17B7', hex32(A(c, -10836)) + hex16(1)]);
          d0 = 0;
        }
        break;
      }
      case 10: {                                     // take an item from this member (one of a stack)
        const s = findItem(c, who, op);
        d0 = -1;
        if (s !== -1) d0 = stackable(c, m.u8(row(c, who, s) + 4)) ? useOne(c, fx, who, s) : removeRow(c, fx, who, s);
        break;
      }
      case 11: {                                     // gold to the member, out of the NPC's purse (+122, not below 0)
        const v = Math.imul(op, arg);
        w32(m, P(c, who) + 20, (m.u32(P(c, who) + 20) + v) >>> 0);
        w32(m, A(c, -8836), (m.u32(A(c, -8836)) - v) >>> 0);
        if (s32(m.u32(A(c, -8836))) < 0) w32(m, A(c, -8836), 0);
        d0 = v; break;
      }
      case 12: {                                     // the member pays operand x 10 (0: everyone's gold), pooling first; else script arg
        const cost = Math.imul(op, 10);
        if (cost === 0) for (let j = 0; j < np(); j++) w32(m, P(c, j) + 20, 0);
        if (cost > s32(m.u32(P(c, who) + 20))) {
          poolGold(c, who);
          if (cost > s32(m.u32(P(c, who) + 20))) return s16(yield* sub(arg)) === 1 ? 1 : 0;
        }
        w32(m, P(c, who) + 20, (m.u32(P(c, who) + 20) - cost) >>> 0);
        w32(m, A(c, -8836), (m.u32(A(c, -8836)) + cost) >>> 0);
        d0 = cost; break;
      }
      case 14: case 15:                              // a level flag (1..78) set or cleared; 15 also the second array
        d0 = 4 * k;
        if (op > 0 && op < 0x4f) {
          setBit(ctx2(c), levelFlags(c, -18290), op, arg);
          if (cs === 15) setBit(ctx2(c), levelFlags(c, -30310), op, arg);
          d0 = (op & 0xffff) >>> 3;
        }
        break;
      case 16: case 17:                              // the NPC's flag (1..14); 17 also its saved copy
        d0 = 4 * k;
        if (op > 0 && op < 0x0f) {
          setBit(ctx2(c), A(c, -8798), op, arg);
          if (cs === 17) setBit(ctx2(c), A(c, -30142) + 2 * W(c, -8816), op, arg);
          d0 = (op & 0xffff) >>> 3;
        }
        break;
      case 18: case 19: case 20: case 21: {          // gates on a level flag (18 / 19) or the NPC's flag (20 / 21)
        const f = testBit(m as any, cs < 20 ? levelFlags(c, -18290) : A(c, -8798), op & 0xffff);
        if ((cs & 1) === 0 ? f === 1 : f === 0) return 0;
        d0 = f; break;
      }
      case 22: case 23: {                            // gates on an item: this member (arg 0) or anyone
        let f: number;
        if (arg === 0) { f = findItem(c, who, op); d0 = f; } else {
          f = -1; let j = 0;
          while (j < np() && f === -1) { f = findItem(c, j, op); j++; }
          d0 = j;
        }
        if (cs === 22 ? f === -1 : f !== -1) return 0;
        break;
      }
      case 24: { const r = c.random(100); if (r > op) return 0; d0 = r; break; }
      case 25: case 26: case 27: case 28: {          // a flag decides whether script arg runs
        const f = testBit(m as any, cs < 27 ? levelFlags(c, -18290) : A(c, -8798), op & 0xffff);
        d0 = f;
        if ((cs & 1) === 1 ? f === 0 : f === 1) { const r = yield* sub(arg); if (s16(r) === 1) return 1; d0 = r; }
        break;
      }
      case 29: {
        const r = c.random(100);
        d0 = r;
        if (r < op) { const q = yield* sub(arg); if (s16(q) === 1) return 1; d0 = q; }
        break;
      }
      case 30:                                       // every able member: a message, +297 up by one
        for (let j = 0; j < np(); j++) {
          if (m.u8(P(c, j) + 417) !== 0) continue;
          message(c, io, fx, 0x60c, A(c, -10836));
          fx.push(['jt-32682', hex32(A(c, -10836)) + hex32(P(c, j)) + hex16(0x5e)], ['LAB_17B7', hex32(A(c, -10836)) + hex16(1)]);
          m.w8(P(c, j) + 297, m.u8(P(c, j) + 297) + 1);
          fx.push(['LAB_1749', hex16(j) + hex16(W(c, -8802))]);
        }
        d0 = Math.max(np(), 0); break;
      case 31: {                                     // HP to a random part of itself, max HP down 1..4, unless someone carries item 0xf5
        let s = op;
        for (let j = 0; j < np(); j++) {
          const p = P(c, j);
          if (m.u8(p + 417) >= 3) continue;
          if (findItem(c, j, 0xf5) !== -1) { s = arg; j = np(); continue; }
          message(c, io, fx, 0x60d, A(c, -10836));
          fx.push(['jt-32682', hex32(A(c, -10836)) + hex32(p) + hex16(0x5e)], ['LAB_17B7', hex32(A(c, -10836)) + hex16(1)]);
          m.w16(p + 24, c.random(s16(m.u16(p + 24))) + 1);
          m.w16(p + 26, m.u16(p + 26) - (c.random(4) + 1));
          if (s16(m.u16(p + 26)) < 1) m.w16(p + 26, 1);
          if (s16(m.u16(p + 24)) > s16(m.u16(p + 26))) m.w16(p + 24, m.u16(p + 26));
          fx.push(['LAB_1749', hex16(j) + hex16(W(c, -8802))]);
        }
        const r = yield* runScriptGen(c, io, fx, 0, s, depth + 1);
        if (s16(r) === 1) return 1;
        d0 = r; break;
      }
      case 32:                                       // up to two stats (operand - 1, arg - 1; above 7 a random one) +1 below 18
        for (let j = 0; j < np(); j++) {
          const two = [s16(op - 1), s16(arg - 1)];
          for (let t = 0; t < 2; t++) {
            let v = two[t]!;
            if (v < 0) continue;
            if (v > 7) v = c.random(8);
            const a = P(c, j) + 300 + v;
            if (m.u8(a) >= 0x12) continue;
            m.w8(a, m.u8(a) + 1);
            message(c, io, fx, 0x1397, A(c, -10836));
            message(c, io, fx, 0x13ba + v, A(c, -10756));
            fx.push(['jt-32682', hex32(A(c, -10836)) + hex32(P(c, j)) + hex16(0x5e)], ['jt-32682', hex32(A(c, -10836)) + hex32(A(c, -10756)) + hex16(0x24)],
              ['LAB_17B7', hex32(A(c, -10836)) + hex16(1)]);
          }
        }
        d0 = Math.max(np(), 0); break;
      case 33: {                                     // stamina: the sum of operand rolls of Random(8) taken (arg > 0) or given
        let sum = 0;
        for (let t = 0; t < op; t++) sum = (sum + c.random(8)) & 0xffff;
        const p = P(c, who);
        if (arg > 0) {
          m.w16(p + 28, m.u16(p + 28) - sum);
          if (s16(m.u16(p + 28)) < 0) { m.w16(p + 28, 0); m.w8(p + 292, sum & 0xff); }
        } else {
          m.w16(p + 28, m.u16(p + 28) + sum);
          if (s16(m.u16(p + 28)) > s16(m.u16(p + 30))) m.w16(p + 28, m.u16(p + 30));
        }
        fx.push(['LAB_1749', hex16(who) + hex16(W(c, -8802))]);
        d0 = 0; break;
      }
      case 34: { const r = yield* sub(arg); if (s16(r) === 1) return 1; d0 = r; break; }
      case 35: { const id = op + 2 * c.random(arg); fx.push(['LAB_17B4', hex16(id) + hex16(1)]); if (io.box) yield* io.box(id & 0xffff, 1); d0 = 0; break; }
      case 36:                                       // the party turns to the operand
        m.w16(A(c, -18328), op);
        fx.push(['LAB_1774', ''], ['LAB_1796', hex16(4)]);
        c.scene?.frame?.(m); c.scene?.pause?.(4);
        d0 = 0; break;
      case 37:                                       // operand steps in direction arg (0 +y, 1 +x, 2 -y, 3 -x), each placed and shown
        for (let t = 0; t < op; t++) {
          if (arg === 0) m.w16(A(c, -18336), m.u16(A(c, -18336)) + 1);
          else if (arg === 1) m.w16(A(c, -18338), m.u16(A(c, -18338)) + 1);
          else if (arg === 2) m.w16(A(c, -18336), m.u16(A(c, -18336)) - 1);
          else if (arg === 3) m.w16(A(c, -18338), m.u16(A(c, -18338)) - 1);
          placeParty(c);
          fx.push(['LAB_1774', ''], ['LAB_1796', hex16(4)]);
          c.scene?.frame?.(m); c.scene?.pause?.(4);
        }
        d0 = 4 * k; break;
      case 38:                                       // the member cannot act: script arg
        if (canAct(c, who, fx)) { d0 = 1; break; }
        { const r = yield* sub(arg); if (s16(r) === 1) return 1; d0 = r; }
        break;
      case 39: return 1;
      case 40:                                       // the party is put at a fixed place (state 6)
        for (const [d, v] of [[-18338, 0x81], [-18336, 0x84], [-18334, 1], [-18332, 4], [-18330, 0], [-18328, 0], [-18340, 0x0d]] as const) m.w16(A(c, d), v);
        m.w16(A(c, -18610), 6); m.w16(A(c, -18608), 0x12);
        return 1;
      case 41: return yield* closingText(c, io, fx, op, arg);
      case 42: {                                     // the first member carrying item arg swaps it for item operand
        let s = -1, j = 0;
        while (j < np() && s === -1) {
          s = findItem(c, j, arg);
          if (s !== -1) { removeRow(c, fx, j, s); giveItem(c, io, fx, j, op, -1); }
          j++;
        }
        d0 = j; break;
      }
      case 43: {                                     // a word of the 10 x 5 table A4-9060 (operand = row * 256 + column)
        const q = Math.trunc(op / 256), r = op % 256;
        m.w16(A(c, -9060) + q * 10 + r * 2, arg);
        d0 = q * 10 + r * 2; break;
      }
      case 44: m.w16(A(c, -8960), arg); d0 = 4 * k; break;
      case 13: d0 = 0xf370; break;
      default: d0 = cs; break;
    }
  }
  return d0 & 0xffff;
}

/** LAB_1848 without waits (the harness's vectors and every caller whose talk / printers answer at once) */
export function runScript(c: NpcCtx, io: ScriptIO, fx: Effect[], who: number, script: number, depth = 0): number {
  return drive(runScriptGen(c, io, fx, who, script, depth));
}
function drive<T>(g: Generator<NpcWait, T, NpcInput>): T {
  const r = g.next();
  if (!r.done) throw new Error('npc-script: a wait with no input (use runScriptGen)');
  return r.value;
}

/** LAB_18A5(member, event, w, b1, b2) (CODE+0x4343c): the NPC record's triggers (+16: word w, byte b1, byte b2, event, script) */
export function* eventTriggerGen(c: NpcCtx, io: ScriptIO, fx: Effect[], who: number, event: number, w: number, b1: number, b2: number): Generator<NpcWait, number, NpcInput> {
  const { m } = c;
  const ev = event & 0xff;
  let ww = s16(w);
  if (ev === 2) w32(m, A(c, -8812), (m.u32(A(c, -8812)) + (ww << 8) + (b1 & 0xff)) >>> 0);
  for (let i = 0; i < 8; i++) {
    const t = A(c, -8942) + 6 * i;
    if (m.u8(t + 4) !== ev) continue;
    const tw = s16(m.u16(t));
    if (ev === 2) {
      if (s32(m.u32(A(c, -8812))) >= (tw << 8) + m.u8(t + 2)) {
        w32(m, A(c, -8812), 0);
        return (yield* runScriptGen(c, io, fx, who, m.u8(t + 5))) & 0xffff;
      }
      continue;
    }
    if (ev === 1 && tw === 0) ww = 0;
    if ((tw === ww || ww === 0) && (m.u8(t + 2) === (b1 & 0xff) || (b1 & 0xff) === 0) && (m.u8(t + 3) === (b2 & 0xff) || (b2 & 0xff) === 0))
      return (yield* runScriptGen(c, io, fx, who, m.u8(t + 5))) & 0xffff;
  }
  return 0;
}
export function eventTrigger(c: NpcCtx, io: ScriptIO, fx: Effect[], who: number, event: number, w: number, b1: number, b2: number): number {
  return drive(eventTriggerGen(c, io, fx, who, event, w, b1, b2));
}
