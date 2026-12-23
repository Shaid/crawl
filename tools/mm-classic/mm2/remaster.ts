/**
 * MM2 remaster mode, the DOM-free part (docs/mm-classic-ui-design.md section 4, phase A2, first round): a mouse-first screen composed from the same engine view
 * and the same adapter (`Mm2Classic` inside the original presenter) as the original mode. It adds no rule: every clickable region is an action of the adapter's
 * list at that moment (`action:<id>`), or a sequence of them (a drag in the sheet: the game's own key, then the slot's key), or presentation state only (`ui:`).
 * Keys are the original mode's, unchanged (the surface hands them to the original surface).
 *
 * The 960 x 600 screen (3 x the game's, so the shell's 16:10 layout and pointer mapping hold):
 * - picture pane (8, 8, 640 x 400): explore = the game's own 3D view (the original frame's view window, CODE+0x53A0's clips) at 3 x, its left / centre / right
 *   thirds turn left / step forward / turn right, a status line under it; the character sheet (the game's sheet routine waiting, `command` 'view') = the remaster
 *   sheet with item icons and the game's own prompt rows under it; every other mode = the original frame at 2 x (the fallback the design allows);
 * - party pane (656, 8): one card per member (class badge, name, level, HP / SP bars, condition pills); a click opens the member's sheet (the game's digit);
 * - command pane (8, 416): explore = movement pad + command buttons; encounter / battle / services / chest / events = buttons for the listed actions, with the
 *   monster list (targets in battle) or the shop's stock beside them;
 * - message pane (656, 408): the engine's message stream, and the presentation switch.
 * The front end and the control room (r4, `remaster-front.ts`): the original frame at 2 x with the keys the screen offers as buttons (read off its cells), the
 * roster lists as rows, an on-screen keyboard where the screen reads typed lines; the title's menu strip still takes the pointer (forwarded).
 * Polish round (r3): the sheet's follow-up questions (trade, use, cast, share, gather, equip, remove, drop) are laid out from the routine's key wait
 * (`sheet-wait.ts`, `remaster-sheet.ts`; `plan:` regions = guarded key plans), the battle menu's sheet / book page / quick reference / options are remaster
 * screens (`remaster-battle.ts`), the pointer runs on the shared `PointerCore` and the tweens on the shared `remaster/tween.ts`.
 *
 * Text shown is the engine's view (names read from the user's files at run time) or the remake's own wording; no retail string is written here.
 */
import { Mm2Engine, itemRecord, type Mm2Member, type Mm2State, type Mm2View } from '../../mm2/remake/engine';
import { equipClass } from '../../mm2/rules4';
import { ROSTER_RACES } from '../../mm2/roster';
import { GfxPages } from '../../mm2/gfx-pages';
import { Scene, THEME, SW, SH, fitText } from '../remaster/scene';
import { CLASS_ICON, type IconId } from '../remaster/icons';
import { actionById } from '../dispatch';
import { keyName, cap, drawPanel, drawButton, drawGrid, drawTooltip, drawPills, PointerCore, drawAssistSwitch, drawLog } from '../remaster/widgets';
import { g } from '../../mm2/rules-mem';
import { Tweens, drawTweenView, drawTweenSwitch, type Tween } from '../remaster/tween';
import type { MmAction } from '../model';
import { bribeOffer } from './adapter';
import { TextScreen } from './textscreen';
import { VIEW, type Mm2Presenter } from './presenter';
import { battleLayout, battlePicture, battleCommands, battleScreen, optionsPanel, quickRefPanel, bookPanel } from './remaster-battle';
import { automapPanel } from './remaster-map';
import { composeFront, keyboardOpen, frontTokens } from './remaster-front';
import { sheetSite, amountKind } from './sheet-wait';
import { SheetPlan, parsePlan, tradePlan, pickRows, sheetQuestion, sheetLevel, sheetBook, amountPad } from './remaster-sheet';

