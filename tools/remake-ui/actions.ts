/**
 * Keys, clicks and presses resolve to one `UiAction` of the list a title's adapter gives right now (docs/remake-game-view-plan.md section 3): the same functions serve all
 * of them, so a click cannot do what the title would refuse. This module only finds actions, and runs the one two-step convenience: a drag.
 */
import type { GameViewSource, UiAction } from './model';

/** the action a DOM key code selects (the first action listing it), or null */
export function actionForKey<A extends UiAction>(actions: readonly A[], code: string): A | null {
  return actions.find(a => a.keys.includes(code)) ?? null;
}
/** the action with this id, or null when it is not legal now */
export function actionById<A extends UiAction>(actions: readonly A[], id: string): A | null {
  return actions.find(a => a.id === id) ?? null;
}
/** a picked hotspot (the painter's region id) -> the action it stands for: regions are named `action:<id>` */
export function actionForRegion<A extends UiAction>(actions: readonly A[], region: string | null): A | null {
  return region && region.startsWith('action:') ? actionById(actions, region.slice(7)) : null;
}

/** the region id an action is drawn with: `action:<id>`, or the id itself when it is a guarded plan (`plan:...`) */
export const regionOf = (id: string) => (id.startsWith('plan:') ? id : `action:${id}`);

/** how long a drag's second press waits for the first one's result before it is dropped */
export const DRAG_TIMEOUT_MS = 1500;
/** what a drag region carries: the press that takes the item, and the item it must be */
export const dragPayload = (take: string, ref: string) => `plan:${take}#${ref}`;
export function parseDrag(payload: string): { take: string; ref: string } | null {
  const m = /^plan:([^#]+)#(.+)$/.exec(payload);
  return m ? { take: m[1], ref: m[2] } : null;
}

/**
 * A drag = exactly two presses of the title's own: the source slot (its item goes to the hand), then the target slot, the second only while the hand holds the very item
 * the drag picked up. A real-time title needs a tick or more for the first press, and the world goes on meanwhile, so the second press waits: it is dropped when the hand
 * holds something else, when the title asks something (`wait`), when the target takes no press any more, or after `DRAG_TIMEOUT_MS`. The item then stays in the hand,
 * where a click puts it down: a cancelled drag never loses or duplicates anything.
 */
export class DragPlan {
  private step: { drop: string; ref: string; until: number } | null = null;
  get active() { return this.step !== null; }
  cancel() { this.step = null; }
  /** the first press; false = refused, nothing sent */
  start(src: GameViewSource, payload: string, drop: string, now: number): boolean {
    this.step = null;
    const d = parseDrag(payload);
    if (!d || src.wait() || src.items()?.held) return false;
    if (d.take === drop) return false;   // dropped where it was: a drag that goes nowhere presses nothing
    if (!src.perform(d.take)) return false;
    this.step = { drop, ref: d.ref, until: now + DRAG_TIMEOUT_MS };
    return true;
  }
  /** call every frame: sends the second press once its guard holds. True = it was sent now */
  resume(src: GameViewSource, now: number): boolean {
    const p = this.step; if (!p) return false;
    if (now > p.until || src.wait()) { this.step = null; return false; }
    const held = src.items()?.held ?? null;
    if (!held || src.busy?.()) return false;
    this.step = null;
    return held.ref === p.ref && src.perform(p.drop);
  }
}
