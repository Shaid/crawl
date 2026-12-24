/**
 * MM1 remaster mode, the DOM-free part (docs/mm-classic-ui-design.md section 4, phase C2, first round): a mouse-first screen in the MM2 remaster's style,
 * composed from the same engine state and the same adapter (`Mm1Classic` inside the original presenter) as the original mode. It adds no rule: every
 * clickable region is an action of the adapter's list at that moment (`action:<id>`), a sequence of them (a drag in the sheet: the game's own command key,
 * then the item's key), or presentation state only (`ui:`). Keys are the original mode's, unchanged.
 *
 * Exploring and the character page (also the battle's) are the shared screens of `tools/remake-ui/` (docs/remake-game-view-plan.md phase 5), filled by `game-view.ts`. Every other
 * mode is a 960 x 600 screen of this module (3 x the game's 320 x 200, the shell's 16:10 shape):
 * - picture pane (4, 8, 640 x 400): the encounter menu = the game's view window with its monster picture at 2 x and the monsters by name; the battle = the monster rows (target
 *   letters when the game asks for a target) beside the game's own screen at 1 x; every other screen = the game's frame at 2 x, with its offered keys (read off the screen in the
 *   game's notation) clickable where they are drawn;
 * - party pane (648, 8): the shared screens' party cards, at the same place;
 * - command pane (4, 416): the battle's options, or the offered keys;
 * - message pane (648, 408): the texts the game printed, and the presentation switch.
 * While the game's timed delays play back (`Mm1Presenter.advance`) the picture is the frame of the delay at 2 x; a click ends that delay, as a key does.
 * Polish round (r3): view-only step / turn tweens (shared `remaster/tween.ts`, the same `mmtween` / `?tweens=` switch as MM2), the battle's member sheet
 * (`doview`) and the quick reference (explore, sheet and battle `Q`) as remaster screens, item names on the sheet's item questions.
 *
 * Text shown is the user's game's (read from the running image at run time) or the remake's own wording; no retail string is written here.
 */
import { waitOf, type Mm1State, type Mm1View } from '../../mm1/remake/engine';
import { Scene, THEME, SW, SH } from '../remaster/scene';
import type { IconId } from '../remaster/icons';
import { keyName, cap, drawPanel, drawButton, drawGrid, drawTooltip, PointerCore, regionActions, type PointerIn, drawAssistSwitch, drawLog, stoneColours } from '../remaster/widgets';
import { Tweens, drawTweenSwitch } from '../remaster/tween';
import { actionById, actionForKey } from '../dispatch';
import type { MmAction } from '../model';
import { condFlags } from './adapter';
import { VIEW, type Mm1Presenter } from './presenter';
import { MapWindowState } from '../../remake-ui/host';
import { composeMap } from '../../remake-ui/screens/automap';
import type { MapView } from '../../remake-ui/model';
import type { WalkedMap } from '../../remake-ui/assist-map';
import { itemRows, mm1Frame, mm1Party, mm1Picture, mm1Sheet, mm1Walked } from './game-view';
import { composeFrame } from '../../remake-ui/screens/frame-eob';
import { composeSheet } from '../../remake-ui/screens/sheet';
import { drawCompactCards, pairs } from '../../remake-ui/screens/party';
import { INN_WAIT } from '../../mm1/remake/runtime';
import { screenText, keyTokens, type KeyToken } from './screen-text';
import {
  itemInfo, itemCategory, CLASS_ICON, CLASS_NAME, monsterNames, currentMember, battleOptions,
  sheetWait, GREETING_WAIT, quickRefWait, battleViewWait, BATTLE_COMMAND_WAIT, monsterState, type SheetWait,
} from './remaster-data';

