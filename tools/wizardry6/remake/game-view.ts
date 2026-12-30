/**
 * Wizardry 6's adapter to the common game view (docs/remake-game-view-plan.md section 8, phase 5; model `tools/remake-ui/model.ts`): the engine's state in; party, exploring
 * screen, character sheet and actions out. View and input only: no rule, no random number and no save byte is touched here.
 *
 * Every action is what the original surface sends itself: a step or a turn, the options menu, or a click (`menuClick`) in the middle of one of the regions the game's own routine
 * waits on now. Which region stands for what is told by the wait (`items`, sheet.ts / options-menu.ts), so nothing is guessed from the picture. The options menu and the sheet are
 * replayed over a layer until they end (options-run.ts), casting and using outside combat likewise (camp-run.ts); the party shown here is therefore read from that layer.
 *
 * The spell and item picks are one cursor in a short window of the game's; here the whole list stands open and a press on a row moves that cursor there and takes it (`spell.to.<n>`:
 * the game's own arrows, as often as needed, worked out when the press goes out).
 *
 * A button that needs several presses (a member's page = options menu, its entry, the member) is a guarded plan `plan:<action>@<wait>|...`: each press goes out only when the game
 * waits at the question it answers. What this module does not lay out (edit, the disk list, a door's lock, WIZARD EYE's map, ...) has no section here, and
 * the original screen is shown.
 *
 * What the original shows, and what is therefore in the model without assist: the sheet's values (sheet.ts `leftSide` / `itemColumn`): stamina as a percentage, spell points by
 * realm, load, armour class. The facing is shown only by the first piece of the top strip while its spell works; the square is never shown. Both are assist otherwise.
 * Words are the remake's own or the user's message texts, read at run time.
 */
import { GAME_VIEW_VERSION, type ArtRef, type CharView, type ContainerView, type FrameButton, type FrameView, type GameView, type GameViewSource, type ItemView, type PartyView, type PictureView, type SheetView, type UiAction, type WaitView } from '../../remake-ui/model';
import { actionById } from '../../remake-ui/actions';
import { pairs } from '../../remake-ui/screens/party';
import type { IconId } from '../../remake-ui/kit/icons';
import { OPT, OPT_MSG, type OptWait } from '../options-menu';
import { SHEET, SHEET_MSG, type SheetWait } from '../sheet';
import { SHEET_MAGIC_MSG } from '../sheet-magic';
import { SKILL_MSG } from '../sheet-skill';
import type { CampWait } from '../camp-magic';
import { PD } from '../combat-picks';
import { MD, ORDER, type MenuWait, type PickNote } from '../combat-menu';
import { CHEST_MSG, type ChestWait } from '../chest-screen';
import { VD, VICTORY_MSG } from '../victory';
import { ND, NPC_LINE, NPC_OPT, type NpcWait } from '../npc';
import { TR } from '../npc-trade';
import { statusTablesFrom, SCREEN_PALETTE } from '../screen';
import { A4 } from './image';
import { CLASS_NAMES, RACE_NAMES } from './party';
import { campRun, chestRun, describeEvent, itemRecord, lootList, levelRun, lootStuck, menuRun, npcRun, optRun, type W6Cmd, type W6Event, type W6State } from './engine';

const G = (d: number) => A4 + d, REC = (i: number) => A4 - 17922 + i * 0x1b0;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
interface Bytes { u8(a: number): number; u16(a: number): number; u32(a: number): number }

/** where the game waits, for the steps of a plan; null = somewhere this adapter does not lay out */
export type W6Site = 'explore' | 'options.menu' | 'options.pick' | 'sheet.menu' | 'sheet.who' | 'sheet.item' | 'sheet.equip' | 'sheet.power' | 'sheet.gold' | 'sheet.count'
  | 'sheet.skills' | 'sheet.text' | 'bag.menu' | 'bag.item' | 'spell.realm' | 'spell.list' | 'spell.power' | 'camp.item' | 'camp.who'
  | 'fight.menu' | 'fight.mode' | 'fight.parry' | 'fight.confirm' | 'fight.target' | 'fight.who' | 'fight.wait'
  | 'chest.menu' | 'chest.who' | 'chest.trap' | 'chest.page' | 'chest.loot' | 'chest.wait'
  | 'npc.menu' | 'npc.who' | 'npc.trade' | 'npc.ware' | 'npc.item' | 'npc.sell' | 'npc.gold' | 'npc.line' | 'npc.page' | 'npc.wait' | 'level.spend' | 'rest';
type AnyWait = (OptWait & { pick?: PickNote }) | SheetWait | CampWait | MenuWait | ChestWait | NpcWait;
/** the parts of a meeting that stand on the page of the member who trades or uses something */
const NPC_SHEET: ReadonlySet<W6Site> = new Set<W6Site>(['npc.ware', 'npc.item', 'npc.sell', 'npc.gold']);
/** the pages of the character screen's own frame: everything but these stands on it */
const onFrame = (s: W6Site | null) => s === 'explore' || s === 'options.menu' || s === 'options.pick' || s === 'rest' || !!s?.startsWith('fight') || !!s?.startsWith('chest') || (!!s?.startsWith('npc') && !NPC_SHEET.has(s));
const PICKS: Record<number, string> = { [OPT_MSG.review]: 'Whose page?', [OPT_MSG.spell]: 'Who casts a spell?', [OPT_MSG.use]: 'Who uses an item?', 0x7f5: 'New order: who comes next?' };
/** the sheet's questions for one of the carried rows, by the game's message, and those for one of the bag's */
const ROWS: Record<number, string> = { [SHEET_MSG.examinePick]: 'Examine: which item?', [SHEET_MSG.use]: 'Use: which item?', [SHEET_MSG.drop]: 'Drop: which item?', [SHEET_MSG.trade]: 'Trade: which item?', [SHEET_MSG.mergeA]: 'Merge: which item?', [SHEET_MSG.mergeB]: 'Merge with which item?', [SHEET_MSG.bagAdd]: 'Into the bag: which item?', [SHEET_MAGIC_MSG.identify]: 'Identify: which item?', [SHEET_MAGIC_MSG.usePage]: 'Read: which item?' };
const BAG_ROWS: Record<number, string> = { [SHEET_MSG.bagRemove]: 'Out of the bag: which item?', [SHEET_MSG.bagDrop]: 'Throw away: which item?' };
/** the bag's commands, as the game numbers them */
const BAG = { add: 0, remove: 1, drop: 2, exit: 3 } as const, SKILL_EXIT = 4;
const WHO: Record<number, string> = { [SHEET_MSG.reviewWho]: 'Whose page?', [SHEET_MSG.tradeWho]: 'Trade: with whom?', [SHEET_MAGIC_MSG.castOn]: 'Cast: on whom?', [SHEET_MAGIC_MSG.useOn]: 'Use: on whom?' };
/** the order menu's questions (LAB_0C05), by the game's message */
const FIGHT = { orders: 0xbb8, modes: 0xbea, parry: 0xc1c, confirm: 0xdb3, targetFight: 0xe12, targetSpell: 0xe13, targetItem: 0xe14, targetBreath: 0xe15, whoSpell: 0xe19, whoItem: 0xe1a, whoMove: 0xe1b } as const;
const FIGHT_MENUS: Record<number, W6Site> = { [FIGHT.orders]: 'fight.menu', [FIGHT.modes]: 'fight.mode', [FIGHT.parry]: 'fight.parry', [FIGHT.confirm]: 'fight.confirm' };
const TARGETS: Record<number, string> = { [FIGHT.targetFight]: 'Attack which group?', [FIGHT.targetSpell]: 'Cast on which group?', [FIGHT.targetItem]: 'Use it on which group?', [FIGHT.targetBreath]: 'Breathe on which group?', [FIGHT.whoSpell]: 'Cast on whom? Press a card', [FIGHT.whoItem]: 'Use it on whom? Press a card', [FIGHT.whoMove]: 'Change places with whom? Press a card' };
/** the chest's commands as the game numbers them, and the questions of the treasure module that ask for a member */
const CHEST = { inspect: 0, disarm: 1, open: 2, spell: 3, leave: 4 } as const;
const CHEST_WHO: Record<number, string> = { [CHEST_MSG.inspect]: 'Who inspects the chest?', [CHEST_MSG.disarm]: 'Who disarms the trap?', [CHEST_MSG.open]: 'Who opens the chest?', [CHEST_MSG.spell]: 'Who casts a spell?', [CHEST_MSG.castOn]: 'Cast: on whom?', [VICTORY_MSG.who]: 'Who takes it?' };
/** a meeting's questions, by the game's message: its menus, who does it, and which of the carried things */
const NPC = { options: 0x5fa, trade: 0x5f0, yesNo: 0x5f6, ware: 0x5e5 } as const;
const NPC_WHO: Record<number, string> = { 0x5e8: 'Who talks?', 0x5dd: 'Who trades?', 0x5ea: 'Who casts a spell?', 0x5eb: 'Who uses an item?', 0x5ef: 'Who gets all the gold?', 0x5e7: 'Who steals?', 0x7ee: 'Cast: on whom?', 0x7f0: 'Use: on whom?' };
const NPC_ITEM: Record<number, string> = { 0x5ec: 'Use: which item?', 0x5ed: 'Sell: which item?', 0x62c: 'Give: which item?' };
const TRADE = { buy: 0, sell: 1, give: 2, done: 3 } as const;
function npcSite(w: NpcWait): W6Site | null {
  const ask = w.pick?.ask ?? -1;
  if (w.kind === 'more') return 'npc.page';
  if (w.kind === 'line') return ask === NPC_LINE.gold ? 'npc.gold' : ask === NPC_LINE.talk || ask === NPC_LINE.question ? 'npc.line' : null;
  if (w.kind === 'pick') return ask in NPC_WHO ? 'npc.who' : null;
  if (w.kind !== 'menu' || !w.pick) return null;
  switch (w.prompt) { case 'realm': return 'spell.realm'; case 'list': return 'spell.list'; case 'power': return 'spell.power'; }
  return ask === NPC.options ? 'npc.menu' : ask === NPC.trade ? 'npc.trade' : ask === NPC.yesNo ? 'npc.sell' : ask === NPC.ware ? 'npc.ware' : ask in NPC_ITEM ? 'npc.item' : null;
}
export function siteOf(mode: string, w: AnyWait | null): W6Site | null {
  if (mode === 'explore') return 'explore';
  if (mode === 'npc') return w ? npcSite(w as NpcWait) : null;
  if (!w || w.kind === 'menu' || w.kind === 'more' || w.kind === 'delay' || (mode !== 'camp' && mode !== 'levelup' && mode !== 'options' && mode !== 'combat' && mode !== 'chest')) return null;
  if (w.kind === 'input' && w.pick) switch (w.prompt) { case 'realm': return 'spell.realm'; case 'list': return 'spell.list'; case 'power': return 'spell.power'; case 'item': return 'camp.item'; }
  if (mode === 'options' && w.kind === 'rest') return 'rest';   // also between the last pass shown and the engine's next step
  if (mode === 'levelup') return w.prompt === 'spend' && (w as SheetWait).pick ? 'level.spend' : null;
  if (mode === 'combat') return w.kind !== 'input' ? null : w.prompt === 'menu' ? FIGHT_MENUS[(w as MenuWait).pick?.ask ?? -1] ?? null : w.prompt === 'target' ? 'fight.target' : w.prompt === 'move' ? 'fight.who' : null;
  if (mode === 'chest') return w.kind !== 'input' ? null : ({ menu: 'chest.menu', pick: 'chest.who', disarm: 'chest.trap', page: 'chest.page', loot: 'chest.loot' } as Record<string, W6Site>)[w.prompt] ?? null;
  if (mode === 'camp') return w.kind === 'input' && w.prompt === 'pick' ? 'camp.who' : null;
  if (w.kind === 'press') return w.prompt === 'examine' || w.prompt === 'page' ? 'sheet.text' : null;
  const o = w as (OptWait & { pick?: PickNote }) | SheetWait, ask = o.ask ?? -1;
  if (!o.items && o.kind !== 'line') return null;
  switch (w.prompt) {
    case 'menu': return ask === OPT_MSG.items ? 'options.menu' : ask === SHEET_MSG.items ? 'sheet.menu' : ask === SKILL_MSG.pages && o.pick ? 'sheet.skills' : null;
    case 'bag': return 'bag.menu';
    case 'pick': return ask in PICKS ? 'options.pick' : null;
    case 'who': return ask in WHO ? 'sheet.who' : null;
    case 'item': return ask in ROWS ? 'sheet.item' : ask in BAG_ROWS ? 'bag.item' : null;
    case 'equip': return 'sheet.equip';
    case 'power': return ask === SHEET_MSG.yesNo ? 'sheet.power' : null;
    case 'number': return ask === SHEET_MSG.gold ? 'sheet.gold' : ask === SHEET_MSG.qty ? 'sheet.count' : null;
    default: return null;
  }
}

