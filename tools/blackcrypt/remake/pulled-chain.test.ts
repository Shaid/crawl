import { describe, it, expect } from 'vitest';
import type { DrawItem } from '@seer-project/dungeon';
import { withPulledChain } from './live-play';

// the pulled chain is shown for the door click's first flip and the whole slide (door-anim.ts / live-play.ts `rewrite`), not latched after it: the click
// clears switch +2 at +0x114DC and redraws at +0x114E0 (door-anim.test.ts covers the slide's lifetime)
const pose = { map: 1, x: 55, y: 4, facing: 0 };
const latch = { map: 1, x: 55, y: 5, px: 55, py: 4, facing: 0 };
const chain = (over: Partial<DrawItem> = {}): DrawItem => ({ kind: 'prop', propType: 'door-switch', depth: 1, lateral: 0, cellX: 55, cellY: 5, bank: 'dungeon-bcdfx', frame: 'pull-chain-1', destX: 158, destY: 50, blend: 'mask', hotspot: { code: 100 }, ...over } as DrawItem);

describe('pulled door chain (switch record +2, S_1 +0x2ACC / +0x26100)', () => {
  it('swaps only the front switch at depth 1 / lateral 0 to pull-chain-0 at the same destination, keeping its hotspot', () => {
    const far = chain({ depth: 2, cellY: 6, frame: 'pull-chain-2', destX: 138, destY: 47 });
    const base = [chain({ srcX: 1, srcY: 2, srcW: 16, srcH: 25 }), far];
    const out = withPulledChain(base, latch, pose);
    expect(out[0].frame).toBe('pull-chain-0');
    expect([out[0].destX, out[0].destY, out[0].srcW, out[0].hotspot?.code]).toEqual([158, 50, undefined, 100]);
    expect(out[1]).toBe(far);
  });
  it('null control: no latch, another pose or no matching piece returns the list unchanged', () => {
    const base = [chain()];
    expect(withPulledChain(base, null, pose)).toBe(base);
    expect(withPulledChain(base, latch, { ...pose, facing: 2 })).toBe(base);
    expect(withPulledChain([chain({ cellY: 9 })], latch, pose)[0].frame).toBe('pull-chain-1');
  });
});