export const PANES = {
  pic: { x: 4, y: 8, w: 640, h: 400 },
  party: { x: 648, y: 8, w: 304, h: 392 },
  cmd: { x: 4, y: 416, w: 640, h: 176 },
  log: { x: 648, y: 408, w: 304, h: 184 },
} as const;
/** where the shared exploring screen puts the game's view window (240 x 128, 2.6 x) */
export const VIEWR = { x: 12, y: 12, w: Math.round(VIEW.w * 2.6), h: VIEW.h * 2.6 };
/** an icon for an action id (the remaster's own mapping; none = a text button) */
export function iconFor(id: string): IconId | undefined {
  const exact: Record<string, IconId> = {
    'move.forward': 'up', 'move.back': 'down', 'turn.left': 'turnLeft', 'turn.right': 'turnRight', 'key.Esc': 'x', 'key.Enter': 'check', 'key.Space': 'play',
  };
  return exact[id];
}
/** what a pointer event asks of the surface */
export interface PointerOut { send: string[]; toggle?: boolean; /** a click while the game's delays play: it ends the delay it falls in (as a key) */ skip?: boolean;
  /** `mm1-remake-title-intro`: a title button clicked while the title draws: this key (a DOM code) waits for the game's next poll, as a typed key does */ pend?: string;
  /** the tween setting changed (the surface keeps it in the title store as `mmtween`, shared with MM2) */ tweens?: boolean; /** the assist switch changed (kept in the title store as `assist`, as MM2) */ assist?: boolean }

/** the texts the game printed, for the message pane */
const logLines = (st: Mm1State) => st.lines.slice(-24).flatMap(t => t.split('\n')).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
const actionId = (mark: string) => `key.${mark}`;
export class Mm1Remaster {
  readonly pres: Mm1Presenter;
  readonly ptr = new PointerCore();
  /** the view-only step / turn animations (shared with MM2: remaster/tween.ts; same off switch) */
  readonly tw = new Tweens();
  private now: number | undefined;
  /** the assist switch (view only, off by default): show what the game's screens hide: the party's screen, square and facing, monster levels, hit points and
   *  condition bytes, base stats and class restrictions */
  assist = false;
  /** the squares walked with assist on; null = the surface keeps none */
  walked: WalkedMap | null = null;
  /** the walked map is asked for (assist; explore only). The game goes on under it: the movement keys still walk */
  mapUp = false;
  private readonly win = new MapWindowState();
  /** the walked map when it is on the screen now */
  mapShown(st: Mm1State): MapView | null { return this.mapUp ? mm1Walked(st, this.walked, this.assist) : null; }
  /** the shell's text-size setting (1, 1.25, 1.5); 1 = the composed screen unchanged */
  textScale = 1;
  constructor(pres: Mm1Presenter) { this.pres = pres; }

  /** note the engine's pose before a frame is drawn (exploring, no delay playing); true = a tween starts now (the surface keeps its last frame as `prev`) */
  observe(st: Mm1State, now: number): boolean {
    const v = this.pres.view(st);
    return this.tw.observe(v.mode === 'explore' && !this.pres.playing ? v.pose : null, now);
  }
  get scene(): Scene { return this.ptr.scene; }
  get hover() { return this.ptr.hover; }
  set hover(h: { x: number; y: number } | null) { this.ptr.hover = h; }

  private textCache: { sig: string; rows: string[] } | null = null;
  /** the screen's text now (read once per engine step: the screen changes only inside a command) */
  text(st: Mm1State): string[] {
    const sig = `${st.tick}|${st.mode}|${waitOf(st) ?? ''}|${st.site ?? ''}`;
    if (this.textCache?.sig !== sig) this.textCache = { sig, rows: screenText(st.video.planes, a => st.mem.r8(a)) };
    return this.textCache.rows;
  }

  /** the actions legal now (the adapter's list, the one dispatch path) */
  actions(st: Mm1State): MmAction[] { return this.pres.actions(st); }

