/** remake/sound.ts: the requests as sound, on made-up samples and waves. */
import { describe, expect, it } from 'vitest';
import { pieces, Queue } from '../remake/sound.ts';
import { SamplePlayer, tone } from '../sound.ts';

const waves = [18, 54, 108].map((n) => Uint8Array.from({ length: n }, (_, i) => (i < n / 2 ? 0x40 : 0xc0)));
const sample = { rate: 8000, data: new Uint8Array(800).fill(0x40) };

describe('the sound queue', () => {
  it('plays a sample on both sides for its length, then the next', () => {
    const q = new Queue();
    const p = new SamplePlayer([sample]);
    q.add(pieces(p.call(2), [sample.data], waves));
    q.add(pieces(p.call(2), [sample.data], waves));
    expect(q.seconds).toBeCloseTo(0.2, 2);
    const l = new Float32Array(2400), r = new Float32Array(2400);
    q.render(l, r, 8000);
    expect(l[100]).toBeGreaterThan(0.1);
    expect(r[100]).toBe(l[100]);
    expect(l[1500]).toBeGreaterThan(0.1);
    expect(l[2000]).toBe(0);
    expect(q.seconds).toBe(0);
  });

  it('holds the voices of a tune over its pauses', () => {
    const made = pieces([...tone(0, 400, 0x7f), ...tone(1, 800, 0x7f), { op: 'pause', units: 72 }, { op: 'silence' }], [], waves);
    expect(made).toHaveLength(1);
    expect(made[0].seconds).toBe(1);
    expect(made[0].voices.map((v) => !!v)).toEqual([true, true, false, false]);
  });

  it('runs a made-up song beside it until it ends or is stopped', () => {
    // tempo for one unit of length to one of time; one voice (the count is one more); a note, then the end
    const song = Uint8Array.from([0, 230, 127, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 6, 0xff, 0]);
    const p = new SamplePlayer([], [], { songs: [song], periods: new Array(12).fill(400) });
    const q = new Queue(p, waves);
    q.now(p.call(13));
    const l = new Float32Array(8000), r = new Float32Array(8000);
    q.render(l, r, 1000);
    expect(l.some((v) => v > 0.05)).toBe(true);
    expect(p.song!.playing).toBe(false);
    expect(l[7999]).toBe(0);
    q.now(p.call(13));
    q.now(p.call(255));
    q.render(l, r, 1000);
    expect(l.every((v) => v === 0)).toBe(true);
  });

  it('takes no more than it will play soon', () => {
    const q = new Queue();
    for (let i = 0; i < 100; i++) q.add([{ voices: [], seconds: 1 }]);
    expect(q.seconds).toBe(6);
  });
});
