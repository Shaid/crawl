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
import { THEME, type Scene } from '../remaster/scene';
import type { IconId } from '../remaster/icons';
import { actionById } from '../dispatch';
import type { MmAction } from '../model';
import { spellBook, spellData } from './remaster-battle';
import { sheetSite, type SheetSite } from './sheet-wait';

type Rect = { x: number; y: number; w: number; h: number };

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
    case 'tradeWith': return { ask: 'Trade: with whom? Click a member card', buttons: [] };
    case 'tradeItem': return { ask: 'Trade: which item? Click a backpack row', buttons: [] };
    case 'use': return { ask: 'Use: which item? Click an item row', buttons: [] };
    case 'equip': return { ask: 'Equip: which item? Click a backpack row', buttons: [] };
    case 'drop': return { ask: 'Drop: which item? Click a backpack row', buttons: [] };
    case 'remove': return { ask: 'Remove: which item? Click an equipped row', buttons: [] };
    case 'share': return { ask: 'Share out evenly: what?', buttons: [['Digit1', 'coins', 'Gold'], ['Digit2', 'gem', 'Gems'], ['Digit3', 'food', 'Food']] };
    case 'gather': return { ask: 'Gather to this member: what?', buttons: [['Digit1', 'coins', 'Gold'], ['Digit2', 'gem', 'Gems']] };
    case 'castLevel': return { ask: 'Cast: click a spell in the book (level and number in one click)', buttons: [] };
    case 'castSpell': return { ask: `Cast: which spell of level ${level !== null ? level + 1 : '?'}?`, buttons: [] };
    case 'castConfirm': return { ask: 'Cast: confirm', buttons: [['Enter', 'check', 'Cast it']] };
    default: return null;
  }
}

/**
 * The trade's amount (the sheet waits in the game's typed-number reader CODE+0x3EE0, game-rules 27): a pad of the keys the reader takes (digits, Backspace,
 * Enter, Esc), each a one-step guarded plan `plan:<key>@amount`, so a click sends its key only while the routine waits at the amount (a pad left on the screen
 * a frame too long sends nothing). The digits held so far are the engine's `view().command.amount` (the game echoes them itself in its strip).
 */
export function amountPad(s: Scene, acts: MmAction[], kind: 'gold' | 'gems' | 'food' | null, typed: { text: string; max: number } | null, R: Rect) {
  const what = kind ?? 'amount';
  s.text(R.x, R.y + 2, `Trade: how much ${what}? Type the amount, then Enter`, 14, THEME.accent, { bold: true, w: R.w });
  const t = typed?.text ?? '';
  s.rect(R.x, R.y + 26, 180, 30, THEME.panel2, THEME.border);
  s.text(R.x + 10, R.y + 34, t.length ? t : '0', 16, t.length ? THEME.text : THEME.faint, { bold: true });
  if (typed) s.text(R.x + 190, R.y + 36, `up to ${typed.max} digit${typed.max === 1 ? '' : 's'}`, 11, THEME.faint);
  const key = (code: string, x: number, y: number, w: number, h: number, label: string, icon?: IconId, tip?: string) => {
    const id = planId([{ id: `cmd.key.${code}`, site: 'amount' }]), on = !!actionById(acts, `cmd.key.${code}`);
    s.rect(x, y, w, h, on ? THEME.button : THEME.panel, on ? THEME.border : '#2a2e38');
    if (icon) s.icon(icon, x + 6, y + (h - 18) / 2, 18, on ? THEME.accent : THEME.disabled);
    s.text(icon ? x + 30 : x + w / 2, y + (h - 12) / 2, label, 13, on ? THEME.text : THEME.disabled, icon ? { bold: true } : { align: 'center', bold: true });
    if (on) s.region(id, x, y, w, h, tip ?? `the key ${label}`);
  };
  for (let d = 0; d <= 9; d++) key(`Digit${d}`, R.x + d * 50, R.y + 64, 44, 34, String(d));
  key('Backspace', R.x, R.y + 106, 120, 32, 'Delete', 'x', 'Backspace: drop the last digit');
  key('Enter', R.x + 128, R.y + 106, 120, 32, 'Hand over', 'check', 'Enter: hand over the amount');
  key('Escape', R.x + 256, R.y + 106, 120, 32, 'Cancel', 'x', 'Esc: the game drops the digits and hands over nothing');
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
export function sheetBook(s: Scene, st: Mm2State, v: Mm2View, member: number, acts: MmAction[], R: Rect, assist = false) {
  const site = sheetSite(st), book = spellBook(v, member), lvSel = site === 'castSpell' ? sheetLevel(st) : null;
  s.rect(R.x - 4, R.y - 22, R.w + 8, R.h + 26, undefined, THEME.border);
  s.text(R.x, R.y - 18, 'Spell book', 12, THEME.dim, { bold: true });
  if (!book.length) { s.text(R.x, R.y + 6, 'no spell levels', 12, THEME.faint); return; }
  const bw = Math.min(42, Math.floor((R.w - 64) / 7) - 4), rh = Math.min(40, Math.floor((R.h - 24) / book.length));
  book.forEach((row, k) => {
    const y = R.y + k * rh, active = site === 'castLevel' || lvSel === row.level - 1, th = rh - 5;
    s.text(R.x, y + th / 2 - 6, `Level ${row.level}`, 12, active ? THEME.text : THEME.faint);
    row.spells.forEach(sp => {
      const x = R.x + 60 + (sp.n - 1) * (bw + 4);
      const id = !sp.known || !active ? null : site === 'castLevel'
        ? planId([{ id: `cmd.key.Digit${row.level}`, site: 'castLevel' }, { id: `cmd.key.Digit${sp.n}`, site: 'castSpell' }])
        : `action:cmd.key.Digit${sp.n}`;
      const ok = id ? (parsePlan(id)?.map(q => q.id) ?? [id.slice(7)]).every(q => actionById(acts, q)) : false;
      const d = spellData(st.world.spellsRaw, sp.flat);
      s.rect(x, y, bw, th, ok ? THEME.button : THEME.panel, ok ? THEME.border : '#2a2e38');
      s.icon('star', x + 3, y + 3, 12, ok ? THEME.accent : sp.known ? THEME.faint : '#2f3440');
      s.text(x + bw / 2 + 4, y + 4, String(sp.n), 12, ok ? THEME.text : THEME.disabled, { align: 'center', bold: ok });
      if (assist && th >= 30) s.text(x + bw / 2, y + 19, { anywhere: 'any', 'in combat': 'fight', 'outside combat': 'out', never: '-' }[d.where] ?? '', 9, ok ? THEME.dim : THEME.disabled, { align: 'center' });
      // the game's book marks the spells only; where a spell may be cast and its gems (the user's spells.dat) are assist
      const what = `level ${row.level} spell ${sp.n}${assist ? `: cast ${d.where}${d.gems ? `, ${d.gems} gems` : ''}` : ''}`;
      if (ok && id) s.region(id, x, y, bw, th, `${what}. Click: the keys ${site === 'castLevel' ? `${row.level} then ${sp.n}` : sp.n}`);
      else if (sp.known) s.region('ui:spell', x, y, bw, th, `${what}${active ? '' : ' (another level is chosen)'}`);
    });
  });
  s.text(R.x, R.y + book.length * rh + 2, assist ? 'dim = not in the book; tag = where it may be cast' : 'dim = not in the book', 10, THEME.faint, { w: R.w });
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
