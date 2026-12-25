/**
 * Runs the shared screens over one title's `GameViewSource`: which screen is up, the pointer, the drag's second press, the map's zoom and pan. No DOM and no title: the view
 * factory of a title draws the scene it returns, keeps the switches and forwards the pointer. All of this is presentation state; the only way to the game is
 * `source.perform` with an action the title lists at that moment, so a click here is the click there.
 */
import { DragPlan, actionById } from './actions';
import type { GameView, GameViewSource, MapKnowledge, MapView } from './model';
import { PointerCore, type PointerIn } from './kit/widgets';
import type { Scene } from './kit/scene';
import { composeInventory } from './screens/inventory';
import { composeSheet } from './screens/sheet';
import { composeFrame } from './screens/frame-eob';
import { composeMap, mapWindow, ZOOMS } from './screens/automap';

export type SharedScreen = 'frame' | 'inventory' | 'map' | 'sheet';
export interface HostSource extends GameViewSource { /** the map rule alone, without reading the map (it is asked every frame) */ knowledge?(): MapKnowledge | null;
  /** a drag of the sheet (`SlotView.drag` onto a `drop:` target), which the title turns into presses of its own */ drop?(payload: string, target: string): void;
  /** the player did something else: presses still to come are dropped */ cancel?(): void }
/** the map window's zoom and pan (presentation state), for every surface that shows a full-screen map */
export class MapWindowState {
  zoom: number | null = null; pan = { x: 0, y: 0 };
  reset() { this.zoom = null; this.pan = { x: 0, y: 0 }; }
  /** the pan with a drag under way added, in whole squares */
  panNow(d: PointerCore['drag'], m: MapView | null) {
    if (!d?.active || d.payload !== 'pan' || !m) return this.pan;
    const c = mapWindow(m, this).c;
    return { x: this.pan.x - Math.round((d.x - d.x0) / c), y: this.pan.y + (m.yUp ? 1 : -1) * Math.round((d.y - d.y0) / c) };
  }
  /** the release of a map drag: true = it was one, and the pan holds it now */
  release(core: PointerCore, e: PointerIn, m: MapView | null): boolean {
    const d = core.drag; if (e.type !== 'up' || !d?.active || d.payload !== 'pan') return false;
    d.x = e.x; d.y = e.y; this.pan = this.panNow(d, m); core.feed(e); return true;
  }
  /** one of the three zoom buttons; false = another region */
  click(id: string, m: MapView | null): boolean {
    if (id === 'ui:zoom-fit') { this.reset(); return true; }
    if (id !== 'ui:zoom-in' && id !== 'ui:zoom-out') return false;
    if (m) this.zoom = Math.max(0, Math.min(ZOOMS.length - 1, mapWindow(m, this).zoom + (id === 'ui:zoom-in' ? 1 : -1)));
    return true;
  }
}
/** what the pointer asked of the surface around the screens */
export interface HostOut { original?: boolean; assist?: boolean; /** one of the title's own `switches` was pressed */ switched?: string }
/** a title's own presentation switch beside Assist and Original */
export interface HostSwitch { id: string; label: string; tip: string; on: boolean }

export class SharedScreens {
  readonly core = new PointerCore();
  readonly plan = new DragPlan();
  assist = false; textScale = 1;
  /** the title's own message line, drawn along the bottom edge */
  message: { src: string; x: number; y: number; w: number; h: number } | null = null;
  /** the frame's height (`FrameUi.h`), and whether its switches stand in a row under the view (a title with command buttons) */
  frameHeight: number | undefined; toolRow = false;
  /** more switches in the tool row, the title's own */
  switches: (() => HostSwitch[]) | null = null;
  /** a map looked at outside the game's own map screen (assist) */
  private localMap = false;
  /** the walked map is shown instead of the game's (assist) */
  private walkedUp = false;
  private readonly win = new MapWindowState();
  private last: SharedScreen | null = null;
  /** the region pressed last while exploring: its tooltip stays away until the pointer has left it, so it covers nothing in a fight */
  private quiet: string | null = null;
  /** the last pointer was a finger or a pen: the frame shows a strike button beside each hand, which a mouse has on its right button */
  private touch = false;
  readonly src: HostSource;
  constructor(src: HostSource) { this.src = src; }

  /** the shared screen for the state now, null = the title's own screen (a question, a menu) */
  screen(): SharedScreen | null {
    const w = this.src.wait();
    const here: SharedScreen | null = !w && this.src.items()?.containers.length ? 'inventory' : !w && this.src.sheet?.() ? 'sheet' : this.src.frame?.() ? 'frame' : null;   // the frame stays up under a text it can show itself
    const s: SharedScreen | null = w?.id === 'map' && w.kind === 'key' ? 'map' : here && !w && this.localMap && this.assist ? 'map' : here;
    if (s !== this.last) { this.core.reset(); if (s === 'map') this.win.reset(); if (s !== 'map' || w) this.walkedUp = false; if (!s || w) this.localMap = false; this.last = s; }
    return s;
  }
  reset() { this.core.reset(); this.plan.cancel(); this.src.cancel?.(); this.localMap = this.walkedUp = false; this.last = null; }

  private walked(): MapView | null { return this.assist ? this.src.walked?.() ?? null : null; }
  /** the one map shown now: the game's or the walked one, never both; closing is the game's own action in either case */
  private mapNow(): MapView | null {
    const w = this.walkedUp ? this.walked() : null; if (!w) return this.src.map();
    const close = this.src.map()?.close; return close ? { ...w, close } : w;
  }

