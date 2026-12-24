/** The walker's debug views follow the assist switch or `?debug=1`: without them no canvas is in the panel, no square is noted, and the panel counts as empty. Fake DOM, made-up view. */
import { describe, it, expect } from 'vitest';
import { debugViewsOn, keepAssistQuery, panelEmpty } from './debug-panel';
import { memoryKV } from './slots';
import { titleStore } from './settings';
import { WalkerMount } from '../walker/mount';
import type { GameView } from '../walker/games';

function dom() {
  const ctx = {} as never, children: unknown[] = [];
  const mk = () => { const c = { style: {}, getContext: () => ctx, addEventListener() {}, removeEventListener() {}, remove() { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); } }; return c; };
  return { canvas: { ...mk(), height: 200 } as unknown as HTMLCanvasElement, side: { children, ownerDocument: { createElement: mk }, append: (c: unknown) => { children.push(c); } } as unknown as HTMLElement & { children: unknown[] } };
}
const view = (o: object = {}) => { const v = { pose: { level: 1, x: 2, y: 3, facing: 0 }, minis: 0, entered: 0, renderCanvas() {}, renderMinimap() { v.minis++; }, ...o }; return v; };

describe('the walker debug views', () => {
  it('the switch: off by default, on with the title\'s assist or ?debug=1; ?assist= is kept', () => {
    const st = titleStore(memoryKV(), 'fake'); expect(debugViewsOn(st, '')).toBe(false); expect(debugViewsOn(undefined, '')).toBe(false); expect(debugViewsOn(st, '?debug=1')).toBe(true);
    keepAssistQuery(st, '?launch=x'); expect(debugViewsOn(st, '')).toBe(false); keepAssistQuery(st, '?assist=1'); expect(debugViewsOn(st, '')).toBe(true); expect(debugViewsOn(titleStore(memoryKV(), 'fake'), '')).toBe(false);
    keepAssistQuery(st, '?assist=0'); expect(debugViewsOn(st, '')).toBe(false);
  });
  it('off: no canvas, nothing drawn, nothing noted; on mid-game: they appear; off again: they go, and dispose leaves nothing', () => {
    const d = dom(); let on = false, entered = 0; const m = new WalkerMount(d.canvas, d.side, () => on);
    const v = view({ automap: { state: { onEnterCell() { entered++; } } } }); m.setView(v as unknown as GameView); m.render(); v.pose.x++; m.render();
    expect(d.side.children).toHaveLength(0); expect(panelEmpty(d.side)).toBe(true); expect([v.minis, entered]).toEqual([0, 0]);
    const w = view(); m.setView(w as unknown as GameView); on = true; m.render(); expect(d.side.children).toHaveLength(2); expect(panelEmpty(d.side)).toBe(false); expect(w.minis).toBe(1);
    m.render(); expect(w.minis).toBe(1); on = false; m.render(); expect(d.side.children).toHaveLength(0); on = true; m.render(); expect(w.minis).toBe(2); m.dispose(); expect(d.side.children).toHaveLength(0);
  });
  it('a view with no map of either kind leaves the panel empty even with assist on', () => {
    const d = dom(), m = new WalkerMount(d.canvas, d.side, () => true); m.setView(view({ renderMinimap: undefined }) as unknown as GameView); m.render(); expect(panelEmpty(d.side)).toBe(true);
  });
});
