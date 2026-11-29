import { describe, it, expect } from 'vitest';
import type { DrawItem } from '@seer-project/dungeon';
import { pulledAfter, withPulledChain } from './live-play';

const pose = { map: 1, x: 55, y: 4, facing: 0 };
const moved = (e: { what: string }) => e.what === 'door open' || e.what === 'door close';
const chain = (over: Partial<DrawItem> = {}): DrawItem => ({ kind: 'prop', propType: 'door-switch', depth: 1, lateral: 0, cellX: 55, cellY: 5, bank: 'dungeon-bcdfx', frame: 'pull-chain-1', destX: 158, destY: 50, blend: 'mask', hotspot: { code: 100 }, ...over } as DrawItem);

describe('pulled door chain (switch record +2, S_1 +0x2ACC / +0x26100)', () => {
  it('a door that opens latches the switch on the square in front (north is y+1)', () => {
    const l = pulledAfter(null, [{ what: 'door open' }], pose, moved);
    expect(l).toEqual({ map: 1, x: 55, y: 5, px: 55, py: 4, facing: 0 });
    expect(pulledAfter(null, [{ what: 'door close' }], pose, moved)).not.toBeNull();
  });
  it('null control: other events, a locked door, or no events leave it unset', () => {
    expect(pulledAfter(null, [{ what: 'door locked' }, { what: 'door-click' }, { what: 'step' }], pose, moved)).toBeNull();
  });
  it('the latch survives ticks at the same pose and clears when the pose changes', () => {
    const l = pulledAfter(null, [{ what: 'door open' }], pose, moved);
    expect(pulledAfter(l, [], pose, moved)).toBe(l);
    expect(pulledAfter(l, [], { ...pose, facing: 1 }, moved)).toBeNull();
    expect(pulledAfter(l, [], { ...pose, y: 5 }, moved)).toBeNull();
  });
  it('swaps only the front switch at depth 1 / lateral 0 to pull-chain-0 at the same destination, keeping its hotspot', () => {
    const l = pulledAfter(null, [{ what: 'door open' }], pose, moved);
    const far = chain({ depth: 2, cellY: 6, frame: 'pull-chain-2', destX: 138, destY: 47 });
    const base = [chain({ srcX: 1, srcY: 2, srcW: 16, srcH: 25 }), far];
    const out = withPulledChain(base, l, pose);
    expect(out[0].frame).toBe('pull-chain-0');
    expect([out[0].destX, out[0].destY, out[0].srcW, out[0].hotspot?.code]).toEqual([158, 50, undefined, 100]);
    expect(out[1]).toBe(far);
  });
  it('null control: no latch, another pose or no matching piece returns the list unchanged', () => {
    const base = [chain()];
    const l = pulledAfter(null, [{ what: 'door open' }], pose, moved);
    expect(withPulledChain(base, null, pose)).toBe(base);
    expect(withPulledChain(base, l, { ...pose, facing: 2 })).toBe(base);
    expect(withPulledChain([chain({ cellY: 9 })], l, pose)[0].frame).toBe('pull-chain-1');
  });
});
