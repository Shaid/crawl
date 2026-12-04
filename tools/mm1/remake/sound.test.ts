/**
 * `mm1-remake-sound` (game-rules section 14) in the engine and the shell's speaker:
 *  - the speaker model (speaker.ts) renders a fixed synthetic stream to the same samples every time (hash), at the PIT's frequency, silent unless both
 *    gate bits are set (null controls: gate bit 1 alone, bit 0 alone);
 *  - on the user's files (skips without them): a step into a wall plays the bump (noises 1 -> sound 7) from the game's own table, tick by tick; the battle
 *    won's wait 0xA1C1 is a 'soundwait' frame as long as the sound still playing, then the victory tune plays during the pause and on after the run;
 *    an old save (no sound state, runs without the mark) loads and plays on silently; save / restore keeps the sound state.
 * No retail byte is written into this file: the expected divisors and durations are read from the user's MM.EXE.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { PcSpeaker, renderStream, PIT_HZ, highShare } from './speaker';
import { SOUND, TICK_CLOCKS, CLOCKS_PER_MS, POLL_CLOCKS, SoundSink, newSoundState, type SoundStream } from './sound';
import { Mm1Engine, type Mm1State, type Mm1World } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { rtRun, type RtFrame } from './runtime';

vi.setConfig({ testTimeout: 600000 });

const TICK_MS = TICK_CLOCKS / CLOCKS_PER_MS;
/** a synthetic stream: two notes and a rest, as the game's handler writes them */
const SYN: SoundStream = { events: [
  { ms: 0, port: 0x61, v: 0x30 },
  { ms: 10, port: 0x43, v: 0xb6 }, { ms: 10, port: 0x42, v: 0xa9 }, { ms: 10, port: 0x42, v: 0x04 }, { ms: 10, port: 0x61, v: 0x33 },
  { ms: 120, port: 0x43, v: 0xb6 }, { ms: 120, port: 0x42, v: 0x54 }, { ms: 120, port: 0x42, v: 0x02 }, { ms: 120, port: 0x61, v: 0x33 },
  { ms: 230, port: 0x61, v: 0x30 },
  { ms: 300, port: 0x43, v: 0xb6 }, { ms: 300, port: 0x42, v: 0x00 }, { ms: 300, port: 0x42, v: 0x10 }, { ms: 300, port: 0x61, v: 0x33 },
  { ms: 400, port: 0x61, v: 0x30 },
] };
const crossings = (s: Float32Array, a: number, b: number) => { let n = 0; for (let i = a + 1; i < b; i++) if ((s[i - 1] < 0) !== (s[i] < 0)) n++; return n; };

describe('the PC speaker model', () => {
  it('renders a known stream to stable samples (hash), at the PIT frequency, silent between notes', () => {
    const rate = 22050, s = renderStream(SYN, 450, rate);
    const h = createHash('sha1').update(Buffer.from(s.buffer)).digest('hex');
    expect(h).toBe(createHash('sha1').update(Buffer.from(renderStream(SYN, 450, rate).buffer)).digest('hex'));
    expect(h).toBe('8f1c53473aebaa262025026133e89a76e41c8453');
    // note 1: divisor 0x04A9 = 1193 -> ~1000 Hz: about 2 crossings a ms over 100 ms
    const at = (ms: number) => Math.round((ms * rate) / 1000);
    const f1 = crossings(s, at(15), at(115)) / 2 / 0.1, f2 = crossings(s, at(125), at(225)) / 2 / 0.1;
    expect(Math.abs(f1 - PIT_HZ / 0x4a9)).toBeLessThan(15);
    expect(Math.abs(f2 - PIT_HZ / 0x254)).toBeLessThan(25);
    expect(s.subarray(0, at(10)).every(v => v === 0)).toBe(true);
    expect(s.subarray(at(231), at(299)).every(v => v === 0)).toBe(true);
    expect(s.subarray(at(401)).every(v => v === 0)).toBe(true);
  });
  it('null controls: one gate bit alone is silence', () => {
    for (const g of [0x31, 0x32]) {
      const ev = SYN.events.map(e => (e.port === 0x61 && e.v === 0x33 ? { ...e, v: g } : e));
      expect(renderStream({ events: ev }, 450).every(v => v === 0)).toBe(true);
    }
  });
  it('box filter: the high share of a cycle interval', () => {
    expect(highShare(0, 0.5)).toBe(1); expect(highShare(0.5, 0.5)).toBe(0); expect(highShare(0.25, 0.5)).toBeCloseTo(0.5); expect(highShare(0, 2)).toBeCloseTo(0.5);
  });
  it('a new stream replaces the rest of the old one; cut silences', () => {
    const sp = new PcSpeaker(), l = new Float32Array(2205), r = new Float32Array(2205);
    sp.load(SYN); sp.render(l, r, 22050);
    expect(sp.busy).toBe(true);
    sp.load({ events: [{ ms: 0, port: 0x61, v: 0x30 }] }); sp.render(l, r, 22050);
    expect(l.every(v => v === 0)).toBe(true);
    sp.load(SYN); sp.render(l, r, 22050); sp.cut(); sp.render(l, r, 22050);
    expect(l.every(v => v === 0)).toBe(true);
  });
});

