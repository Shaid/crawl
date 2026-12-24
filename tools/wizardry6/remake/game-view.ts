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
import type { PickNote } from '../combat-menu';
import { statusTablesFrom, SCREEN_PALETTE } from '../screen';
import { A4 } from './image';
import { CLASS_NAMES, RACE_NAMES } from './party';
import { campRun, itemRecord, optRun, type W6Cmd, type W6Event, type W6State } from './engine';

const G = (d: number) => A4 + d, REC = (i: number) => A4 - 17922 + i * 0x1b0;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
interface Bytes { u8(a: number): number; u16(a: number): number; u32(a: number): number }

/** where the game waits, for the steps of a plan; null = somewhere this adapter does not lay out */
export type W6Site = 'explore' | 'options.menu' | 'options.pick' | 'sheet.menu' | 'sheet.who' | 'sheet.item' | 'sheet.equip' | 'sheet.power' | 'sheet.gold' | 'sheet.count'
  | 'sheet.skills' | 'sheet.text' | 'bag.menu' | 'bag.item' | 'spell.realm' | 'spell.list' | 'spell.power' | 'camp.item' | 'camp.who';
type AnyWait = (OptWait & { pick?: PickNote }) | SheetWait | CampWait;
/** the pages of the character screen's own frame: everything but these stands on it */
const onFrame = (s: W6Site | null) => s === 'explore' || s === 'options.menu' || s === 'options.pick';
const PICKS: Record<number, string> = { [OPT_MSG.review]: 'Whose page?', [OPT_MSG.spell]: 'Who casts a spell?', [OPT_MSG.use]: 'Who uses an item?', 0x7f5: 'New order: who comes next?' };
/** the sheet's questions for one of the carried rows, by the game's message, and those for one of the bag's */
const ROWS: Record<number, string> = { [SHEET_MSG.examinePick]: 'Examine: which item?', [SHEET_MSG.use]: 'Use: which item?', [SHEET_MSG.drop]: 'Drop: which item?', [SHEET_MSG.trade]: 'Trade: which item?', [SHEET_MSG.mergeA]: 'Merge: which item?', [SHEET_MSG.mergeB]: 'Merge with which item?', [SHEET_MSG.bagAdd]: 'Into the bag: which item?', [SHEET_MAGIC_MSG.identify]: 'Identify: which item?', [SHEET_MAGIC_MSG.usePage]: 'Read: which item?' };
const BAG_ROWS: Record<number, string> = { [SHEET_MSG.bagRemove]: 'Out of the bag: which item?', [SHEET_MSG.bagDrop]: 'Throw away: which item?' };
/** the bag's commands, as the game numbers them */
const BAG = { add: 0, remove: 1, drop: 2, exit: 3 } as const, SKILL_EXIT = 4;
const WHO: Record<number, string> = { [SHEET_MSG.reviewWho]: 'Whose page?', [SHEET_MSG.tradeWho]: 'Trade: with whom?', [SHEET_MAGIC_MSG.castOn]: 'Cast: on whom?', [SHEET_MAGIC_MSG.useOn]: 'Use: on whom?' };
export function siteOf(mode: string, w: AnyWait | null, menu: boolean): W6Site | null {
  if (mode === 'explore') return 'explore';
  if (!w || (mode !== 'camp' && (mode !== 'options' || !menu))) return null;
  if (w.kind === 'input' && w.pick) switch (w.prompt) { case 'realm': return 'spell.realm'; case 'list': return 'spell.list'; case 'power': return 'spell.power'; case 'item': return 'camp.item'; }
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
  /** the play screen is up as a shared screen may stand for it (no fight, meeting, chest, picture) */
  up(): boolean;
  /** a line of the game stands on row 18; a message window over the bottom rows, and whether it waits for a press */
  line(): boolean; box(): false | 'press' | 'shown';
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
const CLASS_ICON: readonly IconId[] = ['sword', 'star', 'cross', 'dagger', 'bow', 'flask', 'bolt', 'eye', 'sword', 'cross', 'shield', 'sword', 'person', 'shuriken'];
const REALMS = ['Fire', 'Water', 'Air', 'Earth', 'Mental', 'Magic'];
/** the windows of LAB_1538 (examine) and LAB_1421 (pages) on the game's screen */
const EXAMINE = { x: 160, y: 64, w: 160, h: 96 }, PAGES = { x: 0, y: 32, w: 320, h: 128 };
const BOTTOM = { x: 0, y: 152, w: 320, h: 40 }, ROW18 = { x: 0, y: 144, w: 320, h: 8 }, TOP = { x: 16, y: 0, w: 288, h: 24 };

export class W6GameSource implements GameViewSource<W6Extras> {
  readonly version = GAME_VIEW_VERSION;
  assist: boolean;
  private readonly o: W6SourceOptions;
  private run: { st: W6State; key: string; m: Bytes; wait: AnyWait | null } | null = null;
  private plan: { steps: PlanStep[]; until: number } | null = null;
  private sent: { key: string; at: number } | null = null;
  constructor(o: W6SourceOptions) { this.o = o; this.assist = o.assist; }
  private readonly lines: string[] = [];
  /** the texts the game has put up (its message window and the line under the view), for the panel under the cards; not kept */
  note(evs: readonly W6Event[]): void {
    const msg = this.o.state().world.msg, clean = (t: string) => t.replace(/~./g, '').replace(/[^\x20-\x7e]|[\^_|$%{}@#]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const e of evs) {
      let t = '';
      // the window prints message after message until one is missing (LAB_05B1)
      if (e.what === 'message' && e.routine === 'box') for (let id = Number(e.id), k = 0; k < 40 && msg?.(id) !== undefined; id++, k++) t += ` ${msg(id)}`;
      else if (e.what === 'message' && (e.routine === 'strip' || e.routine === 'window')) t = String(e.text ?? '');
      else if (e.what === 'bump' || e.what === 'locked' || e.what === 'bounce') t = msg?.(Number(e.message)) ?? '';
      t = clean(t); if (t && t !== this.lines[this.lines.length - 1]) this.lines.push(t);
    }
    this.lines.splice(0, Math.max(0, this.lines.length - 30));
  }
  private now() { return this.o.now?.() ?? performance.now(); }

  /** the wait's identity: it changes with every input the game has taken */
  private key(): string { const st = this.o.state(); const r = st.mode === 'camp' ? st.camp : st.opts; return `${st.mode}|${r ? `${r.rng0.join(',')}:${r.inputs.length}` : ''}`; }
  /** the memory the screen shows and the wait: the options menu's and the sheet's own layer while they run */
  private at(): { m: Bytes; wait: AnyWait | null } {
    const st = this.o.state();
    const camp = st.mode === 'camp' && !!st.camp;
    if (!camp && (st.mode !== 'options' || !st.opts)) return { m: st.m, wait: null };
    const key = this.key();
    if (!this.run || this.run.key !== key || this.run.st !== st) {
      try { const r = camp ? campRun(st) : optRun(st); this.run = { st, key, m: r.mem, wait: r.wait }; } catch { this.run = { st, key, m: st.m, wait: null }; }
    }
    return this.run;
  }
  /** a sheet opened by an equip order in a fight stays the original's: it lies over the combat screen */
  site(): W6Site | null { const st = this.o.state(); return this.o.surface.up() ? siteOf(st.mode, this.at().wait, st.opts?.sheet === undefined) : null; }
  /** what the cursor of a menu stands on, and the question (the camp's waits have neither) */
  private asks(): { ask: number; at?: number } { const w = this.at().wait as OptWait | SheetWait | null; return { ask: w?.ask ?? -1, at: w?.at }; }
  private count(m: Bytes) { return Math.max(0, Math.min(6, s16(m.u16(G(-15306))))); }
  private member() { const { m } = this.at(), n = this.count(m), k = s16(m.u16(G(-15304))); return k >= 0 && k < n ? k : 0; }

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
      conditions: dead ? [{ key: 'dead', label: 'dead' }] : cond ? [{ key: `c${cond}`, label: 'unwell' }] : tired ? [{ key: 'tired', label: 'exhausted' }] : [],
      badges: icons.map((t, k) => ({ key: `i${k}`, label: 'state', icon: { atlas: 'w6sign', frame: String(t), w: 8, h: 8 } })),
      facts: [['Age', Math.trunc((m.u32(p + 8) | 0) / 365)], ['Gold', m.u32(p + 20) | 0], ['Load', `${Math.trunc(w(32) / 10)} / ${Math.trunc(w(34) / 10)}`], ...realms.map(r => [r.label, `${r.cur} / ${r.max}`])].map(([label, value]) => ({ label: String(label), value: String(value) })),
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
    const asked = site === 'options.pick' ? 'pick' : site === 'sheet.who' || site === 'camp.who' ? 'who' : null;
    return { selected: sheet ? me : null, members: Array.from({ length: n }, (_, i) => {
      const c = this.char(m, i), select = box ? null : asked ? `${asked}.${i}` : site === 'explore' || site === 'options.menu' || site === 'sheet.menu' ? this.page(i, site) : null;
      return { ...c, ...(select ? { select } : {}), ...(asked ? { asked: true, on: this.asks().at === i } : {}), ...(site === 'sheet.menu' && i !== me ? { drop: `member.${i}` } : {}) };
    }) };
  }
  /** the presses that open member `i`'s page from here; null = it is open */
  private page(i: number, site: W6Site): string | null {
    const many = this.count(this.at().m) > 1;
    if (site === 'sheet.menu') return i === this.member() || !many ? null : planId([{ id: `sheet.${SHEET.review}`, site: 'sheet.menu' }, { id: `who.${i}`, site: 'sheet.who' }]);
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
    const eff = Array.from({ length: 6 }, (_, k) => s16(m.u16(G(-18138) + 4 * k))), box = this.o.surface.box();
    const commands: FrameButton[] = OPTION.map(([k, label, tip]) => {
      const id = site === 'options.menu' ? `opt.${k}` : planId([{ id: 'options', site: 'explore' }, { id: `opt.${k}`, site: 'options.menu' }]);
      return { label, tip, icon: ICON[k], ...(has(id) ? { action: id } : {}), ...(site === 'options.menu' && wait?.at === k ? { on: true } : {}) };
    });
    commands.push(site === 'options.menu' ? { label: 'Leave', icon: 'x', tip: 'Back to walking', ...(has(`opt.${OPT.exit}`) ? { action: `opt.${OPT.exit}` } : {}), on: wait?.at === OPT.exit } : { label: 'Menu', icon: 'list', hint: 'Return', tip: 'The options menu, for the keyboard: cursor keys and Return', ...(has('options') ? { action: 'options' } : {}) });
    const back = site === 'options.menu' ? `opt.${OPT.exit}` : site === 'options.pick' ? 'pick.none' : this.page(this.member(), site);
    return {
      rows: pairs(party.members), pad: { on: site === 'explore' && !box ? { forward: 'move.forward', back: 'move.back', left: 'move.left', right: 'move.right', turnLeft: 'turn.left', turnRight: 'turn.right' } : {} },
      facing: eff[0]! > 0 || this.assist ? (st.pose.facing as 0 | 1 | 2 | 3) : null, strip: { src: 'original', ...TOP }, line: this.o.surface.line() ? { src: 'original', ...ROW18 } : null,
      ...(this.assist ? { caption: `Level ${st.pose.level}   x ${st.pose.x}  y ${st.pose.y}` } : {}),
      commands, log: [...this.lines], ...(site === 'options.pick' ? { ask: { text: `${PICKS[wait.ask]} Press a card`, buttons: has('pick.none') ? [{ label: 'Nobody', icon: 'x', action: 'pick.none', on: wait?.at === -1 }] : [] } } : {}),
      ...(back && has(back) ? { inventory: back } : {}),
      ...(box ? { notice: { src: 'original', ...BOTTOM, wide: true, ...(box === 'press' ? { close: 'press' } : {}) } } : {}),
    };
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
      const it = item(r), id = `row.${r}`, on = asks && has(id), where = worn.indexOf(r), free = site === 'sheet.menu' || (site === 'bag.menu' && has(`bag.${BAG.add}`));
      return { id: `r${r}`, item: it ? { ...it, ...(where >= 0 ? { tip: `Equipped: ${place(where)}. The game neither drops nor trades what is worn, nor puts it in the bag: equip again without it first` } : {}) } : null, ...(where >= 0 ? { mark: '*' } : {}), ...(on ? { asked: true, cursor: at === r } : {}), on: on ? { primary: id } : {}, ...(free && it && where < 0 ? { drag: id } : {}) };
    }) };
    const none = { 'sheet.menu': `sheet.${SHEET.exit}`, 'sheet.who': 'who.none', 'sheet.item': 'row.none', 'sheet.equip': 'row.none', 'sheet.power': 'power.0', 'sheet.skills': `skill.${SKILL_EXIT}`, 'sheet.text': 'text.on', 'bag.menu': `bag.${BAG.exit}`, 'bag.item': 'bagrow.none',
      'spell.realm': 'spell.none', 'spell.list': 'spell.none', 'spell.power': 'spell.none', 'camp.item': 'thing.none', 'camp.who': 'who.none' }[site as string];
    const pick = wait?.pick, noneAt: Record<string, number> = { 'sheet.menu': SHEET.exit, 'sheet.power': 0, 'sheet.skills': SKILL_EXIT, 'bag.menu': BAG.exit };
    const out: SheetView = {
      worn: first, carried, ...(none ? { close: none, closeOn: pick && site !== 'sheet.skills' ? pick.off === true || pick.realm === -1 || pick.power === 0 : at !== undefined && at === (noneAt[site] ?? -1) } : {}),
      commands: COMMAND.map(([k, icon, label]) => ({ label, icon, ...(has(`sheet.${k}`) ? { action: `sheet.${k}` } : {}), ...(site === 'sheet.menu' && at === k ? { on: true } : {}) })),
    };
    if (site === 'sheet.menu') out.well = { label: 'Drag an item here to drop it', drop: 'discard' };
    const stop = (label: string): FrameButton => ({ label, icon: 'x', action: none, on: out.closeOn });
    const camp = this.o.state().camp;
    if (site === 'sheet.who') out.ask = { text: `${WHO[ask] ?? 'Who?'} Press a card`, buttons: [stop('Nobody')] };
    else if (site === 'camp.who') out.ask = { text: `${WHO[camp?.kind === 'use' ? SHEET_MAGIC_MSG.useOn : SHEET_MAGIC_MSG.castOn]} Press a card`, buttons: [stop('Nobody')] };
    else if (site === 'sheet.item' || site === 'bag.item') out.ask = { text: `${ROWS[ask] ?? BAG_ROWS[ask]} Press it in the list`, buttons: [stop(ask === SHEET_MSG.trade ? 'Done' : 'None')] };
    else if (site === 'sheet.equip') out.ask = { text: `${place(ask - SHEET_MSG.category)}: which item?`, note: 'The game takes everything off first, then asks for each place in turn', buttons: [stop('Nothing')] };
    else if (site === 'sheet.power') out.ask = { text: 'Use the power of the item just put on?', buttons: [{ label: 'Yes', icon: 'check', action: 'power.1', on: at === 1 }, stop('No')] };
    else if (site === 'sheet.gold' || site === 'sheet.count') out.ask = {
      text: site === 'sheet.gold' ? 'Trade: how much gold?' : 'Trade: how many?', entry: { text: (wait as SheetWait).typed ?? '', note: site === 'sheet.gold' ? `of ${m.u32(p + 20) | 0}; 0 goes on to the items` : `of ${m.u8(p + 70 + 8 * s16(m.u16(G(-15302))))}` },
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
    } else if (pick) this.chooser(out, site, pick, m, p, me, has, stop);
    return out;
  }
  /** the spell pick and the pick of a thing to use, as open lists */
  private chooser(out: SheetView, site: W6Site, pick: PickNote, m: Bytes, p: number, me: number, has: (id: string) => boolean, stop: (label: string) => FrameButton): void {
    if (site === 'camp.item') {
      out.choose = { label: 'Carried, then the bag', rows: (pick.list ?? []).map((slot, i) => { const it = this.item(m, p, me, slot), id = this.rowPlan(site, i, pick); return { label: it.name!, icon: it.icon, ...(it.count !== undefined ? { note: String(it.count) } : {}), ...(has(id) ? { action: id } : {}), on: !pick.off && pick.sel === i, tip: slot >= 10 ? 'In the bag' : 'Carried' }; }) };
      out.ask = { text: 'Use: which item? Press it in the list', buttons: [stop('Nothing')] }; return;
    }
    const realm = pick.realm ?? -1, left = (r: number) => s16(m.u16(p + 40 + 4 * r)), name = (k: number) => this.words(SHEET_MAGIC_MSG.spell + k) ?? `Spell ${k + 1}`;
    const tabs = REALMS.map((label, r) => ({ label, note: `${left(r)}/${s16(m.u16(p + 42 + 4 * r))}`, on: r === realm, ...(site !== 'spell.power' && r !== realm && has(`spell.realm.${r}`) ? { action: `spell.realm.${r}` } : {}) }));
    if (site === 'spell.power') {
      const spell = pick.spell ?? 0, cost = this.spellByte(m, spell, 2);
      out.choose = { label: 'Spells', tabs, rows: [{ label: name(spell), note: `${cost} a step`, on: true }] };
      out.ask = { text: `${name(spell)}: how strong?`, buttons: [...Array.from({ length: pick.max ?? 1 }, (_, k) => { const id = this.powerPlan(k + 1, pick), dear = cost * (k + 1) > left(realm); return { label: `Power ${k + 1}`, hint: String(cost * (k + 1)), icon: 'star', tip: dear ? 'More than the points left' : `Costs ${cost * (k + 1)} of ${left(realm)}`, on: pick.power === k + 1, ...(!dear && has(id) ? { action: id } : {}) }; }), stop('No spell')] };
      return;
    }
    out.choose = { label: 'Spells: the points left stand under each realm', tabs, empty: realm < 0 ? 'Press a realm' : 'No spell of this realm is known', foot: 'The number is the cost of the lowest power',
      rows: (pick.list ?? []).map((k, i) => { const cost = this.spellByte(m, k, 2), id = this.rowPlan(site, i, pick), dear = cost > left(realm); return { label: name(k), note: String(cost), on: site === 'spell.list' && pick.sel === i, tip: dear ? `${name(k)}: more than the points left` : name(k), ...(!dear && has(id) ? { action: id } : {}) }; }) };
    out.ask = { text: 'Cast: which spell? Press it in the list', buttons: [stop('No spell')] };
  }
  /** the presses that take row `i` of the open list: into the list, the cursor there, take it */
  private rowPlan(site: W6Site, i: number, pick: PickNote): string {
    const item = site === 'camp.item', at: W6Site = item ? 'camp.item' : 'spell.list', id = item ? 'thing' : 'spell', here = site === 'spell.realm' ? 0 : pick.off ? -1 : pick.sel ?? 0;
    return planId([...(site === 'spell.realm' ? [{ id: `spell.realm.${pick.realm}`, site } as PlanStep] : []), ...(i !== here ? [{ id: `${id}.to.${i}`, site: at }] : []), { id: `${id}.take`, site: at }]);
  }
  /** power `k`: marked by the first press, taken by the second */
  private powerPlan(k: number, pick: PickNote): string { const q: PlanStep = { id: `spell.power.${k}`, site: 'spell.power' }; return planId(pick.power === k ? [q] : [q, q]); }
  /** an item dragged on the sheet: onto the well = drop it, onto a card = the game's trade (no gold), between the bag and the carried rows, each press at its question. A stack leaves
   *  the number to the player */
  drop(payload: string, target: string): void {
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
    if (box === 'press') add('press', null, 'Go on', ['Enter']);
    if (!site || box) return out;
    const { m, wait } = this.at(), n = this.count(m);
    if (site === 'explore') {
      for (const [id, dir, keys] of [['forward', 'forward', ['KeyW', 'ArrowUp']], ['back', 'back', ['KeyS', 'ArrowDown']], ['left', 'left', ['KeyA']], ['right', 'right', ['KeyD']]] as const) add(`move.${id}`, { kind: 'move', dir }, `Step ${id}`, [...keys]);
      add('turn.left', { kind: 'turn', by: -1 }, 'Turn left', ['KeyQ', 'ArrowLeft']); add('turn.right', { kind: 'turn', by: 1 }, 'Turn right', ['KeyE', 'ArrowRight']);
      add('options', { kind: 'options', paced: true }, 'Options menu', ['Enter']);
    }
    const prefix = { 'options.menu': 'opt', 'options.pick': 'pick', 'sheet.menu': 'sheet', 'sheet.who': 'who', 'sheet.item': 'row', 'sheet.equip': 'row', 'sheet.power': 'power', 'sheet.skills': 'skill', 'bag.menu': 'bag', 'bag.item': 'bagrow' }[site as string];
    if (prefix) ((wait as OptWait | SheetWait | null)?.items ?? []).forEach((v, k) => { const r = wait!.regions[k]; if (r) add(`${prefix}.${v < 0 ? 'none' : v}`, { kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 }, v < 0 ? 'None' : `${prefix} ${v}`); });
    const at = (k: number): W6Cmd | null => { const r = wait?.regions[k]; return r ? { kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 } : null; }, region = (id: string, k: number, label: string) => { const c = at(k); if (c) add(id, c, label); };
    if (site === 'sheet.text') add('text.on', { kind: 'menuClick', x: 160, y: 100 }, 'Go on', ['Enter']);
    if (site === 'camp.who') { for (let i = 0; i < n; i++) region(`who.${i}`, i, `Member ${i + 1}`); region('who.none', n, 'Nobody'); }
    const pick = site === 'sheet.skills' ? undefined : wait?.pick, rows = pick?.list ?? [], wants: [string, string][] = [];
    if (pick) {
      // the cursor to row `i`: the arrows' presses all at once, none of which leaves the list
      const list = (id: string, up: number, down: number, take: number, none: number) => {
        const from = pick.sel ?? 0, U = at(up), D = at(down); region(`${id}.take`, take, 'Take it'); if (none >= 0) region(`${id}.none`, none, 'None'); if (!U || !D) return;
        rows.forEach((_, i) => { if (i !== from || pick.off) add(`${id}.to.${i}`, [...(pick.off ? [U] : []), ...Array.from({ length: Math.abs(i - from) }, () => (i < from ? U : D))], `Row ${i + 1}`); });
      };
      if (site === 'spell.realm' || site === 'spell.list') { for (let r = 0; r < 6; r++) region(`spell.realm.${r}`, r, REALMS[r]!); region('spell.none', 6, 'No spell'); }
      if (site === 'spell.list') list('spell', 7, 8, 9, -1);
      if (site === 'camp.item') list('thing', 1, 2, 0, 3);
      if (site === 'spell.power') { const max = pick.max ?? 1; for (let k = 1; k <= max; k++) { region(`spell.power.${k}`, k - 1, `Power ${k}`); wants.push([this.powerPlan(k, pick), `Power ${k}`]); } region('spell.none', max, 'No spell'); }
      else rows.forEach((_, i) => wants.push([this.rowPlan(site, i, pick), `Row ${i + 1}`]));
    }
    if (site === 'sheet.gold' || site === 'sheet.count') { for (const d of '0123456789') add(`num.${d}`, { kind: 'menuKey', key: d.charCodeAt(0) }, d, [`Digit${d}`]); add('num.back', { kind: 'menuKey', key: 8 }, 'Delete', ['Backspace']); add('num.enter', { kind: 'menuKey', key: 13 }, 'Enter', ['Enter']); }
    // the guarded plans the sections may name (a plan's first press is one of the actions above)
    const plan = (id: string | null, label: string) => { if (id && out.some(a => a.id === parsePlan(id)[0]!.id)) out.push({ id, cmd: null, keys: [], label, plan: parsePlan(id).map(q => ({ id: q.id, when: q.site })) }); };
    for (const [id, label] of wants) plan(id, label);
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
    if (steps.length > 1) this.plan = { steps: steps.slice(1), until: this.now() + PLAN_MS };
    return true;
  }
  private press(id: string): boolean {
    const a = actionById(this.actions(), id); if (!a) return false;
    if (id === 'press') { this.o.surface.press(); return true; }
    if (!a.cmd || !this.o.surface.free()) return false;
    // at a question: one press each. A command waits for the shell's next tick, and a second one would answer the next question with this one's place
    const key = this.key(), now = this.now(), question = this.site() !== 'explore' || id === 'options';
    if (question && this.sent?.key === key && now - this.sent.at < PENDING_MS) return false;
    for (const c of (Array.isArray(a.cmd) ? a.cmd : [a.cmd]) as W6Cmd[]) if (!this.o.surface.send(c)) return false;
    this.sent = question ? { key, at: now } : null;
    return true;
  }
  /** every frame: the next press of a plan, once the game waits at its question */
  resume(): void {
    const p = this.plan; if (!p) return;
    if (this.now() > p.until) { this.plan = null; return; }
    if (this.site() !== p.steps[0]!.site || !this.press(p.steps[0]!.id)) return;
    p.steps.shift(); p.until = this.now() + PLAN_MS;
    if (!p.steps.length) this.plan = null;
  }
  cancel(): void { this.plan = null; }
  busy(): boolean { return !this.o.surface.free(); }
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