  compose(): Scene | null {
    const which = this.screen(); if (!which) return null;
    const hover = this.core.hover, actions = this.src.actions();
    if (which === 'map') {
      const m = this.mapNow(); if (!m) return null;
      return (this.core.scene = composeMap(m, actions, { hover: this.core.drag?.active ? null : hover, zoom: this.win.zoom, pan: this.win.panNow(this.core.drag, m), textScale: this.textScale, assist: this.assist, local: this.localMap, both: this.assist && !!this.src.walked, message: this.message }));
    }
    if (which === 'sheet') return (this.core.scene = composeSheet({ party: this.src.party(), sheet: this.src.sheet!()!, actions }, { hover, drag: this.core.drag, textScale: this.textScale, assist: this.assist }));
    const v: Pick<GameView, 'party' | 'items' | 'picture' | 'actions'> = { party: this.src.party(), items: this.src.items(), picture: this.src.picture?.() ?? null, actions };
    const k = this.src.knowledge?.() ?? null;
    const map = k ? (k.open && actionById(actions, k.open) ? { region: `action:${k.open}`, tip: 'Open the map' } : this.assist ? { region: 'ui:map', tip: 'Look at the map (assist)' } : { region: null, tip: k.rule.text }) : null;
    const ui = { hover, drag: this.core.drag, textScale: this.textScale, assist: this.assist, message: this.message, map }, frame = which === 'frame' ? this.src.frame!()! : null;
    return (this.core.scene = frame ? composeFrame({ ...v, frame }, { ...ui, tips: this.quiet === null, touch: this.touch, ...(this.frameHeight ? { h: this.frameHeight } : {}), ...(this.toolRow ? { tools: this.tools() } : {}) }) : composeInventory(v, ui));
  }

  private tools() {
    return [{ region: 'ui:assist', label: this.assist ? 'Assist on' : 'Assist off', tip: this.assist ? 'Assist shows what the original game hides. Press to hide it.' : 'The screen shows what the original game shows. Press to also show what it hides.', on: this.assist },
      { region: 'ui:original', label: 'Original', tip: 'Show the original screen (F9)' },
      ...(this.switches?.() ?? []).map((s) => ({ region: `ui:switch.${s.id}`, label: s.label, tip: s.tip, on: s.on }))];
  }

  pointer(e: PointerIn, now: number): HostOut {
    const which = this.screen(); if (!which) return {};
    if (e.type !== 'up') this.touch = !!e.touch;   // not a release: a touch the browser takes away ends as a plain one
    if (e.type === 'down') { this.plan.cancel(); this.src.cancel?.(); }   // a new press ends a drag still waiting for its second one
    if (which === 'frame') { const id = this.core.topRegion(e.x, e.y)?.id ?? null; if (e.type === 'down') this.quiet = id; else if (id !== this.quiet) this.quiet = null; }
    if (which === 'frame' && e.type === 'down' && e.button !== 'middle') {
      // the world runs on while exploring, so a press counts when the button goes down, as in the original; only an item that can be dragged waits for the release
      const r = this.core.topRegion(e.x, e.y);
      if (e.button === 'right') { const id = (e.shift ? r?.altShift : undefined) ?? r?.alt ?? this.src.frame?.()?.inventory; if (id) this.src.perform(id); return {}; }
      if (r && /^(action|plan):/.test(r.id) && !r.drag) { this.core.hover = { x: e.x, y: e.y }; this.src.perform(r.id.replace(/^action:/, '')); return {}; }
    }
    if (e.type === 'down' && e.button === 'right') { this.close(which); return {}; }
    if (which === 'map' && this.win.release(this.core, e, this.mapNow())) return {};
    const r = this.core.feed(e);
    if (r.kind === 'drop' && (which === 'sheet' || (which === 'frame' && this.src.drop))) { if (r.target) this.src.drop?.(r.payload, r.target.slice(5)); return {}; }
    if (r.kind === 'drop') { if (r.target) this.plan.start(this.src, r.payload, r.target.slice(5), now); return {}; }
    if (r.kind !== 'click') return {};
    const id = r.region.id;
    if (id.startsWith('action:')) { this.src.perform(id.slice(7)); return {}; }
    if (id.startsWith('plan:')) { this.src.perform(id); return {}; }
    if (id.startsWith('ui:switch.')) return { switched: id.slice(10) };
    if (id.startsWith('ui:map.')) { if (!this.localMap) this.close('map'); return {}; }   // a press on a square closes the map, as on the game's own
    switch (id) {
      case 'ui:original': return { original: true };
      case 'ui:assist': return { assist: !this.assist };
      // with nothing recorded by the game the walked map is the one worth seeing first
      case 'ui:map': this.localMap = true; this.screen(); this.walkedUp = !this.src.map()?.cells.length && !!this.walked()?.cells.length; break;
      case 'ui:map-game': case 'ui:map-walked': this.walkedUp = id === 'ui:map-walked' && !!this.walked(); this.win.reset(); break;
      case 'ui:map-close': this.localMap = false; break;
      default: if (which === 'map') this.win.click(id, this.mapNow());
    }
    return {};
  }
  /** leave the screen by the title's own action (or put the assist map away); false = nothing to do */
  close(which = this.screen()): boolean {
    if (which === 'map') { if (this.localMap) { this.localMap = false; return true; } const id = this.src.map()?.close; return !!id && this.src.perform(id); }
    const id = which === 'inventory' ? this.src.items()?.close : which === 'sheet' ? this.src.sheet?.()?.close : undefined;
    return !!id && this.src.perform(id);
  }
  /** every frame: the second press of a drag, once its item is in hand */
  resume(now: number): boolean { return this.plan.resume(this.src, now); }
}