export interface PlanStep { id: string; site: W6Site }
export const planId = (steps: PlanStep[]) => `plan:${steps.map(q => `${q.id}@${q.site}`).join('|')}`;
export const parsePlan = (id: string): PlanStep[] => id.slice(5).split('|').map(p => { const [a, b] = p.split('@'); return { id: a!, site: b as W6Site }; });
/** how long a plan waits for the next question (the shell takes a command every 100 ms) */
export const PLAN_MS = 2000;
/** how long a press waits for its effect before the same question takes another one */
const PENDING_MS = 600;

/** what the original surface tells: whether it takes a press now, and what it shows over the exploring screen */
export interface W6Surface {
  /** nothing the game is inside of (a message, a door opening, a round playing) */
  free(): boolean;
  /** the picture set of walls and monsters (monster-art.ts, snes-walls.ts), when there is a choice */
  art?: { on(): boolean; set(on: boolean): void };
  /** Wizardry 7's walls (w7-walls.ts) */
  w7?: { on(): boolean; set(on: boolean): void };
  /** the play screen is up as a shared screen may stand for it (no meeting, no picture) */
  up(): boolean;
  /** a line of the game stands on row 18; a message window over the bottom rows, and whether it waits for a press */
  line(): boolean; box(): false | 'press' | 'shown';
  /** a round of a fight is being shown: the members' records as the picture shows them (the engine is already past the round) */
  round?(): readonly Uint8Array[] | null;
  /** a pause of the treasure module is being shown (victory lines, a trap, the last look at a chest): the memory at that point (the engine is already past it) */
  treasure?(): { m: Bytes } | null;
  /** a slide or a pause of a meeting is being shown, or its end: the memory at that point (the engine is already past it); `pause` = a press ends it */
  meeting?(): { m: Bytes; pause: boolean } | null;
  /** the party rests and the time is passing: the memory as far as it has been shown; a press ends it */
  rest?(): { m: Bytes } | null;
  /** the monsters are still coming in */
  entry?(): boolean;
  /** the press that ends the message or the wait */
  press(): void;
  /** a command as the original surface sends its own; false = not now */
  send(c: W6Cmd): boolean;
}
export interface W6SourceOptions { state(): W6State; surface: W6Surface; assist: boolean; now?(): number }
export interface W6Extras { site: W6Site | null }

const ICON: Partial<Record<number, IconId>> = { [OPT.search]: 'search', [OPT.review]: 'person', [OPT.spell]: 'star', [OPT.use]: 'flask', [OPT.open]: 'key', [OPT.order]: 'exchange', [OPT.rest]: 'rest', [OPT.disk]: 'screen' };
const OPTION: [number, string, string][] = [
  [OPT.search, 'Search', 'Search the square and the wall ahead'], [OPT.open, 'Open', 'Open a chest or a locked door ahead'], [OPT.review, 'Character', 'A member\'s page: press a card for it at once'], [OPT.spell, 'Cast', 'Cast a spell'],
  [OPT.use, 'Use item', 'Use an item'], [OPT.order, 'Order', 'Change the marching order'], [OPT.rest, 'Rest', 'Rest until disturbed'], [OPT.disk, 'Disk', 'Save, load and the settings: the game\'s own screen'],
];
const COMMAND: [number, IconId, string][] = [[SHEET.equip, 'equip', 'Equip'], [SHEET.spell, 'star', 'Cast'], [SHEET.trade, 'exchange', 'Trade'], [SHEET.use, 'flask', 'Use'], [SHEET.examine, 'eye', 'Examine'], [SHEET.drop, 'drop', 'Drop'],
  [SHEET.bag, 'pouch', 'Bag'], [SHEET.merge, 'gather', 'Merge'], [SHEET.skill, 'list', 'Skills'], [SHEET.edit, 'gear', 'Edit'], [SHEET.review, 'person', 'Other page']];
const ORDERS: [number, IconId, string, string][] = [[ORDER.fight, 'sword', 'Attack', 'Attack a group: or press the group'], [ORDER.parry, 'shield', 'Defend', 'Defend this round'], [ORDER.spell, 'star', 'Cast', 'Cast a spell'], [ORDER.use, 'flask', 'Use item', 'Use an item'],
  [ORDER.equip, 'equip', 'Equip', 'Change equipment when the turn comes'], [ORDER.move, 'exchange', 'Move', 'Change places with another member'], [ORDER.hide, 'eye', 'Hide', 'Hide in the shadows'], [ORDER.run, 'run', 'Run', 'Run from the fight'], [ORDER.breath, 'bolt', 'Breathe', 'Breathe on a group'],
  [ORDER.backup, 'left', 'Back', 'Change the order of the member before'], [ORDER.cancel, 'x', 'Restart', 'Give all orders again']];
/** what a fight tells the message log, once the round that did it has been shown */
const TOLD: ReadonlySet<string> = new Set(['encounter', 'attack', 'cast', 'breath', 'hide', 'run', 'fled', 'member-died', 'advance', 'chest-opened', 'chest-left', 'loot', 'loot-put-back', 'npc-fight', 'npc-left', 'npc-moved']);
const NPC_OPTION: [number, IconId, string, string][] = [[NPC_OPT.talk, 'person', 'Talk', 'Talk: type what to say'], [NPC_OPT.trade, 'exchange', 'Trade', 'Buy, sell or give'], [NPC_OPT.spell, 'star', 'Cast', 'Cast a spell'], [NPC_OPT.use, 'flask', 'Use item', 'Use an item'],
  [NPC_OPT.pool, 'gather', 'Pool gold', 'All the gold to one member'], [NPC_OPT.steal, 'pouch', 'Steal', 'Try to steal'], [NPC_OPT.fight, 'sword', 'Fight', 'Attack them'], [NPC_OPT.leave, 'x', 'Leave', 'Leave them']];
/** the keys for a typed line: nothing is suggested, whatever is asked */
const TYPING: [string, string, string, IconId?][] = [...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(c => [`type.${c}`, c, c] as [string, string, string]), ['type.space', '_', 'Space'], ['type.back', 'Delete', 'Delete the last letter', 'left'], ['type.enter', 'Enter', 'Say it (Return)', 'check'], ['line.leave', 'End', 'End the talk, or turn away from a question (Esc)', 'x']];
const CLASS_ICON: readonly IconId[] = ['sword', 'star', 'cross', 'dagger', 'bow', 'flask', 'bolt', 'eye', 'sword', 'cross', 'shield', 'sword', 'person', 'shuriken'];
const REALMS = ['Fire', 'Water', 'Air', 'Earth', 'Mental', 'Magic'];
/** the windows of LAB_1538 (examine) and LAB_1421 (pages) on the game's screen */
const EXAMINE = { x: 160, y: 64, w: 160, h: 96 }, PAGES = { x: 0, y: 32, w: 320, h: 128 };
/** the chest's right window: the letters found so far */
const KNOWN = { x: 160, y: 152, w: 160, h: 40 };
const BOTTOM = { x: 0, y: 152, w: 320, h: 40 }, ROUND = { x: 0, y: 144, w: 320, h: 56 }, ROW18 = { x: 0, y: 144, w: 320, h: 8 }, TOP = { x: 16, y: 0, w: 288, h: 24 };

