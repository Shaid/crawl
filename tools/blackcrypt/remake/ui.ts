/**
 * Black Crypt input for the remake front ends (host shell surface and the walker-page hook): raw pointer and key events -> the game's own input model
 * (`../rules-input.ts`, harness-verified: region lists, hit test, dispatcher, keyboard map, held-party whitelist; game-rules section 17) -> engine commands.
 * Pure: no DOM, no fetch. The caller supplies the region lists (read from the user's S_2 by the asset pipeline: rules-tables.json `inputRegions`), the
 * engine View (held counter, party HP, cursor item) and the hotspots the view builder actually drew this frame.
 *
 * What is the game's and what is ours:
 *  - the region priority (first match in list order), the button masks, the dispatcher's routing and the held whitelist (mouse ids 8 / 9 / 0x5B, key Esc) are the game's;
 *  - per-frame hotspots: the game's draw handlers write three slot records every frame (17.3). Here the slots are filled from the walker's drawn pieces (its rectangle,
 *    clipped to the 208x140 viewport): door switch 0x64 / lock 0x6B at depth 1 in the centre column (the draw handler's own condition is lateral 0; the walker also draws the switch of a door one column left, which the game does not make clickable), alcove 0x69 and plaque 0x6A / 0x6F at depth 0 in the centre column (hyp: the draw
 *    routine's d2 / d4 / d5 indices are not mapped onto the walker's depth / lateral). They sit before the floor quadrants in the list, so they win, as in the game;
 *  - the key gate: key timer 1 runs 10 units after a step and further presses queue (ring of 10, 9 usable). The unit is not converted in the rules (`bc-input-timer`);
 *    here 1 unit = tickMs / 10, so the gate is one step per 160 ms tick (hyp). A held key does not repeat (the CIA keyboard reports one press), so OS auto-repeat is dropped.
 */
import { pickerEvent, mapPickAt } from '../rules-picker';
import { applyHotspots, dispatch, readerEvent, pressEvent, pickRegion, listFor, keyEvent, AMIGA_RAW, actionsOf, newInputState, type RegionLists, type RegionRect, type Hotspot, type InputState, type UiAction, type InputEvent, type Leaf } from '../rules-input';
import type { BcCmd, BcView } from './engine';

/** The 3D viewport at the screen origin (the confirmed blit descriptors; walker `slots.json` `viewport`). */
export const VIEWPORT = { w: 208, h: 140 } as const;

/** One piece the view builder drew with a hotspot code, in screen pixels. */
export interface DrawnHotspot { code: number; depth: number; lateral: number; x: number; y: number; w: number; h: number }

const DOOR_CODES = new Set([0x64, 0x6b]);
const WALL_CODES = new Set([0x69, 0x6a, 0x6f]);
const NEAR_CODES = new Set([0x6d, 0x6e]);
/** the click regions the wall pieces' handlers write, whatever the size of what they draw (game-rules 17.3; 0x6D / 0x6E harness, section 37) */
export const CLICK_RECTS: Record<number, { x: number; y: number; w: number; h: number }> = {
  0x69: { x: 64, y: 54, w: 80, h: 24 }, 0x6a: { x: 58, y: 20, w: 90, h: 68 }, 0x6f: { x: 58, y: 20, w: 90, h: 68 }, 0x6d: { x: 44, y: 22, w: 140, h: 70 }, 0x6e: { x: 63, y: 39, w: 81, h: 70 },
};