  /** the screen now; `now` (ms, the clock `observe` was given) draws a running tween; without it no tween is drawn */
  compose(st: Mm1State, now?: number): Scene {
    const v = this.pres.view(st), acts = this.pres.adapter.actions(v), s = new Scene();
    this.tw.settle(now);
    this.now = now;
    this.ptr.scene = s;
    this.right = null;
    s.rect(0, 0, SW, SH, THEME.bg);
    if (st.title) { this.title(s, st, acts); return s; }
    const map = this.mapShown(st);
    if (map) {
      const drag = this.ptr.drag;
      return (this.ptr.scene = composeMap(map, [], { hover: drag?.active ? null : this.hover, zoom: this.win.zoom, pan: this.win.panNow(drag, map), textScale: this.textScale, assist: true, local: true, h: SH }));
    }
    this.mapUp = false;
    if (this.pres.playing) {
      // the game's timed delays: the frame of the delay, as the original shows it; a click ends that delay (presenter.keyDuring)
      s.rect(PANES.pic.x, PANES.pic.y, PANES.pic.w, PANES.pic.h, '#000000');
      s.image('original', 0, 0, 320, 200, PANES.pic.x, PANES.pic.y, 640, 400);
      s.region('ui:skip', PANES.pic.x, PANES.pic.y, PANES.pic.w, PANES.pic.h, 'the game is pausing: a click or a key ends this pause');
      this.partyPane(s, st, v, acts);
      drawPanel(s, PANES.cmd);
      s.text(PANES.cmd.x + 12, PANES.cmd.y + 14, 'the game is showing its messages: a click or a key ends each pause', 13, THEME.dim);
      this.logPane(s, st);
      this.tooltip(s);
      return s;
    }
    const sheet = sheetWait(st), bview = battleViewWait(st);
    const rows = this.text(st);
    // exploring and the character page (also the battle's) are the shared screens (docs/remake-game-view-plan.md phase 5)
    const shared = v.mode === 'explore' ? this.explore(st, v, acts) : sheet || bview ? this.sheet(st, v, acts, sheet ?? 'command', !!sheet, rows) : null;
    if (shared) return (this.ptr.scene = shared);
    if (v.mode === 'greeting' && waitOf(st) === GREETING_WAIT) this.greeting(s, st, v, acts);
    else if (quickRefWait(st)) this.quickRef(s, st, v, acts, rows);
    else if (v.mode === 'battle' && st.site && st.site !== 'view' && !(st.site === 'command' && waitOf(st) !== BATTLE_COMMAND_WAIT)) this.battle(s, st, v, acts);
    else this.fallback(s, st, v, acts, rows);
    this.partyPane(s, st, v, acts);
    this.logPane(s, st);
    this.tooltip(s);
    return s;
  }

  // ---------------------------------------------------------------- the title (`mm1-remake-title-intro`)

  /** the game's title screens at 2 x (its pictures, its demo pages) and two buttons: any key (the demo; on a demo page the next page) and Esc (the main menu).
   *  They work while the title draws too: the key then waits for the game's next poll, as a typed one does (`pointer`) */
  private title(s: Scene, st: Mm1State, acts: MmAction[]) {
    const P = PANES.pic, demo = st.title?.phase === 'demo';
    s.rect(P.x, P.y, P.w, P.h, '#000000');
    s.image('original', 0, 0, 320, 200, P.x, P.y, 640, 400);
    const go = actionById(acts, 'key.Space'), esc = actionById(acts, 'key.Esc');
    if (go) s.region(`action:${go.id}`, P.x, P.y, P.w, P.h, demo ? 'the next page (any key)' : 'the game\'s pages (any key)');
    drawPanel(s, PANES.party);
    s.text(PANES.party.x + 12, PANES.party.y + 14, 'the title: no party yet', 12, THEME.dim, { w: PANES.party.w - 24 });
    const C = PANES.cmd;
    drawPanel(s, C);
    drawButton(s, go, C.x + 10, C.y + 10, 300, 40, undefined, demo ? 'Next page' : 'Show the pages');
    drawButton(s, esc, C.x + 320, C.y + 10, 300, 40, undefined, 'Main menu');
    s.text(C.x + 10, C.y + 64, demo ? 'the game shows its pages one by one; Esc goes to the main menu' : 'the game\'s title: any key shows its pages, Esc goes to the main menu', 12, THEME.faint, { w: C.w - 20 });
    this.logPane(s, st);
    this.tooltip(s);
  }

  /** the text-size setting over the composed screen, then the tooltip */
  private tooltip(s: Scene) {
    stoneColours(s);
    s.scaleText(this.textScale);
    drawTooltip(s, this.hover, this.textScale);
  }

  // ---------------------------------------------------------------- explore