/** the game's table for a sound, read from the running image: [duration ticks, divisor][] */
function table(st: Mm1State, n: number): [number, number][] {
  const w = (a: number) => st.mem.cs[a] | (st.mem.cs[a + 1] << 8);
  const out: [number, number][] = [];
  for (let p = w(SOUND.TABLE + 2 * n); w(p) !== 0; p += 4) out.push([w(p), w(p + 2)]);
  return out;
}
describe.skipIf(!haveRetail())('the game\'s sound in the engine (retail data)', () => {
  let world: Mm1World;
  const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
  const fresh = (seed = 7) => Mm1Engine.newGame(W(), seed);

  it('a step into a wall plays the bump (noises 1 = sound 7) from the game\'s table, whole ticks', () => {
    const st = fresh();
    let found = false;
    for (let i = 0; i < 8 && !found; i++) {
      const ev = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward', polls: 100 }]);
      if (ev.some(e => e.what === 'blocked')) found = true;
      else Mm1Engine.step(st, [{ kind: 'turn', dir: 'right', polls: 100 }]);
    }
    expect(found).toBe(true);
    const s = st.sound!, t = table(st, 7);
    expect(s.events.length).toBeGreaterThan(3);
    // the key read silences the speaker first (wait_ -> Noteoff_), then the sound's notes at their divisors for their ticks
    expect(s.events[0].port).toBe(0x61);
    expect(s.events[0].v & 3).toBe(0);
    const on = s.events.filter(e => e.port === 0x61 && (e.v & 3) === 3);
    expect(on.length).toBe(t.filter(([, d]) => d !== 0).length);
    const divs = s.events.filter(e => e.port === 0x42);
    expect(divs[0].v | (divs[1].v << 8)).toBe(t.find(([, d]) => d)![1]);
    const off = s.events.filter(e => e.port === 0x61 && (e.v & 3) === 0 && e.ms > on[0].ms)[0];
    const total = t.reduce((a, [d]) => a + d, 0);
    expect((off.ms - on[0].ms) / TICK_MS).toBeCloseTo(total, 6);
    // the run stopped at the key wait with the sound still playing (the stream's end is the tail); the next key read silences it and clears the flag
    expect(st.mem.cs[SOUND.FLAG]).toBe(1);
    Mm1Engine.step(st, [{ kind: 'turn', dir: 'left', polls: 0 }]);
    expect(st.mem.cs[SOUND.FLAG]).toBe(0);
    expect(st.sound!.events[0].port === 0x61 && (st.sound!.events[0].v & 3) === 0).toBe(true);
    const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
    expect(st2.snd).toEqual(st.snd);
  });

  it('the battle won\'s wait 0xA1C1 lasts as long as the sound still playing; the victory tune plays during the pause and on after it', () => {
    const st = fresh(3), m = st.mem;
    // a sound playing: sound 5 from its start (the handler reads the first pair at the next tick)
    const w16 = (a: number, v: number) => { m.cs[a] = v & 255; m.cs[a + 1] = v >> 8; };
    w16(SOUND.PTR, m.cs[SOUND.TABLE + 10] | (m.cs[SOUND.TABLE + 11] << 8)); w16(SOUND.COUNTER, 1); m.cs[SOUND.FLAG] = 1; m.cs[SOUND.MUTE] = 0;
    const s0 = { ...newSoundState(), clock: 1000, next: 5000 };
    const sink = new SoundSink(s0), frames: RtFrame[] = [];
    const f = W().files;
    rtRun(m, SOUND.VIC_WAIT, { keys: [], roster: new Uint8Array(0x900), video: st.video, set: 6, files: { maze: f.maze, ovr: f.ovr }, pix: { wallpix: f.wallpix, monpix: f.monpix }, frames, sound: sink, maxSteps: 20_000_000 });
    const t5 = table(st, 5), t3 = table(st, 3);
    const t5ticks = t5.reduce((a, [d]) => a + d, 0), t3ticks = t3.reduce((a, [d]) => a + d, 0);
    expect(frames[0].via).toBe('soundwait');
    // the wait ends at the tick the handler finds the end of sound 5: tick 0 (due at clock 5000) reads its first pair, its durations follow
    const waitMs = (frames[0].polls! * POLL_CLOCKS) / CLOCKS_PER_MS;
    expect(Math.abs(waitMs - t5ticks * TICK_MS - (5000 - 1000) / CLOCKS_PER_MS)).toBeLessThan(TICK_MS / 4);
    // then dosound(3): the victory tune's first divisor is written, and the pause (0x700 machdelay calls) runs while it plays
    const after = sink.writes.filter(x => x.clk > 1000 + frames[0].polls! * POLL_CLOCKS);
    const d = after.filter(x => x.port === 0x42);
    expect(d[0].v | (d[1].v << 8)).toBe(t3.find(([, q]) => q)![1]);
    expect(frames.some(fr => fr.via === 'machdelay')).toBe(true);
    // the tune is longer than the pause: it is still playing when the run stops (the engine plays the rest as the tail)
    expect(t3ticks * TICK_MS).toBeGreaterThan(3000);
    expect(m.cs[SOUND.FLAG]).toBe(1);
  });

  it('an old save (no sound state, an event run without the mark) loads and plays on', () => {
    const st = fresh(9);
    Mm1Engine.step(st, [{ kind: 'turn', dir: 'left', polls: 10 }]);
    const o = JSON.parse(new TextDecoder().decode(Mm1Engine.save(st)));
    delete o.snd; if (o.event) delete o.event.snd;
    const st2 = Mm1Engine.restore(W(), new TextEncoder().encode(JSON.stringify(o)));
    expect(st2.snd).toBeUndefined();
    const ev = Mm1Engine.step(st2, [{ kind: 'move', dir: 'forward', polls: 10 }, { kind: 'turn', dir: 'right', polls: 10 }]);
    expect(ev.some(e => e.what === 'unmodelled')).toBe(false);
    expect(st2.snd).toBeDefined();
  });
});
