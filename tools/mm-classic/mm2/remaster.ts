/**
 * MM2 remaster mode, the DOM-free part (docs/mm-classic-ui-design.md section 4, phase A2, first round): a mouse-first screen composed from the same engine view
 * and the same adapter (`Mm2Classic` inside the original presenter) as the original mode. It adds no rule: every clickable region is an action of the adapter's
 * list at that moment (`action:<id>`), or a sequence of them (a drag in the sheet: the game's own key, then the slot's key), or presentation state only (`ui:`).
 * Keys are the original mode's, unchanged (the surface hands them to the original surface).
 *
 * Exploring, the character page (also the battle menu's) and the game's map M are the shared screens of `tools/remake-ui/` (docs/remake-game-view-plan.md phase 5), filled by
 * `game-view.ts`; the sheet's questions are laid out from the routine's key wait (`sheet-wait.ts`, `remaster-sheet.ts`; `plan:` regions = guarded key plans).
 * Every other mode is a 960 x 600 screen of this module (3 x the game's, so the shell's 16:10 layout and pointer mapping hold):
 * - picture pane (4, 8, 640 x 400): the encounter and battle layout (`remaster-battle.ts`), else the original frame at 2 x (the fallback the design allows);
 * - party pane (648, 8): the shared screens' party cards, at the same place;
 * - command pane (4, 416): encounter / battle / services / chest / events = buttons for the listed actions, with the monster list (targets in battle) or the shop's stock beside them;
 * - message pane (648, 408): the engine's message stream, and the presentation switch.
 * The front end and the control room (r4, `remaster-front.ts`): the original frame at 2 x with the keys the screen offers as buttons (read off its cells), the
 * roster lists as rows, an on-screen keyboard where the screen reads typed lines; the title's menu strip still takes the pointer (forwarded).
 * The pointer runs on the shared `PointerCore`, the tweens on the shared `remaster/tween.ts`.
 *
 * Text shown is the engine's view (names read from the user's files at run time) or the remake's own wording; no retail string is written here.
 */
import { Mm2Engine, type Mm2State, type Mm2View } from '../../mm2/remake/engine';
import { GfxPages } from '../../mm2/gfx-pages';
import { Scene, THEME, SW, SH } from '../remaster/scene';
import type { IconId } from '../remaster/icons';
import { actionById } from '../dispatch';
import { keyName, cap, drawPanel, drawButton, drawGrid, drawTooltip, PointerCore, drawAssistSwitch, drawLog, stoneColours } from '../remaster/widgets';
import { Tweens, drawTweenSwitch, type Tween } from '../remaster/tween';
import type { MmAction } from '../model';
import { bribeOffer } from './adapter';
import { TextScreen } from './textscreen';
import type { Mm2Presenter } from './presenter';
import { battleLayout, battlePicture, battleCommands, battleScreen, optionsPanel, quickRefPanel, bookPanel } from './remaster-battle';
import { itemCategory, mm2Frame, mm2Map, mm2Party, mm2Picture, mm2Recording, mm2Sheet, usableBy } from './game-view';
import { MapWindowState } from '../../remake-ui/host';
import type { MapView } from '../../remake-ui/model';
import { composeFrame } from '../../remake-ui/screens/frame-eob';
import { composeSheet } from '../../remake-ui/screens/sheet';
import { drawCompactCards, pairs } from '../../remake-ui/screens/party';
import { composeMap } from '../../remake-ui/screens/automap';
import { composeFront, keyboardOpen, frontTokens } from './remaster-front';
import { sheetSite } from './sheet-wait';
import { SheetPlan, parsePlan, tradePlan } from './remaster-sheet';

export const PANES = {
  pic: { x: 4, y: 8, w: 640, h: 400 },
  party: { x: 648, y: 8, w: 304, h: 392 },
  cmd: { x: 4, y: 416, w: 640, h: 176 },
  log: { x: 648, y: 408, w: 304, h: 184 },
} as const;

export { itemCategory, usableBy, usableRec } from './game-view';