/** Which drawn pieces get one of the three per-frame slots (17.3; the selection by depth is hyp, see the module note). Door / lock take slot 0 as in the game. */
export function frameHotspots(drawn: readonly DrawnHotspot[]): Hotspot[] {
  const clip = (d: DrawnHotspot) => {
    const x0 = Math.max(0, d.x), y0 = Math.max(0, d.y), x1 = Math.min(VIEWPORT.w, d.x + d.w), y1 = Math.min(VIEWPORT.h, d.y + d.h);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  const want = (d: DrawnHotspot) => (DOOR_CODES.has(d.code) && d.depth === 1 && d.lateral === 0) || (WALL_CODES.has(d.code) && d.depth === 0 && d.lateral === 0) || (NEAR_CODES.has(d.code) && d.depth <= 1 && d.lateral === 0);
  const picked = drawn.filter(want).sort((a, b) => a.depth - b.depth || Math.abs(a.lateral) - Math.abs(b.lateral));
  const out: Hotspot[] = []; const free: (0 | 1 | 2)[] = [1, 2, 0];
  const door = picked.find(d => DOOR_CODES.has(d.code));
  if (door) { const r = clip(door); if (r) { out.push({ slot: 0, ...r, id: door.code }); free.splice(free.indexOf(0), 1); } }
  for (const d of picked) {
    if (DOOR_CODES.has(d.code) || !free.length) continue;
    const r = CLICK_RECTS[d.code] ?? clip(d); if (r) out.push({ slot: free.shift()!, ...r, id: d.code });
  }
  return out;
}

export interface UiOut {
  /** engine commands to play on the next tick */
  cmds: BcCmd[];
  /** what the dispatcher asked for (the semantic layer of rules-input.ts) */
  actions: UiAction[];
  /** one-line notes for the status bar (actions with no rule in the sim, screen switches with no panel drawn, the game menu) */
  notes: string[];
  /** the library event the input became (absent for a timer-only advance) */
  event?: InputEvent;
  /** sound requests the dispatcher made itself (leaf +0x4AE: PlaySfx(id, 0, 0, 0)): the key gate's busy beep, sfx 0 (rules-input.ts, harness) */
  sfx: number[];
  /** A4+0x1E88 written by the dispatcher (1: Esc or region 0x5B, the game menu; game-rules 28) */
  gameMenu?: number;
}
const empty = (): UiOut => ({ cmds: [], actions: [], notes: [], sfx: [] });

/** the raw keys the game reads (17.6): the six configurable bindings (defaults cursor keys, Del, Help = Insert here), Esc, F1-F4. F5 (hyp overview) and F6-F10 stay the browser's. */
export const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'Insert', 'Escape', 'F1', 'F2', 'F3', 'F4', 'F5']);
/** the raw keys the dispatcher reads whatever the configuration: Esc, F1-F5 */
const FIXED_RAW = new Set([0x45, 0x50, 0x51, 0x52, 0x53, 0x54]);
const REL_DIR = ['forward', 'right', 'back', 'left'] as const;
const SCREEN_MODE = { adventure: 1, inventory: 2, spellbook: 3 } as const;

/** a point the hit test answers with `region` (its centre when that is free of regions listed before it, else the first free one), at column `x` when given; region null = a
 *  point in no region. null = there is none, so no mouse press could give it */
export function pointIn(rects: RegionRect[], region: number | null, button: 'left' | 'right', x?: number): { x: number; y: number } | null {
  if (region === null) {
    for (let py = 0; py < 200; py += 4) for (let px = 0; px < 320; px += 4) if (pickRegion(rects, px, py, button) === null) return { x: px, y: py };
    return null;
  }
  const id = (region << 24) >> 24;   // the hit test sign-extends the id byte
  if (id === -1) return null;        // an unused per-frame slot
  for (const r of rects) {
    if (r.id !== region) continue;
    const hit = (px: number, py: number) => pickRegion(rects, px, py, button) === id;
    const cx = x ?? r.x + (r.w >> 1), cy = r.y + (r.h >> 1);
    if (hit(cx, cy)) return { x: cx, y: cy };
    for (let py = r.y; py < r.y + r.h; py++) for (let px = x ?? r.x; px < (x ?? r.x + r.w - 1) + 1; px++) if (hit(px, py)) return { x: px, y: py };
  }
  return null;
}

export interface BcUiOptions {
  /** the region lists from the user's S_2 (rules-tables.json `inputRegions`); null = hotspots only, no panel regions (the asset pipeline has not run) */
  lists: RegionLists | null;
  /** the engine tick in ms (PAL 160): the key timer unit is tickMs / 10 (hyp) */
  tickMs: number;
  /** the six configured raw keycodes (configuration.dat +0x58..+0x5D); default = the shipped file */
  keys?: number[];
}