  private explore(st: Mm1State, v: Mm1View, acts: MmAction[]): Scene {
    const party = mm1Party(v, acts, null, this.assist, 'the character sheet');
    this.right = `key.${(currentMember(st) ?? 0) + 1}`;
    const tools = [...(this.assist && this.walked ? [{ region: 'ui:walked', label: 'Map (assist)', tip: 'The squares you walked with assist on; the original game has no map' }] : []),
      { region: 'ui:tweens', label: this.tw.on ? 'Motion on' : 'Motion off', tip: 'Step and turn animations (they change only the picture)', on: this.tw.on },
      { region: 'ui:assist', label: this.assist ? 'Assist on' : 'Assist off', tip: this.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides, such as where the party stands.', on: this.assist },
      { region: 'ui:toggle', label: 'Original', tip: 'Show the original screen (F9)' }];
    return composeFrame({ party, items: null, picture: mm1Picture(), actions: acts, frame: mm1Frame(st, v, acts, party, this.pres.adapter.commands, this.assist, logLines(st)) },
      { hover: this.hover, textScale: this.textScale, assist: this.assist, h: SH, tools, tween: { t: this.tw.tween, now: this.now } });
  }
  /** what the right button does on a shared screen: a member's page while exploring, the way back on it */
  private right: string | null = null;

  // ---------------------------------------------------------------- encounter

  private greeting(s: Scene, st: Mm1State, _v: Mm1View, acts: MmAction[]) {
    const P = PANES.pic;
    drawPanel(s, P);
    // the game's view window with the monster picture it drew (monstpix from MONPIX.DTA) at 2 x
    const pw = VIEW.w * 2, ph = VIEW.h * 2, px = P.x + (P.w - pw) / 2, py = P.y + 10;
    s.image('original', VIEW.x, VIEW.y, VIEW.w, VIEW.h, px, py, pw, ph);
    s.rect(px - 1, py - 1, pw + 2, ph + 2, undefined, THEME.border);
    const names = monsterNames(st);
    s.text(P.x + 14, py + ph + 10, `${names.length} monster${names.length === 1 ? '' : 's'} ahead`, 14, THEME.accent, { bold: true });
    const groups = new Map<string, number>();
    for (const n of names) groups.set(n, (groups.get(n) ?? 0) + 1);
    [...groups].slice(0, 8).forEach(([n, k], i) => s.text(P.x + 14 + (i % 2) * 300, py + ph + 32 + Math.floor(i / 2) * 18, `${n}${k > 1 ? `  x${k}` : ''}`, 13, THEME.text, { w: 290 }));
    const C = PANES.cmd, A = (id: string) => actionById(acts, id);
    drawPanel(s, C);
    s.text(C.x + 12, C.y + 10, 'The encounter: the game asks what the party does', 12, THEME.dim);
    const opts: [string, IconId, string][] = [['key.A', 'sword', 'Attack'], ['key.B', 'coins', 'Bribe'], ['key.R', 'run', 'Retreat'], ['key.S', 'dismiss', 'Surrender']];
    opts.forEach(([id, icon, label], i) => drawButton(s, A(id), C.x + 12 + i * 154, C.y + 32, 146, 74, icon, label, { big: true }));
    s.text(C.x + 12, C.y + 116, 'the game decides what each answer leads to; its own text is in the messages', 11, THEME.faint);
  }

  // ---------------------------------------------------------------- battle

  private battle(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[]) {
    const P = PANES.pic, site = st.site!, A = (id: string) => actionById(acts, id);
    drawPanel(s, P);
    const actor = site === 'command' ? currentMember(st) : null;
    const who = actor !== null ? v.party[actor]?.name ?? '' : '';
    const ask: Record<string, string> = {
      command: `${who}: choose an option`, fightTarget: 'Fight: which monster?', shootTarget: 'Shoot: which monster?', exchange: 'Exchange: with which member?',
      delay: 'Delay: how long (a digit)?', cast: 'Cast: level, then number (digits)', use: 'Use: which item? (its slot key)',
    };
    s.text(P.x + 12, P.y + 10, 'Battle', 16, THEME.accent, { bold: true });
    s.text(P.x + 90, P.y + 12, ask[site] ?? site, 13, THEME.text, { w: P.w - 102 });
    // the monster rows in the game's lettering; at a target prompt each row is that letter's key
    const names = monsterNames(st, v.monsters.map(q => q.slot));
    const target = site === 'fightTarget' || site === 'shootTarget';
    const lw = 300, rh = 23, top = P.y + 38;
    v.monsters.slice(0, 15).forEach((q, i) => {
      const L = String.fromCharCode(65 + i), y = top + i * rh, a = target ? A(`key.${L}`) : null;
      s.rect(P.x + 8, y, lw, rh - 3, a ? THEME.button : THEME.panel2, a ? THEME.accent : THEME.border);
      s.text(P.x + 14, y + 4, L, 12, THEME.faint, { bold: true });
      s.text(P.x + 32, y + 4, names[i] || '?', 12, !this.assist || q.hp > 0 ? THEME.text : THEME.faint, { w: 150 });
      // the game's list: the letter, the name, then its condition word or its mark for a hurt monster (`pmonst` 0xB958); no level, no hit points
      const state = monsterState(st, q.slot);
      if (this.assist) {
        s.text(P.x + 190, y + 4, `L${q.level}`, 11, THEME.dim);
        s.text(P.x + lw - 4, y + 4, `${q.hp} hp`, 11, q.hp > 0 ? THEME.text : THEME.faint, { align: 'right' });
        if (q.cond) { s.rect(P.x + 226, y + 3, 30, 14, '#3a1d1d', THEME.bad); s.text(P.x + 229, y + 5, `c${q.cond.toString(16)}`, 9, '#f2b8b5'); }
      } else if (state) s.text(P.x + lw - 4, y + 4, state, 11, THEME.bad, { align: 'right', w: 100 });
      const tip = this.assist ? `${names[i]}: level ${q.level}, ${q.hp} hp${q.cond ? `, condition 0x${q.cond.toString(16)}` : ''}` : `${names[i]}${state ? `: ${state}` : ''}`;
      if (a) s.region(`action:${a.id}`, P.x + 8, y, lw, rh - 3, `${tip}. Click: the key ${L}`);
      else s.region('ui:monster', P.x + 8, y, lw, rh - 3, tip);
    });
    // the game's own battle screen at 1 x (the round, the ranks, its messages)
    const gx = P.x + P.w - 328, gy = P.y + 38;
    s.text(gx, gy + 206, "the game's own battle screen", 11, THEME.faint);
    s.rect(gx - 1, gy - 1, 322, 202, '#000000', THEME.border);
    s.image('original', 0, 0, 320, 200, gx, gy, 320, 200);

    // command pane: the options the game offers now
    const C = PANES.cmd;
    drawPanel(s, C);
    const inner = { x: C.x + 10, y: C.y + 10, w: C.w - 20, h: C.h - 20 };
    if (site === 'command') {
      const o = battleOptions(st);
      const opts: [string, IconId, string, boolean][] = [
        ['A', 'sword', 'Attack', o.A], ['F', 'fight', 'Fight', o.F], ['S', 'bow', 'Shoot', o.S], ['C', 'star', 'Cast', o.C], ['B', 'shield', 'Block', true], ['R', 'run', 'Run', true],
        ['U', 'flask', 'Use', true], ['D', 'rest', 'Delay', true], ['E', 'exchange', 'Exchange', st.mem.r8(0x3bc0) !== 1], ['P', 'shield', 'Protect', true], ['Q', 'list', 'Quick ref', true],
      ];
      // an option the game's option line leaves blank is greyed (no region): the game would not take it
      opts.forEach(([k, icon, label, on], i) => drawButton(s, on ? A(`key.${k}`) : null, inner.x + (i % 6) * 104, inner.y + Math.floor(i / 6) * 80, 98, 74, icon, label, { big: true, hint: k }));
      return;
    }
    if (target) {
      s.text(inner.x, inner.y + 4, 'click a monster row (its letter), or go back', 12, THEME.dim);
      drawButton(s, A('key.Esc'), inner.x, inner.y + 30, 140, 36, 'x', 'Back');
      return;
    }
    if (site === 'use') {
      const m = currentMember(st), p = m !== null ? v.party[m] : null;
      if (p) {
        const { eq, pk } = itemRows(p);
        [...eq, ...pk].slice(0, 12).forEach((it, i) => {
          const info = itemInfo(a => st.mem.r8(a), it.id), cat = itemCategory(it.id);
          drawButton(s, A(actionId(it.mark)), inner.x + (i % 3) * 206, inner.y + Math.floor(i / 3) * 30, 200, 26, cat.icon, info?.name ?? `#${it.id}`, { hint: it.mark });
        });
        drawButton(s, A('key.Esc'), inner.x, inner.y + 124, 140, 30, 'x', 'Back');
        return;
      }
    }
    const digits = Array.from({ length: site === 'exchange' ? 6 : 9 }, (_, i) => A(`key.${i + 1}`)).filter((a): a is MmAction => !!a);
    drawGrid(s, [...digits, ...[A('key.Esc')].filter((a): a is MmAction => !!a)], inner, 10, 40, 6, a => (a.id === 'key.Esc' ? 'Back' : a.label), iconFor);
  }

  // ---------------------------------------------------------------- the character sheet

  /** the character sheet; `live` = the explore sheet routine waiting (its commands, drags, questions); false = the battle's member sheet `doview` (read only:
   *  it takes a member digit or Esc). null = no member to show */
  private sheet(st: Mm1State, v: Mm1View, acts: MmAction[], wait: SheetWait, live: boolean, rows: string[]): Scene | null {
    const me = currentMember(st), m = me !== null ? v.party[me] : null;
    if (me === null || !m) return null;
    this.right = 'key.Esc';
    const party = mm1Party(v, acts, me, this.assist, wait === 'command' ? 'this member\'s sheet' : wait === 'trade' ? 'trade with this member' : null, wait === 'trade');
    return composeSheet({ party, sheet: mm1Sheet(st, acts, m, me, wait, rows, this.assist, live), actions: acts }, { hover: this.hover, drag: this.ptr.drag, textScale: this.textScale, assist: this.assist });
  }

  // ---------------------------------------------------------------- everything else: the game's frame

  private fallback(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[], rows: string[], picture = true) {
    const P = PANES.pic;
    // the keys the screen offers, clickable where the game drew them (2 x: a cell is 16 x 16)
    const toks = keyTokens(rows).map(t => ({ t, a: actionForKey(acts, t.code) })).filter((q): q is { t: KeyToken; a: MmAction } => !!q.a);
    if (picture) {
      s.rect(P.x, P.y, P.w, P.h, '#000000');
      s.image('original', 0, 0, 320, 200, P.x, P.y, 640, 400);
      for (const { t, a } of toks) s.region(`action:${a.id}`, P.x + t.col * 16, P.y + t.row * 16, Math.min(t.len, 40 - t.col) * 16, 16, `${t.label || t.key} (${keyName(a.keys[0])})`);
    }
    const C = PANES.cmd;
    drawPanel(s, C);
    const inner = { x: C.x + 10, y: C.y + 10, w: C.w - 20, h: C.h - 36 };
    // the offered keys first (the game's words beside them), then the common ones (every key still works on the keyboard)
    const list: { a: MmAction; label: string }[] = [];
    const seen = new Set<string>();
    for (const { t, a } of toks) if (!seen.has(a.id)) { seen.add(a.id); list.push({ a, label: cap((t.label || t.key).toLowerCase()) }); }
    for (const id of ['key.Esc', 'key.Enter', 'key.Space', 'key.Y', 'key.N', 'key.1', 'key.2', 'key.3', 'key.4', 'key.5', 'key.6']) {
      const a = actionById(acts, id);
      // at the inn's list a digit is the game's Ctrl+letter (add the line to the party or drop it: the engine's mapping, game-rules 8.5)
      const inn = st.event?.waitAt === INN_WAIT && /^key\.[1-6]$/.test(id) ? `Add / drop ${'ABCDEF'[Number(id.slice(4)) - 1]}` : null;
      if (a && !seen.has(id)) { seen.add(id); list.push({ a, label: inn ?? (id === 'key.Esc' ? 'Back' : id === 'key.Enter' ? 'Enter' : id === 'key.Space' ? 'Continue' : id === 'key.Y' ? 'Yes' : id === 'key.N' ? 'No' : a.label) }); }
    }
    const labels = new Map(list.map(q => [q.a.id, q.label]));
    drawGrid(s, list.map(q => q.a), inner, 4, 26, 5, a => labels.get(a.id) ?? a.label, iconFor);
    s.text(inner.x, C.y + C.h - 18, v.mode === 'over' ? 'the game is over' : 'the game\'s own screen: click a key where it is drawn, a button, or type', 11, THEME.faint);
  }

  // ---------------------------------------------------------------- the quick reference

  /** the quick reference (explore Q, the sheet's Q, the battle's Q): the party table from the view; the keys it takes are the fallback's buttons */
  private quickRef(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[], rows: string[]) {
    const P = PANES.pic;
    drawPanel(s, P);
    s.text(P.x + 20, P.y + 16, 'Quick reference', 18, THEME.accent, { bold: true });
    s.text(P.x + P.w - 20, P.y + 20, v.mode === 'battle' ? 'in battle' : '', 12, THEME.dim, { align: 'right' });
    v.party.forEach((m, i) => {
      const y = P.y + 56 + i * 52, conds = condFlags(m.cond);
      s.rect(P.x + 16, y, P.w - 32, 46, THEME.panel2, THEME.border);
      s.icon(CLASS_ICON[m.cls] ?? 'person', P.x + 24, y + 7, 30, !(m.cond & 0xc0) ? THEME.accent : THEME.faint);
      s.text(P.x + 64, y + 6, `${i + 1} ${m.name}`, 13, THEME.text, { bold: true, w: 180 });
      s.text(P.x + 64, y + 26, `L${m.level} ${CLASS_NAME[m.cls] ?? ''}`, 11, THEME.dim, { w: 180 });
      s.bar(P.x + 250, y + 8, 150, 8, m.hp, m.maxHp, THEME.hp); s.text(P.x + 408, y + 4, `${m.hp}/${m.maxHp}`, 11, THEME.text);
      s.bar(P.x + 250, y + 26, 150, 8, m.sp, m.maxSp, THEME.sp); s.text(P.x + 408, y + 22, `${m.sp}/${m.maxSp}`, 11, THEME.dim);
      s.text(P.x + 480, y + 4, `AC ${m.ac}   Food ${m.food}`, 11, THEME.text);
      s.text(P.x + 480, y + 22, conds.length ? conds.join(', ') : 'good', 11, conds.length ? THEME.bad : THEME.good, { w: P.w - 500 });
      s.region('ui:member', P.x + 16, y, P.w - 32, 46, `${m.name}: HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}, AC ${m.ac}, food ${m.food}`);
    });
    this.fallback(s, st, v, acts, rows, false);
  }

  // ---------------------------------------------------------------- party, log, overlay

  /** the party's cards, where the shared screens have them; in a fight a card is the member's digit where the game reads one */
  private partyPane(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[]) {
    const actor = v.mode === 'battle' && st.site === 'command' ? currentMember(st) : null;
    const what = this.pres.playing || v.mode !== 'battle' ? null : st.site === 'command' ? 'the character sheet' : st.site === 'exchange' ? 'this member' : null;
    const party = mm1Party(v, acts, actor, this.assist, what, st.site === 'exchange');
    if (actor !== null) party.members = party.members.map(m => (m.id === actor ? { ...m, note: 'acting' } : m));
    drawCompactCards(s, party, pairs(party.members), (id): id is string => !!id && !!actionById(acts, id), { hover: this.hover });
  }

  private logPane(s: Scene, st: Mm1State) {
    const P = PANES.log;
    drawPanel(s, P, 'Messages');
    s.rect(P.x + P.w - 88, P.y + 4, 82, 18, THEME.button, THEME.border);
    s.icon('screen', P.x + P.w - 84, P.y + 6, 14, THEME.dim);
    s.text(P.x + P.w - 66, P.y + 7, 'original', 11, THEME.dim);
    s.region('ui:toggle', P.x + P.w - 88, P.y + 4, 82, 18, 'switch to the original screen (F9)');
    drawTweenSwitch(s, this.tw.on, P.x + P.w - 160, P.y + 4, THEME);
    drawAssistSwitch(s, this.assist, P.x + P.w - 230, P.y + 4);
    drawLog(s, P, logLines(st), this.textScale);
  }

  // ---------------------------------------------------------------- input

  /** the region id at a point of the last composed screen (drop targets only when nothing else is there) */
  pick(x: number, y: number): string | null { return this.ptr.topRegion(x, y)?.id ?? null; }

  /** what a clicked region does: action ids (checked against `acts`), the switch, a skip */
  regionOut(id: string | null, acts: readonly MmAction[]): PointerOut {
    if (id === 'ui:toggle') return { send: [], toggle: true };
    if (id === 'ui:skip') return { send: [], skip: true };
    return { send: regionActions(id, acts) };
  }

  /** a drag's payload dropped on a target: the game's own key sequence at the sheet (E then the letter: equip; R then the digit: remove; D then the letter: discard) */
  static dropSequence(payload: string, target: string | null): string[] {
    const [tag, mark] = payload.split(':');
    if (tag === 'pk' && target === 'drop:equipped') return ['key.E', actionId(mark)];
    if (tag === 'pk' && target === 'drop:discard') return ['key.D', actionId(mark)];
    if (tag === 'eq' && target === 'drop:pack') return ['key.R', actionId(mark)];
    return [];
  }

  /** a pointer event on the remaster screen (in its 960 x 600 space) */
  pointer(st: Mm1State, e: PointerIn): PointerOut {
    if (e.type === 'down' && e.button === 'left') this.tw.cancel();   // a click during an animation ends it; the command goes out unchanged
    const map = this.mapShown(st);
    if (map) {
      if (e.type === 'down' && e.button === 'right') { this.mapUp = false; this.ptr.reset(); return { send: [] }; }
      if (this.win.release(this.ptr, e, map)) return { send: [] };
      const q = this.ptr.feed(e), id = q.kind === 'click' ? q.region.id : '';
      if (id === 'ui:original') return { send: [], toggle: true };
      if (id === 'ui:assist') { this.assist = this.mapUp = false; return { send: [], assist: false }; }
      if (id === 'ui:map-close') this.mapUp = false; else this.win.click(id, map);
      return { send: [] };
    }
    if (e.type === 'down' && e.button === 'right') {
      if (this.pres.playing || st.title) return { send: [] };
      this.compose(st);   // the adapter lists every key at every wait: what the button means is read off the screen of this moment
      return { send: this.right && actionById(this.actions(st), this.right) ? [this.right] : [] };
    }
    const r = this.ptr.feed(e);
    if (r.kind === 'none') return { send: [] };
    const acts = this.actions(st);
    if (r.kind === 'drop') {
      // a drag plays the sheet's own command and the item's key, only while the sheet waits for a command
      if (sheetWait(st) !== 'command') return { send: [] };
      const seq = Mm1Remaster.dropSequence(r.payload, r.target);
      return { send: seq.every(i => actionById(acts, i)) ? seq : [] };
    }
    if (r.region.id === 'ui:assist') { this.assist = !this.assist; return { send: [], assist: this.assist }; }
    if (r.region.id === 'ui:walked') { this.mapUp = this.assist; this.win.reset(); return { send: [] }; }
    if (r.region.id === 'ui:tweens') return { send: [], tweens: this.tw.toggle() };
    if (this.pres.playing) {
      // the title draws for seconds at a time (no poll while it does): a button's key waits for the next poll, as a typed key
      const a = st.title && r.region.id.startsWith('action:') ? actionById(acts, r.region.id.slice(7)) : null;
      return a?.keys[0] ? { send: [], pend: a.keys[0] } : { send: [], skip: true };
    }
    // a click acts on what is on screen now: the screen is composed again for the current state and must still have the pressed region there
    // (the MM1 adapter lists every game key at every wait, so a stale target row would otherwise send its letter to whatever waits next)
    if (r.region.id.startsWith('action:') || r.region.id.startsWith('seq:')) {
      this.compose(st);
      if (this.ptr.topRegion(e.x, e.y)?.id !== r.region.id) return { send: [] };
    }
    return this.regionOut(r.region.id, acts);
  }
}