/** the game's keys as short names for button hints (shared: remaster/widgets.ts) */
export { keyName };

/** an icon for an action id (the remaster's own mapping; none = a text button) */
export function iconFor(id: string): IconId | undefined {
  const exact: Record<string, IconId> = {
    'move.forward': 'up', 'move.back': 'down', 'turn.left': 'turnLeft', 'turn.right': 'turnRight', bash: 'bash', rest: 'rest', unlock: 'key', search: 'search',
    'cmd.automap': 'map', 'cmd.quickref': 'list', 'cmd.controls': 'gear', 'cmd.dismiss': 'dismiss', 'cmd.exchange': 'exchange', 'panel.protect': 'shield', 'panel.options': 'sliders',
    'loot.take': 'pouch', 'prompt.attack': 'sword', 'prompt.bribe': 'coins', 'prompt.hide': 'eye', 'prompt.run': 'run', 'bribe.food': 'food', 'bribe.gold': 'coins', 'bribe.gems': 'gem',
    'bribe.pay': 'check', 'bribe.back': 'x', 'order.attack': 'sword', 'order.fight': 'fight', 'order.shoot': 'bow', 'order.cast': 'star', 'order.block': 'shield', 'order.run': 'run',
    'order.use': 'flask', 'order.exchange': 'exchange', 'order.protection': 'shield', 'order.view': 'eye', 'order.quickref': 'list', 'order.options': 'sliders', 'order.quick': 'bolt',
    'menu.esc': 'x', 'battle.round': 'play', 'chest.open': 'chest', 'chest.disarm': 'key', 'chest.detect': 'search', 'chest.leave': 'run', 'chest.cancel': 'x', 'chest.done': 'check',
    'sheet.book': 'tome', 'sheet.quickref': 'list', 'over.enter': 'check', 'line.enter': 'check', 'line.back': 'x',
  };
  if (exact[id]) return exact[id];
  if (id.startsWith('view.') || id.startsWith('chest.member.') || id.startsWith('sheet.member.')) return 'person';
  if (/\.key\.(Escape)$/.test(id) || id === 'service.key.Esc') return 'x';
  if (/\.key\.(Space|Enter)$/.test(id)) return 'play';
  return undefined;
}

export interface PointerIn { type: 'down' | 'up' | 'move'; x: number; y: number; button: 'left' | 'middle' | 'right' }
/** what a pointer event asks of the surface: action ids to run in order, a forwarded pointer for the original frame, the presentation switch */
export interface PointerOut { send: string[]; forward?: { x: number; y: number }; toggle?: boolean; /** the tween setting changed (the surface keeps it in the title store) */ tweens?: boolean;
  /** the dim-darkness setting changed (non-canonical, view only; kept in the title store as `mmdark`) */ dimDark?: boolean; /** the assist switch changed (kept in the title store as `assist`) */ assist?: boolean }

/** the view-only step / turn animations (shared: remaster/tween.ts; facing 0-3 = N E S W, row 0 is the south edge, so north is y + 1) */
export { poseTween, TWEEN_MS, type Tween } from '../remaster/tween';

/**
 * The message pane with assist off: the engine's lines that say more than the original's screens do are cut (the remake's own wording, `describeEvent`):
 * what a won fight left on the square (unrevealed until the chest is opened) and the number of the screen the party was moved to. null = not shown
 */
export function plainMessage(text: string): string | null {
  if (text.startsWith('left on the square:')) return null;
  return text.replace(/^the party is moved to screen \d+ /, 'the party is moved ');
}

/** the text of rows of a routine's drawing (the game's own text, read from the user's executable at run time; shown, never stored) */
export function drawnRows(gfx: Parameters<GfxPages['replay']>[0] | null | undefined, rows: number[]): string[] {
  if (!gfx) return rows.map(() => '');
  const s = new TextScreen(); new GfxPages(s.pages).replay(gfx);
  return rows.map(r => s.cells[r].map(c => (c && c.ch >= 0x20 && c.ch < 0x7f ? String.fromCharCode(c.ch) : ' ')).join('').trim());
}

