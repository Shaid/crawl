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

  it('mm1-remake-sound: the wait before the victory tune ignores keys and flushes a typed-ahead one; dosound\'s wait keeps a key as a hold does', () => {
    const p = start([fr('soundwait'), fr('machdelay'), fr('delay')]);
    expect(p.keyDuring('KeyA')).toBe(true);
    expect(p.play!.i).toBe(0);            // the wait runs on (no poll there)
    expect(p.pending).toBeNull();
    const q = start([fr('slide'), fr('soundwait'), fr('machdelay')]);
    q.keyDuring('KeyB'); expect(q.pending).toBe('KeyB');
    q.keyDuring(null);                    // the hold ends; the deaf wait flushes the key (clearkey 0xA1D2) and plays whole
    expect(q.play!.i).toBe(1); expect(q.pending).toBeNull();
    // sound-edges (game-rules 14.6): dosound's poll ends its wait at the key and keeps the key; the machdelay after it then takes the key at its first poll
    const r = start([fr('sound'), fr('machdelay')]);
    r.keyDuring('KeyC'); expect(r.playing).toBe(false); expect(r.pending).toBeNull();
    // null control: a 'soundwait' frame treated as a delay would end at the key
    const n = start([fr('machdelay'), fr('soundwait')]); n.keyDuring('KeyD'); expect(n.play!.i).toBe(1);
  });

  it('mm1-remake-sound-edges: a key in dosound\'s wait ends it and drops the sound it would start; the kept key ends later dosound waits too, until a delay reads it', () => {
    const snd = (ms: number): RtFrame => ({ ...fr('sound'), soundMs: ms });
    const p = start([fr('machdelay'), snd(500), snd(900), fr('slide'), fr('delay'), snd(2000)]);
    p.keyDuring(null);                                   // a click ends the first delay
    expect(p.play!.i).toBe(1);
    p.keyDuring('KeyA');                                  // the wait ends at the key: its sound (500) is not started; the key ends the next wait too (900)
    expect(p.takeDrops()).toEqual([500, 900]);
    expect(p.play!.i).toBe(3); expect(p.pending).toBe('KeyA');   // the engine hold leaves the key waiting
    p.keyDuring(null);                                    // the hold ends; the delay after it takes the key at its first poll
    expect(p.play!.i).toBe(5); expect(p.pending).toBeNull();
    expect(p.takeDrops()).toEqual([]);                    // the last wait has no key: its sound plays
    // null controls: a click in a dosound wait ends the frame and drops nothing; a wait that ended without starting a sound (no soundMs) drops nothing
    const q = start([snd(100), fr('machdelay')]); q.keyDuring(null); expect(q.takeDrops()).toEqual([]); expect(q.play!.i).toBe(1);
    const n = start([fr('sound'), fr('machdelay')]); n.keyDuring('KeyB'); expect(n.takeDrops()).toEqual([]);
  });
  it('a key typed in an engine hold before a dosound wait ends that wait when the playback reaches it', () => {
    const p = start([fr('slide'), { ...fr('sound'), soundMs: 300 }, fr('machdelay')]);
    p.keyDuring('KeyZ'); p.keyDuring(null);
    expect(p.takeDrops()).toEqual([300]);
    expect(p.playing).toBe(false); expect(p.pending).toBeNull();
  });
});
