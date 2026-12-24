/**
 * MM2 remaster mode, the explore character sheet's follow-up questions (docs/mm-classic-ui-design.md section 4, phase A2 polish round): the sheet routine
 * CODE+0x907A waits in the engine's 'command' mode; which of its key waits it is at is read off the routine on the 68000 interpreter (`sheet-wait.ts`, view
 * only). At each question the remaster offers the answers the game takes there as buttons, rows or drags that play the game's own keys:
 * - trade: what (gold, gems, food, item: the digits 1-4), with whom (the party cards: the member digits), which item (the backpack rows: A-F); a backpack item
 *   dragged onto another member's card is the whole trade (T, 4, the member's digit, the item's letter) as a guarded plan: each key goes out only when the
 *   routine waits at the question that key answers;
 * - use: the item rows (A-F the backpack, 1-6 equipped);
 * - cast: the caster's book in the picker's layout (as the battle's spell list): one click = the level digit, then the spell digit (a plan), the confirm = Enter;
 * - share / gather: gold, gems (, food) as the digits; equip / drop: the backpack rows; remove: the equipped rows.
 * Plans are region ids `plan:<id>@<site>|<id>@<site>...`: every action of the adapter's list (command mode lists every key), each sent only at its site.
 * Words are the remake's own; no retail string is written here.
 */
import type { Mm2State, Mm2View } from '../../mm2/remake/engine';
import type { SheetView } from '../../remake-ui/model';
import type { IconId } from '../remaster/icons';
import { actionById } from '../dispatch';
import type { MmAction } from '../model';
import { spellBook, spellData } from './remaster-battle';
import { sheetSite, type SheetSite } from './sheet-wait';

/** a plan step: an action id and the sheet wait it answers */
export interface PlanStep { id: string; site: SheetSite }
export const planId = (steps: PlanStep[]) => `plan:${steps.map(q => `${q.id}@${q.site}`).join('|')}`;
export function parsePlan(id: string): PlanStep[] | null {
  if (!id.startsWith('plan:')) return null;
  const out: PlanStep[] = [];
  for (const part of id.slice(5).split('|')) { const [a, b] = part.split('@'); if (!a || !b) return null; out.push({ id: a, site: b as SheetSite }); }
  return out.length ? out : null;
}
/** a backpack item dragged onto member `j`'s card (1-based): the game's whole trade, guarded per question */
export const tradePlan = (letter: string, j: number): PlanStep[] => [
  { id: 'cmd.key.KeyT', site: 'command' }, { id: 'cmd.key.Digit4', site: 'tradeWhat' }, { id: `cmd.key.Digit${j}`, site: 'tradeWith' }, { id: `cmd.key.Key${letter}`, site: 'tradeItem' },
];

/** which item rows the question takes: the backpack (letters), the equipped (digits) */
export function pickRows(site: SheetSite | null): { pack: boolean; equipped: boolean } {
  return { pack: site === 'tradeItem' || site === 'equip' || site === 'drop' || site === 'use', equipped: site === 'remove' || site === 'use' };
}

/** the question in the remake's words and the buttons that answer it (the game's keys), for the waits the remaster lays out; null = the plain sheet buttons */
export function sheetQuestion(site: SheetSite | null, level: number | null): { ask: string; buttons: [string, IconId | undefined, string][] } | null {
  switch (site) {
    // gold, gems and food (1-3) go on to a member and then a typed amount (the game's reader CODE+0x3EE0, game-rules 27: the amount pad, `amountPad`)
    case 'tradeWhat': return { ask: 'Trade: what to hand over?', buttons: [['Digit1', 'coins', 'Gold'], ['Digit2', 'gem', 'Gems'], ['Digit3', 'food', 'Food'], ['Digit4', 'pouch', 'An item']] };
    case 'tradeWith': return { ask: 'Trade: with whom? Press a member\'s card', buttons: [] };
    case 'tradeItem': return { ask: 'Trade: which item? Press a backpack row', buttons: [] };
    case 'use': return { ask: 'Use: which item? Press an item', buttons: [] };
    case 'equip': return { ask: 'Equip: which item? Press a backpack row', buttons: [] };
    case 'drop': return { ask: 'Drop: which item? Press a backpack row', buttons: [] };
    case 'remove': return { ask: 'Remove: which item? Press an equipped row', buttons: [] };
    case 'share': return { ask: 'Share out evenly: what?', buttons: [['Digit1', 'coins', 'Gold'], ['Digit2', 'gem', 'Gems'], ['Digit3', 'food', 'Food']] };
    case 'gather': return { ask: 'Gather to this member: what?', buttons: [['Digit1', 'coins', 'Gold'], ['Digit2', 'gem', 'Gems']] };
    case 'castLevel': return { ask: 'Cast: press a spell in the book', buttons: [] };
    case 'castSpell': return { ask: `Cast: which spell of level ${level !== null ? level + 1 : '?'}?`, buttons: [] };
    case 'castConfirm': return { ask: 'Cast: confirm', buttons: [['Enter', 'check', 'Cast it']] };
    default: return null;
  }
}

/** a guarded plan as an action the shared screens may name (its id is the plan; each step is an action of the adapter's list) */
const planAction = (steps: PlanStep[], label: string): MmAction => ({ id: planId(steps), cmd: null, keys: [], label });