export class Mm2Remaster {
  /** the pointer core (shared: remaster/widgets.ts): hover, press / release, drags over the scene's regions */
  readonly ptr = new PointerCore();
  get scene(): Scene { return this.ptr.scene; }
  get hover() { return this.ptr.hover; }
  set hover(h: { x: number; y: number } | null) { this.ptr.hover = h; }
  get drag() { return this.ptr.drag; }
  readonly pres: Mm2Presenter;
  /** presentation state only: the automap panel beside the view in explore, the step / turn animations (setting, on by default; shared: remaster/tween.ts) */
  showMap = false;
  readonly tw = new Tweens();
  get tweens() { return this.tw.on; }
  set tweens(on: boolean) { this.tw.on = on; }
  /** the non-canonical 'dim darkness' (view only, off by default; remaster/prefs.ts `wantsDimDark`): the surface draws a dark square's lit view at about 5% */
  dimDark = false;
  /** the assist switch (view only, off by default; remaster/prefs.ts `wantsAssist`): show what the original's screens hide: monster hit points and the raw
   * condition byte, base stats, class restrictions, spell data, locked doors and walls in the dark, torch walls on the map, screen numbers, the dim darkness */
  assist = false;
  /** the shell's text-size setting (1, 1.25, 1.5); 1 = the composed screen unchanged */
  textScale = 1;
  get tween(): Tween | null { return this.tw.tween; }
  set tween(t: Tween | null) { this.tw.tween = t; }
  constructor(pres: Mm2Presenter) { this.pres = pres; }

  /** note the engine's pose before a frame is drawn; true = a tween starts now (the surface keeps the frame it drew last as the picture `prev`) */
  observe(st: Mm2State, now: number): boolean {
    const v = Mm2Engine.view(st);
    return this.tw.observe(v.mode === 'explore' && !v.gameOver ? v.pose : null, now);
  }
  cancelTween() { this.tw.cancel(); }

  /** the actions legal now (the adapter's list, the one dispatch path) */
  actions(st: Mm2State): MmAction[] { return this.pres.adapter.actions(Mm2Engine.view(st)); }

  /** the member whose sheet the game's sheet routine shows (row 1 starts with the member's digit as the routine draws it); null when no sheet is up */
  sheetMember(v: Mm2View): number | null {
    if (v.mode !== 'command' || v.command?.name !== 'view') return null;
    const d = drawnRows(v.command.gfx, [1])[0].charCodeAt(0) - 0x31;
    return d >= 0 && d < v.party.length ? d : null;
  }

  /** the screen now; `now` (ms, the clock `observe` was given) draws a running tween; without it no tween is drawn */
  compose(st: Mm2State, now?: number): Scene {
    const v = Mm2Engine.view(st), acts = this.pres.adapter.actions(v), s = new Scene();
    this.tw.settle(now);
    this.now = now;
    this.ptr.scene = s;
    this.right = null;
    s.rect(0, 0, SW, SH, THEME.bg);
    if (v.mode === 'front' || v.mode === 'control') {
      // the front end and the control room: the frame at 2 x with the keys the screen offers as buttons (remaster-front.ts)
      const where = `${v.mode}:${v.front?.screen ?? ''}`;
      if (where !== this.keyboardAt) { this.keyboardAt = where; this.keyboard = null; }
      this.pres.update(st);
      composeFront(this, s, v, acts, this.pres.textRows());
      this.logPane(s, v);
      this.overlay(s);
      return s;
    }
    const shared = this.sharedScreen(st, v, acts, this.sheetMember(v));
    if (shared) return (this.ptr.scene = shared);
    this.picturePane(s, st, v, acts);
    this.partyPane(s, v, acts);
    this.commandPane(s, st, v, acts);
    this.logPane(s, v);
    this.overlay(s);
    return s;
  }

  // ---------------------------------------------------------------- panes

