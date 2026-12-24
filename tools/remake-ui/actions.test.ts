import { describe, it, expect } from 'vitest';
import { DragPlan, DRAG_TIMEOUT_MS, actionForKey, actionForRegion, dragPayload, parseDrag } from './actions';
import { checkGameView, isCompatible } from './check';
import { GAME_VIEW_VERSION, type GameView, type GameViewSource, type ItemView, type UiAction, type WaitView } from './model';

const act = (id: string, keys: string[] = []): UiAction => ({ id, cmd: null, keys, label: id });
/** a title with two slots and a hand; a press answers only after `latency` calls of `tick()` */
class Fake implements GameViewSource {
  readonly version = GAME_VIEW_VERSION;
  slots: (string | null)[] = ['obj:1', null]; hand: string | null = null; log: string[] = []; asks: WaitView | null = null; isBusy = false; queue: (() => void)[] = [];
  party() { return { members: [], selected: null }; }
  items() { const held: ItemView | null = this.hand ? { ref: this.hand, kind: 1, name: null } : null; return { containers: [], held }; }
  map() { return null; }
  actions() { return [act('s0'), act('s1')]; }
  wait() { return this.asks; }
  extras() { return {}; }
  busy() { return this.isBusy; }
  snapshot(): GameView { return { v: GAME_VIEW_VERSION, title: 'fake', tick: 0, clock: 'realtime', party: this.party(), items: this.items(), map: null, actions: this.actions(), wait: this.asks, extras: {} }; }
  perform(id: string) { const i = ['s0', 's1'].indexOf(id); if (i < 0 || this.isBusy) return false; this.log.push(id); this.queue.push(() => { [this.slots[i], this.hand] = [this.hand, this.slots[i]]; }); return true; }
  tick() { this.queue.splice(0).forEach(f => f()); }
}
const P = dragPayload('s0', 'obj:1');

describe('actions', () => {
  it('a key and a region resolve to the listed action, nothing else does', () => {
    const l = [act('a', ['KeyA']), act('b')];
    expect(actionForKey(l, 'KeyA')?.id).toBe('a'); expect(actionForKey(l, 'KeyB')).toBeNull();
    expect(actionForRegion(l, 'action:b')?.id).toBe('b'); expect(actionForRegion(l, 'action:c')).toBeNull(); expect(actionForRegion(l, 'ui:b')).toBeNull();
    expect(parseDrag(P)).toEqual({ take: 's0', ref: 'obj:1' }); expect(parseDrag('s0')).toBeNull();
  });
});

describe('a drag is two presses, the second guarded', () => {
  it('waits for the first press to land, then sends the second once', () => {
    const f = new Fake(), d = new DragPlan();
    expect(d.start(f, P, 's1', 0)).toBe(true); expect(f.log).toEqual(['s0']);
    expect(d.resume(f, 10)).toBe(false); expect(d.active).toBe(true);      // the item is not in hand yet
    f.tick(); f.isBusy = true; expect(d.resume(f, 20)).toBe(false); expect(d.active).toBe(true);   // the title drops input: wait
    f.isBusy = false; expect(d.resume(f, 30)).toBe(true); f.tick();
    expect(f.log).toEqual(['s0', 's1']); expect(f.slots).toEqual([null, 'obj:1']); expect(d.resume(f, 40)).toBe(false);
  });
  it('NULL CONTROLS: another item in hand, a question, the timeout and a refused start send no second press', () => {
    for (const spoil of [(f: Fake) => { f.hand = 'obj:9'; }, (f: Fake) => { f.tick(); f.asks = { kind: 'modal', id: 'x' }; }]) {
      const f = new Fake(), d = new DragPlan(); d.start(f, P, 's1', 0); spoil(f); expect(d.resume(f, 10)).toBe(false); expect(d.active).toBe(false); expect(f.log).toEqual(['s0']);
    }
    { const f = new Fake(), d = new DragPlan(); d.start(f, P, 's1', 0); f.tick(); expect(d.resume(f, DRAG_TIMEOUT_MS + 1)).toBe(false); expect(f.log).toEqual(['s0']); expect(f.hand).toBe('obj:1'); }
    { const f = new Fake(), d = new DragPlan(); f.hand = 'obj:9'; expect(d.start(f, P, 's1', 0)).toBe(false); expect(f.log).toEqual([]); }   // the hand is full: the first press would swap
    { const f = new Fake(), d = new DragPlan(); expect(d.start(f, P, 's0', 0)).toBe(false); expect(f.log).toEqual([]); }                      // dropped where it was
  });
});

describe('checkGameView', () => {
  it('accepts a plain view and reports a version, a function, a typed array, a double and an unlisted action', () => {
    const f = new Fake(), v = f.snapshot();
    expect(checkGameView(v)).toEqual([]); expect(isCompatible(f)).toBe(true); expect(isCompatible({ version: 2 })).toBe(false);
    expect(checkGameView({ ...v, v: 2 as never })[0]).toMatch(/version 2/);
    expect(checkGameView({ ...v, extras: { f: () => 1 } }).join()).toMatch(/view\.extras\.f is a function/);
    expect(checkGameView({ ...v, extras: { m: new Uint8Array(2) } }).join()).toMatch(/Uint8Array, not plain data/);
    expect(checkGameView({ ...v, actions: [act('a'), act('a')] }).join()).toMatch(/listed twice/);
    expect(checkGameView({ ...v, items: { containers: [], held: null, close: 'nope' } }).join()).toMatch(/unlisted action nope/);
  });
});
