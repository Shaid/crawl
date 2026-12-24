/**
 * MM1 remaster mode, the DOM-free part (docs/mm-classic-ui-design.md section 4, phase C2, first round): a mouse-first screen in the MM2 remaster's style,
 * composed from the same engine state and the same adapter (`Mm1Classic` inside the original presenter) as the original mode. It adds no rule: every
 * clickable region is an action of the adapter's list at that moment (`action:<id>`), a sequence of them (a drag in the sheet: the game's own command key,
 * then the item's key), or presentation state only (`ui:`). Keys are the original mode's, unchanged.
 *
 * The 960 x 600 screen (3 x the game's 320 x 200, the shell's 16:10 shape):
 * - picture pane (8, 8, 640 x 400): explore = the game's own EGA view window (240 x 128, drawn by its `draw` from WALLPIX.DTA) at 2.6 x, its left / centre /
 *   right thirds turn left / step forward / turn right, a status line under it; the encounter menu = the game's view window with its monster picture at 2 x
 *   and the monsters by name; the battle = the monster rows (target letters when the game asks for a target) beside the game's own screen at 1 x; the
 *   character sheet = the remaster sheet with item icons and the game's own bottom rows (its legend or its question) under it; every other screen = the
 *   game's frame at 2 x, with its offered keys (read off the screen in the game's notation) clickable where they are drawn;
 * - party pane (656, 8): one card per member (class badge, name, level, HP / SP bars, condition); a click is the member's digit where the game reads one;
 * - command pane (8, 416): movement pad + the game's command list as buttons (explore), the battle's options, the sheet's commands, or the offered keys;
 * - message pane (656, 408): the texts the game printed, and the presentation switch.
 * While the game's timed delays play back (`Mm1Presenter.advance`) the picture is the frame of the delay at 2 x; a click ends that delay, as a key does.
 * Polish round (r3): view-only step / turn tweens (shared `remaster/tween.ts`, the same `mmtween` / `?tweens=` switch as MM2), the battle's member sheet
 * (`doview`) and the quick reference (explore, sheet and battle `Q`) as remaster screens, item names on the sheet's item questions.
 *
 * Text shown is the user's game's (read from the running image at run time) or the remake's own wording; no retail string is written here.
 */
import { waitOf, type Mm1State, type Mm1View, type Mm1Member } from '../../mm1/remake/engine';
import { Scene, THEME, SW, SH } from '../remaster/scene';
import type { IconId } from '../remaster/icons';
import { keyName, cap, drawPanel, drawButton, drawGrid, drawTooltip, drawPills, PointerCore, regionActions, type PointerIn, drawAssistSwitch, drawLog } from '../remaster/widgets';
import { Tweens, drawTweenView, drawTweenSwitch } from '../remaster/tween';
import { actionById, actionForKey } from '../dispatch';
import type { MmAction } from '../model';
import { condFlags } from './adapter';
import { VIEW, type Mm1Presenter } from './presenter';
import { MapWindowState } from '../../remake-ui/host';
import { composeMap } from '../../remake-ui/screens/automap';
import type { MapView } from '../../remake-ui/model';
import type { WalkedMap } from '../../remake-ui/assist-map';
import { mm1Walked } from './game-view';
import { INN_WAIT } from '../../mm1/remake/runtime';
import { screenText, keyTokens, type KeyToken } from './screen-text';
import {
  itemInfo, itemCategory, usableBy, CLASS_ICON, CLASS_NAME, RACE_NAME, SEX_NAME, ALIGN_NAME, STAT_NAMES, monsterNames, currentMember, battleOptions,
  sheetWait, GREETING_WAIT, quickRefWait, battleViewWait, BATTLE_COMMAND_WAIT, monsterState, type SheetWait,
} from './remaster-data';

export const PANES = {
  pic: { x: 8, y: 8, w: 640, h: 400 },
  party: { x: 656, y: 8, w: 296, h: 392 },
  cmd: { x: 8, y: 416, w: 640, h: 176 },
  log: { x: 656, y: 408, w: 296, h: 184 },
} as const;
/** the game's view window (240 x 128) at 2.6 x in the picture pane */
export const VIEWR = { x: 16, y: 14, w: Math.round(VIEW.w * 2.6), h: Math.round(VIEW.h * 2.6) };
/** the sheet's text rows under the item lists (19-24: the legend, or the question a command asks) */
const SHEET_STRIP = { from: 19 };
const FACING = 'NESW';