export class W6GameSource implements GameViewSource<W6Extras> {
  readonly version = GAME_VIEW_VERSION;
  assist: boolean;
  private readonly o: W6SourceOptions;
  private run: { st: W6State; key: string; m: Bytes; wait: AnyWait | null; stuck?: boolean; who?: number } | null = null;
  private plan: { steps: PlanStep[]; until: number } | null = null;
  private sent: { key: string; at: number; n: number } | null = null;
  constructor(o: W6SourceOptions) { this.o = o; this.assist = o.assist; }
  private readonly lines: string[] = [];
  private readonly held: W6Event[] = [];
  /** the texts the game has put up (its message window and the line under the view), for the panel under the cards; not kept */
  note(news: readonly W6Event[]): void {
    this.held.push(...news); if (this.o.surface.round?.() || this.o.surface.treasure?.() || this.o.surface.meeting?.()) return;   // what a round or a chest did is told when it has been shown
    const evs = this.held.splice(0);
    const msg = this.o.state().world.msg, clean = (t: string) => t.replace(/~./g, '').replace(/[^\x20-\x7e]|[\^_|$%{}@#]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const e of evs) {
      let t = '';
      // the window prints message after message until one is missing (LAB_05B1)
      if (e.what === 'message' && e.routine === 'box') for (let id = Number(e.id), k = 0; k < 40 && msg?.(id) !== undefined; id++, k++) t += ` ${msg(id)}`;
      else if (e.what === 'message' && (e.routine === 'strip' || e.routine === 'window')) t = String(e.text ?? '');
      else if (e.what === 'bump' || e.what === 'locked' || e.what === 'bounce') t = msg?.(Number(e.message)) ?? '';
      else if (e.what === 'victory') t = 'The fight is won';
      else if (e.what === 'npc') t = `The party meets ${cap(String(e.name ?? '').trim())}`;
      else if (e.what === 'trap') t = Number(e.trap) ? 'A trap goes off' : '';
      else if (e.what === 'taken') t = `${this.char(this.o.state().m, Number(e.who)).name} takes ${cap(String(e.name))}`;
      else if (TOLD.has(e.what)) t = cap(describeEvent(e));
      t = clean(t); if (t && t !== this.lines[this.lines.length - 1]) this.lines.push(t);
    }
    this.lines.splice(0, Math.max(0, this.lines.length - 30));
  }
  private now() { return this.o.now?.() ?? performance.now(); }

  /** the wait's identity: it changes with every input the game has taken */
  private key(): string { const st = this.o.state(); const r = st.mode === 'camp' ? st.camp : st.mode === 'combat' ? st.fight?.menu : st.mode === 'chest' ? st.chest?.screen : st.mode === 'npc' ? st.npc : st.mode === 'levelup' ? st.lvl : st.opts; return `${st.mode}|${st.fight?.round ?? ''}|${r ? `${r.rng0.join(',')}:${r.inputs.length}` : ''}`; }
  /** the memory the screen shows and the wait: the options menu's and the sheet's own layer while they run */
  private at(): { m: Bytes; wait: AnyWait | null } {
    const st = this.o.state();
    const shown = this.o.surface.round?.(); if (shown) return { m: overRecords(st.m, shown), wait: null };
    const past = this.o.surface.meeting?.() ?? this.o.surface.treasure?.() ?? this.o.surface.rest?.(); if (past) return { m: past.m, wait: null };
    const camp = st.mode === 'camp' && !!st.camp, fight = st.mode === 'combat' && !!st.fight?.menu, chest = st.mode === 'chest' && !!st.chest, npc = st.mode === 'npc' && !!st.npc, level = st.mode === 'levelup' && !!st.lvl;
    if (!camp && !fight && !chest && !npc && !level && (st.mode !== 'options' || !st.opts)) return { m: st.m, wait: null };
    const key = this.key();
    if (!this.run || this.run.key !== key || this.run.st !== st) {
      try { if (chest) { const c = chestRun(st); this.run = { st, key, m: c.mem, wait: c.wait, stuck: lootStuck(st, c) }; return this.run; } if (level) { const l = levelRun(st); this.run = { st, key, m: l.mem, wait: l.wait, who: l.who }; return this.run; } const r = npc ? npcRun(st) : fight ? menuRun(st) : camp ? campRun(st) : optRun(st); this.run = { st, key, m: r.mem, wait: r.wait }; } catch { this.run = { st, key, m: st.m, wait: null }; }
    }
    return this.run;
  }
  site(): W6Site | null { const st = this.o.state(), s = this.o.surface; return !s.up() ? null : s.round?.() || (st.mode === 'combat' && s.entry?.()) ? 'fight.wait' : s.meeting?.() ? 'npc.wait' : s.treasure?.() ? 'chest.wait' : s.rest?.() ? 'rest' : siteOf(st.mode, this.at().wait); }
  /** what the cursor of a menu stands on, and the question (the camp's waits have neither) */
  private asks(): { ask: number; at?: number } { const w = this.at().wait as SheetWait | null; return { ask: w?.ask ?? w?.pick?.ask ?? -1, at: w?.at ?? w?.pick?.at }; }
  /** the sheet an equip order opened in a fight: some of its commands are missing, and its spells are only looked at */
  private inFight() { return this.o.state().mode === 'options' && this.o.state().opts?.sheet !== undefined; }
  private count(m: Bytes) { return Math.max(0, Math.min(6, s16(m.u16(G(-15306))))); }
  private member() { if (this.o.state().mode === 'levelup') { this.at(); return this.run?.who ?? 0; } const { m, wait } = this.at(), who = ['combat', 'chest', 'npc'].includes(this.o.state().mode) ? (wait as MenuWait | null)?.member ?? -1 : -1; if (who >= 0) return who; const n = this.count(m), k = s16(m.u16(G(-15304))); return k >= 0 && k < n ? k : 0; }

  // ---------------------------------------------------------------- the party
  private char(m: Bytes, i: number): CharView {
    const p = REC(i), w = (o: number) => s16(m.u16(p + o)), b = (o: number) => m.u8(p + o), msg = (id: number) => this.o.state().world.msg?.(id)?.trim();
    let name = ''; for (let k = 0; k < 10 && b(k); k++) name += String.fromCharCode(b(k));
    const cond = b(417), cls = cap(CLASS_NAMES[b(415)] ?? '?'), race = cap(RACE_NAMES[b(413)] ?? '?'), hp = w(24), max = w(26), st = w(28), stMax = w(30);
    // LAB_12E4: a percentage, 1 at least while there is any
    let pct = stMax ? Math.trunc((st * 100) / stMax) : 0; if (pct < 1 && st > 0) pct = 1;
    // LAB_1519: the first figure of the armour class: base + hands, with what the load adds (LAB_12F2)
    const load = w(34) ? Math.trunc((w(32) * 100) / w(34)) : 0, ac = s8(b(352)) + s8(b(353)) + (load <= 66 ? 0 : load <= 75 ? 1 : load <= 90 ? 2 : 4);
    const icons = this.icons(m, p), dead = cond === 3, tired = !cond && (b(292) > 0 || b(293) > 0);
    const realms = REALMS.map((label, r) => ({ label, cur: w(40 + 4 * r), max: w(42 + 4 * r) })).filter(r => r.max > 0);
    return {
      id: i, pos: i, name: cap(name), cls: { id: b(415), text: cls }, race: { id: b(413), text: race }, level: w(36), xp: m.u32(p + 12), ac, alive: !dead,
      portrait: { atlas: 'w6port', frame: String(b(412)), w: 24, h: 24 }, emblem: CLASS_ICON[b(415)] ?? 'person',
      hp: { key: 'hp', label: 'HP', cur: hp, max }, gauges: [{ key: 'stamina', label: 'Stam', ...(this.assist ? { cur: st, max: stMax } : { cur: pct, max: 100, pct: true }) }],
      stats: Array.from({ length: 8 }, (_, k) => ({ key: `s${k}`, label: cap(msg(204 + k) ?? `stat ${k + 1}`), cur: b(300 + k) })),
      // the game shows a sign and names no condition; only the dead are told apart here
      conditions: dead ? [{ key: 'dead', label: 'dead' }] : cond ? [{ key: `c${cond}`, label: 'unwell' }] : tired ? [{ key: 'tired', label: this.o.surface.rest?.() ? 'asleep' : 'exhausted' }] : [],
      badges: icons.map((t, k) => ({ key: `i${k}`, label: 'state', icon: { atlas: 'w6sign', frame: String(t), w: 8, h: 8 } })),
      facts: [['Age', Math.trunc((m.u32(p + 8) | 0) / 365)], ['Gold', m.u32(p + 20) | 0], ['Load', `${Math.trunc(w(32) / 10)} / ${Math.trunc(w(34) / 10)}`], ...realms.map(r => [r.label, `${this.o.state().mode === 'levelup' && r.cur === 999 ? r.max : r.cur} / ${r.max}`])].map(([label, value]) => ({ label: String(label), value: String(value) })),
      tip: `${cap(name)}: level ${w(36)} ${race} ${cls}, HP ${hp}/${max}, stamina ${pct}%, armour class ${ac}${dead ? ', dead' : ''}`,
    };
  }
  /** the signs of LAB_03D8's box: the condition's and the strongest timer's (font 1 tiles); the healthy sign is left out */
  private icons(m: Bytes, p: number): number[] {
    const t = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(G(-30602) + 2 * k)));
    let d = t.cond(m.u8(p + 417)); const well = t.cond(0);
    if (d === 0 && m.u8(p + 292)) d = 1; if (d < 2 && m.u8(p + 293)) d = 2;
    let k2 = -1; for (let k = 0; k < 10; k++) if (m.u8(p + 290 + k) && t.timer(k) > k2) k2 = t.timer(k);
    return [...(d !== well ? [d] : []), ...(k2 !== -1 && k2 !== d ? [k2] : [])].map(x => (x + 0x25) & 0xff);
  }
  party(): PartyView {
    const { m } = this.at(), site = this.site(), me = this.member(), n = this.count(m), sheet = !!site && !onFrame(site), box = this.o.surface.box();
    const asked = site === 'options.pick' ? 'pick' : site === 'sheet.who' || site === 'camp.who' || site === 'fight.who' || site === 'chest.who' || site === 'npc.who' ? 'who' : null, fight = !!site?.startsWith('fight'), turn = this.o.state().mode === 'combat' && !this.o.surface.round?.() ? (this.at().wait as MenuWait | null)?.member ?? null : null;
    const trade = site === 'sheet.menu' && !!(this.at().wait as SheetWait).items?.includes(SHEET.trade);
    return { selected: sheet ? me : fight && turn !== null && turn >= 0 ? turn : null, members: Array.from({ length: n }, (_, i) => {
      const c = this.char(m, i), select = box ? null : asked ? `${asked}.${i}` : site === 'explore' || site === 'options.menu' || site === 'sheet.menu' ? this.page(i, site) : null;
      return { ...c, ...(select ? { select } : {}), ...(asked ? { asked: true, on: this.asks().at === i } : {}), ...(turn !== null && !c.badges?.length ? this.given(m, i, turn) : {}), ...((trade && i !== me) || site === 'chest.loot' ? { drop: `member.${i}` } : {}) };
    }) };
  }
  /** the order member `i` has already been given this round (turn = whose order is asked; -1 = all have theirs) */
  private given(m: Bytes, i: number, turn: number): { note?: string } {
    const p = REC(i); if ((turn >= 0 && i >= turn) || m.u8(p + 417) >= 2 || m.u8(p + 292) || m.u8(p + 293)) return {};
    const o = m.u8(m.u32(G(MD.members)) + 44 * i + 30), label = ORDERS.find(q => q[0] === o)?.[2]; return label ? { note: label } : {};
  }
  /** the presses that open member `i`'s page from here; null = it is open */
  private page(i: number, site: W6Site): string | null {
    const many = this.count(this.at().m) > 1;
    if (site === 'sheet.menu') return i === this.member() || !many || !(this.at().wait as SheetWait).items?.includes(SHEET.review) ? null : planId([{ id: `sheet.${SHEET.review}`, site: 'sheet.menu' }, { id: `who.${i}`, site: 'sheet.who' }]);
    return planId([...(site === 'explore' ? [{ id: 'options', site: 'explore' } as PlanStep] : []), { id: `opt.${OPT.review}`, site: 'options.menu' }, ...(many ? [{ id: `pick.${i}`, site: 'options.pick' } as PlanStep] : [])]);
  }

  // ---------------------------------------------------------------- the exploring screen
  picture(): PictureView | null {
    if (!this.frameUp()) return null;
    return { src: 'original', x: 72, y: 32, w: 176, h: 112, zones: this.site() !== 'explore' || this.o.surface.box() ? [] : [{ x: 0, y: 0, w: 44, h: 112, action: 'turn.left' }, { x: 44, y: 0, w: 88, h: 112, action: 'move.forward' }, { x: 132, y: 0, w: 44, h: 112, action: 'turn.right' }] };
  }
  private frameUp() { return onFrame(this.site()); }
  frame(): FrameView | null {
    if (!this.frameUp()) return null;
    const st = this.o.state(), site = this.site()!, { m } = this.at(), wait = this.asks(), party = this.party(), acts = this.actions(), has = (id: string) => !!actionById(acts, id);
    if (site.startsWith('fight')) return this.fight(site, m, party, has);
    if (site.startsWith('chest')) return this.treasure(site, m, party, has);
    if (site.startsWith('npc')) return this.meeting(site, m, party, has);
    const eff = Array.from({ length: 6 }, (_, k) => s16(m.u16(G(-18138) + 4 * k))), box = this.o.surface.box();
    const commands: FrameButton[] = OPTION.map(([k, label, tip]) => {
      const id = site === 'options.menu' ? `opt.${k}` : planId([{ id: 'options', site: 'explore' }, { id: `opt.${k}`, site: 'options.menu' }]);
      return { label, tip, icon: ICON[k], ...(has(id) ? { action: id } : {}), ...(site === 'options.menu' && wait?.at === k ? { on: true } : {}) };
    });
    commands.push(site === 'options.menu' ? { label: 'Leave', icon: 'x', tip: 'Back to walking', ...(has(`opt.${OPT.exit}`) ? { action: `opt.${OPT.exit}` } : {}), on: wait?.at === OPT.exit } : { label: 'Menu', icon: 'list', hint: 'Return', tip: 'The options menu, for the keyboard: cursor keys and Return', ...(has('options') ? { action: 'options' } : {}) });
    const back = site === 'options.menu' ? `opt.${OPT.exit}` : site === 'rest' ? null : site === 'options.pick' ? 'pick.none' : this.page(this.member(), site);
    return {
      rows: pairs(party.members), pad: { on: site === 'explore' && !box ? { forward: 'move.forward', back: 'move.back', left: 'move.left', right: 'move.right', turnLeft: 'turn.left', turnRight: 'turn.right' } : {} },
      facing: eff[0]! > 0 || this.assist ? (st.pose.facing as 0 | 1 | 2 | 3) : null, strip: { src: 'original', ...TOP }, line: this.o.surface.line() || site === 'rest' ? { src: 'original', ...ROW18 } : null,
      ...(this.assist ? { caption: `Level ${st.pose.level}   x ${st.pose.x}  y ${st.pose.y}` } : {}),
      commands, log: [...this.lines], ...(site === 'rest' ? { ask: { text: 'The party rests', buttons: [{ label: 'Stop', icon: 'x', tip: 'End the rest (Return)', action: 'press' }] } } : site === 'options.pick' ? { ask: { text: `${PICKS[wait.ask]} Press a card`, buttons: has('pick.none') ? [{ label: 'Nobody', icon: 'x', action: 'pick.none', on: wait?.at === -1 }] : [] } } : {}),
      ...(back && has(back) ? { inventory: back } : {}),
      ...(box ? { notice: { src: 'original', ...BOTTOM, wide: true, ...(box === 'press' ? { close: 'press' } : {}) } } : {}),
    };
  }

  /** a fight: the groups in the pad's place, the orders of the member whose turn it is; while a round is shown, the game's own lines about it */
  private fight(site: W6Site, m: Bytes, party: PartyView, has: (id: string) => boolean): FrameView {
    const st = this.o.state(), s = this.o.surface, { ask, at } = this.asks(), me = party.members[this.member()], showing = !!s.round?.(), box = showing ? 'press' as const : s.box(), entry = site === 'fight.wait' && !showing;
    const base: FrameView = { rows: pairs(party.members), strip: { src: 'original', ...TOP }, line: entry ? { src: 'original', ...ROW18 } : null, log: [...this.lines], panel: { label: 'Monsters', note: 'able', rows: entry ? [] : this.foes(m, site, at) }, commands: [],
      ...(box ? { notice: { src: 'original', ...(showing ? ROUND : BOTTOM), wide: true, ...(box === 'press' ? { close: 'press' } : {}) } } : {}) };
    if (site === 'fight.wait') return base;
    base.caption = `Round ${st.fight!.round + 1}`;
    const items = (this.at().wait as MenuWait).pick?.items ?? [], back = { 'fight.menu': `order.${ORDER.backup}`, 'fight.confirm': 'go.1', 'fight.target': 'foe.none', 'fight.who': 'who.none' }[site as string]; if (back && has(back)) base.inventory = back;
    const own = (prefix: string, first: number, icon: IconId): FrameButton[] => items.map(k => ({ label: this.words(first + k) ?? `Way ${k + 1}`, icon, ...(has(`${prefix}.${k}`) ? { action: `${prefix}.${k}` } : {}), on: at === k }));
    if (site === 'fight.menu') { base.caption += `   ${me?.name}: what to do?`; base.commands = ORDERS.map(([k, icon, label, tip]) => ({ label, icon, tip, ...(has(`order.${k}`) ? { action: `order.${k}` } : {}), on: at === k })); }
    else if (site === 'fight.mode') base.ask = { text: `${me?.name}: attack how?`, buttons: own('mode', FIGHT.modes, 'sword') };
    else if (site === 'fight.parry') base.ask = { text: `${me?.name}: defend how?`, buttons: own('parry', FIGHT.parry, 'shield') };
    else if (site === 'fight.confirm') base.ask = { text: 'All orders are given', buttons: ([[0, 'fight', 'Fight'], [1, 'left', 'Back'], [2, 'x', 'Restart']] as const).map(([k, icon, label]) => ({ label, icon, ...(has(`go.${k}`) ? { action: `go.${k}` } : {}), on: at === k })) };
    else base.ask = { text: TARGETS[ask] ?? 'Which one?', buttons: [{ label: 'None', icon: 'x', on: at === -1, ...(back && has(back) ? { action: back } : {}) }] };
    return base;
  }
  /** the groups as the game's own list has them: how many, the name known so far, how many are able (LAB_0AC4); their hit points only with assist */
  private foes(m: Bytes, site: W6Site, at: number | undefined): NonNullable<FrameView['panel']>['rows'] {
    const word = (a: number) => s16(m.u16(a)), n = Math.max(0, Math.min(5, word(G(MD.groups)))), attack = site === 'fight.menu' && ((this.at().wait as MenuWait).pick?.items ?? []).includes(ORDER.fight);
    return Array.from({ length: n }, (_, k) => {
      const g = k + 1, B = m.u32(G(MD.members) + 4 * g), count = m.u8(B + 413), R = m.u32(G(MD.records) + 4 * g) + 32 * m.u8(B + 412) + (count === 1 ? 0 : 16); let name = ''; for (let i = 0; i < 16 && m.u8(R + i); i++) name += String.fromCharCode(m.u8(R + i));
      const live = Array.from({ length: count }, (_, i) => B + 44 * i), able = live.filter(M => m.u8(M + 34) < 2 && !m.u8(M + 17) && !m.u8(M + 16)).length, hp = this.assist ? `HP ${live.map(M => word(M + 2)).join(' ')}` : '', action = site === 'fight.target' ? `foe.${g}` : attack ? this.attackPlan(g, n) : undefined;
      return { label: `${count} ${cap(name)}${hp ? `   ${hp}` : ''}`, note: String(able), ...(action && (site !== 'fight.target' || this.at().wait!.regions.length > g) ? { action } : {}), ...(site === 'fight.target' ? { asked: true, on: at === g } : {}), tip: `${count} ${cap(name)}, ${able} able to act${attack ? '. Press to attack' : ''}${hp ? `. ${hp}` : ''}` };
    });
  }
  /** a press on a group while an order is asked: attack, and that group at the question (the game asks for none when there is one group) */
  private attackPlan(g: number, n: number): string { return planId([{ id: `order.${ORDER.fight}`, site: 'fight.menu' }, ...(n > 1 ? [{ id: `foe.${g}`, site: 'fight.target' } as PlanStep] : [])]); }

  /** after a won fight and at a treasure: the game's lines, the chest, what was found. Nothing here goes back with the right button but the choice of a member: leaving gives the rest up */
  private treasure(site: W6Site, m: Bytes, party: PartyView, has: (id: string) => boolean): FrameView {
    const { ask, at } = this.asks(), wait = this.at().wait as ChestWait | null, pick = wait?.pick, s = this.o.surface, box = s.box(), close = site === 'chest.wait' || box === 'press' ? 'press' : site === 'chest.page' ? 'page.on' : null;
    const found = site === 'chest.loot' || (site === 'chest.who' && ask === VICTORY_MSG.who), trap = site === 'chest.trap';
    const out: FrameView = { rows: pairs(party.members), strip: { src: 'original', ...TOP }, line: null, log: [...this.lines], commands: [], ...(site === 'chest.wait' || site === 'chest.page' ? {} : { caption: found ? 'What was found' : 'A chest' }),
      panel: found ? { label: 'Found', note: 'weight', rows: this.found(m, site, pick) }
        : trap ? { label: 'The traps it may have', rows: (pick?.list ?? []).map((k, i) => { const id = this.rowPlan(site, i, pick!); return { label: this.words(CHEST_MSG.trapName + k) ?? `Trap ${k}`, ...(has(id) ? { action: id } : {}), asked: true, on: pick!.sel === i }; }) }
          : { label: 'What is known of the trap', rows: [], ...(site === 'chest.menu' || site === 'chest.who' ? { picture: { src: 'original', ...KNOWN } } : {}) },
      ...(close || box ? { notice: { src: 'original', ...ROUND, wide: true, ...(close ? { close } : {}) } } : {}) };
    const b = (id: string, icon: IconId, label: string, tip?: string, on = false): FrameButton => ({ label, icon, ...(tip ? { tip } : {}), ...(has(id) ? { action: id } : {}), on });
    if (site === 'chest.menu') out.commands = [b(`chest.${CHEST.inspect}`, 'search', 'Inspect', 'Look for the trap: each member once', at === CHEST.inspect), b(`chest.${CHEST.disarm}`, 'key', 'Disarm', 'Name the trap and disarm it: a wrong name may set it off', at === CHEST.disarm),
      b(`chest.${CHEST.open}`, 'chest', 'Open', 'Open it as it is: a trap goes off', at === CHEST.open), b(`chest.${CHEST.spell}`, 'star', 'Cast', 'Cast a spell', at === CHEST.spell), b(`chest.${CHEST.leave}`, 'x', 'Leave', 'Leave the chest closed', at === CHEST.leave)];
    else if (site === 'chest.who') { out.ask = { text: `${CHEST_WHO[ask] ?? 'Who?'} Press a card`, buttons: [b('who.none', 'x', 'Nobody')] }; if (has('who.none')) out.inventory = 'who.none'; }
    else if (trap) out.ask = { text: `${party.members[this.member()]?.name}: which trap is it? Press it in the list`, buttons: [] };
    else if (site === 'chest.loot') out.ask = { text: 'Press a thing, then who takes it, or drag it to a card', buttons: [b('loot.exit', 'x', 'Leave rest', 'Go on: what is still in the list is left behind', !!pick?.off), ...(this.run?.stuck ? [b('loot.back', 'left', 'Put back', 'Nobody has room for a thing that must be taken: put everything back, make room and come again')] : [])] };
    return out;
  }
  private found(m: Bytes, site: W6Site, pick?: PickNote): NonNullable<FrameView['panel']>['rows'] {
    return lootList(this.o.state(), m).map((l, k) => { const id = `loot.${k}`, here = site === 'chest.loot', w = s16(m.u16(G(VD.weight + 2 * k))); return {
      label: `${cap(l.name)}${l.qty > 1 ? ` x${l.qty}` : ''}`, note: `${Math.trunc(w / 10)}.${w % 10}`, icon: { atlas: 'w6item', frame: String((m.u16(G(VD.kind + 2 * k)) + 1) & 0xff), w: 8, h: 8 }, ...(here ? { action: id, drag: id, on: !pick?.off && pick?.sel === k } : {}), tip: cap(l.name) }; });
  }

  /** a meeting: the person stands in the view (the game's picture), what the party may do as buttons, what is said in the game's own window; the party's gold in the pad's place */
  private meeting(site: W6Site, m: Bytes, party: PartyView, has: (id: string) => boolean): FrameView {
    const { ask, at } = this.asks(), s = this.o.surface, playing = site === 'npc.wait', close = playing ? (s.meeting?.()?.pause ? 'press' : null) : s.box() === 'press' ? 'press' : site === 'npc.page' ? 'page.on' : null;
    let name = ''; for (let k = 0; k < 16 && m.u8(G(ND.record) + k); k++) name += String.fromCharCode(m.u8(G(ND.record) + k));
    const b = (id: string, icon: IconId, label: string, tip?: string, on = false): FrameButton => ({ label, icon, ...(tip ? { tip } : {}), ...(has(id) ? { action: id } : {}), on });
    const out: FrameView = { rows: pairs(party.members), strip: { src: 'original', ...TOP }, line: null, log: [...this.lines], commands: [], caption: cap(name.trim()),
      panel: { label: 'The party', note: 'gold', rows: party.members.map(c => ({ label: c.name, note: String(m.u32(REC(c.id) + 20) | 0) })) },
      ...(close || s.box() ? { notice: { src: 'original', ...ROUND, wide: true, ...(close ? { close } : {}) } } : {}) };
    // while the person comes in or goes, the buttons stand there grey
    if (site === 'npc.menu' || (playing && !close)) out.commands = NPC_OPTION.map(([k, icon, label, tip]) => b(`npc.${k}`, icon, label, tip, at === k));
    else if (site === 'npc.trade') { out.ask = { text: `${party.members[this.member()]?.name} trades`, buttons: [b(`trade.${TRADE.buy}`, 'pouch', 'Buy', undefined, at === TRADE.buy), b(`trade.${TRADE.sell}`, 'exchange', 'Sell', undefined, at === TRADE.sell), b(`trade.${TRADE.give}`, 'drop', 'Give', 'Give gold, then a thing', at === TRADE.give), b(`trade.${TRADE.done}`, 'x', 'Done', undefined, at === TRADE.done)] }; if (has(`trade.${TRADE.done}`)) out.inventory = `trade.${TRADE.done}`; }
    else if (site === 'npc.who') { out.ask = { text: `${NPC_WHO[ask]} Press a card`, buttons: [b('who.none', 'x', 'Nobody', undefined, at === -1)] }; if (has('who.none')) out.inventory = 'who.none'; }
    else if (site === 'npc.line') out.notice = { src: 'original', ...BOTTOM, wide: true, keys: TYPING.map(([id, label, tip, icon]) => ({ label, tip, ...(icon ? { icon } : {}), ...(has(id) ? { action: id } : {}) })) };
    return out;
  }

  // ---------------------------------------------------------------- the character sheet
  private item(m: Bytes, p: number, me: number, r: number): ItemView {
    const st = this.o.state(), id = m.u16(p + 64 + 8 * r), rec = itemRecord(st.world, id); let name = ''; for (let k = 0; k < 16 && rec[k]; k++) name += String.fromCharCode(rec[k]!);
    return { ref: `w6:${me}:${r}`, kind: id, name: cap(name) || `#${id}`, icon: { atlas: 'w6item', frame: String((m.u8(p + 69 + 8 * r) + 1) & 0xff), w: 8, h: 8 }, ...(this.stacks(m, p, r) ? { count: m.u8(p + 70 + 8 * r) } : {}) };
  }
  private stacks(m: Bytes, p: number, r: number) { return m.u8(G(-31716) + m.u8(p + 68 + 8 * r)) === 1; }
  /** a message of the user's data without the game's printing marks */
  private words(id: number): string | null { const t = this.o.state().world.msg?.(id)?.replace(/~./g, '').replace(/[^\x20-\x7e]|[\^_|$%{}@#!]/g, ' ').replace(/\s+/g, ' ').trim(); return t ? cap(t) : null; }
  private spellByte(m: Bytes, spell: number, o: number) { return m.u8(G(PD.spells) + 6 * spell + o); }

  sheet(): SheetView | null {
    const site = this.site(); if (!site || onFrame(site)) return null;
    const { m, wait } = this.at(), { ask, at } = this.asks(), me = this.member(), p = REC(me), acts = this.actions(), has = (id: string) => !!actionById(acts, id), msg = (id: number) => this.o.state().world.msg?.(id)?.trim();
    const n = Math.min(10, m.u8(p + 428)), nb = Math.min(12, m.u8(p + 429)), asks = site === 'sheet.item' || site === 'sheet.equip', worn = Array.from({ length: 8 }, (_, k) => m.u8(p + 272 + k));
    const inBag = site === 'bag.menu' || site === 'bag.item' || (site === 'sheet.item' && ask === SHEET_MSG.bagAdd), item = (r: number) => (r < n ? this.item(m, p, me, r) : null);
    const place = (k: number) => cap(msg(SHEET_MSG.category + k) ?? `place ${k + 1}`);
    const first: ContainerView = inBag
      ? { id: 'bag', owner: me, label: `Bag: ${nb} of 12`, layout: { kind: 'list' }, ...(has(`bag.${BAG.add}`) ? { drop: 'bag' } : {}), slots: Array.from({ length: 12 }, (_, r) => { const id = `bagrow.${r}`, on = has(id); return { id: `b${r}`, item: r < nb ? this.item(m, p, me, 10 + r) : null, on: on ? { primary: id } : {}, ...(on ? { asked: true, cursor: at === r } : {}), ...(site === 'bag.menu' && r < nb ? { drag: id } : {}) }; }) }
      : { id: 'worn', owner: me, label: 'Equipped', layout: { kind: 'list' }, slots: worn.map((r, k) => ({ id: `eq${k}`, label: place(k), item: r === 0xff ? null : item(r), on: {} })) };
    const carried: ContainerView = { id: 'carried', owner: me, label: 'Carried', layout: { kind: 'list' }, ...(has(`bag.${BAG.remove}`) ? { drop: 'carried' } : {}), slots: Array.from({ length: 10 }, (_, r) => {
      const it = item(r), id = `row.${r}`, on = asks && has(id), where = worn.indexOf(r), free = (site === 'sheet.menu' && (has(`sheet.${SHEET.drop}`) || has(`sheet.${SHEET.trade}`))) || (site === 'bag.menu' && has(`bag.${BAG.add}`));
      return { id: `r${r}`, item: it ? { ...it, ...(where >= 0 ? { tip: `Equipped: ${place(where)}. The game neither drops nor trades what is worn, nor puts it in the bag: equip again without it first` } : {}) } : null, ...(where >= 0 ? { mark: '*' } : {}), ...(on ? { asked: true, cursor: at === r } : {}), on: on ? { primary: id } : {}, ...(free && it && where < 0 ? { drag: id } : {}) };
    }) };
    const none = { 'sheet.menu': `sheet.${SHEET.exit}`, 'sheet.who': 'who.none', 'sheet.item': 'row.none', 'sheet.equip': 'row.none', 'sheet.power': 'power.0', 'sheet.skills': `skill.${SKILL_EXIT}`, 'sheet.text': 'text.on', 'bag.menu': `bag.${BAG.exit}`, 'bag.item': 'bagrow.none',
      'spell.realm': 'spell.none', 'spell.list': 'spell.none', 'spell.power': 'spell.none', 'camp.item': 'thing.none', 'camp.who': 'who.none', 'npc.ware': 'thing.none', 'npc.item': 'thing.none', 'npc.sell': 'deal.1', 'npc.gold': 'line.leave' }[site as string];
    const pick = wait?.pick, noneAt: Record<string, number> = { 'sheet.menu': SHEET.exit, 'sheet.power': 0, 'sheet.skills': SKILL_EXIT, 'bag.menu': BAG.exit };
    const out: SheetView = {
      worn: first, carried, ...(none ? { close: none, closeOn: pick && site !== 'sheet.skills' ? pick.off === true || pick.realm === -1 || pick.power === 0 : at !== undefined && at === (noneAt[site] ?? -1) } : {}),
      commands: COMMAND.map(([k, icon, label]) => ({ label, icon, ...(has(`sheet.${k}`) ? { action: `sheet.${k}` } : {}), ...(site === 'sheet.menu' && at === k ? { on: true } : {}) })),
    };
    if (site === 'sheet.menu' && has(`sheet.${SHEET.drop}`)) out.well = { label: 'Drag an item here to drop it', drop: 'discard' };
    const stop = (label: string): FrameButton => ({ label, icon: 'x', action: none, on: out.closeOn });
    const camp = this.o.state().camp;
    if (site === 'sheet.who') out.ask = { text: `${WHO[ask] ?? 'Who?'} Press a card`, buttons: [stop('Nobody')] };
    else if (site === 'camp.who') out.ask = { text: `${WHO[camp?.kind === 'use' ? SHEET_MAGIC_MSG.useOn : SHEET_MAGIC_MSG.castOn]} Press a card`, buttons: [stop('Nobody')] };
    else if (site === 'sheet.item' || site === 'bag.item') out.ask = { text: `${ROWS[ask] ?? BAG_ROWS[ask]} Press it in the list`, buttons: [stop(ask === SHEET_MSG.trade ? 'Done' : 'None')] };
    else if (site === 'sheet.equip') out.ask = { text: `${place(ask - SHEET_MSG.category)}: which item?`, note: 'The game takes everything off first, then asks for each place in turn', buttons: [stop('Nothing')] };
    else if (site === 'sheet.power') out.ask = { text: 'Use the power of the item just put on?', buttons: [{ label: 'Yes', icon: 'check', action: 'power.1', on: at === 1 }, stop('No')] };
    else if (site === 'npc.sell') out.ask = { text: `${this.item(m, p, me, pick?.slot ?? 0).name}: ${pick?.amount} gold is offered. Sell it?`, buttons: [{ label: 'Yes', icon: 'check', action: 'deal.0', on: at === 0 }, { label: 'No', icon: 'x', action: 'deal.1', on: at === 1 }] };
    else if (site === 'sheet.gold' || site === 'sheet.count' || site === 'npc.gold') out.ask = {
      text: site === 'npc.gold' ? 'Give: how much gold? With none it goes on to the things' : site === 'sheet.gold' ? 'Trade: how much gold?' : 'Trade: how many?', entry: { text: (site === 'npc.gold' ? pick?.typed : (wait as SheetWait).typed) ?? '', note: site === 'npc.gold' ? `of ${m.u32(p + 20) | 0}` : site === 'sheet.gold' ? `of ${m.u32(p + 20) | 0}; 0 goes on to the items` : `of ${m.u8(p + 70 + 8 * s16(m.u16(G(-15302))))}` },
      buttons: [...[...'1234567890'].map(d => ({ label: d, action: `num.${d}` })), { label: 'Delete', icon: 'left', action: 'num.back' }, { label: 'Enter', icon: 'check', action: 'num.enter' }],
    };
    else if (site === 'bag.menu') {
      const b = (k: number, icon: IconId, label: string): FrameButton => ({ label, icon, ...(has(`bag.${k}`) ? { action: `bag.${k}` } : {}), on: at === k });
      out.ask = { text: 'The bag', note: 'Or drag an item from one list to the other', buttons: [b(BAG.add, 'pouch', 'Put in'), b(BAG.remove, 'remove', 'Take out'), b(BAG.drop, 'drop', 'Throw away'), stop('Close')] };
      if (has(`bag.${BAG.drop}`)) out.well = { label: 'From the bag to here: throw it away', drop: 'discard' };
    } else if (site === 'sheet.text') {
      out.text = { src: 'original', ...(wait!.prompt === 'examine' ? EXAMINE : PAGES), close: 'text.on' };
      out.ask = { text: wait!.prompt === 'examine' ? 'What can be told of it' : 'Reading', buttons: [{ label: 'Go on', icon: 'check', action: 'text.on' }] };
    } else if (site === 'sheet.skills') {
      const page = pick?.page ?? 0;
      out.choose = { label: 'Skills', tabs: [0, 1, 2, 3].filter(k => k === page || has(`skill.${k}`)).map(k => ({ label: this.words(SKILL_MSG.pages + k) ?? `Page ${k + 1}`, on: k === page, ...(has(`skill.${k}`) ? { action: `skill.${k}` } : {}) })),
        rows: (pick?.list ?? []).map(k => ({ label: this.words(SKILL_MSG.names + k) ?? `Skill ${k + 1}`, note: String(m.u8(p + 308 + k)) })), empty: 'No skill on this page' };
      out.ask = { text: 'Skills', buttons: [stop('Close')] };
    } else if (site === 'level.spend') {
      const left = pick?.amount ?? 0, page = pick?.page ?? 0;
      out.choose = { label: `${this.words(SKILL_MSG.pages + page) ?? `Page ${page + 1}`}: ${left} points left`, empty: 'No skill on this page', foot: 'Points given on this visit to the page can be taken back',
        rows: (pick?.list ?? []).map((k, i) => ({ label: this.words(SKILL_MSG.names + k) ?? `Skill ${k + 1}`, note: String(m.u8(p + 308 + k)), on: pick!.sel === i, step: { ...(has(`skill.less.${i}`) ? { less: `skill.less.${i}` } : {}), ...(has(`skill.more.${i}`) ? { more: `skill.more.${i}` } : {}) } })) };
      out.ask = { text: `${this.char(m, me).name} reaches level ${s16(m.u16(p + 36))}`, note: this.gains(m, me), buttons: [{ label: left > 0 ? 'Next page' : 'Done', icon: left > 0 ? 'right' : 'check', action: 'skill.next', tip: left > 0 ? 'The other skills: the pages come again until every point is given' : 'Every point is given' }] };
    } else if (pick) this.chooser(out, site, pick, m, p, me, has, stop);
    return out;
  }
  /** what the level brought so far, against the record as it stood (the game says each in turn) */
  private gains(m: Bytes, me: number): string {
    const was = this.o.state().m, p = REC(me), msg = (id: number) => this.o.state().world.msg?.(id)?.trim(), plus = (label: string, v: number) => (v > 0 ? [`${label} +${v}`] : []);
    return [...plus('HP', s16(m.u16(p + 26)) - s16(was.u16(p + 26))), ...plus('stamina', s16(m.u16(p + 30)) - s16(was.u16(p + 30))), ...Array.from({ length: 8 }, (_, k) => plus(cap(msg(204 + k) ?? `stat ${k + 1}`), m.u8(p + 300 + k) - was.u8(p + 300 + k))).flat()].join(', ');
  }
  /** the spell pick and the pick of a thing to use, as open lists */
  private chooser(out: SheetView, site: W6Site, pick: PickNote, m: Bytes, p: number, me: number, has: (id: string) => boolean, stop: (label: string) => FrameButton): void {
    if (site === 'npc.ware') {
      const gold = m.u32(p + 20) | 0;
      out.choose = { label: `For sale. ${gold} gold at hand`, empty: 'Nothing is for sale', rows: (pick.list ?? []).map((e, i) => {
        let name = ''; for (let k = 0; k < 16 && m.u8(G(TR.names) + 16 * e + k); k++) name += String.fromCharCode(m.u8(G(TR.names) + 16 * e + k));
        // LAB_1978: the kind of thing, or that this member cannot use it (class, race and sex bits)
        const bit = (a: number, n: number) => (m.u8(a + (n >> 3)) >> (n & 7)) & 1, kind = m.u8(G(TR.kind) + e), price = m.u32(G(TR.price) + 4 * e) | 0, fits = !!(bit(G(TR.cls) + 2 * e, m.u8(p + 415)) && bit(G(TR.race) + 2 * e, m.u8(p + 413)) && bit(G(TR.sex) + e, m.u8(p + 414))), id = this.rowPlan(site, i, pick), dear = price > gold;
        return { label: `${cap(name)}${m.u8(G(TR.stack) + kind) === 1 ? ` x${m.u16(G(TR.count) + 2 * e)}` : ''}`, note: String(price), icon: { atlas: 'w6item', frame: String((m.u8(G(TR.mark) + e) + 1) & 0xff), w: 8, h: 8 }, on: !pick.off && pick.sel === i, tip: `${cap(name)}: ${this.words(fits ? 0x60e + kind : 0x61f) ?? ''}${dear ? '. More than the gold at hand' : ''}`, ...(!dear && has(id) ? { action: id } : {}) };
      }) };
      out.ask = { text: 'Buy: which one? Press it in the list', buttons: [stop('Done')] }; return;
    }
    if (site === 'camp.item' || site === 'npc.item') {
      out.choose = { label: 'Carried, then the bag', empty: 'Nothing is carried', rows: (pick.list ?? []).map((slot, i) => { const it = this.item(m, p, me, slot), id = this.rowPlan(site, i, pick); return { label: it.name!, icon: it.icon, ...(it.count !== undefined ? { note: String(it.count) } : {}), ...(has(id) ? { action: id } : {}), on: !pick.off && pick.sel === i, tip: slot >= 10 ? 'In the bag' : 'Carried' }; }) };
      out.ask = { text: `${site === 'npc.item' ? NPC_ITEM[pick.ask ?? -1] : 'Use: which item?'} Press it in the list`, buttons: [stop(pick.ask === 0x5ed ? 'Done' : 'Nothing')] }; return;
    }
    const realm = pick.realm ?? -1, left = (r: number) => s16(m.u16(p + 40 + 4 * r)), name = (k: number) => this.words(SHEET_MAGIC_MSG.spell + k) ?? `Spell ${k + 1}`;
    const tabs = REALMS.map((label, r) => ({ label, note: `${left(r)}/${s16(m.u16(p + 42 + 4 * r))}`, on: r === realm, ...(site !== 'spell.power' && r !== realm && has(`spell.realm.${r}`) ? { action: `spell.realm.${r}` } : {}) }));
    if (site === 'spell.power') {
      const spell = pick.spell ?? 0, cost = this.spellByte(m, spell, 2);
      out.choose = { label: 'Spells', tabs, rows: [{ label: name(spell), note: `${cost} a step`, on: true }] };
      out.ask = { text: `${name(spell)}: how strong?`, buttons: [...Array.from({ length: pick.max ?? 1 }, (_, k) => { const id = this.powerPlan(k + 1, pick), dear = cost * (k + 1) > left(realm); return { label: `Power ${k + 1}`, hint: String(cost * (k + 1)), icon: 'star', tip: dear ? 'More than the points left' : `Costs ${cost * (k + 1)} of ${left(realm)}`, on: pick.power === k + 1, ...(!dear && has(id) ? { action: id } : {}) }; }), stop('No spell')] };
      return;
    }
    if (this.o.state().mode === 'levelup') {
      // LAB_13E1: the pick holds the spells to learn; it cannot be left
      const offered = (r: number) => Array.from({ length: 82 }, (_, k) => k).filter(k => m.u8(G(PD.spells) + 6 * k) === r && ((m.u8(p + 392 + (k >> 3)) >> (k & 7)) & 1)).length;
      out.choose = { label: 'A new spell. How many each realm offers:', tabs: tabs.map(({ action, ...t }, r) => ({ ...t, note: String(offered(r)), ...(action && offered(r) ? { action } : {}) })), empty: realm < 0 ? 'Press a realm' : 'No new spell of this realm', foot: 'The number is the cost of the lowest power', rows: (pick.list ?? []).map((k, i) => { const id = this.rowPlan(site, i, pick); return { label: name(k), note: String(this.spellByte(m, k, 2)), on: site === 'spell.list' && pick.sel === i, tip: name(k), ...(has(id) ? { action: id } : {}) }; }) };
      out.ask = { text: `${this.char(m, me).name} learns a spell: press it in the list`, note: this.gains(m, me), buttons: [] }; delete out.close; return;
    }
    const look = this.inFight();
    out.choose = { label: 'Spells: the points left stand under each realm', tabs, empty: realm < 0 ? 'Press a realm' : 'No spell of this realm is known', foot: 'The number is the cost of the lowest power',
      rows: (pick.list ?? []).map((k, i) => { const cost = this.spellByte(m, k, 2), id = this.rowPlan(site, i, pick), dear = cost > left(realm); return { label: name(k), note: String(cost), on: site === 'spell.list' && pick.sel === i, tip: dear ? `${name(k)}: more than the points left` : name(k), ...(!dear && !look && has(id) ? { action: id } : {}) }; }) };
    out.ask = look ? { text: 'The spells known: to cast, give the order in the fight', buttons: [stop('Close')] } : { text: 'Cast: which spell? Press it in the list', buttons: [stop('No spell')] };
  }
  /** the presses that take row `i` of the open list: into the list, the cursor there, take it */
  private rowPlan(site: W6Site, i: number, pick: PickNote): string {
    const at: W6Site = site === 'spell.realm' ? 'spell.list' : site, id = site === 'camp.item' || site === 'npc.item' || site === 'npc.ware' ? 'thing' : site === 'chest.trap' ? 'trap' : 'spell', here = site === 'spell.realm' ? 0 : pick.off ? -1 : pick.sel ?? 0;
    return planId([...(site === 'spell.realm' ? [{ id: `spell.realm.${pick.realm}`, site } as PlanStep] : []), ...(i !== here ? [{ id: `${id}.to.${i}`, site: at }] : []), { id: `${id}.take`, site: at }]);
  }
  /** power `k`: marked by the first press, taken by the second */
  private powerPlan(k: number, pick: PickNote): string { const q: PlanStep = { id: `spell.power.${k}`, site: 'spell.power' }; return planId(pick.power === k ? [q] : [q, q]); }
  /** an item dragged on the sheet: onto the well = drop it, onto a card = the game's trade (no gold), between the bag and the carried rows, each press at its question. A stack leaves
   *  the number to the player */
  drop(payload: string, target: string): void {
    if (/^loot\.\d+$/.test(payload) && /^member\.\d$/.test(target)) { this.perform(planId([{ id: payload, site: 'chest.loot' }, ...(this.count(this.at().m) > 1 ? [{ id: `who.${target.slice(7)}`, site: 'chest.who' } as PlanStep] : [])])); return; }
    const site = this.site(), b = Number(/^bagrow\.(\d+)$/.exec(payload)?.[1] ?? -1), r = Number(/^row\.(\d)$/.exec(payload)?.[1] ?? -1), { m } = this.at(), p = REC(this.member()), n = m.u8(p + 428);
    if (site === 'bag.menu') {
      if (b >= 0 && (target === 'carried' || target === 'discard')) this.perform(planId([{ id: `bag.${target === 'carried' ? BAG.remove : BAG.drop}`, site }, { id: `bagrow.${b}`, site: 'bag.item' }]));
      else if (r >= 0 && target === 'bag') this.perform(planId([{ id: `bag.${BAG.add}`, site }, { id: `row.${r}`, site: 'sheet.item' }]));
      return;
    }
    if (site !== 'sheet.menu' || r < 0 || r >= n) return;
    if (target === 'discard') { this.perform(planId([{ id: `sheet.${SHEET.drop}`, site: 'sheet.menu' }, { id: `row.${r}`, site: 'sheet.item' }])); return; }
    const j = Number(/^member\.(\d)$/.exec(target)?.[1] ?? -1); if (j < 0 || j === this.member()) return;
    this.perform(planId([{ id: `sheet.${SHEET.trade}`, site: 'sheet.menu' }, { id: `who.${j}`, site: 'sheet.who' }, ...((m.u32(p + 20) | 0) > 0 ? [{ id: 'num.enter', site: 'sheet.gold' } as PlanStep] : []),
      { id: `row.${r}`, site: 'sheet.item' }, ...(!this.stacks(m, p, r) && n > 1 ? [{ id: 'row.none', site: 'sheet.item' } as PlanStep] : [])]));
  }

  // ---------------------------------------------------------------- actions
  actions(): UiAction[] {
    const site = this.site(), box = this.o.surface.box(), out: UiAction[] = [];
    const add = (id: string, cmd: W6Cmd | W6Cmd[] | null, label: string, keys: string[] = []) => out.push({ id, cmd, keys, label });
    if (box === 'press' || (site && (this.o.surface.round?.() || site === 'chest.wait' || site === 'rest' || (site === 'npc.wait' && this.o.surface.meeting?.()?.pause)))) add('press', null, 'Go on', ['Enter']);
    if (!site || box || site === 'fight.wait' || site === 'chest.wait' || site === 'npc.wait' || site === 'rest') return out;
    const { m, wait } = this.at(), n = this.count(m), st0 = this.o.state().mode;
    if (site === 'explore') {
      for (const [id, dir, keys] of [['forward', 'forward', ['KeyW', 'ArrowUp']], ['back', 'back', ['KeyS', 'ArrowDown']], ['left', 'left', ['KeyA']], ['right', 'right', ['KeyD']]] as const) add(`move.${id}`, { kind: 'move', dir }, `Step ${id}`, [...keys]);
      add('turn.left', { kind: 'turn', by: -1 }, 'Turn left', ['KeyQ', 'ArrowLeft']); add('turn.right', { kind: 'turn', by: 1 }, 'Turn right', ['KeyE', 'ArrowRight']);
      add('options', { kind: 'options', paced: true }, 'Options menu', ['Enter']);
    }
    const prefix = { 'options.menu': 'opt', 'options.pick': 'pick', 'sheet.menu': 'sheet', 'sheet.who': 'who', 'sheet.item': 'row', 'sheet.equip': 'row', 'sheet.power': 'power', 'sheet.skills': 'skill', 'bag.menu': 'bag', 'bag.item': 'bagrow',
      'fight.menu': 'order', 'fight.mode': 'mode', 'fight.parry': 'parry', 'fight.confirm': 'go', 'fight.target': 'foe', 'fight.who': 'who', 'chest.menu': 'chest', 'chest.who': 'who', 'npc.menu': 'npc', 'npc.who': 'who', 'npc.trade': 'trade', 'npc.sell': 'deal' }[site as string];
    if (prefix) ((wait as SheetWait | null)?.items ?? wait?.pick?.items ?? []).forEach((v, k) => { const r = wait!.regions[k]; if (r) add(`${prefix}.${v < 0 ? 'none' : v}`, { kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 }, v < 0 ? 'None' : `${prefix} ${v}`); });
    const at = (k: number): W6Cmd | null => { const r = wait?.regions[k]; return r ? { kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 } : null; }, region = (id: string, k: number, label: string) => { const c = at(k); if (c) add(id, c, label); };
    if (site === 'sheet.text') add('text.on', { kind: 'menuClick', x: 160, y: 100 }, 'Go on', ['Enter']);
    if (site === 'chest.page' || site === 'npc.page') add('page.on', { kind: 'menuClick', x: 160, y: 176 }, 'Go on', ['Enter']);
    if (site === 'chest.loot') {
      // a press marks a thing, a second one takes it (LAB_1D2D)
      const q = wait!.pick!, k = q.list!.length; q.list!.forEach(i => { const c = at(i); if (c) add(`loot.${i}`, !q.off && q.sel === i ? c : [c, c], `Take ${i + 1}`); });
      region('loot.exit', k, 'Leave the rest'); if (this.run?.stuck) add('loot.back', { kind: 'lootLeave' }, 'Put everything back', ['Escape']);
    }
    if (site === 'camp.who') { for (let i = 0; i < n; i++) region(`who.${i}`, i, `Member ${i + 1}`); region('who.none', n, 'Nobody'); }
    const pick = site === 'sheet.skills' || site.startsWith('fight') || (site.startsWith('chest') && site !== 'chest.trap') || (site.startsWith('npc') && site !== 'npc.ware' && site !== 'npc.item') || site === 'level.spend' ? undefined : wait?.pick, rows = pick?.list ?? [], wants: [string, string][] = [];
    if (pick) {
      // the cursor to row `i`: the arrows' presses all at once, none of which leaves the list
      const list = (id: string, up: number, down: number, take: number, none: number) => {
        const from = pick.sel ?? 0, U = at(up), D = at(down); region(`${id}.take`, take, 'Take it'); if (none >= 0) region(`${id}.none`, none, 'None'); if (!U || !D) return;
        rows.forEach((_, i) => { if (i !== from || pick.off) add(`${id}.to.${i}`, [...(pick.off ? [U] : []), ...Array.from({ length: Math.abs(i - from) }, () => (i < from ? U : D))], `Row ${i + 1}`); });
      };
      if (site === 'spell.realm' || site === 'spell.list') { for (let r = 0; r < 6; r++) region(`spell.realm.${r}`, r, REALMS[r]!); if (st0 !== 'levelup') region('spell.none', 6, 'No spell'); }
      if (site === 'spell.list') list('spell', 7, 8, 9, -1);
      if (site === 'camp.item' || site === 'npc.item' || site === 'npc.ware') list('thing', 1, 2, 0, 3);
      if (site === 'chest.trap') list('trap', 1, 2, 0, -1);
      if (site === 'spell.power') { const max = pick.max ?? 1; for (let k = 1; k <= max; k++) { region(`spell.power.${k}`, k - 1, `Power ${k}`); wants.push([this.powerPlan(k, pick), `Power ${k}`]); } region('spell.none', max, 'No spell'); }
      else rows.forEach((_, i) => wants.push([this.rowPlan(site, i, pick), `Row ${i + 1}`]));
    }
    if (site === 'level.spend') {
      const q = wait!.pick!, n = q.list!.length, from = q.sel ?? 0, less = at(0), more = at(1), up = at(2), down = at(3), to = (i: number) => Array.from({ length: Math.abs(i - from) }, () => (i < from ? up! : down!));
      if (less && more && up && down) q.list!.forEach((k, i) => { if (i >= n) return; if ((q.given?.[i] ?? 0) > 0) add(`skill.less.${i}`, [...to(i), less], 'One less'); if ((q.amount ?? 0) > 0 && m.u8(REC(this.member()) + 308 + k) < 100) add(`skill.more.${i}`, [...to(i), more], 'One more'); });
      region('skill.next', 4, 'Next page');
    }
    if (site === 'npc.line') {
      for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') add(`type.${c}`, { kind: 'menuKey', key: c.charCodeAt(0) }, c);
      add('type.space', { kind: 'menuKey', key: 0x20 }, 'Space'); add('type.back', { kind: 'menuKey', key: 8 }, 'Delete', ['Backspace']); add('type.enter', { kind: 'menuKey', key: 13 }, 'Enter', ['Enter']);
    }
    if (site === 'npc.line' || site === 'npc.gold') add('line.leave', { kind: 'npcLeave' }, 'End', ['Escape']);
    if (site === 'sheet.gold' || site === 'sheet.count' || site === 'npc.gold') { for (const d of '0123456789') add(`num.${d}`, { kind: 'menuKey', key: d.charCodeAt(0) }, d, [`Digit${d}`]); add('num.back', { kind: 'menuKey', key: 8 }, 'Delete', ['Backspace']); add('num.enter', { kind: 'menuKey', key: 13 }, 'Enter', ['Enter']); }
    // the guarded plans the sections may name (a plan's first press is one of the actions above)
    const plan = (id: string | null, label: string) => { if (id && out.some(a => a.id === parsePlan(id)[0]!.id)) out.push({ id, cmd: null, keys: [], label, plan: parsePlan(id).map(q => ({ id: q.id, when: q.site })) }); };
    for (const [id, label] of wants) plan(id, label);
    if (site === 'fight.menu') { const g = Math.max(0, Math.min(5, s16(m.u16(G(MD.groups))))); for (let k = 1; k <= (g > 1 ? g : Math.min(g, 1)); k++) plan(this.attackPlan(k, g), 'Attack'); }
    if (site === 'explore') for (const [k, label] of OPTION) if (k !== OPT.order || n > 1) plan(planId([{ id: 'options', site: 'explore' }, { id: `opt.${k}`, site: 'options.menu' }]), label);
    if (site === 'explore' || site === 'options.menu' || site === 'sheet.menu') for (let i = 0; i < n; i++) plan(this.page(i, site), 'Character page');
    return out;
  }
  wait(): WaitView | null { return null; }
  extras(): W6Extras { return { site: this.site() }; }
  items() { return null; }
  map() { return null; }
  snapshot(): GameView<W6Extras> {
    return { v: GAME_VIEW_VERSION, title: 'wizardry6', tick: this.o.state().tick, clock: 'turn', party: this.party(), items: null, map: null, picture: this.picture(), frame: this.frame(), sheet: this.sheet(), actions: this.actions(), wait: null, extras: this.extras() };
  }

  /** THE dispatch path: a press of the player's (or the first of a plan) */
  perform(id: string): boolean {
    this.plan = null;
    if (!id.startsWith('plan:')) return this.press(id);
    const steps = parsePlan(id), first = steps[0]!;
    if (first.site !== this.site() || !this.press(first.id)) return false;
    if (steps.length > 1) this.plan = { steps: steps.slice(1), until: this.limit() };
    return true;
  }
  /** a plan's next question may come only after all the commands just sent (the shell takes one a tick) */
  private limit() { return this.now() + PLAN_MS + 100 * (this.sent?.n ?? 0); }
  /** the commands sent have not all reached the game yet (a wait's key counts the inputs it has taken) */
  private pending(): boolean {
    const q = this.sent; if (!q) return false;
    const a = q.key.split(':'), b = this.key().split(':');
    return a[0] === b[0] && Number(b[1] ?? 0) - Number(a[1] ?? 0) < q.n && this.now() - q.at < PENDING_MS + 100 * (q.n - 1);
  }
  private press(id: string): boolean {
    const a = actionById(this.actions(), id); if (!a) return false;
    if (id === 'press') { this.o.surface.press(); return true; }
    if (!a.cmd || !this.o.surface.free()) return false;
    // at a question: one press each. A command waits for the shell's next tick, and a second one would answer the next question with this one's place
    const key = this.key(), now = this.now(), question = this.site() !== 'explore' || id === 'options';
    if (question && this.pending()) return false;
    const cmds = (Array.isArray(a.cmd) ? a.cmd : [a.cmd]) as W6Cmd[];
    for (const c of cmds) if (!this.o.surface.send(c)) return false;
    this.sent = question ? { key, at: now, n: cmds.length } : null;
    return true;
  }
  /** every frame: the next press of a plan, once the game waits at its question */
  resume(): void {
    const p = this.plan; if (!p) return;
    if (this.now() > p.until) { this.plan = null; return; }
    if (this.site() !== p.steps[0]!.site || !this.press(p.steps[0]!.id)) return;
    p.steps.shift(); p.until = this.limit();
    if (!p.steps.length) this.plan = null;
  }
  cancel(): void { this.plan = null; }
  busy(): boolean { return !this.o.surface.free(); }
}

/** memory with the party's records replaced by those a round's picture shows */
function overRecords(m: Bytes, recs: readonly Uint8Array[]): Bytes {
  const from = REC(0), to = from + 0x1b0 * recs.length, u8 = (a: number) => (a >= from && a < to ? recs[Math.trunc((a - from) / 0x1b0)]![(a - from) % 0x1b0]! : m.u8(a)), u16 = (a: number) => (u8(a) << 8) | u8(a + 1);
  return { u8, u16, u32: a => ((u16(a) << 16) | u16(a + 2)) >>> 0 };
}
/** the pictures the model names, from the user's own files: `w6port` a portrait (WPORT1..3: 3 x 3 tiles), `w6item` / `w6sign` a tile of WFONT4 / WFONT1 (colour 0 clear). RGBA */
export function w6Art(files: { wfont: readonly Uint8Array[]; wport: readonly Uint8Array[] } | undefined, atlas: ArtRef['atlas'], frame: string): { width: number; height: number; data: Uint8ClampedArray } | null {
  const n = Number(frame); if (!files || !Number.isInteger(n) || n < 0) return null;
  const port = atlas === 'w6port', file = port ? files.wport[Math.trunc(n / 14)] : atlas === 'w6item' ? files.wfont[4] : atlas === 'w6sign' ? files.wfont[1] : undefined, first = port ? (n % 14) * 288 : n * 32, side = port ? 3 : 1;
  if (!file || first + side * side * 32 > file.length) return null;
  const S = side * 8, data = new Uint8ClampedArray(S * S * 4);
  for (let t = 0; t < side * side; t++) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let v = 0; for (let q = 0; q < 4; q++) v |= ((file[first + t * 32 + q * 8 + y]! >> (7 - x)) & 1) << q;
    const c = SCREEN_PALETTE[v]!, o = 4 * ((Math.trunc(t / side) * 8 + y) * S + (t % side) * 8 + x);
    data[o] = c.r; data[o + 1] = c.g; data[o + 2] = c.b; data[o + 3] = v || port ? 255 : 0;
  }
  return { width: S, height: S, data };
}
