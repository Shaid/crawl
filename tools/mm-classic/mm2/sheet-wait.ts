/**
 * Which key wait an explore command's routine is at (view only, read-only), as the engine recorded it when the routine stopped (`engine.ts` `commandWait`):
 * a ported routine (`tools/mm2/explore.ts`, inventory M3) names its wait itself (`ctx`); a routine still on the interpreter (inventory R1) leaves the return
 * address of the key reader's call and of the calls above it. A restored wait is rebuilt by the engine's own replay of the command. This module no longer runs
 * anything (inventory R9, retired 2026-12-08: it used to replay the routine on its own 68000 interpreter).
 *
 * The sites are code, read off engine runs of the character sheet CODE+0x907A (the `SHEET_SITES` table): the command wait, and the follow-up questions of
 * trade (a member, then an item), use (an item), cast (a level, a spell) and the others.
 */
import { commandWait, type Mm2State } from '../../mm2/remake/engine';
import { NUM_KEY_RET } from '../../mm2/numline';
/** the return addresses (CODE offsets) of the key reader's call and of the calls above it, innermost first */
export interface WaitSite { at: number; up: number[] }
/** the key wait the routine waiting in 'command' mode is at (null: no routine waits, or it is a ported routine: see `sheetSite`) */
export function commandWaitSite(st: Mm2State): WaitSite | null {
  const w = commandWait(st);
  return w && w.at !== undefined && w.up ? { at: w.at, up: w.up } : null;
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
  const ctx = commandWait(st)?.ctx;
  if (ctx !== undefined) return (ctx.slice(7) as 'gold' | 'gems' | 'food') || null;   // 'amount.gold' / '.gems' / '.food'
  return AMOUNT_OF[commandWaitSite(st)?.up[0] ?? -1] ?? null;
}
/** the sheet routine's key wait now: a `SHEET_SITES` name, 'amount' (the trade's typed amount), 'other' (the sheet waits elsewhere), or null (no sheet routine waiting) */
export function sheetSite(st: Mm2State): SheetSite | null {
  if (st.mode !== 'command' || st.xc?.name !== 'view') return null;
  const ctx = commandWait(st)?.ctx;
  if (ctx !== undefined) return (ctx in SHEET_SITES ? ctx : ctx.startsWith('amount.') ? 'amount' : 'other') as SheetSite;   // a ported sheet names its wait
  const w = commandWaitSite(st);
  if (!w || !w.up.includes(SHEET_CALL)) return 'other';
  if (w.at === NUM_KEY_RET) return 'amount';
  for (const [k, v] of Object.entries(SHEET_SITES)) if (w.up[0] === v) return k as SheetSite;
  return 'other';
}