/** a key as the plate's line reads it (the characters of the raw-key table A4-0x7BF1 that the line takes): the character the player's layout typed, else the key's place */
export function plateChar(code: string, typed?: string): string | null {
  if (code === 'Enter' || code === 'NumpadEnter') return '\r';
  if (code === 'Backspace') return '\b';
  if (code === 'Escape') return '\x1b';
  const c = typed && typed.length === 1 ? typed.toUpperCase() : code === 'Space' ? ' ' : /^(?:Key([A-Z])|Digit(\d))$/.exec(code)?.slice(1).join('') ?? '';
  return /^[A-Z0-9 ]$/.test(c) ? c : null;
}

export class BcUi {
  readonly st: InputState;
  private readonly lists: RegionLists | null;
  private readonly unitMs: number;
  /** software timers started by the dispatcher (leaf +0x1F462 d0 = timer, d1 = units): ms left */
  private readonly timers = new Map<number, number>();
  /** the arrow button whose press highlight is up (+0xDA6C draws it, key timer 2 takes it down), null = none */
  flash: number | null = null;
  constructor(o: BcUiOptions) {
    this.lists = o.lists; this.unitMs = o.tickMs / 10; this.st = newInputState();
    if (o.keys) this.st.keys = [...o.keys];
    this.st.sel = 1;   // the new-game set-up writes A4+0x1A14 = 1 (MOVE.W #1 at +0x19566, code): the first caster's tab is open
  }
  /** what the panel reads (panel.ts `PanelState`) */
  panelState() { const st = this.st; return { mode: st.mode, options: st.options, sel: st.sel, cur: st.cur, active: st.active, order: st.order, flash: this.flash }; }
  get hasRegions() { return !!this.lists; }

  /** copy what the dispatcher reads from the engine: the hold counter (17.5), the party's HP (dead characters are skipped), the cursor item */
  sync(v: BcView) {
    this.st.held = v.held; this.st.a1e2a = v.wizSight; this.st.order = v.order.slice(); this.st.modal = v.modal; this.st.hp = v.party.map(p => p.hp); this.st.cursor = v.cursor;
    this.st.busy = v.busy;   // A4+0x1A1A: keys beep (sfx 0) and the ring is dropped while it is set
    // the scroll menu (the reader +0x10BCE): screen mode 10 while the engine's reader is up (it writes A4+0x1EBA = 1, the mode word 10; 1 again when it closes)
    if (v.reader || v.picker) { this.st.mode = 10; this.st.prev = 1; } else if (this.st.mode === 10) this.st.mode = 1;
    this.picker = v.picker;
  }

  /** the list a press is tested against now: the screen mode's static list with this frame's hotspot slots written in (17.3) */
  regionsNow(drawn: readonly DrawnHotspot[]): RegionRect[] {
    const hot = frameHotspots(drawn);
    const list = this.lists ? (this.st.mode === 10 ? (this.picker?.kind === 'char' ? this.lists.mode4 : this.lists.pickB) : listFor(this.lists, this.st.mode, this.st.options !== 0)) : null;
    if (list) return applyHotspots(list, hot);
    // no lists: the three slots alone, left button (the slot records' own mask is in the data we do not have here)
    return hot.map(h => ({ x: h.x, y: h.y, w: h.w, h: h.h, id: h.id, mask: 0x20, a4: 0, slot: h.slot }));
  }
  /** the region id at (x, y) for the left button, null = none (the surface's `pick`) */
  pick(x: number, y: number, drawn: readonly DrawnHotspot[]): number | null { return pickRegion(this.regionsNow(drawn), x, y, 'left'); }

