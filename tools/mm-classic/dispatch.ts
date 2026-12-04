/**
 * Keys and clicks resolve to one `MmAction` of the view's action list (docs/mm-classic-ui-design.md 2.2): the same function serves both, so a click cannot do what
 * a key cannot. Title adapters own the action list and the UI state an action changes; this module only finds the action.
 */
import type { MmAction } from './model';

/** the action a DOM key code selects (the first action listing it), or null */
export function actionForKey(actions: readonly MmAction[], code: string): MmAction | null {
  return actions.find(a => a.keys.includes(code)) ?? null;
}
/** the action with this id, or null when it is not legal now */
export function actionById(actions: readonly MmAction[], id: string): MmAction | null {
  return actions.find(a => a.id === id) ?? null;
}
/** a picked hotspot (the painter's region id) -> the action it stands for: regions are named `action:<id>` */
export function actionForRegion(actions: readonly MmAction[], region: string | null): MmAction | null {
  return region && region.startsWith('action:') ? actionById(actions, region.slice(7)) : null;
}
