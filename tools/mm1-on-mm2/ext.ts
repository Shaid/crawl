/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.6, 7.2): the extension-call host. A script's `0D x` with x >= 0x80 reaches the engine's
 * hook H1 (`Mm2WorldExt.call`), which runs entry x - 0x80 of the screen's extension table (built by translate/events.ts; integers). Remake-only, clearly
 * marked: none of this is MM2 code. State (hook H2, saved with the game, `Mm2State.ext`):
 *
 *   [0x000, 0x010)  registers (values a script keeps across opcodes that change the condition byte)
 *   [0x010, 0x340)  the quest shadow: MM1 record bytes +0x6D..+0x7D, 17 per MM2 roster record (48), by roster index (the party slot's record)
 *   0x340           the screen whose scratch is loaded, + 1 (0 = none)
 *   [0x341, 0x941)  the screen scratch: the per-visit overlay data (DS:0xC940..), refilled from the user's overlay when the party enters another screen
 *                   (hook H4: MM1 reloads the overlay at every `loadnext`; a same-screen move keeps it)
 */
import type { Mem } from '../mm2/rules-mem.ts';
import { g } from '../mm2/rules-mem.ts';
import { randRange } from '../mm2/rules.ts';
import { EV } from '../mm2/rules7.ts';
import { EXT, SRC_NPARTY, type ExtEntry } from './translate/emit.ts';
import { QUEST_LO, QUEST_HI } from './translate/lift.ts';
import { OVR_DATA } from '../mm1/ovr.ts';

export const REGS = 0, QUEST = 0x10, QUEST_N = QUEST_HI - QUEST_LO + 1, ROSTER_N = 48, OD_TAG = QUEST + ROSTER_N * QUEST_N, OD = OD_TAG + 1, OD_LEN = 0x600;
export const STATE_LEN = OD + OD_LEN;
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
const rosterOf = (m: Mem, k: number) => { const w = s16(m.r16(g(PSLOTS) + 2 * k)); return w >= 0 && w < ROSTER_N ? w : -1; };
const toupper = (c: number) => (c >= 0x61 && c <= 0x7a ? c - 32 : c);

/** run one extension entry */
export function runExt(e: ExtEntry, c: ExtCtx): void {
  const m = c.mem, cond = g(EV.cond);
  const setCond = (v: number) => m.w8(cond, v & 0xff);
  const value = (a: number[], st: Uint8Array) => (a[0] === 0 ? a[1] : a[2 + st[REGS + a[1]]]);
  switch (e[0]) {
    case EXT.STORE: c.state[REGS + e[1]] = m.r8(cond); return;
    case EXT.TEST: setCond(e.slice(2).includes(c.state[REGS + e[1]]) ? 1 : 0); return;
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
    default: throw new Error(`mm1-on-mm2: unknown extension op ${e[0]}`);
  }
}
