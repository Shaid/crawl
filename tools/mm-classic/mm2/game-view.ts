/**
 * MM2's adapter to the common game view (docs/remake-game-view-plan.md phase 1d: the map section; the rest follows in phase 5). View only.
 *
 * The map is the game's own: one bit per square and screen at A4-20300, set for the party's square by the view redraw while a member has skill 3 (`titleCount(3)`, condition
 * < 0x81; `viewdraw.ts` / `rules10.ts` darkView). There is no back-fill: squares walked before that stay unmarked. M opens the game's map for any party (CODE+0x223A, game-rules
 * 25.5), so the map may always be looked at; it is just empty. Walls and doors come from the screen's visual page (A4-21946), as on the M screen, which draws a wall with a
 * torch with the tile of a plain wall: the torch is assist, and so is the screen's number.
 */
import type { Mm2State, Mm2View } from '../../mm2/remake/engine';
import { titleCount } from '../../mm2/rules7';
import type { EdgeKind, MapCell, MapView } from '../../remake-ui/model';

export const isSeen = (v: Mm2View, x: number, y: number) => !!((v.automap?.seen[y] ?? 0) & (1 << x));
const EDGE: EdgeKind[] = ['open', 'wall', 'door', 'torch'];

/** `recording` = a member who marks squares is in the party now (`mm2Recording`); absent = not asked */
export function mm2Map(v: Mm2View, assist: boolean, recording = false): MapView {
  const am = v.automap, cells: MapCell[] = [];
  if (am) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    if (!isSeen(v, x, y)) continue;
    const c: MapCell = { x, y, kind: 'floor' };
    if (!v.outdoor) {
      // the visual byte: W bits 0-1, S 2-3, E 4-5, N 6-7 (0 open, 1 wall, 2 door, 3 wall with a torch); the routine draws walls only indoors
      const b = am.cells[y * 16 + x] ?? 0, e = (sh: number): EdgeKind => { const k = EDGE[(b >> sh) & 3]; return k === 'torch' && !assist ? 'wall' : k; };
      c.edges = [e(6), e(4), e(2), e(0)];
    }
    cells.push(c);
  }
  return {
    area: { id: `mm2.${v.pose.screen}`, label: assist ? `Map of screen ${v.pose.screen}` : null, w: 16, h: 16 }, geometry: 'edges', yUp: true, cells,
    party: { x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 },
    knowledge: {
      source: 'game', persist: 'stored', recording, viewable: true, open: 'cmd.automap',
      rule: { id: 'mm2.skill3', text: 'The square the party stands on is marked only while a member able to act has the game\'s skill 3. Squares walked before that stay unmarked.' },
      ...(cells.length ? {} : { empty: 'nothing marked here: the game marks squares only while a member has its skill 3' }),
    },
  };
}
export const mm2Recording = (st: Mm2State) => titleCount(st.mem, 3) !== 0;
