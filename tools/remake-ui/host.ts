/**
 * Runs the shared screens over one title's `GameViewSource`: which screen is up, the pointer, the drag's second press, the map's zoom and pan. No DOM and no title: the view
 * factory of a title draws the scene it returns, keeps the switches and forwards the pointer. All of this is presentation state; the only way to the game is
 * `source.perform` with an action the title lists at that moment, so a click here is the click there.
 */
import { DragPlan, actionById } from './actions';
import type { GameView, GameViewSource, MapKnowledge } from './model';
import { PointerCore, type PointerIn } from './kit/widgets';
import type { Scene } from './kit/scene';
import { composeInventory } from './screens/inventory';
import { composeMap, mapWindow, ZOOMS } from './screens/automap';

export type SharedScreen = 'inventory' | 'map';
export interface HostSource extends GameViewSource { /** the map rule alone, without reading the map (it is asked every frame) */ knowledge?(): MapKnowledge | null }
/** what the pointer asked of the surface around the screens */
export interface HostOut { original?: boolean; assist?: boolean }

export class SharedScreens {
  readonly core = new PointerCore();
  readonly plan = new DragPlan();
  assist = false; textScale = 1;
  /** the title's own message line, drawn along the bottom edge */
  message: { src: string; x: number; y: number; w: number; h: number } | null = null;
  /** the recorded map looked at outside the game's own map screen (assist) */
  private localMap = false;
  private zoom: number | null = null; private pan = { x: 0, y: 0 };
  private last: SharedScreen | null = null;
  readonly src: HostSource;
  constructor(src: HostSource) { this.src = src; }

  /** the shared screen for the state now, null = the title's own screen (a question, a menu, exploring) */
  screen(): SharedScreen | null {
    const w = this.src.wait();
    const s: SharedScreen | null = w ? (w.id === 'map' && w.kind === 'key' ? 'map' : null) : this.src.items()?.containers.length ? (this.localMap && this.assist ? 'map' : 'inventory') : null;
    if (s !== this.last) { this.core.reset(); if (s === 'map') { this.zoom = null; this.pan = { x: 0, y: 0 }; } if (!s || w) this.localMap = false; this.last = s; }
    return s;
  }
  reset() { this.core.reset(); this.plan.cancel(); this.localMap = false; this.last = null; }

  compose(): Scene | null {
    const which = this.screen(); if (!which) return null;
    const hover = this.core.hover, actions = this.src.actions();
    if (which === 'map') {
      const m = this.src.map(); if (!m) return null;
      return (this.core.scene = composeMap(m, actions, { hover: this.core.drag?.active ? null : hover, zoom: this.zoom, pan: this.panNow(), textScale: this.textScale, assist: this.assist, local: this.localMap, message: this.message }));
    }
    const v: Pick<GameView, 'party' | 'items' | 'picture' | 'actions'> = { party: this.src.party(), items: this.src.items(), picture: this.src.picture?.() ?? null, actions };
    const k = this.src.knowledge?.() ?? null;
    const map = k ? (k.open && actionById(actions, k.open) ? { region: `action:${k.open}`, tip: 'Open the map' } : this.assist ? { region: 'ui:map', tip: 'Look at the squares recorded so far (assist)' } : { region: null, tip: k.rule.text }) : null;
    return (this.core.scene = composeInventory(v, { hover, drag: this.core.drag, textScale: this.textScale, assist: this.assist, message: this.message, map }));
  }
  /** the pan with a drag under way added, in whole squares */
  private panNow() {
    const d = this.core.drag; if (!d?.active || d.payload !== 'pan') return this.pan;
    const m = this.src.map(); if (!m) return this.pan;
    const c = mapWindow(m, { zoom: this.zoom, pan: this.pan }).c;
    return { x: this.pan.x - Math.round((d.x - d.x0) / c), y: this.pan.y + (m.yUp ? 1 : -1) * Math.round((d.y - d.y0) / c) };
  }

  pointer(e: PointerIn, now: number): HostOut {
    const which = this.screen(); if (!which) return {};
    if (e.type === 'down') this.plan.cancel();   // a new press ends a drag still waiting for its second one
    if (e.type === 'down' && e.button === 'right') { this.close(which); return {}; }
    if (e.type === 'up' && this.core.drag?.active && this.core.drag.payload === 'pan') { this.core.drag.x = e.x; this.core.drag.y = e.y; this.pan = this.panNow(); this.core.feed(e); return {}; }
    const r = this.core.feed(e);
    if (r.kind === 'drop') { if (r.target) this.plan.start(this.src, r.payload, r.target.slice(5), now); return {}; }
    if (r.kind !== 'click') return {};
    const id = r.region.id;
    if (id.startsWith('action:')) { this.src.perform(id.slice(7)); return {}; }
    if (id.startsWith('ui:map.')) { if (!this.localMap) this.close('map'); return {}; }   // a press on a square closes the map, as on the game's own
    switch (id) {
      case 'ui:original': return { original: true };
      case 'ui:assist': return { assist: !this.assist };
      case 'ui:map': this.localMap = true; break;
      case 'ui:map-close': this.localMap = false; break;
      case 'ui:zoom-fit': this.zoom = null; this.pan = { x: 0, y: 0 }; break;
      case 'ui:zoom-in': case 'ui:zoom-out': {
        const m = this.src.map(); if (m) this.zoom = Math.max(0, Math.min(ZOOMS.length - 1, mapWindow(m, { zoom: this.zoom, pan: this.pan }).zoom + (id === 'ui:zoom-in' ? 1 : -1)));
      }
    }
    return {};
  }
  /** leave the screen by the title's own action (or put the assist map away); false = nothing to do */
  close(which = this.screen()): boolean {
    if (which === 'map') { if (this.localMap) { this.localMap = false; return true; } const id = this.src.map()?.close; return !!id && this.src.perform(id); }
    const id = which === 'inventory' ? this.src.items()?.close : undefined;
    return !!id && this.src.perform(id);
  }
  /** every frame: the second press of a drag, once its item is in hand */
  resume(now: number): boolean { return this.plan.resume(this.src, now); }
}