  private now: number | undefined;
  /** the front end's on-screen keyboard (presentation only): null = as the screen asks (open where it asks for typing and in the control room) */
  keyboard: boolean | null = null;
  private keyboardAt = '';
  /** a title menu item's label (the overlay's own strings, read from the user's executable) */
  menuLabel(item: string): string { for (const m of this.pres.menus) for (const it of m.items) if (it.item === item) return it.label; return ''; }

  panel(s: Scene, p: { x: number; y: number; w: number; h: number }, title?: string) { drawPanel(s, p, title); }

  /** exploring, the character page and the game's map M are the shared screens (docs/remake-game-view-plan.md phase 5; the sections are `game-view.ts`'s); null = another screen */
  private sharedScreen(st: Mm2State, v: Mm2View, acts: MmAction[], sheet: number | null): Scene | null {
    if (v.gameOver) return null;
    const ui = { hover: this.hover, drag: this.drag, textScale: this.textScale, assist: this.assist }, battle = sheet === null ? battleScreen(v, () => { this.pres.update(st); return this.pres.textRows(); }) : null;
    if (sheet !== null || battle?.kind === 'sheet') {
      const live = sheet !== null, me = sheet ?? (battle as { member: number }).member, site = live ? sheetSite(st) : null, m = (v.command?.party ?? v.party)[me] ?? v.party[me];
      if (!m) return null;
      const party = mm2Party(v, acts, me, this.assist, i => (!live ? { id: `sheet.member.${i + 1}`, what: 'the character sheet' } : site === 'tradeWith' ? { id: `cmd.key.Digit${i + 1}`, what: 'trade with this member', asked: true }
        : site === 'command' && i !== me ? { id: `cmd.key.Digit${i + 1}`, what: 'the character sheet' } : null));
      // the sheet's trade: at the command wait a card takes a backpack item dragged onto it (the whole trade)
      if (site === 'command') party.members = party.members.map(c => (c.id === me ? c : { ...c, drop: `member.${c.id + 1}` }));
      const q = mm2Sheet(st, v, acts, m, me, this.assist, live);
      this.right = live ? 'cmd.key.Escape' : 'menu.esc';
      return composeSheet({ party, sheet: q.sheet, actions: [...acts, ...q.plans] }, ui);
    }
    if (v.mode === 'command' && v.command?.name === 'mkey') {
      // the game's auto-map screen M is waiting (any key ends the routine): the shared map from the same marks
      const map = this.gameMap(st, v); this.right = 'cmd.key.Escape';
      return composeMap(map, acts, { ...ui, hover: this.drag?.active ? null : this.hover, zoom: this.win.zoom, pan: this.win.panNow(this.drag, map), h: SH });
    }
    this.win.reset();
    if (v.mode !== 'explore' || this.pres.adapter.ui.sheet !== null) return null;
    const party = mm2Party(v, acts, this.pres.adapter.ui.selected, this.assist, i => ({ id: `view.${i + 1}`, what: 'the character sheet' })), line = v.line ? drawnRows(v.line, [17])[0] : '';
    this.right = `view.${this.pres.adapter.ui.selected + 1}`;
    const tools = [{ region: 'ui:automap', label: this.showMap ? 'Hide map' : 'Map here', tip: this.showMap ? 'Hide the map beside the view' : 'Show the squares the game has marked beside the view', on: this.showMap },
      // the non-canonical dim darkness shows what the game hides, so it is part of assist
      ...(this.assist ? [{ region: 'ui:dimdark', label: this.dimDark ? 'Dark: dim*' : 'Dark: game', on: this.dimDark, tip: this.dimDark ? '* Not in the game: a dark square shows the view dimmed to 5% under the word. Press for the game\'s black window' : 'A dark square shows the game\'s black window. Press for a dimmed view, which the game does not have' }] : []),
      { region: 'ui:tweens', label: this.tweens ? 'Motion on' : 'Motion off', tip: 'Step and turn animations (they change only the picture)', on: this.tweens },
      { region: 'ui:assist', label: this.assist ? 'Assist on' : 'Assist off', tip: this.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides, such as monster hit points.', on: this.assist },
      { region: 'ui:toggle', label: 'Original', tip: 'Show the original screen (F9)' }];
    return composeFrame({ party, items: null, picture: mm2Picture(), actions: acts, frame: mm2Frame(st, v, acts, party, { assist: this.assist, line, log: this.logLines(v), panel: this.pres.adapter.ui.panel === 'options' ? 'protect' : 'options' }) },
      { ...ui, h: SH, tools, tween: { t: this.tw.tween, now: this.now }, beside: this.showMap ? { map: this.gameMap(st, v), outdoor: v.outdoor } : null });
  }
  private gameMap(st: Mm2State, v: Mm2View): MapView { return { ...mm2Map(v, this.assist, mm2Recording(st)), close: 'cmd.key.Escape' }; }
  /** the map screen's zoom and pan (presentation state) */
  private readonly win = new MapWindowState();
  /** what the right button does on a shared screen: the member's page while exploring, the way back elsewhere */
  private right: string | null = null;
  private logLines(v: Mm2View): string[] { return v.messages.slice(-24).map(m => (this.assist ? m.text : plainMessage(m.text))).filter((q): q is string => q !== null); }

  private picturePane(s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[]) {
    const P = PANES.pic;
    // the battle menu's own screens where the view describes them (the sheet, its book page and quick reference, options); protection stays the frame
    const bs = battleScreen(v, () => { this.pres.update(st); return this.pres.textRows(); });
    if (bs?.kind === 'book') { bookPanel(this, s, st, v, bs.member); return; }
    if (bs?.kind === 'quickref') { quickRefPanel(this, s, v); return; }
    if (bs?.kind === 'options') { optionsPanel(this, s, st, acts); return; }
    if (battleLayout(v)) { battlePicture(this, s, st, v, acts); return; }
    // the fallback: the original frame at 2 x (the game's own screen for this mode)
    s.rect(P.x, P.y, P.w, P.h, '#000000');
    s.image('original', 0, 0, 320, 200, P.x, P.y, 640, 400);
  }

  /** the party's cards, where the shared screens have them; in a fight the prompts that take a member's digit (whom to cast on, a position) are answered on them */
  private partyPane(s: Scene, v: Mm2View, acts: MmAction[]) {
    const mn = v.mode === 'battle' ? v.battle?.menu ?? null : null, ctx = mn?.ctx;
    const party = mm2Party(v, acts, mn?.member ?? null, this.assist, i => (ctx === 'cast' || ctx === 'place' ? { id: `menu.digit.${i + 1}`, what: ctx === 'cast' ? 'cast on this member' : 'this position', asked: true } : null));
    party.members = party.members.map(m => (m.id === mn?.member ? { ...m, note: 'acting' } : m));
    drawCompactCards(s, party, pairs(party.members), (id): id is string => !!id && !!actionById(acts, id), { hover: this.hover });
  }

  /** a button for a listed action (greyed with no region when it is not legal now) */
  button(s: Scene, a: MmAction | null, x: number, y: number, w: number, h: number, icon: IconId | undefined, label: string, o: { hint?: string; big?: boolean } = {}) {
    drawButton(s, a, x, y, w, h, icon, label, o);
  }

  /** buttons for `list` in a grid inside `r`; returns the count drawn */
  grid(s: Scene, list: MmAction[], r: { x: number; y: number; w: number; h: number }, cols: number, bh = 34, gap = 6, label: (a: MmAction) => string = labelFor) {
    return drawGrid(s, list, r, cols, bh, gap, label, iconFor);
  }

  private commandPane(s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[]) {
    const P = PANES.cmd;
    this.panel(s, P);
    const A = (id: string) => actionById(acts, id);
    const inner = { x: P.x + 10, y: P.y + 10, w: P.w - 20, h: P.h - 20 };
    if (battleLayout(v)) { battleCommands(this, s, v, acts); return; }
    if (v.mode === 'prompt' && v.prompt) {
      const lw = 260;
      s.text(inner.x, inner.y, `${v.prompt.count} monster${v.prompt.count === 1 ? '' : 's'}${v.prompt.surprise ? '  (surprise)' : ''}`, 13, THEME.accent, { bold: true });
      const groups = new Map<string, number>();
      for (const q of v.prompt.monsters) groups.set(q.name, (groups.get(q.name) ?? 0) + 1);
      [...groups].slice(0, 8).forEach(([name, n], i) => s.text(inner.x, inner.y + 20 + i * 15, `${name}${n > 1 ? `  x${n}` : ''}`, 12, THEME.text, { w: lw }));
      if (v.prompt.count > v.prompt.monsters.length) s.text(inner.x, inner.y + 20 + Math.min(groups.size, 8) * 15, `+${v.prompt.count - v.prompt.monsters.length} more`, 12, THEME.dim);
      const b = bribeOffer(v);
      if (b) s.text(inner.x, inner.y + 140, `offer ${b.text || '0'} ${b.what}`, 13, THEME.accent);
      this.grid(s, acts, { x: inner.x + lw + 10, y: inner.y, w: inner.w - lw - 10, h: inner.h }, b ? 4 : 2, 36);
      return;
    }
    if (v.mode === 'battle' && v.battle) {
      const lw = 270, mn = v.battle.menu;
      s.text(inner.x, inner.y, `Round ${v.battle.round}${v.battle.queued ? `, ${v.battle.queued} more waiting` : ''}${mn ? `  - ${v.party[mn.member]?.name ?? ''}` : ''}`, 12, THEME.accent, { bold: true, w: lw });
      v.battle.monsters.slice(0, 10).forEach((q, i) => {
        const y = inner.y + 18 + i * 14, a = A(`menu.letter.${i}`), target = mn?.ctx === 'target' && a;
        if (target) s.rect(inner.x - 2, y - 1, lw, 14, THEME.button);
        s.text(inner.x, y, `${String.fromCharCode(65 + i)} ${q.name}`, 12, !this.assist || q.hp > 0 ? THEME.text : THEME.faint, { w: lw - 80 });
        if (this.assist) s.text(inner.x + lw - 6, y, `${q.hp} hp`, 11, THEME.dim, { align: 'right' });
        if (target) s.region(`action:${a.id}`, inner.x - 2, y - 1, lw, 14, `target ${q.name} (${keyName(a.keys[0])})`);
        else s.region('ui:monster', inner.x - 2, y - 1, lw, 14, this.assist ? `${q.name}: ${q.hp} hp, status ${q.status}` : `${q.name}${q.status ? ', affected' : ''}`);
      });
      // the remake's 'fight the round' first, then the menu's keys in the adapter's order
      const rest = (mn?.ctx === 'target' ? acts.filter(a => !a.id.startsWith('menu.letter.')) : acts).slice().sort((a, b) => Number(b.id === 'battle.round') - Number(a.id === 'battle.round'));
      this.grid(s, rest, { x: inner.x + lw + 10, y: inner.y, w: inner.w - lw - 10, h: inner.h }, 3, 26, 5);
      return;
    }
    if (v.mode === 'service' && v.service?.shop?.stock.some(q => q.id)) {
      // a shop list: the stock with icons and the prices the game's routine computed (view), each row the service's letter key
      const lw = 330, sv = v.service;
      sv.shop!.stock.forEach((q, j) => {
        if (!q.id) return;
        const L = 'ABCDEF'[j], a = A(`service.key.${L}`), y = inner.y + j * 26;
        s.rect(inner.x, y, lw, 23, a ? THEME.button : THEME.panel, THEME.border);
        s.text(inner.x + 6, y + 5, L, 12, THEME.faint, { bold: true });
        const buyer = sv.member !== null ? v.party[sv.member] : null, ok = !this.assist || !buyer || usableBy(st.world.itemsRaw, q.id, buyer.clsId);
        s.icon(itemCategory(q.id).icon, inner.x + 20, y + 2, 19, ok ? THEME.accent : THEME.bad);
        s.text(inner.x + 44, y + 5, q.name.trim(), 12, THEME.text, { w: lw - 120 });
        s.text(inner.x + lw - 6, y + 5, `${q.price} gp`, 12, THEME.accent, { align: 'right' });
        if (a) s.region(`action:${a.id}`, inner.x, y, lw, 23, `${cap(a.label)} (${L}): ${itemCategory(q.id).label}${ok ? '' : `, a ${buyer!.cls} cannot use it`}`);
      });
      this.grid(s, acts.filter(a => !/^service\.key\.[A-F]$/.test(a.id)), { x: inner.x + lw + 10, y: inner.y, w: inner.w - lw - 10, h: inner.h }, 2, 30);
      return;
    }
    // everything else: the listed actions as buttons; the modes that take raw keys show the common ones (every key still works on the keyboard)
    let list = acts;
    if (v.mode === 'event' || v.mode === 'command') {
      const keep = new Set(['Escape', 'Space', 'Enter', 'KeyY', 'KeyN', ...Array.from({ length: 8 }, (_, i) => `Digit${i + 1}`)]);
      const seen = new Set<string>();
      list = acts.filter(a => a.keys.some(k => keep.has(k))).filter(a => { const k = JSON.stringify(a.cmd); if (seen.has(k)) return false; seen.add(k); return true; });
      if (v.mode === 'event' && v.event?.text.length) s.text(inner.x, inner.y + inner.h - 14, 'the game is waiting: its text is in the picture and the messages', 11, THEME.faint);
    }
    this.grid(s, list, { x: inner.x, y: inner.y, w: inner.w, h: inner.h - (v.mode === 'event' ? 18 : 0) }, 4, 32);
  }

  private logPane(s: Scene, v: Mm2View) {
    const P = PANES.log;
    this.panel(s, P, 'Messages');
    s.rect(P.x + P.w - 88, P.y + 4, 82, 18, THEME.button, THEME.border);
    s.icon('screen', P.x + P.w - 84, P.y + 6, 14, THEME.dim);
    s.text(P.x + P.w - 66, P.y + 7, 'original', 11, THEME.dim);
    s.region('ui:toggle', P.x + P.w - 88, P.y + 4, 82, 18, 'switch to the original screen (F9)');
    drawTweenSwitch(s, this.tweens, P.x + P.w - 160, P.y + 4, THEME);
    drawAssistSwitch(s, this.assist, P.x + P.w - 230, P.y + 4);
    drawLog(s, P, this.logLines(v), this.textScale);
  }

  private overlay(s: Scene) {
    stoneColours(s);
    s.scaleText(this.textScale);
    // the tooltip of the region under the pointer
    drawTooltip(s, this.hover, this.textScale);
  }

  // ---------------------------------------------------------------- input

  /** the region id at a point of the last composed screen (drop targets only when nothing else is there) */
  pick(x: number, y: number): string | null { return this.ptr.topRegion(x, y)?.id ?? null; }

  /** what a region does when clicked: action ids (checked against `acts`), a forward, the switch */
  regionOut(id: string | null, acts: MmAction[], e?: PointerIn): PointerOut {
    if (!id) return { send: [] };
    if (id === 'ui:toggle' || id === 'ui:original') return { send: [], toggle: true };
    if (id === 'ui:frame' && e) return { send: [], forward: { x: (e.x - PANES.pic.x) / 2, y: (e.y - PANES.pic.y) / 2 } };
    const ids = id.startsWith('action:') ? [id.slice(7)] : id.startsWith('seq:') ? id.slice(4).split('|') : [];
    return { send: ids.every(i => actionById(acts, i)) ? ids : [] };
  }

  /** a drag's payload dropped on a target: the game's own key sequence (E then the letter: equip; R then the digit: remove; D then the letter: drop) */
  static dropSequence(payload: string, target: string | null): string[] {
    const [tag, mark] = payload.split(':');
    if (tag === 'pk' && target === 'drop:equipped') return ['cmd.key.KeyE', `cmd.key.Key${mark}`];
    if (tag === 'pk' && target === 'drop:discard') return ['cmd.key.KeyD', `cmd.key.Key${mark}`];
    if (tag === 'eq' && target === 'drop:pack') return ['cmd.key.KeyR', `cmd.key.Digit${mark}`];
    return [];
  }

  /** a guarded key plan at the sheet (a trade by drag, a spell in one click): each key goes out only when the routine waits at the question it answers */
  readonly plan = new SheetPlan();
  /** the plan's next key once the engine took the last one (the surface calls this every frame; tests after each step); [] = nothing to send now */
  resume(st: Mm2State): string[] { return this.plan.active ? this.plan.resume(st, this.actions(st)) : []; }

  /** a pointer event on the remaster screen (in its 960 x 600 space) */
  pointer(st: Mm2State, e: PointerIn): PointerOut {
    const acts = this.actions(st);
    // the title's menu strip in the frame: the original surface's own menu takes the pointer there (forwarded, in its 320 x 200 space)
    if (this.ptr.topRegion(e.x, e.y)?.id === 'ui:frame' && !this.ptr.drag) return this.regionOut('ui:frame', acts, e);
    if (e.type === 'down' && e.button === 'left') this.tw.cancel();   // a click during an animation ends it; the command goes out unchanged
    if (e.type === 'down' && e.button === 'right') return { send: this.right && actionById(acts, this.right) ? [this.right] : [] };
    const mapUp = this.ptr.scene.regions.some(q => q.id === 'ui:zoom-fit'), map = () => this.gameMap(st, Mm2Engine.view(st));
    if (this.drag?.payload === 'pan' && this.win.release(this.ptr, e, map())) return { send: [] };
    const r = this.ptr.feed(e);
    if (r.kind === 'none') return { send: [] };
    if (r.kind === 'drop') {
      // a backpack item onto another member's card: the game's trade, played as a guarded plan (from the sheet's command wait only)
      const mt = /^drop:member\.(\d)$/.exec(r.target ?? ''), [tag, mark] = r.payload.split(':');
      if (mt && tag === 'pk') return { send: this.plan.start(st, tradePlan(mark, Number(mt[1])), acts) };
      const seq = Mm2Remaster.dropSequence(r.payload, r.target);
      return { send: seq.every(i => actionById(acts, i)) ? seq : [] };
    }
    const up = r.region;
    if (mapUp && up.id.startsWith('ui:map.')) return { send: ['cmd.key.Escape'].filter(i => actionById(acts, i)) };   // a press on a square closes the game's map, as any key does
    if (mapUp && this.win.click(up.id, map())) return { send: [] };
    const steps = parsePlan(up.id);
    if (steps) return { send: this.plan.start(st, steps, acts) };
    if (up.id === 'ui:automap') { this.showMap = !this.showMap; return { send: [] }; }
    if (up.id === 'ui:keyboard') { const v = Mm2Engine.view(st); this.keyboard = !keyboardOpen(this, v, v.mode === 'front' ? frontTokens(this.pres.textRows()) : []); return { send: [] }; }
    if (up.id === 'ui:assist') { this.assist = !this.assist; return { send: [], assist: this.assist }; }
    if (up.id === 'ui:tweens') return { send: [], tweens: this.tw.toggle() };
    if (up.id === 'ui:dimdark') { this.dimDark = !this.dimDark; return { send: [], dimDark: this.dimDark }; }
    return this.regionOut(up.id, acts, e);
  }
}

/** a button's words: the adapter's label, or for a raw key read the key's role (the remake's wording) */
function labelFor(a: MmAction): string {
  if (a.id === 'battle.round') return 'Round';
  if (!/\.key\./.test(a.id) || a.id.startsWith('service.')) return cap(a.label);
  const k = a.keys[0];
  return ({ Space: 'Continue', Escape: 'Back', Enter: 'Enter', KeyY: 'Yes', KeyN: 'No' } as Record<string, string>)[k] ?? keyName(k);
}
