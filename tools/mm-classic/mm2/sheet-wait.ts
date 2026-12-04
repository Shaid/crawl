/**
 * Which key wait an explore command's routine is at (view only, read-only): the routine waiting in the engine's 'command' mode (`Mm2State.xc`, game-rules 24.3)
 * is run again on the remake's 68000 interpreter, on a copy of the memory the engine started it from, with the keys so far and no picture; at the key reader
 * that has no answer yet the return address of the reader's call (and of the two calls above it, through the frame links A6) is read off the stack. Nothing
 * is written to the engine's state: the copy is thrown away. The same thing MM1's remaster does with its `wait_` return addresses (`mm1/remaster-data.ts`).
 *
 * The sites are code, read off engine runs of the character sheet CODE+0x907A (the `SHEET_SITES` table): the command wait, and the follow-up questions of
 * trade (a member, then an item), use (an item), cast (a level, a spell) and the others. A routine that loads a map inside the run (the sheet's cast of a
 * teleport) is replayed without the loader (the site after it is then `null`: the remaster keeps its plain buttons).
 */
import { Machine, setupScreen, STACK_TOP } from '../../mm2/cpu';
import { g } from '../../mm2/rules-mem';
import { imageOf, engineInMem } from '../../mm2/remake/screenrun';
import type { Mm2State } from '../../mm2/remake/engine';
import { NUM_KEY_RET } from '../../mm2/numline';

/** the return addresses (CODE offsets) of the key reader's call and of the calls above it, innermost first */
export interface WaitSite { at: number; up: number[] }

class Stop extends Error {}

/** a JSR / BSR ends just before `ret` (JSR abs.l 0x4EB9 + 4, JSR d16(PC) 0x4EBA / d16(An) 0x4EA8-F + 2, JSR (An) 0x4E90-7, BSR.W 0x6100 + 2, BSR.S 0x61xx) */
function isCallReturn(b: { r16(a: number): number }, ret: number): boolean {
  const w6 = b.r16(ret - 6), w4 = b.r16(ret - 4), w2 = b.r16(ret - 2);
  return w6 === 0x4eb9 || w4 === 0x4eba || (w4 & 0xfff8) === 0x4ea8 || w4 === 0x6100 || (w2 & 0xfff8) === 0x4e90 || ((w2 & 0xff00) === 0x6100 && (w2 & 0xff) !== 0);
}

const cache = new WeakMap<object, { n: number; site: WaitSite | null }>();

/** the key wait the routine waiting in 'command' mode is at (null: no routine waits, or the replay did not reach a key wait) */
export function commandWaitSite(st: Mm2State): WaitSite | null {
  const c = st.mode === 'command' ? st.xc : null;
  if (!c || !st.world.exe) return null;
  const hit = cache.get(c);
  if (hit && hit.n === c.keys.length) return hit.site;
  const work = c.snap.clone(), codeLen = imageOf(st.world.exe).code.length;
  let i = 0, site: WaitSite | null = null;
  const mc: Machine = new Machine(imageOf(st.world.exe), work, {
    key: () => {
      if (i < c.keys.length) return c.keys[i++] & 0xffff;
      const b = mc.cpu.bus, CB = 0x100000;
      const at = b.r32(mc.cpu.a[7]) - CB, up: number[] = [];
      // the calls above: the stack's longwords that point into the code just after a JSR / BSR (return addresses), innermost first
      for (let a = mc.cpu.a[7] + 4; a < STACK_TOP - 4 && up.length < 6; a += 2) {
        const r = b.r32(a) - CB;
        if (r > 2 && r < codeLen && isCallReturn(b, CB + r)) { up.push(r); a += 2; }
      }
      site = { at, up };
      throw new Stop();
    },
    num: () => { throw new Stop(); },
    numReal: true,   // the typed-number reader CODE+0x3EE0 runs as the game's code, as in the engine (game-rules 27)
    battle: () => { throw new Stop(); },
    file: n => (/str\.dat$/i.test(n) ? st.world.strdat ?? null : null),
    calls: [], pages: null,
    // a map load inside the routine is not replayed (the engine applies it on the routine's own memory); stop there
    onCall: n => { if (n === 'goto') throw new Stop(); },
  }, engineInMem(work));
  try {
    if (work.r32(g(-31302)) === 0) setupScreen(mc);
    mc.call(c.entry, c.args, 40_000_000);
  } catch (e) { if (!(e instanceof Stop)) site = null; }
  cache.set(c, { n: c.keys.length, site });
  return site;
}

/**
 * The character sheet's key waits (CODE+0x907A, explore; game-rules 24.3), by the return address of the innermost call above the shared key reader (code,
 * read off engine runs of the sheet with the start party; every one under the sheet's own call 0x90E2):
 * the command wait 0x8D54; trade: what (1 gold, 2 gems, 3 food, 4 item) 0xE684, with whom (a member digit) 0xE72A, which item (A-F) 0xE4D4; use: which item
 * (A-F / 1-6) 0xE972; cast: the spell picker CODE+0x79C6's level 0x7A20 and number 0x7A70, then the confirm (Enter casts) 0xCD32; share 0x7E2E; gather 0x80A8;
 * equip (A-F) 0xEDC8; remove (1-6) 0xEAF4; drop (A-F) 0xF030. The trade's typed amount is `amount` (the reader CODE+0x3EE0, game-rules 27). Any other wait (a spell's own question, the quick reference) is `other`.
 */
export const SHEET_SITES = {
  command: 0x8d54, tradeWhat: 0xe684, tradeWith: 0xe72a, tradeItem: 0xe4d4, use: 0xe972, castLevel: 0x7a20, castSpell: 0x7a70, castConfirm: 0xcd32,
  share: 0x7e2e, gather: 0x80a8, equip: 0xedc8, remove: 0xeaf4, drop: 0xf030,
} as const;
/** the trade's amount: the typed-number reader CODE+0x3EE0 (its key read returns to CODE+0x3F02, game-rules 27) called from the trade of gold 0xE2E6, gems 0xE370
 * or food 0xE3E0 */
export const AMOUNT_OF: Record<number, 'gold' | 'gems' | 'food'> = { 0xe2e6: 'gold', 0xe370: 'gems', 0xe3e0: 'food' };
export type SheetSite = keyof typeof SHEET_SITES | 'amount' | 'other';
const SHEET_CALL = 0x90e2;

/** what the trade's amount wait asks for (gold, gems, food), or null when the sheet does not wait for an amount */
export function amountKind(st: Mm2State): 'gold' | 'gems' | 'food' | null {
  if (sheetSite(st) !== 'amount') return null;
  return AMOUNT_OF[commandWaitSite(st)?.up[0] ?? -1] ?? null;
}
/** the sheet routine's key wait now: a `SHEET_SITES` name, 'amount' (the trade's typed amount), 'other' (the sheet waits elsewhere), or null (no sheet routine waiting) */
export function sheetSite(st: Mm2State): SheetSite | null {
  if (st.mode !== 'command' || st.xc?.name !== 'view') return null;
  const w = commandWaitSite(st);
  if (!w || !w.up.includes(SHEET_CALL)) return 'other';
  if (w.at === NUM_KEY_RET) return 'amount';
  for (const [k, v] of Object.entries(SHEET_SITES)) if (w.up[0] === v) return k as SheetSite;
  return 'other';
}