/** an icon for an action id (the remaster's own mapping; none = a text button) */
export function iconFor(id: string): IconId | undefined {
  const exact: Record<string, IconId> = {
    'move.forward': 'up', 'move.back': 'down', 'turn.left': 'turnLeft', 'turn.right': 'turnRight', 'key.Esc': 'x', 'key.Enter': 'check', 'key.Space': 'play',
  };
  return exact[id];
}
/** explore command icons by the game's key letter */
const CMD_ICON: Record<string, IconId> = { O: 'exchange', P: 'shield', R: 'rest', S: 'search', B: 'bash', U: 'key', Q: 'list', C: 'star', V: 'sliders' };

/** what a pointer event asks of the surface */
export interface PointerOut { send: string[]; toggle?: boolean; /** a click while the game's delays play: it ends the delay it falls in (as a key) */ skip?: boolean;
  /** `mm1-remake-title-intro`: a title button clicked while the title draws: this key (a DOM code) waits for the game's next poll, as a typed key does */ pend?: string;
  /** the tween setting changed (the surface keeps it in the title store as `mmtween`, shared with MM2) */ tweens?: boolean; /** the assist switch changed (kept in the title store as `assist`, as MM2) */ assist?: boolean }

/** the members' item lists as the sheet shows them: the filled slots in order, lettered 1-6 (equipped) and A-F (backpack) */
export function itemRows(p: Mm1Member): { eq: { id: number; mark: string }[]; pk: { id: number; mark: string }[] } {
  return {
    eq: p.equipped.filter(Boolean).map((id, i) => ({ id, mark: String(i + 1) })),
    pk: p.pack.filter(Boolean).map((id, i) => ({ id, mark: 'ABCDEF'[i] })),
  };
}
const actionId = (mark: string) => `key.${mark}`;
/** the sheet's questions that ask for an item, in the remake's words */
const SHEET_ASK: Partial<Record<SheetWait, string>> = {
  use: 'Use: which item?', equip: 'Equip: which item?', remove: 'Remove: which item?', discard: 'Discard: which item?', tradeItem: 'Trade: which item?',
};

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
      this.partyPane(s, st, v, acts, null);
      drawPanel(s, PANES.cmd);
      s.text(PANES.cmd.x + 12, PANES.cmd.y + 14, 'the game is showing its messages: a click or a key ends each pause', 13, THEME.dim);
      this.logPane(s, st);
      this.tooltip(s);
      return s;
    }
    const sheet = sheetWait(st), bview = battleViewWait(st);
    const rows = this.text(st);
    if (v.mode === 'explore') this.explore(s, st, v, acts);
    else if (sheet) this.sheet(s, st, v, acts, sheet);
    else if (bview) this.sheet(s, st, v, acts, 'command', false);
    else if (v.mode === 'greeting' && waitOf(st) === GREETING_WAIT) this.greeting(s, st, v, acts);
    else if (quickRefWait(st)) this.quickRef(s, st, v, acts, rows);
    else if (v.mode === 'battle' && st.site && st.site !== 'view' && !(st.site === 'command' && waitOf(st) !== BATTLE_COMMAND_WAIT)) this.battle(s, st, v, acts);
    else this.fallback(s, st, v, acts, rows);
    this.partyPane(s, st, v, acts, sheet ?? (bview ? 'command' : null));
    this.logPane(s, st);
    this.overlay(s, st, v);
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
    s.scaleText(this.textScale);
    drawTooltip(s, this.hover, this.textScale);
  }

  // ---------------------------------------------------------------- explore

  private explore(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[]) {
    const P = PANES.pic, R = VIEWR;
    s.rect(P.x, P.y, P.w, P.h, '#000000');
    drawTweenView(s, this.tw.tween, this.now, VIEW, R);
    s.rect(R.x - 1, R.y - 1, R.w + 2, R.h + 2, undefined, THEME.border);
    const third = R.w / 3;
    (['turn.left', 'move.forward', 'turn.right'] as const).forEach((id, i) => {
      const a = actionById(acts, id);
      if (a) s.region(`action:${id}`, R.x + i * third, R.y, third, R.h, `${a.label} (${keyName(a.keys[0])})`);
    });
    // the status line: where the party stands (the view's pose: the screen's own name from the user's MM.EXE, the square, the facing)
    const y = R.y + R.h + 10;
    // the game's explore screen names neither the screen, the square nor the facing (assist)
    if (this.assist) s.text(R.x, y, `${v.pose.slug.toUpperCase()} (screen ${v.pose.screen})   x ${v.pose.x}  y ${v.pose.y}   facing ${FACING[v.pose.facing & 3]}`, 13, THEME.dim, { w: R.w - 130 });
    if (this.assist && this.walked) {
      const bx = R.x + R.w - 120;
      s.rect(bx, y - 4, 120, 20, THEME.button, THEME.border); s.icon('map', bx + 5, y - 1, 14, THEME.dim); s.text(bx + 24, y, 'Map (assist)', 12, THEME.accent);
      s.region('ui:walked', bx, y - 4, 120, 20, 'the squares you walked with assist on; the original game has no map');
    }
    const last = st.lines[st.lines.length - 1];
    if (last) s.text(R.x, y + 18, last.replace(/\s+/g, ' '), 13, THEME.accent, { w: R.w });
    s.text(R.x, y + 36, 'click the view: left third turns left, centre steps forward, right third turns right', 11, THEME.faint, { w: R.w });

    // command pane: the movement pad, then the game's own command list (pcomand, read from the image) as buttons
    const C = PANES.cmd, A = (id: string) => actionById(acts, id);
    drawPanel(s, C);
    const px = C.x + 12, py = C.y + 14, b = 52, g = 6;
    drawButton(s, A('turn.left'), px, py, b, b, 'turnLeft', '', { big: true });
    drawButton(s, A('move.forward'), px + b + g, py, b, b, 'up', '', { big: true });
    drawButton(s, A('turn.right'), px + 2 * (b + g), py, b, b, 'turnRight', '', { big: true });
    drawButton(s, A('move.back'), px + b + g, py + b + g, b, b, 'down', '', { big: true });
    s.text(px, py + 2 * (b + g) + 4, 'arrows / keypad', 10, THEME.faint);
    const seen = new Set<number>();
    const list: { a: MmAction; key: string; label: string }[] = [];
    for (const c of this.pres.adapter.commands) {
      if (typeof c.key !== 'number' || seen.has(c.key)) continue;
      seen.add(c.key);
      const a = A(`cmd.${c.row}`);
      if (!a) continue;
      list.push({ a, key: String.fromCharCode(c.key), label: cap(c.text.replace(/^[#A-Z0-9]\s+/, '').toLowerCase()) || String.fromCharCode(c.key) });
    }
    // cast is an explore key the list does not print (game-rules 9.3)
    const cast = A('key.C');
    if (cast && !seen.has(0x43)) list.push({ a: cast, key: 'C', label: 'Cast' });
    const x0 = px + 3 * (b + g) + 14, bw = 66, bh = 74;
    list.slice(0, 12).forEach((q, i) => {
      const icon = q.label.toLowerCase().startsWith('view') ? 'person' : CMD_ICON[q.key];
      drawButton(s, q.a, x0 + (i % 6) * (bw + 6), py + Math.floor(i / 6) * (bh + 6), bw, bh, icon, q.label, { big: true, hint: q.key });
    });
  }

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
   *  it takes a member digit or Esc) */
  private sheet(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[], wait: SheetWait, live = true) {
    const P = PANES.pic, idx = currentMember(st), m = idx !== null ? v.party[idx] : null, A = (id: string) => actionById(acts, id);
    drawPanel(s, P);
    const r8 = (a: number) => st.mem.r8(a);
    if (m) {
      s.rect(P.x + 10, P.y + 10, 44, 44, THEME.panel2, THEME.border);
      s.icon(CLASS_ICON[m.cls] ?? 'person', P.x + 16, P.y + 16, 32, THEME.accent);
      s.text(P.x + 64, P.y + 10, `${idx! + 1}) ${m.name}`, 20, THEME.text, { bold: true, w: 360 });
      s.text(P.x + 64, P.y + 36, `${SEX_NAME[m.sex] ?? '?'} ${ALIGN_NAME[m.align] ?? '?'} ${RACE_NAME[m.race] ?? '?'} ${CLASS_NAME[m.cls] ?? '?'}`, 13, THEME.dim, { w: 330 });
      s.text(P.x + P.w - 12, P.y + 12, `Level ${m.level}   Age ${m.age}`, 13, THEME.text, { align: 'right' });
      s.text(P.x + P.w - 12, P.y + 30, `XP ${m.xp}`, 13, THEME.dim, { align: 'right' });
      let y = P.y + 62;
      STAT_NAMES.forEach((label, i) => {
        const cur = m.stats[i], base = m.base[i];
        s.text(P.x + 12, y, label, 12, THEME.dim);
        const worn = this.assist && cur !== base;   // the game's sheet prints the working value only
        s.text(P.x + 120, y, worn ? `${cur} (${base})` : String(cur), 12, !worn ? THEME.text : cur < base ? THEME.bad : THEME.good);
        s.bar(P.x + 176, y + 2, 50, 9, cur, 30, THEME.accent);
        y += 16;
      });
      y += 4;
      s.text(P.x + 12, y, 'HP', 12, THEME.dim); s.bar(P.x + 40, y + 1, 110, 10, m.hp, m.maxHp, THEME.hp); s.text(P.x + 156, y, `${m.hp}/${m.maxHp}`, 12); y += 17;
      s.text(P.x + 12, y, 'SP', 12, THEME.dim); s.bar(P.x + 40, y + 1, 110, 10, m.sp, m.maxSp, THEME.sp); s.text(P.x + 156, y, `${m.sp}/${m.maxSp}`, 12); y += 19;
      const kv: [string, string | number][] = [['AC', m.ac], ['Gold', m.gold], ['Spell lvl', m.spellLevel], ['Gems', m.gems], ['Food', m.food]];
      kv.forEach(([k, val], i) => { const x = P.x + 12 + (i % 2) * 118; s.text(x, y, k, 12, THEME.dim); s.text(x + 76, y, String(val), 12); if (i % 2) y += 15; });
      if (kv.length % 2) y += 15;
      drawPills(s, condFlags(m.cond), P.x + 12, y + 3, 226);

      // the items: equipped (the game's digits) and backpack (its letters), in the order it lists them
      const { eq, pk } = itemRows(m);
      const pickPack = wait === 'equip' || wait === 'discard' || wait === 'use' || wait === 'tradeItem';
      const pickEq = wait === 'remove' || wait === 'use' || wait === 'tradeItem';
      const dragging = this.ptr.drag?.active ? this.ptr.drag.payload : null;
      const cols = [
        { x: P.x + 248, title: 'Equipped', items: eq, marks: '123456', drop: 'drop:equipped', tag: 'eq', pick: pickEq },
        { x: P.x + 444, title: 'Backpack', items: pk, marks: 'ABCDEF', drop: 'drop:pack', tag: 'pk', pick: pickPack },
      ];
      for (const c of cols) {
        const top = P.y + 80, w = 188, rh = 34;
        const hot = dragging && ((c.tag === 'eq' && dragging.startsWith('pk:')) || (c.tag === 'pk' && dragging.startsWith('eq:')));
        s.rect(c.x - 4, top - 22, w + 8, 6 * rh + 28, hot ? THEME.panel2 : undefined, hot ? THEME.accent : THEME.border);
        s.text(c.x, top - 18, c.title, 12, THEME.dim, { bold: true });
        if (live) s.region(c.drop, c.x - 4, top - 22, w + 8, 6 * rh + 28);
        for (let i = 0; i < 6; i++) {
          const it = c.items[i], y0 = top + i * rh, mark = c.marks[i];
          const a = it && c.pick ? A(actionId(mark)) : null;
          s.rect(c.x, y0, w, rh - 4, a ? THEME.button : THEME.panel2, a ? THEME.accent : THEME.border);
          s.text(c.x + 6, y0 + 9, mark, 12, THEME.faint, { bold: true });
          if (!it) continue;
          const info = itemInfo(r8, it.id), cat = itemCategory(it.id), ok = !this.assist || !info || usableBy(info.restrict, m.cls);
          s.icon(cat.icon, c.x + 22, y0 + 3, 26, ok ? THEME.accent : THEME.bad);
          const name = info?.name ?? `#${it.id}`;
          s.text(c.x + 54, y0 + 9, name, 13, ok ? THEME.text : THEME.dim, { w: w - 58 });
          const tip = `${name}: ${cat.label}${ok ? '' : ` (a ${CLASS_NAME[m.cls] ?? 'member'} cannot use it)`}`;
          if (a) s.region(`action:${a.id}`, c.x, y0, w, rh - 4, `${tip}. Click: the key ${mark} (the game asks for an item)`);
          else if (wait === 'command' && live) s.region(`ui:item.${c.tag}.${mark}`, c.x, y0, w, rh - 4, `${tip}. Drag to ${c.tag === 'pk' ? 'Equipped to equip, or the bin to discard' : 'Backpack to remove'}`, `${c.tag}:${mark}`);
          else s.region(`ui:item.${c.tag}.${mark}`, c.x, y0, w, rh - 4, tip);
        }
      }
      if (live) {
        const bx = P.x + 444, by = P.y + 80 + 6 * 34 + 10;
        const hotBin = dragging?.startsWith('pk:');
        s.rect(bx - 4, by, 196, 28, hotBin ? '#3a2020' : THEME.panel2, hotBin ? THEME.bad : THEME.border);
        s.icon('drop', bx + 4, by + 4, 20, THEME.dim);
        s.text(bx + 30, by + 8, 'drag here to discard', 12, THEME.dim);
        s.region('drop:discard', bx - 4, by, 196, 28);
      }
    }
    // the game's own bottom rows (its legend, or the question a command asks), read off its screen
    const rows = this.text(st).slice(SHEET_STRIP.from).map(r => r.trimEnd()).filter(r => r.trim()).slice(-4);
    s.rect(P.x + 8, P.y + P.h - 72, P.w - 16, 66, '#0b0c10', THEME.border);
    rows.forEach((r, i) => s.text(P.x + 16, P.y + P.h - 66 + i * 15, r, 13, wait === 'command' ? THEME.dim : THEME.accent, { w: P.w - 32 }));

    const C = PANES.cmd;
    drawPanel(s, C);
    const inner = { x: C.x + 10, y: C.y + 10 };
    if (!live) {
      // the battle's member sheet: another member's digit (also the party cards) or Back
      s.text(inner.x, inner.y + 2, 'Battle: a member\'s sheet (read only)', 14, THEME.accent, { bold: true });
      for (let d = 1; d <= v.party.length; d++) drawButton(s, A(`key.${d}`), inner.x + (d - 1) * 104, inner.y + 30, 98, 40, 'person', v.party[d - 1]?.name ?? String(d), { hint: String(d) });
      drawButton(s, A('key.Esc'), inner.x, inner.y + 84, 140, 36, 'x', 'Back');
      return;
    }
    // at a question that asks for an item, the slot buttons carry the item's name (the remake's labels; the game's own question is in the strip above)
    const ask = SHEET_ASK[wait];
    if (ask && m) {
      const { eq, pk } = itemRows(m), r8i = (a: number) => st.mem.r8(a), pick = { eq: wait === 'remove' || wait === 'use' || wait === 'tradeItem', pk: wait !== 'remove' };
      s.text(inner.x, inner.y + 2, ask, 14, THEME.accent, { bold: true });
      const list = [...(pick.eq ? eq : []), ...(pick.pk ? pk : [])].slice(0, 12);
      list.forEach((it, i) => {
        const info = itemInfo(r8i, it.id), cat = itemCategory(it.id);
        drawButton(s, A(actionId(it.mark)), inner.x + (i % 4) * 155, inner.y + 26 + Math.floor(i / 4) * 32, 149, 28, cat.icon, info?.name ?? `#${it.id}`, { hint: it.mark });
      });
      if (!list.length) s.text(inner.x, inner.y + 34, 'no item to choose', 12, THEME.faint);
      drawButton(s, A('key.Esc'), inner.x, inner.y + 26 + Math.max(1, Math.ceil(list.length / 4)) * 32 + 4, 140, 30, 'x', 'Back');
      return;
    }
    const cmds: [string, IconId, string][] = [['E', 'equip', 'Equip'], ['R', 'remove', 'Remove'], ['D', 'drop', 'Discard'], ['T', 'exchange', 'Trade'], ['U', 'flask', 'Use'],
      ['C', 'star', 'Cast'], ['S', 'share', 'Share'], ['G', 'gather', 'Gather'], ['Q', 'list', 'Quick ref'], ['Esc', 'x', 'Back']];
    cmds.forEach(([k, icon, label], i) => drawButton(s, A(`key.${k}`), inner.x + (i % 5) * 126, inner.y + Math.floor(i / 5) * 42, 120, 36, icon, label, { hint: k }));
    for (let d = 1; d <= 6; d++) drawButton(s, A(`key.${d}`), inner.x + (d - 1) * 52, inner.y + 92, 46, 30, undefined, String(d), { hint: '' });
    for (let i = 0; i < 6; i++) { const L = 'ABCDEF'[i]; drawButton(s, A(`key.${L}`), inner.x + 316 + i * 52, inner.y + 92, 46, 30, undefined, L, { hint: '' }); }
    s.text(inner.x, inner.y + 132, wait === 'command'
      ? 'digits: another member\'s sheet. Drag: Backpack to Equipped = equip, Equipped to Backpack = remove, Backpack to the bin = discard'
      : 'the game asks a question (the strip above): click an item, a digit or a letter, or Back', 11, THEME.faint, { w: C.w - 20 });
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

  private partyPane(s: Scene, st: Mm1State, v: Mm1View, acts: MmAction[], sheet: SheetWait | null) {
    const P = PANES.party;
    drawPanel(s, P);
    const cur = currentMember(st);
    const actor = v.mode === 'battle' && st.site === 'command' ? cur : null;
    const shown = sheet ? cur : null;
    // where a click on a card is the member's digit: exploring (the game opens the sheet), the sheet (another member), the battle's exchange / trade prompts
    const digits = !this.pres.playing && (v.mode === 'explore' || sheet === 'command' || sheet === 'trade' || (v.mode === 'battle' && (st.site === 'exchange' || st.site === 'command' || battleViewWait(st))));
    v.party.forEach((m, i) => {
      const x = P.x + 4, y = P.y + 4 + i * 64, w = P.w - 8, h = 60;
      const alive = !(m.cond & 0xc0);
      const hi = shown === i || actor === i;
      s.rect(x, y, w, h, hi ? THEME.panel2 : THEME.panel, hi ? THEME.accent : THEME.border, hi ? 2 : 1);
      s.rect(x + 5, y + 5, 40, 40, '#15181f', THEME.border);
      s.icon(CLASS_ICON[m.cls] ?? 'person', x + 9, y + 9, 32, alive ? THEME.accent : THEME.faint);
      s.text(x + 52, y + 4, `${i + 1} ${m.name}`, 13, alive ? THEME.text : THEME.dim, { bold: true, w: 160 });
      s.text(x + w - 6, y + 5, `L${m.level} ${CLASS_NAME[m.cls] ?? ''}`, 11, THEME.dim, { align: 'right' });
      s.bar(x + 52, y + 22, 136, 8, m.hp, m.maxHp, THEME.hp);
      s.bar(x + 52, y + 34, 136, 8, m.sp, m.maxSp, THEME.sp);
      s.text(x + 194, y + 20, `${m.hp}/${m.maxHp}`, 11, THEME.text);
      s.text(x + 194, y + 32, `${m.sp}/${m.maxSp}`, 11, THEME.dim);
      const conds = condFlags(m.cond);
      s.text(x + 52, y + 46, conds.length ? conds.join(', ') : 'good', 10, conds.length ? THEME.bad : THEME.good, { w: 130 });
      s.text(x + w - 6, y + 46, `AC ${m.ac}`, 10, THEME.dim, { align: 'right' });
      if (actor === i) { s.rect(x + w - 92, y + 44, 40, 13, THEME.accent); s.text(x + w - 72, y + 45, 'acting', 9, '#12141a', { align: 'center', bold: true }); }
      const tip = `${m.name}: level ${m.level} ${RACE_NAME[m.race] ?? ''} ${CLASS_NAME[m.cls] ?? ''}, HP ${m.hp}/${m.maxHp}, SP ${m.sp}/${m.maxSp}, AC ${m.ac}, ${conds.length ? conds.join(', ') : 'good'}`;
      const a = digits ? actionById(acts, `key.${i + 1}`) : null;
      if (a) {
        const what = v.mode === 'explore' || (v.mode === 'battle' && st.site === 'command') ? 'the character sheet' : sheet === 'command' ? 'this member\'s sheet' : 'this member';
        s.region(`action:${a.id}`, x, y, w, h, `${tip}. Click: ${what} (${keyName(a.keys[0])})`);
      } else s.region('ui:member', x, y, w, h, tip);
    });
    if (!v.party.length) s.text(P.x + 10, P.y + 10, 'no party', 13, THEME.dim);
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
    const texts = st.lines.slice(-24).flatMap(t => t.split('\n')).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    drawLog(s, P, texts, this.textScale);
  }

  private overlay(s: Scene, st: Mm1State, v: Mm1View) {
    s.scaleText(this.textScale);
    const d = this.ptr.drag;
    if (d?.active) {
      const [tag, mark] = d.payload.split(':'), idx = currentMember(st), m = idx !== null ? v.party[idx] : null;
      const rows = m ? itemRows(m) : null, it = rows ? (tag === 'eq' ? rows.eq : rows.pk).find(q => q.mark === mark) : null;
      if (it) { s.rect(d.x - 16, d.y - 16, 32, 32, '#000000aa', THEME.accent); s.icon(itemCategory(it.id).icon, d.x - 13, d.y - 13, 26, THEME.accent); }
      return;
    }
    drawTooltip(s, this.hover, this.textScale);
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
