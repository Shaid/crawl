/**
 * `mm1-remake-typeahead` (game-rules 12.2, code): a key during the delay playback. In the game's own delay (`machdelay`) the poll reads the key: that delay ends,
 * the key is dropped (`mygetch` + `clearkey`), the next delay runs whole. In an engine hold nothing polls: the first key waits for the next poll (the next delay
 * frame ends at once and takes it; with none left, the game's next key wait gets it). Synthetic frames; no retail data.
 */
import { describe, it, expect } from 'vitest';
import { Mm1Presenter } from './presenter';
import type { RtFrame } from '../../mm1/remake/runtime';

const fr = (via: string, units = 100): RtFrame => ({ units, via, planes: new Uint8Array(32000) });
const start = (frames: RtFrame[]) => { const p = new Mm1Presenter(); p.play = { frames, i: 0, t: 0 }; return p; };

describe('mm1 typeahead during the delay playback (game-rules 12.2)', () => {
  it('a key in a game delay ends that delay only and is not passed on', () => {
    const p = start([fr('machdelay'), fr('delay'), fr('dl1')]);
    expect(p.keyDuring('KeyA')).toBe(true);
    expect(p.play!.i).toBe(1);
    expect(p.pending).toBeNull();
    p.keyDuring('KeyB'); p.keyDuring('KeyC');
    expect(p.playing).toBe(false);
    expect(p.takePending()).toBeNull();
    // null control: the old behaviour (skip) ended the whole playback at the first key
    const q = start([fr('machdelay'), fr('delay')]); q.skip(); expect(q.playing).toBe(false);
  });

  it('a key in an engine hold waits: the next game delay takes it at its first poll', () => {
    const p = start([fr('slide'), fr('machdelay'), fr('delay')]);
    p.keyDuring('KeyA');
    expect(p.play!.i).toBe(0);            // the hold runs on
    expect(p.pending).toBe('KeyA');
    p.keyDuring('KeyB');                  // only the first key survives (the read that takes it flushes the rest)
    expect(p.pending).toBe('KeyA');
    p.keyDuring(null);                    // a click ends the hold; the machdelay after it takes the key and ends at once
    expect(p.play!.i).toBe(2);
    expect(p.pending).toBeNull();
    expect(p.takePending()).toBeNull();
  });

  it('a key in a final engine hold reaches the game\'s next key wait once the playback is over', () => {
    const p = start([fr('machdelay'), fr('slide'), fr('load')]);
    p.keyDuring('KeyA');                  // ends the delay (dropped)
    p.keyDuring('KeyF');                  // in the hold: kept
    expect(p.takePending()).toBeNull();   // still playing
    p.keyDuring(null); p.keyDuring(null);
    expect(p.playing).toBe(false);
    expect(p.takePending()).toBe('KeyF');
    expect(p.takePending()).toBeNull();
  });
});