export const PANES = {
  pic: { x: 8, y: 8, w: 640, h: 400 },
  party: { x: 656, y: 8, w: 296, h: 392 },
  cmd: { x: 8, y: 416, w: 640, h: 176 },
  log: { x: 656, y: 408, w: 296, h: 184 },
} as const;
/** the 3D view at 3 x in the picture pane */
export const VIEW3 = { x: 16, y: 8, w: VIEW.w * 3, h: VIEW.h * 3 };
/** the 3D view beside the automap panel */
export const MAPVIEW = { x: 392, y: 16, w: 250, h: Math.round((250 * VIEW.h) / VIEW.w) };

/** item categories from the game's own equip classes (rules4 `equipClass`, harness 13.6 / 12.1); the words are the remake's */
const CATEGORY: Record<string, [IconId, string]> = {
  A: ['sword', 'one-handed weapon'], B: ['axe', 'two-handed weapon'], R: ['bow', 'missile weapon'], C: ['shield', 'shield'], D: ['armour', 'body armour'], E: ['helm', 'helm'],
};
export function itemCategory(id: number): { icon: IconId; label: string } {
  const c = equipClass(id);
  return c ? { icon: CATEGORY[c][0], label: CATEGORY[c][1] } : { icon: 'pouch', label: 'other item' };
}
/** items.dat +0x0D: a set bit = the class cannot use it (K P A C S R N B = 0x80..0x01; data-structure 3); data, shown as a tint, never a refusal */
export function usableBy(itemsRaw: Uint8Array, id: number, cls: number): boolean { return cls > 7 || !(itemsRaw[id * 20 + 0x0d] & (0x80 >> cls)); }
/** as `usableBy` for one record's bytes (engine `itemRecord`: the remake-only item page's record of a paged (id, flags) pair) */
export const usableRec = (rec: Uint8Array, cls: number): boolean => usableBy(rec, 0, cls);

const STAT_LABELS = ['Might', 'Intellect', 'Personality', 'Endurance', 'Speed', 'Accuracy', 'Luck'];
const SEX = ['male', 'female'];
/** alignment +0x6A: 1 neutral is seen on the start party's sheet; 0 good / 2 evil are hyp */
const ALIGN = ['good', 'neutral', 'evil'];
const FACING = 'NESW';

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

/** the sheet routine's commands (CODE+0x907A's member page, game-rules 24.3; keys code-read from its own legend at run time, wording the remake's) */
const SHEET_CMDS: [string, IconId, string][] = [
  ['KeyE', 'equip', 'Equip'], ['KeyR', 'remove', 'Remove'], ['KeyD', 'drop', 'Drop'], ['KeyT', 'exchange', 'Trade'], ['KeyU', 'flask', 'Use'],
  ['KeyC', 'star', 'Cast'], ['KeyS', 'share', 'Share'], ['KeyG', 'gather', 'Gather'], ['KeyQ', 'list', 'Quick ref'], ['Escape', 'x', 'Back'],
];

export interface PointerIn { type: 'down' | 'up' | 'move'; x: number; y: number; button: 'left' | 'middle' | 'right' }
/** what a pointer event asks of the surface: action ids to run in order, a forwarded pointer for the original frame, the presentation switch */
export interface PointerOut { send: string[]; forward?: { x: number; y: number }; toggle?: boolean; /** the tween setting changed (the surface keeps it in the title store) */ tweens?: boolean;
  /** the dim-darkness setting changed (non-canonical, view only; kept in the title store as `mmdark`) */ dimDark?: boolean; /** the assist switch changed (kept in the title store as `assist`) */ assist?: boolean }

/** the view-only step / turn animations (shared: remaster/tween.ts; facing 0-3 = N E S W, row 0 is the south edge, so north is y + 1) */
export { poseTween, TWEEN_MS, type Tween } from '../remaster/tween';

