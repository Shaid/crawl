/**
 * The game's own sound player run FROM THE IMAGE in the engine (`mm1Oracle.sound = imageOracle`, tests only): the tests of `mm1-remake-sound` (game-rules 14.3,
 * 14.6) as they were before the play path moved to clips (`rt-port-mm1-sound`, 2026-12-08). They pin the oracle the clip model is checked against
 * (`sound-clips.test.ts`). Skips without the user's files. No retail byte is written here: expectations are read from the user's MM.EXE.
 */
import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import { PcSpeaker } from './speaker';
import { SOUND, TICK_MS, CLOCKS_PER_MS, POLL_CLOCKS, type SoundStream } from './sound';
import { SoundSink, newSoundState, tail, streamOf, imageOracle } from './sound-image';
import { Mm1Engine, mm1Oracle, type Mm1State, type Mm1World } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { rtRun, type RtFrame } from './runtime';

vi.setConfig({ testTimeout: 600000 });
beforeAll(() => { mm1Oracle.sound = imageOracle; });
afterAll(() => { mm1Oracle.sound = undefined; });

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

  it('sound-edges: dosound\'s wait is a \'sound\' frame carrying the new sound\'s start; dropping it removes that sound\'s notes only', () => {
    const st = fresh(3), m = st.mem;
    const w16 = (a: number, v: number) => { m.cs[a] = v & 255; m.cs[a + 1] = v >> 8; };
    // sound 5 playing, then dosound(6): the wait lasts until sound 5 ends, then Sound_(6)
    w16(SOUND.PTR, m.cs[SOUND.TABLE + 10] | (m.cs[SOUND.TABLE + 11] << 8)); w16(SOUND.COUNTER, 1); m.cs[SOUND.FLAG] = 1; m.cs[SOUND.MUTE] = 0;
    const sink = new SoundSink({ ...newSoundState(), clock: 1000, next: 5000 }), frames: RtFrame[] = [];
    const f = W().files;
    rtRun(m, SOUND.DOSOUND, { keys: [], regs: { ax: 6 }, roster: new Uint8Array(0x900), video: st.video, set: 6, files: { maze: f.maze, ovr: f.ovr }, pix: { wallpix: f.wallpix, monpix: f.monpix }, frames, sound: sink, maxSteps: 20_000_000 });
    const fr = frames.find(x => x.via === 'sound')!;
    expect(fr).toBeTruthy();
    expect(fr.soundAt).toBeDefined();
    expect(sink.starts).toContain(fr.soundAt);
    // the rest of sound 6 after the run (the tail), then the stream as the shell gets it (origin: the run's start)
    tail(m, sink.state(), sink);
    const s = streamOf(sink.writes, 1000, sink.starts), at = (fr.soundAt! - 1000) / CLOCKS_PER_MS;
    expect(s.starts).toContain(at);
    const divOf = (ev: SoundStream['events']) => { const d = ev.filter(e => e.port === 0x42); const out: number[] = []; for (let i = 0; i + 1 < d.length; i += 2) out.push(d[i].v | (d[i + 1].v << 8)); return out; };
    const t5 = table(st, 5).filter(([, d]) => d).map(([, d]) => d), t6 = table(st, 6).filter(([, d]) => d).map(([, d]) => d);
    expect(divOf(s.events.filter(e => e.ms < at))).toEqual(t5);
    expect(divOf(s.events.filter(e => e.ms >= at))).toEqual(t6);
    // the speaker: played whole (null control) both sounds sound; with the drop only sound 5 does
    const render = (drop: boolean) => { const sp = new PcSpeaker(); sp.load(s); if (drop) sp.drop(at); const n = Math.ceil(((s.events[s.events.length - 1].ms + 100) / 1000) * 8000); const L = new Float32Array(n), R = new Float32Array(n); sp.render(L, R, 8000); return L; };
    const whole = render(false), cut = render(true), k = Math.floor((at / 1000) * 8000);
    expect(whole.slice(k).some(x => x !== 0)).toBe(true);
    expect(cut.slice(k + 8).every(x => x === 0)).toBe(true);
    expect(Array.from(cut.slice(0, k - 8))).toEqual(Array.from(whole.slice(0, k - 8)));
  });

  it('V (volume 0x49F2, from the image) mutes and unmutes: a bump makes no sound while muted', () => {
    const st = fresh(7);
    const bump = () => {
      for (let i = 0; i < 8; i++) {
        const ev = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward', polls: 100 }]);
        if (ev.some(e => e.what === 'blocked')) return st.sound!.events.filter(e => e.port === 0x61 && (e.v & 3) === 3).length;
        Mm1Engine.step(st, [{ kind: 'turn', dir: 'right', polls: 100 }]);
      }
      throw new Error('no wall');
    };
    expect(bump()).toBeGreaterThan(0);                       // null control: the bump sounds
    Mm1Engine.step(st, [{ kind: 'key', key: 0x56, polls: 10 }]);
    expect(st.mem.cs[SOUND.MUTE]).toBe(1);
    expect(bump()).toBe(0);
    Mm1Engine.step(st, [{ kind: 'key', key: 0x56, polls: 10 }]);
    expect(st.mem.cs[SOUND.MUTE]).toBe(0);
    expect(bump()).toBeGreaterThan(0);
  });

  it('the battle\'s Ctrl+A at the command prompt (0x988B) mutes and keeps the flag word; the next other key restores it (0xA22C)', () => {
    let st: Mm1State | null = null;
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = fresh(seed);
      Mm1Engine.step(s, [{ kind: 'encounter' }]);
      for (let i = 0; i < 6 && !(s.mode === 'battle' && s.site === 'command'); i++) Mm1Engine.step(s, [{ kind: 'key', key: 0x41, polls: 5 }]);
      if (s.mode === 'battle' && s.site === 'command') { st = s; break; }
    }
    expect(st).not.toBeNull();
    const word = st!.mem.cs[SOUND.FLAG] & 0;   // the flag is cleared before the word is kept (0x989B), the mute byte as it was
    const mute0 = st!.mem.cs[SOUND.MUTE];
    Mm1Engine.step(st!, [{ kind: 'key', key: 1, polls: 5 }]);
    expect(st!.mem.cs[SOUND.MUTE]).toBe(1);
    expect(st!.mem.cs[SOUND.FLAG]).toBe(0);
    expect(st!.mem.r8(0x2e7e)).toBe(1);
    expect(st!.mem.r16(0x2e7c)).toBe(word | (mute0 << 8));
    expect(st!.sound!.events.filter(e => e.port === 0x61 && (e.v & 3) === 3).length).toBe(0);
    expect(st!.site).toBe('command');
    Mm1Engine.step(st!, [{ kind: 'key', key: 0x42, polls: 5 }]);
    expect(st!.mem.cs[SOUND.MUTE]).toBe(mute0);
    expect(st!.mem.r8(0x2e7e)).toBe(0);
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