  /** a button press at screen (x, y) */
  pointer(x: number, y: number, button: 'left' | 'right', v: BcView, drawn: readonly DrawnHotspot[]): UiOut {
    this.sync(v);
    const rects = this.regionsNow(drawn);
    const ev = pressEvent(rects, x, y, button);
    return { ...this.run(ev, v, rects), event: ev };
  }
  /**
   * A press named by its region instead of a position (the shared screens, `game-view.ts`): the event a mouse press inside that region gives, through the same dispatcher.
   * Only the hit test is skipped, and its result is kept: the point used is one that the hit test answers with this region (`pointIn`), so a region that is not in the
   * list now, or lies wholly under another, gives null and nothing happens. `x` picks the column inside the region (the status icons 0x41-0x44 read it). Region null = a
   * press on empty space (right button: inventory / back).
   */
  press(region: number | null, button: 'left' | 'right', v: BcView, drawn: readonly DrawnHotspot[], x?: number): UiOut | null {
    this.sync(v);
    const rects = this.regionsNow(drawn), at = pointIn(rects, region, button, x);
    if (!at) return null;
    const ev = pressEvent(rects, at.x, at.y, button);
    return { ...this.run(ev, v, rects), event: ev };
  }
  /** a key press (DOM code); null = not a key the game reads. Auto-repeat presses are swallowed (the original sees one press per key down). */
  /** a key the game reads: Esc, F1-F5 and the six configured movement keys (`st.keys`, Configuration.Dat bytes 0..5; game-rules 17.6, 31.4) */
  isGameKey(code: string): boolean { const raw = AMIGA_RAW[code]; return raw !== undefined && (FIXED_RAW.has(raw) || this.st.keys.includes(raw)); }
  key(code: string, v: BcView, repeat = false, typed?: string): UiOut | null {
    if (v.plate) { const out = empty(), k = plateChar(code, typed); if (k && (!repeat || k === '\b')) out.cmds.push({ kind: 'plateKey', key: k }); return out; }   // the line owns the keyboard
    if (!this.isGameKey(code)) return null;
    const ev = keyEvent(code); if (!ev) return null;
    if (repeat) return empty();
    this.sync(v);
    return { ...this.run(ev, v), event: ev };
  }
  /** advance the software timers by dtMs; timer 1 expiring pops one queued key (event 0x800, 17.6) */
  advance(dtMs: number, v: BcView): UiOut {
    const out = empty();
    for (const [id, left] of [...this.timers]) {
      const now = left - dtMs;
      if (now > 0) { this.timers.set(id, now); continue; }
      this.timers.delete(id);
      if (id === 2) this.flash = null;
      this.sync(v);
      const r = this.run({ code: 0x800, id, x: 0, y: 0 }, v);
      out.cmds.push(...r.cmds); out.actions.push(...r.actions); out.notes.push(...r.notes); out.sfx.push(...r.sfx);
    }
    return out;
  }
  /** true while key timer 1 runs (the gate) */
  get gated() { return this.timers.has(1); }
  /** keys waiting in the type-ahead ring */
  get queued() { return (this.st.head - this.st.tail + 10) % 10; }

