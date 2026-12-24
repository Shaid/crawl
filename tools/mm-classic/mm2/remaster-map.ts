/**
 * MM2 remaster mode, the automap panel (docs/mm-classic-ui-design.md 3.4 / section 4): a thin call into the shared map renderer (`tools/remake-ui/screens/automap.ts`,
 * docs/remake-game-view-plan.md phase 1d) with the map section of MM2's game view (`game-view.ts`, where the game's rule is described). Presentation only: only marked squares
 * are drawn, with their walls and doors indoors, and the party's arrow; a marked square is a `ui:` region with its description as a tooltip, an unmarked one has none.
 */
import type { Mm2View } from '../../mm2/remake/engine';
import { drawMap, mapPanel } from '../../remake-ui/screens/automap';
import type { Scene } from '../remaster/scene';
import { mm2Map } from './game-view';
export { isSeen } from './game-view';

/** the marked squares of the current screen */
export const seenCount = (v: Mm2View): number => mm2Map(v, false).cells.length;

/** draw the 16 x 16 map with its top-left at (x0, y0), `c` pixels a square */
export function drawAutomap(s: Scene, v: Mm2View, x0: number, y0: number, c: number, assist = false) {
  drawMap(s, mm2Map(v, assist), x0, y0, { x: 0, y: 0, cols: 16, rows: 16, c }, { outdoor: v.outdoor });
}
/** the map panel with its legend in `r` (the picture pane in the M routine's wait, or the left of it in explore) */
export function automapPanel(s: Scene, v: Mm2View, r: { x: number; y: number; w: number; h: number }, assist = false) {
  mapPanel(s, mm2Map(v, assist), r, { outdoor: v.outdoor });
}
