/**
 * Which key wait the character sheet CODE+0x907A is at (view only, read-only), as the engine recorded it when the routine stopped (`engine.ts` `commandWait`). The
 * sheet runs as a TypeScript port (`tools/mm2/sheet.ts`, inventory M3) that names each wait itself (`ctx`); a restored wait is rebuilt by the engine's own replay of
 * the command. The return-address table this module used to hold (`SHEET_SITES`, read off interpreter runs) is retired with the port (2026-12-08).
 *
 * The waits: the command wait; trade: what (1 gold, 2 gems, 3 food, 4 item), with whom (a member digit), which item (A-F), the typed amount (the reader
 * CODE+0x3EE0, game-rules 27: 'amount.gold' / '.gems' / '.food'); use: which item (A-F / 1-6); cast: the spell picker CODE+0x79C6's level and number, then the
 * dispatcher's confirm (Enter casts; the dispatcher CODE+0xCD90 is the port `tools/mm2/ncspells.ts`, whose waits are 'castConfirm' and 'cast.*': member,
 * item, detect, beacon, flyRegion, flySpot, teleport, town; Location's M screen 'cast.location'); share; gather; equip (A-F); remove (1-6); drop (A-F). Any
 * other wait (a spell's own question, the quick reference, the sheet's own key) is `other`.
 */
import { commandWait, type Mm2State } from '../../mm2/remake/engine';

/** the sheet's named waits the remaster lays out */
export const SHEET_WAITS = ['command', 'tradeWhat', 'tradeWith', 'tradeItem', 'use', 'castLevel', 'castSpell', 'castConfirm', 'share', 'gather', 'equip', 'remove', 'drop'] as const;
export type SheetSite = typeof SHEET_WAITS[number] | 'amount' | 'other';
const NAMED = new Set<string>(SHEET_WAITS);

/** what the trade's amount wait asks for (gold, gems, food), or null when the sheet does not wait for an amount */
export function amountKind(st: Mm2State): 'gold' | 'gems' | 'food' | null {
  if (sheetSite(st) !== 'amount') return null;
  return (commandWait(st)?.ctx?.slice(7) as 'gold' | 'gems' | 'food') || null;   // 'amount.gold' / '.gems' / '.food'
}
/** the sheet routine's key wait now: a `SHEET_WAITS` name, 'amount' (the trade's typed amount), 'other' (the sheet waits elsewhere), or null (no sheet routine waiting) */
export function sheetSite(st: Mm2State): SheetSite | null {
  if (st.mode !== 'command' || st.xc?.name !== 'view') return null;
  const ctx = commandWait(st)?.ctx;
  if (ctx === undefined) return 'other';
  return (NAMED.has(ctx) ? ctx : ctx.startsWith('amount.') ? 'amount' : 'other') as SheetSite;
}