  private run(ev: InputEvent, v: BcView, rects?: RegionRect[]): UiOut {
    const st = this.st;
    st.poll = this.timers.has(1) ? 1 : 0;
    const modeBefore = st.mode;
    if (v.plate) return this.runPlate(ev);
    if (v.picker) return this.runPicker(ev, v);
    if (st.mode === 10 && v.reader) return this.runReader(ev, v);
    const r = dispatch(st, ev, rects ?? (this.lists ? listFor(this.lists, st.mode, st.options !== 0) ?? undefined : undefined));
    this.startTimers(r.calls);
    const actions = actionsOf(r.calls, st);
    const out: UiOut = { cmds: [], actions, notes: [], sfx: r.calls.filter(l => l.off === 0x4ae).map(l => l.w?.[0] ?? 0) };
    // a spell-book row (mode 3, ids 0-3, +0xF548): the memorise click of the open page (the rule is the harness-verified `memorise`; the routing beyond +0xF548 is code-read)
    if (r.entered && st.mode === 3 && r.entered.label === 0xf548 && r.entered.id <= 3) out.cmds.push({ kind: 'memorise', char: st.cur, row: r.entered.id });
    // the spell-book page turning and character clicks (+0xF548 ids 0x0A, 0x14, 0x1F-0x23, 0x47-0x49): rules-book.ts, harness; the UI state follows the port (next living character / tab)
    else if (r.entered && st.mode === 3 && r.entered.label === 0xf548 && r.entered.id > 3) {
      const id = r.entered.id, sel0 = st.sel;
      out.cmds.push({ kind: 'book', id, sel: sel0, ready: st.ready !== 0, x: ev.x });
      if (st.ready !== 0 && id === 0x0a) { let s = (sel0 + 1) & 3; for (let g = 0; g < 8 && (s === 0 || st.hp[s] < 1); g++) s = (s + 1) & 3; st.sel = s; st.cur = s; }
      if (st.ready !== 0 && id >= 0x47 && id <= 0x49 && st.hp[id - 0x46] >= 1 && sel0 !== id - 0x46) { st.sel = id - 0x46; st.cur = id - 0x46; }
    }
    // the inventory screen's handler +0xF0D6 (also the container boxes' +0x12128 leaf): rules-inventory.ts, harness-verified against the real routine
    else if (modeBefore === 2 && st.mode === 2 && (r.entered?.label === 0xf0d6 || r.calls.some(l => l.off === 0x12128))) out.cmds.push({ kind: 'inv', id: r.entered?.id ?? st.id, cur: st.cur, char: st.active, ask: true });
    else if (r.entered) out.notes.push(`screen ${st.mode} region ${r.entered.id}: handler +0x${r.entered.label.toString(16)} not ported (bc-input-mode24-handlers)`);
    for (const a of actions) this.toCommands(a, v, out, modeBefore);
    // Esc / the options panel's region 0x5B wrote A4+0x1E88 = 1: the main loop returns to the game function's menu (game-rules 28); the view opens it and the engine stops
    if (st.exit !== 0) { out.gameMenu = st.exit; out.cmds.push({ kind: 'gameMenu' }); st.exit = 0; }
    return out;
  }
  /** the plate's own loop (+0x16064, rules-plate.ts, harness): a click leaves the line (when it can be left); its keys come through `plateKey` */
  private runPlate(ev: InputEvent): UiOut {
    const out: UiOut = { cmds: [], actions: [], notes: [], sfx: [] };
    if (ev.code === 2 || ev.code === 0x20 || ev.code === 0x80) out.cmds.push({ kind: 'plateClick' });
    return out;
  }
  /** the picker that is up (the view's), null = none */
  picker: BcView['picker'] = null;
  /** the character picker's loop (rules-picker pickerEvent, harness) and the map pick's click (mapPickAt, harness): a pick / cancel / square becomes `pickAnswer`; the
   *  viewport handler and the key handler run as in the reader (the same leaves) */
  private runPicker(ev: InputEvent, v: BcView): UiOut {
    const st = this.st, p = v.picker!, out: UiOut = { cmds: [], actions: [], notes: [], sfx: [] };
    if (p.kind === 'map') {
      // +0x3DEC: the button, then the mouse position (low-res pixels >> 2); no event loop, no keys
      if (ev.code === 2 || ev.code === 0x20) out.cmds.push({ kind: 'pickAnswer', map: p.frame ? mapPickAt(p.frame, ev.x, ev.y) : 0 });
      return out;
    }
    const r = pickerEvent({ states: p.states, held: v.held, keyMode: p.keyMode, turnKeys: [st.keys[4], st.keys[5]] }, { code: ev.code, id: ev.id });
    if (r.pick !== null) out.cmds.push({ kind: 'pickAnswer', pick: r.pick });
    // the leaves +0xDC70 (viewport) and +0xD93E(0) (keys): the same routines the reader's loop calls
    if (r.calls.some(l => l.off === 0xdc70 || l.off === 0xd93e || l.off === 0xd9e0)) {
      const rr = readerEvent(st, ev.code === 2 ? { ...ev, id: ev.id } : ev, 0);
      this.startTimers(rr.calls);
      out.actions = actionsOf(rr.calls, st); out.sfx = rr.calls.filter(l => l.off === 0x4ae).map(l => l.w?.[0] ?? 0);
      for (const a of out.actions) this.toCommands(a, v, out, 10);
    }
    return out;
  }
  /** the reader's own loop (rules-input readerEvent, code): a line pick or a leave becomes `scrollPick`; viewport clicks and keys go on as in the dispatcher */
  private runReader(ev: InputEvent, v: BcView): UiOut {
    const st = this.st, r = readerEvent(st, ev, v.reader?.lines.length ?? 0);
    this.startTimers(r.calls);
    const out: UiOut = { cmds: [], actions: actionsOf(r.calls, st), notes: [], sfx: r.calls.filter(l => l.off === 0x4ae).map(l => l.w?.[0] ?? 0) };
    if (r.pick !== null) out.cmds.push({ kind: 'scrollPick', line: r.pick, ask: true });
    for (const a of out.actions) this.toCommands(a, v, out, 10);
    return out;
  }
  /** the name-bar position picked first by the reorder dialog, null = none */
  pendingReorder: number | null = null;
  private startTimers(calls: Leaf[]) {
    for (const l of calls) if (l.off === 0x23230 && l.d0 !== undefined) this.flash = l.d0;
    for (const l of calls) if (l.off === 0x1f462 && l.d0 !== undefined) {
      const units = l.d1 ?? 0;
      if (units > 0) this.timers.set(l.d0, units * this.unitMs); else this.timers.delete(l.d0);
    }
  }
  private toCommands(a: UiAction, v: BcView, out: UiOut, modeBefore: number) {
    const st = this.st, char = st.active;
    switch (a.kind) {
      case 'step': out.cmds.push({ kind: 'move', dir: REL_DIR[a.rel] }); break;
      case 'turn': out.cmds.push({ kind: 'turn', by: a.by }); break;
      case 'openDoor': out.cmds.push({ kind: 'openDoor', char }); break;
      case 'useKey': out.cmds.push({ kind: 'useKey', char }); break;
      case 'trigger': out.cmds.push({ kind: 'pull', char }); break;
      case 'attack': out.cmds.push({ kind: 'attack', char: st.order[a.char] ?? a.char, hand: a.hand, menu: true, ask: true }); break;   // menu: a scroll opens the reader's screen; ask: a routine that needs a target opens the picker   // menu: a scroll opens the reader's screen (scroll-menu.ts)
      case 'cast': out.cmds.push({ kind: 'cast', char: a.char, slot: a.slot, ask: true }); break;
      case 'camp': out.cmds.push({ kind: 'rest', on: !v.resting }); break;
      case 'selectActive': out.notes.push(`active character: ${v.party[a.char]?.name ?? a.char}`); break;
      case 'screen': {
        const m = SCREEN_MODE[a.screen]; if (m !== modeBefore) st.prev = modeBefore; st.mode = m;
        out.notes.push(a.screen === 'adventure' ? 'adventure screen' : `${a.screen} of ${v.party[st.cur]?.name ?? st.cur} (right-click empty space to go back)`);
        break;
      }
      case 'options': out.notes.push(a.on ? 'options panel (rest / game menu) on' : 'arrow pad on'); break;
      case 'floorItem': out.cmds.push({ kind: 'floor', q: a.quadrant, char }); break;
      case 'searchAlcove': out.cmds.push({ kind: 'alcove', char }); break;
      case 'readPlaque': if (a.variant === 0) out.cmds.push({ kind: 'plaque', char }); else out.cmds.push({ kind: 'plate' }); break;
      case 'fountainOrPanel': out.cmds.push({ kind: 'fountain', char }); break;
      case 'reorder': {
        // the name bar opens the game's two-pick dialog (+0x10852 twice): here the first press picks a bar, the second names the bar it swaps with (hyp: the dialog's own clicks); the swap is the harnessed `+0x1017E`
        const pos = st.order.indexOf(a.char);
        if (this.pendingReorder === null) { this.pendingReorder = pos; out.notes.push(`reorder: ${v.party[a.char]?.name ?? a.char} picked, press the other name bar (the same bar cancels)`); }
        else { const first = this.pendingReorder; this.pendingReorder = null; out.cmds.push({ kind: 'reorder', a: first === pos ? 4 : first, b: first === pos ? 4 : pos }); }
        break;
      }
      case 'dismissModal': out.cmds.push({ kind: 'dismiss' }); break;
      case 'handSlot': out.cmds.push({ kind: 'hand', char: a.char, hand: a.hand, active: st.active }); break;
      case 'charTab': st.sel = a.char; break;   // +0xFDD8 writes A4+0x1A14 = its argument (+0xFE4E) and redraws the right panel
      // the status icons +0xE01E: icon 4 (the Wizard Sight counter +0x85) opens the overview (+0xE120); the other icons' texts are not wired
      case 'statusIcon': if (a.icon === 4) out.cmds.push({ kind: 'automap', char: a.char }); break;
      case 'automap': out.cmds.push({ kind: 'automap' }); break;
    }
  }
}