/** the squares' dark test of the view redraw CODE+0x53A0 (no light A4-31147, and the map's dark flag A4-22016 or the party cell's bit 5), read without running it */
const darkHere = (st: Mm2State) => !st.mem.r8(g(-31147)) && (st.mem.r8(g(-22016)) >= 0x80 || !!(st.mem.r8(g(-21974)) & 0x20));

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
    s.rect(0, 0, SW, SH, THEME.bg);
    if (v.mode === 'front' || v.mode === 'control') {
      // the front end and the control room: the frame at 2 x with the keys the screen offers as buttons (remaster-front.ts)
      const where = `${v.mode}:${v.front?.screen ?? ''}`;
      if (where !== this.keyboardAt) { this.keyboardAt = where; this.keyboard = null; }
      this.pres.update(st);
      composeFront(this, s, v, acts, this.pres.textRows());
      this.logPane(s, v);
      this.overlay(s, v);
      return s;
    }
    const sheet = this.sheetMember(v);
    this.picturePane(s, st, v, acts, sheet);
    this.partyPane(s, st, v, acts, sheet);
    this.commandPane(s, st, v, acts, sheet);
    this.logPane(s, v);
    this.overlay(s, v);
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

  private picturePane(s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[], sheet: number | null) {
    const P = PANES.pic;
    if (v.mode === 'explore' && !v.gameOver) {
      s.rect(P.x, P.y, P.w, P.h, '#000000');
      // the game's 3D view at 3 x, or with the automap panel open the map on the left and the view beside it
      const R = this.showMap ? MAPVIEW : VIEW3;
      if (this.showMap) { this.panel(s, { x: P.x, y: P.y, w: 376, h: 362 }); automapPanel(s, v, { x: P.x + 6, y: P.y + 4, w: 364, h: 354 }, this.assist); }
      this.viewImage(s, R);
      s.rect(R.x - 1, R.y - 1, R.w + 2, R.h + 2, undefined, THEME.border);
      // the view's thirds: turn left, step forward, turn right (docs 4.1)
      const third = R.w / 3;
      (['turn.left', 'move.forward', 'turn.right'] as const).forEach((id, i) => {
        const a = actionById(acts, id);
        if (a) s.region(`action:${id}`, R.x + i * third, R.y, third, R.h, `${a.label} (${keyName(a.keys[0])})`);
      });
      if (this.showMap) s.text(R.x, R.y + R.h + 8, 'click the view: left turn / step / right turn', 11, THEME.faint, { w: R.w });
      // the status line: position, facing, clock, what is ahead (view values), and the main loop's message as the game draws it (row 17 of its routine's drawing)
      const y = VIEW3.y + VIEW3.h + 6;
      // the original shows day, year and facing on its status line and the square on its M screen; the screen number, a locked door and what stands ahead in
      // the dark are not shown (assist)
      const ahead = v.ahead.code === 0 ? 'open ahead' : v.ahead.code === 2 ? (v.ahead.locked && this.assist ? 'locked door ahead' : 'door ahead') : 'wall ahead';
      const where = v.outdoor ? 'outdoors' : !this.assist && darkHere(st) ? '' : ahead;
      s.text(VIEW3.x, y, `${this.assist ? `Screen ${v.pose.screen}  ` : ''}(${v.pose.x}, ${v.pose.y})  facing ${FACING[v.pose.facing & 3]}   day ${v.clock.day}  year ${v.clock.year}   ${where}`, 13, THEME.dim, { w: VIEW3.w - (this.assist ? 172 : 84) });
      const line = v.line ? drawnRows(v.line, [17])[0] : '';
      if (line) s.text(VIEW3.x, y + 16, line, 13, THEME.accent, { w: VIEW3.w });
      // the automap panel's switch (presentation only; M runs the game's own map screen)
      const bx = VIEW3.x + VIEW3.w - 76;
      s.rect(bx, y - 3, 76, 20, this.showMap ? THEME.buttonHi : THEME.button, this.showMap ? THEME.accent : THEME.border);
      s.icon('map', bx + 4, y - 1, 16, this.showMap ? THEME.accent : THEME.dim);
      s.text(bx + 24, y + 1, this.showMap ? 'hide map' : 'map', 11, THEME.text);
      s.region('ui:automap', bx, y - 3, 76, 20, this.showMap ? 'hide the automap panel' : 'show the automap panel (the squares the game has marked)');
      // the non-canonical dim darkness (view only, off by default): marked with an asterisk and said so in its tooltip
      // it shows what the game hides, so it is part of assist
      const dx = bx - 88;
      if (this.assist) {
        s.rect(dx, y - 3, 84, 20, this.dimDark ? THEME.buttonHi : THEME.button, this.dimDark ? THEME.accent : THEME.border);
        s.text(dx + 42, y + 1, this.dimDark ? 'dark: dim*' : 'dark: game', 11, this.dimDark ? THEME.text : THEME.dim, { align: 'center' });
        s.region('ui:dimdark', dx, y - 3, 84, 20, this.dimDark
          ? '* non-canonical: a dark square shows the view dimmed to 5% under the word (view only); click for the game\'s black window'
          : 'a dark square shows the game\'s black window; click for the non-canonical dimmed view (view only)');
      }
      return;
    }
    if (sheet !== null) { this.sheetPane(s, st, v, sheet); return; }
    // the battle menu's own screens where the view describes them (the sheet, its book page and quick reference, options); protection stays the frame
    const bs = battleScreen(v, () => { this.pres.update(st); return this.pres.textRows(); });
    if (bs?.kind === 'sheet') { this.sheetPane(s, st, v, bs.member, false); return; }
    if (bs?.kind === 'book') { bookPanel(this, s, st, v, bs.member); return; }
    if (bs?.kind === 'quickref') { quickRefPanel(this, s, v); return; }
    if (bs?.kind === 'options') { optionsPanel(this, s, st, acts); return; }
    if (battleLayout(v)) { battlePicture(this, s, st, v, acts); return; }
    if (v.mode === 'command' && v.command?.name === 'mkey') {
      // the game's auto-map screen M is waiting: the remaster draws its own map from the same marks (any key ends the routine; Esc is a button below)
      this.panel(s, P);
      automapPanel(s, v, { x: P.x + 120, y: P.y + 4, w: 400, h: 392 }, this.assist);
      return;
    }
    // the fallback: the original frame at 2 x (the game's own screen for this mode)
    s.rect(P.x, P.y, P.w, P.h, '#000000');
    s.image('original', 0, 0, 320, 200, P.x, P.y, 640, 400);
  }

  /** the 3D view (the original frame's view window) into `R`; during a tween the frame before the change (`prev`) slides or zooms out of it */
  private viewImage(s: Scene, R: { x: number; y: number; w: number; h: number }) { drawTweenView(s, this.tw.tween, this.now, VIEW, R); }

  /** the character sheet; `live` = the explore sheet routine waiting (its keys: item rows, drags, the questions); false = the battle menu's sheet (read only) */
  private sheetPane(s: Scene, st: Mm2State, v: Mm2View, idx: number, live = true) {
    const P = PANES.pic, party = v.command?.party ?? v.party, m = party[idx] ?? v.party[idx];
    this.panel(s, P);
    if (!m) return;
    s.rect(P.x + 10, P.y + 10, 44, 44, THEME.panel2, THEME.border);
    s.icon(CLASS_ICON[m.clsId] ?? 'person', P.x + 16, P.y + 16, 32, THEME.accent);
    s.text(P.x + 64, P.y + 10, `${idx + 1}) ${m.name}`, 20, THEME.text, { bold: true, w: 360 });
    s.text(P.x + 64, P.y + 36, `${SEX[m.sex] ?? '?'} ${ALIGN[m.align] ?? '?'} ${ROSTER_RACES[m.race] ?? '?'} ${m.cls}`, 13, THEME.dim, { w: 330 });
    s.text(P.x + P.w - 12, P.y + 12, `Level ${m.level}   Age ${m.age}`, 13, THEME.text, { align: 'right' });
    s.text(P.x + P.w - 12, P.y + 30, `XP ${m.xp}`, 13, THEME.dim, { align: 'right' });
    // stats and the derived values (all from the view: the routine's working memory while the sheet waits)
    let y = P.y + 62;
    STAT_LABELS.forEach((label, i) => {
      const cur = m.stats.cur[i], base = m.stats.base[i];
      s.text(P.x + 12, y, label, 12, THEME.dim);
      // the game's sheet prints the working value only; the base behind it is assist
      const worn = this.assist && cur !== base;
      s.text(P.x + 120, y, worn ? `${cur} (${base})` : String(cur), 12, !worn ? THEME.text : cur < base ? THEME.bad : THEME.good);
      s.bar(P.x + 176, y + 2, 50, 9, cur, 40, THEME.accent);
      y += 16;
    });
    y += 4;
    s.text(P.x + 12, y, 'HP', 12, THEME.dim); s.bar(P.x + 40, y + 1, 110, 10, m.hp, m.maxHp, THEME.hp); s.text(P.x + 156, y, `${m.hp}/${m.maxHp}`, 12); y += 17;
    s.text(P.x + 12, y, 'SP', 12, THEME.dim); s.bar(P.x + 40, y + 1, 110, 10, m.sp, m.maxSp, THEME.sp); s.text(P.x + 156, y, `${m.sp}/${m.maxSp}`, 12); y += 19;
    const kv: [string, string | number][] = [['AC', m.ac], ['Gold', m.gold], ['Spell lvl', m.spellLevel], ['Gems', m.gems], ['Thievery', `${m.thievery}%`], ['Food', m.food]];
    kv.forEach(([k, val], i) => { const x = P.x + 12 + (i % 2) * 118; s.text(x, y, k, 12, THEME.dim); s.text(x + 76, y, String(val), 12); if (i % 2) y += 15; });
    this.condPills(s, m, P.x + 12, y + 3, 226);
    // the game's own prompt rows (20-23 of its sheet: the command legend, or the question it asks now), its pixels at 2 x
    const strip = () => s.image('original', 8, 8 + 20 * 8, 304, 32, P.x + 16, P.y + P.h - 66, 608, 64);
    // the sheet routine's key wait (read off the routine on the interpreter, view only): at the cast picker the book replaces the item lists
    const site = live ? sheetSite(st) : null;
    if (site === 'castLevel' || site === 'castSpell') { sheetBook(s, st, v, idx, this.actions(st), { x: P.x + 248, y: P.y + 80, w: P.w - 260, h: 6 * 34 + 36 }, this.assist); strip(); return; }
    const pick = pickRows(site);
    // the items: six equipped (the game's keys 1-6), six in the backpack (A-F); a click sends the slot's key, a drag plays the game's own command
    const cols = [{ x: P.x + 248, title: 'Equipped', items: m.equippedItems, key: (i: number) => `Digit${i + 1}`, mark: (i: number) => String(i + 1), drop: 'drop:equipped', tag: 'eq' },
      { x: P.x + 444, title: 'Backpack', items: m.packItems, key: (i: number) => `Key${'ABCDEF'[i]}`, mark: (i: number) => 'ABCDEF'[i], drop: 'drop:pack', tag: 'pk' }];
    const dragging = this.drag?.active ? this.drag.payload : null;
    for (const c of cols) {
      const top = P.y + 80, w = 188, rh = 34;
      const hot = dragging && ((c.tag === 'eq' && dragging.startsWith('pk:')) || (c.tag === 'pk' && dragging.startsWith('eq:')));
      s.rect(c.x - 4, top - 22, w + 8, 6 * rh + 28, hot ? THEME.panel2 : undefined, hot ? THEME.accent : THEME.border);
      s.text(c.x, top - 18, c.title, 12, THEME.dim, { bold: true });
      if (live) s.region(c.drop, c.x - 4, top - 22, w + 8, 6 * rh + 28);
      for (let i = 0; i < 6; i++) {
        const it = c.items.find(q => (q.slot ?? c.items.indexOf(q)) === i);
        const y0 = top + i * rh, asked = !!it && (c.tag === 'pk' ? pick.pack : pick.equipped);
        s.rect(c.x, y0, w, rh - 4, asked ? THEME.button : THEME.panel2, asked ? THEME.accent : THEME.border, asked ? 2 : 1);
        s.text(c.x + 6, y0 + 9, c.mark(i), 12, THEME.faint, { bold: true });
        if (it) {
          const cat = itemCategory(it.id), ok = !this.assist || usableRec(itemRecord(st.world, it.id, it.flags), m.clsId);
          s.icon(cat.icon, c.x + 22, y0 + 3, 26, ok ? THEME.accent : THEME.bad);
          s.text(c.x + 54, y0 + 9, it.name.trim(), 13, ok ? THEME.text : THEME.dim, { w: w - 58 });
          const what = `${it.name.trim()}: ${cat.label}${ok ? '' : ` (a ${m.cls} cannot use it)`}`;
          if (!live) s.region('ui:item', c.x, y0, w, rh - 4, what);
          else s.region(`action:cmd.key.${c.key(i)}`, c.x, y0, w, rh - 4, `${what}. Click = the key ${c.mark(i)}; drag to ${c.tag === 'pk' ? 'Equipped to equip, the bin to drop, or a member card to trade' : 'Backpack to remove'}`, `${c.tag}:${c.mark(i)}`);
        } else if (live) s.region(`action:cmd.key.${c.key(i)}`, c.x, y0, w, rh - 4, `empty slot (the key ${c.mark(i)})`);
      }
    }
    if (!live) return;
    // the drop well: a backpack item dragged here plays the game's Drop (D, then its letter)
    const bx = P.x + 444, by = P.y + 80 + 6 * 34 + 10;
    const hotBin = dragging?.startsWith('pk:');
    s.rect(bx - 4, by, 196, 28, hotBin ? '#3a2020' : THEME.panel2, hotBin ? THEME.bad : THEME.border);
    s.icon('drop', bx + 4, by + 4, 20, THEME.dim);
    s.text(bx + 30, by + 8, 'drag here to drop', 12, THEME.dim);
    s.region('drop:discard', bx - 4, by, 196, 28);
    strip();
  }

  private condPills(s: Scene, m: Mm2Member, x: number, y: number, w: number) { drawPills(s, m.conds, x, y, w); }

  private partyPane(s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[], sheet: number | null) {
    const P = PANES.party, party = v.command?.party ?? v.party, sel = this.pres.adapter.ui.selected;
    const actor = v.mode === 'battle' ? v.battle?.menu?.member ?? null : null;
    // the sheet's trade: at its 'with whom' question a card is the member's digit; at the command wait a card takes a backpack item dragged onto it (the whole trade)
    const site = sheet !== null ? sheetSite(st) : null, dragging = this.drag?.active ? this.drag.payload : null;
    this.panel(s, P);
    party.forEach((m, i) => {
      const x = P.x + 4, y = P.y + 4 + i * 48, w = P.w - 8, h = 46;
      const hi = sheet === i || actor === i || (v.mode === 'explore' && sel === i);
      s.rect(x, y, w, h, hi ? THEME.panel2 : THEME.panel, hi ? THEME.accent : THEME.border, hi ? 2 : 1);
      s.rect(x + 5, y + 5, 36, 36, '#15181f', THEME.border);
      s.icon(CLASS_ICON[m.clsId] ?? 'person', x + 9, y + 9, 28, m.alive ? THEME.accent : THEME.faint);
      s.text(x + 48, y + 4, `${i + 1} ${m.name}`, 13, m.alive ? THEME.text : THEME.dim, { bold: true, w: 150 });
      s.text(x + w - 6, y + 5, `L${m.level} ${m.cls}`, 11, THEME.dim, { align: 'right' });
      s.bar(x + 48, y + 22, 140, 8, m.hp, m.maxHp, THEME.hp);
      s.bar(x + 48, y + 33, 140, 8, m.sp, m.maxSp, THEME.sp);
      s.text(x + 194, y + 20, `${m.hp}/${m.maxHp}`, 11, THEME.text);
      s.text(x + 194, y + 32, m.conds.length ? fitText(m.conds.join(','), w - 198, 11) : `${m.sp}/${m.maxSp}`, 11, m.conds.length ? THEME.bad : THEME.dim);
      const tip = `${m.name}: level ${m.level} ${ROSTER_RACES[m.race] ?? ''} ${m.cls}, HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}, AC ${m.ac}, ${m.conds.length ? m.conds.join(', ') : 'good'}`;
      const open = actionById(acts, `view.${i + 1}`), ctx = v.mode === 'battle' ? v.battle?.menu?.ctx : undefined;
      const digit = ctx === 'cast' || ctx === 'place' ? actionById(acts, `menu.digit.${i + 1}`) : ctx === 'sheet' ? actionById(acts, `sheet.member.${i + 1}`) : null;
      if (actor === i) { s.rect(x + w - 50, y + 31, 44, 12, THEME.accent); s.text(x + w - 28, y + 32, 'acting', 9, '#12141a', { align: 'center', bold: true }); }
      const tradeTo = site === 'tradeWith' ? actionById(acts, `cmd.key.Digit${i + 1}`) : null;
      if (site === 'command' && i !== sheet) {
        if (dragging?.startsWith('pk:')) s.rect(x, y, w, h, undefined, THEME.accent, 2);
        s.region(`drop:member.${i + 1}`, x, y, w, h);
      }
      if (tradeTo) { s.rect(x, y, w, h, undefined, THEME.good, 2); s.region(`action:${tradeTo.id}`, x, y, w, h, `${tip}. Click: the key ${i + 1} (trade with this member)`); }
      else if (digit) { s.rect(x, y, w, h, undefined, THEME.good, 2); s.region(`action:${digit.id}`, x, y, w, h, `${tip}. Click: the key ${keyName(digit.keys[0])} (${ctx === 'cast' ? 'cast on this member' : ctx === 'sheet' ? 'this member\'s sheet' : 'this position'})`); }
      else if (open && v.mode === 'explore') s.region(`action:${open.id}`, x, y, w, h, `${tip}. Click: the character sheet (${keyName(open.keys[0])})`);
      else s.region('ui:member', x, y, w, h, tip);
    });
    if (!party.length) s.text(P.x + 10, P.y + 10, 'no party', 13, THEME.dim);
  }

  /** a button for a listed action (greyed with no region when it is not legal now) */
  button(s: Scene, a: MmAction | null, x: number, y: number, w: number, h: number, icon: IconId | undefined, label: string, o: { hint?: string; big?: boolean } = {}) {
    drawButton(s, a, x, y, w, h, icon, label, o);
  }

  /** buttons for `list` in a grid inside `r`; returns the count drawn */
  grid(s: Scene, list: MmAction[], r: { x: number; y: number; w: number; h: number }, cols: number, bh = 34, gap = 6, label: (a: MmAction) => string = labelFor) {
    return drawGrid(s, list, r, cols, bh, gap, label, iconFor);
  }

  private commandPane(s: Scene, st: Mm2State, v: Mm2View, acts: MmAction[], sheet: number | null) {
    const P = PANES.cmd;
    this.panel(s, P);
    const A = (id: string) => actionById(acts, id);
    const inner = { x: P.x + 10, y: P.y + 10, w: P.w - 20, h: P.h - 20 };
    if (v.mode === 'explore' && !v.gameOver && !this.pres.adapter.ui.sheet) {
      // the movement pad (docs 4.1): forward, back, turn left / right; the title has no strafe
      const px = P.x + 12, py = P.y + 14, b = 52, g = 6;
      this.button(s, A('turn.left'), px, py, b, b, 'turnLeft', '', { big: true });
      this.button(s, A('move.forward'), px + b + g, py, b, b, 'up', '', { big: true });
      this.button(s, A('turn.right'), px + 2 * (b + g), py, b, b, 'turnRight', '', { big: true });
      this.button(s, A('move.back'), px + b + g, py + b + g, b, b, 'down', '', { big: true });
      s.text(px, py + 2 * (b + g) + 4, 'arrows / keypad', 10, THEME.faint);
      const ids: [string, string][] = [['bash', 'Bash'], ['unlock', 'Unlock'], ['search', 'Search'], ['rest', 'Rest'], ['cmd.automap', 'Map'], ['cmd.quickref', 'Quick ref'],
        ['cmd.exchange', 'Exchange'], ['cmd.dismiss', 'Dismiss'], ['cmd.controls', 'Controls'], this.pres.adapter.ui.panel === 'options' ? ['panel.protect', 'Protection'] : ['panel.options', 'Options'], ['loot.take', 'Take loot']];
      const x0 = px + 3 * (b + g) + 14, bw = 66, bh = 74;
      ids.forEach(([id, label], i) => {
        const a = A(id);
        if (!a && id === 'loot.take') return;
        this.button(s, a, x0 + (i % 6) * (bw + 6), py + Math.floor(i / 6) * (bh + 6), bw, bh, iconFor(id), label, { big: true });
      });
      return;
    }
    if (battleLayout(v)) { battleCommands(this, s, v, acts); return; }
    if (sheet !== null) {
      // a question the sheet routine asks (read off its key wait): the remake's words, the answers as buttons, Back
      const site = sheetSite(st);
      if (site === 'amount') { amountPad(s, acts, amountKind(st), v.command?.amount ?? null, inner); return; }
      const q = sheetQuestion(site, sheetLevel(st));
      if (q) {
        s.text(inner.x, inner.y + 2, q.ask, 14, THEME.accent, { bold: true, w: inner.w });
        q.buttons.forEach(([code, icon, label], i) => this.button(s, A(`cmd.key.${code}`), inner.x + i * 156, inner.y + 30, 148, 44, icon, label, { hint: keyName(code) }));
        this.button(s, A('cmd.key.Escape'), inner.x, inner.y + 86, 148, 36, 'x', 'Back', { hint: 'Esc' });
        s.text(inner.x, inner.y + 134, 'the game asks: its own question is in the strip above; every key still works on the keyboard', 11, THEME.faint, { w: inner.w });
        return;
      }
      // the sheet routine's commands, then the digits its prompts ask for (a member, a slot, an amount: the game's own question is in the strip above)
      SHEET_CMDS.forEach(([code, icon, label], i) => this.button(s, A(`cmd.key.${code}`), inner.x + (i % 5) * 126, inner.y + Math.floor(i / 5) * 42, 120, 36, icon, label, { hint: keyName(code) }));
      for (let d = 1; d <= 8; d++) this.button(s, A(`cmd.key.Digit${d}`), inner.x + (d - 1) * 66, inner.y + 92, 60, 32, undefined, String(d), { hint: '' });
      this.button(s, A('cmd.key.Enter'), inner.x + 8 * 66, inner.y + 92, 92, 32, 'check', 'Enter', { hint: '' });
      s.text(inner.x, inner.y + 134, 'drag: Backpack to Equipped = equip, Equipped to Backpack = remove, Backpack to the bin = drop, Backpack onto a member = trade', 11, THEME.faint, { w: inner.w });
      return;
    }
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
    const texts = v.messages.slice(-24).map(m => (this.assist ? m.text : plainMessage(m.text))).filter((t): t is string => t !== null);
    drawLog(s, P, texts, this.textScale);
  }

  private overlay(s: Scene, v: Mm2View) {
    s.scaleText(this.textScale);
    // a drag in progress: the item under the pointer
    if (this.drag?.active) {
      const [tag, mark] = this.drag.payload.split(':');
      const m = (v.command?.party ?? v.party)[this.sheetMember(v) ?? 0];
      const it = (tag === 'eq' ? m?.equippedItems : m?.packItems)?.find(q => q.slot === (tag === 'eq' ? Number(mark) - 1 : 'ABCDEF'.indexOf(mark)));
      if (it) { s.rect(this.drag.x - 16, this.drag.y - 16, 32, 32, '#000000aa', THEME.accent); s.icon(itemCategory(it.id).icon, this.drag.x - 13, this.drag.y - 13, 26, THEME.accent); }
      return;
    }
    // the tooltip of the region under the pointer
    drawTooltip(s, this.hover, this.textScale);
  }

  // ---------------------------------------------------------------- input

  /** the region id at a point of the last composed screen (drop targets only when nothing else is there) */
  pick(x: number, y: number): string | null { return this.ptr.topRegion(x, y)?.id ?? null; }

  /** what a region does when clicked: action ids (checked against `acts`), a forward, the switch */
  regionOut(id: string | null, acts: MmAction[], e?: PointerIn): PointerOut {
    if (!id) return { send: [] };
    if (id === 'ui:toggle') return { send: [], toggle: true };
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