/**
 * The trade's amount (the sheet waits in the game's typed-number reader CODE+0x3EE0, game-rules 27): a pad of the keys the reader takes (digits, Backspace,
 * Enter, Esc), each a one-step guarded plan `plan:<key>@amount`, so a click sends its key only while the routine waits at the amount (a pad left on the screen
 * a frame too long sends nothing). The digits held so far are the engine's `view().command.amount` (the game echoes them itself in its strip).
 */
export function amountAsk(kind: 'gold' | 'gems' | 'food' | null, typed: { text: string; max: number } | null): { ask: NonNullable<SheetView['ask']>; plans: MmAction[] } {
  const plans: MmAction[] = [], key = (code: string, label: string, tip: string, icon?: string) => { const a = planAction([{ id: `cmd.key.${code}`, site: 'amount' }], label); plans.push(a); return { label, tip, icon, action: a.id }; };
  const buttons = [...'1234567890'].map(d => key(`Digit${d}`, d, `the key ${d}`));
  buttons.push(key('Backspace', 'Delete', 'Backspace: drop the last digit', 'left'), key('Enter', 'Hand over', 'Enter: hand over the amount', 'check'), key('Escape', 'Cancel', 'Esc: the game drops the digits and hands over nothing', 'x'));
  return { ask: { text: `Trade: how much ${kind ?? 'amount'}?`, buttons, entry: { text: typed?.text ?? '', ...(typed ? { note: `up to ${typed.max} digit${typed.max === 1 ? '' : 's'}` } : {}) } }, plans };
}

/** the level the caster picked at the sheet's picker: the key after the last C of the routine's keys (the picker's own keys are digits and Esc) */
export function sheetLevel(st: Mm2State): number | null {
  const k = st.xc?.keys ?? [], i = k.lastIndexOf(0x43);
  if (i < 0 || i + 1 >= k.length) return null;
  const lv = k[i + 1] - 0x31;
  return lv >= 0 && lv < 9 ? lv : null;
}

/** the caster's book at the sheet's picker: per level the spells; at the level wait a known spell is a plan (level digit, spell digit), at the spell wait the
 * chosen level's known spells are the spell digits */
export function sheetBook(st: Mm2State, v: Mm2View, member: number, assist = false): { book: NonNullable<SheetView['book']>; plans: MmAction[] } {
  const site = sheetSite(st), lvSel = site === 'castSpell' ? sheetLevel(st) : null, plans: MmAction[] = [];
  const rows = spellBook(v, member).map(row => {
    const on = site === 'castLevel' || lvSel === row.level - 1;
    return { label: `Level ${row.level}`, on, spells: row.spells.map(sp => {
      let action: string | undefined;
      if (sp.known && on) { if (site === 'castLevel') { const a = planAction([{ id: `cmd.key.Digit${row.level}`, site: 'castLevel' }, { id: `cmd.key.Digit${sp.n}`, site: 'castSpell' }], `level ${row.level} spell ${sp.n}`); plans.push(a); action = a.id; } else action = `cmd.key.Digit${sp.n}`; }
      // the game's book marks the spells only; where a spell may be cast and its gems (the user's spells.dat) are assist
      const d = assist ? spellData(st.world.spellsRaw, sp.flat) : null, what = `level ${row.level} spell ${sp.n}${d ? `: cast ${d.where}${d.gems ? `, ${d.gems} gems` : ''}` : ''}`;
      return { label: String(sp.n), known: sp.known, ...(action ? { action } : {}), ...(d ? { note: { anywhere: 'any', 'in combat': 'fight', 'outside combat': 'out', never: '-' }[d.where] } : {}),
        tip: action ? `${what}. Press: the keys ${site === 'castLevel' ? `${row.level} then ${sp.n}` : sp.n}` : `${what}${on ? '' : ' (another level is chosen)'}` };
    }) };
  });
  return { book: { rows, empty: 'No spell levels', note: `Sunk = not in the book${assist ? '; the word = where it may be cast' : ''}` }, plans };
}

/** a guarded plan in progress: the steps still to send, the routine it belongs to and the key count it waits for */
export class SheetPlan {
  private p: { steps: PlanStep[]; xc: object; keys: number } | null = null;
  get active() { return !!this.p; }
  clear() { this.p = null; }
  /** start a plan: the first step goes out now if the routine waits at its site (and it is listed); the rest wait for `resume` */
  start(st: Mm2State, steps: PlanStep[], acts: MmAction[]): string[] {
    this.p = null;
    if (!st.xc || !steps.length || sheetSite(st) !== steps[0].site || !actionById(acts, steps[0].id)) return [];
    if (steps.length > 1) this.p = { steps: steps.slice(1), xc: st.xc, keys: st.xc.keys.length + 1 };
    return [steps[0].id];
  }
  /** the next step, once the engine took the last one and the routine waits at the next step's site; anything else ends the plan (nothing sent) */
  resume(st: Mm2State, acts: MmAction[]): string[] {
    const p = this.p;
    if (!p) return [];
    if (st.mode !== 'command' || st.xc !== p.xc || st.xc.keys.length > p.keys) { this.p = null; return []; }
    if (st.xc.keys.length < p.keys) return [];   // not taken yet (the shell queues commands for its next tick)
    const next = p.steps[0];
    if (sheetSite(st) !== next.site || !actionById(acts, next.id)) { this.p = null; return []; }
    p.steps.shift(); p.keys++;
    if (!p.steps.length) this.p = null;
    return [next.id];
  }
}
