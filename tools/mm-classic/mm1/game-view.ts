/**
 * MM1's adapter to the common game view (docs/remake-game-view-plan.md phase 2: the map section; the rest follows in phase 5). View only.
 *
 * The original has no map at all, and its explore screen names neither the square nor the facing. So the only map here is the remake's walked map, and only with assist on.
 * A square is drawn with the walls the 3D view shows for it now: the visual page of the maze buffer (DS:0x3CFA, `loadmaze`), read from the running game, so a door the game has
 * changed is drawn changed. Whether an edge can be passed (the other page) is not shown: that would tell more than the picture does. Outdoors the same codes are terrain, not
 * walls, so only the squares are drawn. The buffer holds the maze only while exploring (the inn reads the roster over it).
 */
import type { Mm1State } from '../../mm1/remake/engine';
import { MAZE0, X, Y, facingOf } from '../../mm1/remake/image';
import { mm1EnvForSlug } from '../../mm1/map';
import type { EdgeKind, MapCell, MapView } from '../../remake-ui/model';
import { WALKED_EMPTY, WALKED_RULE, type WalkedMap } from '../../remake-ui/assist-map';

const EDGE: EdgeKind[] = ['open', 'wall', 'door', 'torch'];
const exploring = (st: Mm1State) => st.mode === 'explore' && !st.title;
const areaId = (st: Mm1State) => `mm1.${st.screen}`;

/** note the square the party stands on; the caller asks only with assist on */
export function mm1Record(st: Mm1State, w: WalkedMap) { if (exploring(st)) w.visit(areaId(st), 16, 16, st.mem.r8(X), st.mem.r8(Y)); }

/** the walked map of the screen the party is on; null with assist off or while the game is not exploring */
export function mm1Walked(st: Mm1State, w: WalkedMap | null, assist: boolean): MapView | null {
  if (!assist || !w || !exploring(st)) return null;
  const slug = st.world.files.slugs[st.screen], outdoor = mm1EnvForSlug(slug) === 'outside';
  const cells = w.squares(areaId(st)).map(({ x, y }): MapCell => {
    // the visual byte: W bits 0-1, S 2-3, E 4-5, N 6-7 (tools/mm1/map.ts)
    const b = st.mem.r8(MAZE0 + y * 16 + x), e = (sh: number) => EDGE[(b >> sh) & 3];
    return { x, y, kind: 'floor', ...(outdoor ? {} : { edges: [e(6), e(4), e(2), e(0)] as MapCell['edges'] }) };
  });
  return {
    area: { id: areaId(st), label: `${slug.toUpperCase()}`, w: 16, h: 16 }, geometry: 'edges', yUp: true, cells,
    party: { x: st.mem.r8(X), y: st.mem.r8(Y), facing: (facingOf(st.mem) & 3) as 0 | 1 | 2 | 3 },
    knowledge: { source: 'assist-walked', persist: 'none', recording: true, viewable: false, rule: WALKED_RULE, ...(cells.length ? {} : { empty: WALKED_EMPTY }) },
  };
}
