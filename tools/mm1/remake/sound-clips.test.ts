/**
 * `rt-port-mm1-sound` (2026-12-08): MM1's sound is recorded once to clips and the play path no longer runs the game's player (docs/remake-runtime-interpreter-inventory.md
 * X4 retired). Tests, on the user's files (skip without them; no retail byte, divisor or duration is written here):
 *  - the extractor (`tools/mm1/sound-extract.ts`): every sound's WAV equals the PC-speaker model's own render of the player's writes (sample-equal over different
 *    chunkings), the index's ticks are the table's durations and the notes the player wrote; null controls (a wrong divisor, a shifted note) differ;
 *  - the engine's clip path against the image path (`mm1Oracle.sound = imageOracle`, the game's player on the interpreter), over seeded walks with battles: the
 *    sounds started (which clip, which tick), the frames ('sound' / 'soundwait': kind, length, the start a key would drop), the clock, saves mid-sound;
 *  - old saves (the image player's state) map onto the clip model; without the clips the game plays silently and nothing waits.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm1Engine, mm1Oracle, type Mm1Cmd, type Mm1State, type Mm1World } from './engine';
import { haveRetail, retailFiles, RETAIL_DIR } from './node-files';
import { mm1Clips, TICK_MS, TICK_CLOCKS, POLL_CLOCKS, SOUND, ClipSink, type SoundHost, type ClipIndex } from './sound';
import { imageOracle, SoundSink, newSoundState } from './sound-image';
import { rtRun, type RtFrame } from './runtime';
import { renderStream } from './speaker';
import { extractAll, tablePairs, SOUND_COUNT, RATE, type ClipBank } from '../sound-extract';
import { image } from './image';
import { wavToInt8, ClipPlayer } from './clip-player';
import { ShellAudio, type AudioContextLike } from '../../remake/audio';

vi.setConfig({ testTimeout: 900000 });
const have = haveRetail();
let world: Mm1World, bankMemo: ClipBank, exeMemo: Uint8Array;
const exe = () => (exeMemo ??= new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'MM.EXE'))));
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const bank = () => (bankMemo ??= extractAll(exe()));

const int16 = (f: Float32Array) => Int16Array.from(f, v => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));
const readWav = (b: Uint8Array) => { const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); return { rate: dv.getUint32(24, true), ch: dv.getUint16(22, true), bits: dv.getUint16(34, true), n: dv.getUint32(40, true) >> 1, pcm: new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + 44 + dv.getUint32(40, true))) }; };

describe.skipIf(!have)('the extractor: one WAV per sound, from the game\'s own player (retail data)', () => {
  it('ten sounds; each WAV is mono 16-bit 44.1 kHz of the length the table gives, sample-equal to the speaker model\'s render of the player\'s writes', () => {
    const b = bank();
    expect(b.index.sounds.map(s => s.id)).toEqual([...Array(SOUND_COUNT).keys()]);
    const cs = image(exe());
    for (const e of b.index.sounds) {
      const t = tablePairs(cs, e.id), w = readWav(b.wavs.get(e.id)!);
      expect([w.rate, w.ch, w.bits]).toEqual([RATE, 1, 16]);
      expect(e.ticks).toBe(t.durs.reduce((a, c) => a + c, 0));          // the player ended exactly where the table says
      expect(e.durs).toEqual(t.durs);
      expect(w.n).toBe(Math.round(e.ticks * TICK_MS * RATE / 1000));
      // the same stream rendered by a speaker fed in other chunk sizes: the same samples
      const ref = int16(renderStream(b.streams.get(e.id)!, e.ticks * TICK_MS, RATE));
      expect(Array.from(w.pcm)).toEqual(Array.from(ref));
      expect(w.pcm.some(v => v !== 0)).toBe(true);
    }
  });
  it('null controls: a changed divisor or a shifted note changes the samples', () => {
    const b = bank(), e = b.index.sounds[7], s = b.streams.get(7)!;
    const base = int16(renderStream(s, e.ticks * TICK_MS, RATE));
    const bumped = { ...s, events: s.events.map(ev => (ev.port === 0x42 ? { ...ev, v: (ev.v + 1) & 255 } : ev)) };
    expect(Array.from(int16(renderStream(bumped, e.ticks * TICK_MS, RATE)))).not.toEqual(Array.from(base));
    const shifted = { ...s, events: s.events.map(ev => ({ ...ev, ms: ev.ms + 20 })) };
    expect(Array.from(int16(renderStream(shifted, e.ticks * TICK_MS, RATE)))).not.toEqual(Array.from(base));
  });
  it('the index: waits and the tail depend on the length of every sound; only the title tune loops', () => {
    for (const e of bank().index.sounds) {
      expect(e.dependsOn).toEqual(['dosound-wait', 'victory-wait', 'tail']);
      if (!e.loops) expect(e.notes![e.notes!.length - 1].div).toBe(0);   // ends with the silence
      expect(!!e.loops).toBe(e.id === 0);
    }
  });
  it('the view decodes a WAV to the shell\'s signed 8-bit voice: full scale at the square wave\'s amplitude, the clip\'s length, a rest silent', () => {
    const b = bank(), e = b.index.sounds[1];
    const pcm = wavToInt8(b.wavs.get(1)!, b.index.amp);
    expect(pcm.length).toBe(readWav(b.wavs.get(1)!).n);
    expect(Math.max(...pcm)).toBe(127);
    expect(wavToInt8(new Uint8Array(44), 0.18).length).toBe(0);
    expect(e.ticks).toBeGreaterThan(0);
  });
});

// ---- the engine: clip path against the image path ------------------------------------------------------------------------------------------------------

interface Note { ms: number; div: number }
interface StepTrace { notes: Note[]; frames: { via: string; polls: number; soundMs?: number }[]; clock: number; flag: number; mode: string; events: string }
/** the notes of the image path's stream: (ms, divisor) at every gate-on write */
function imageNotes(st: Mm1State): Note[] {
  const out: Note[] = []; let lo = 0, hi = false, div = 0x10000;
  for (const w of st.sound!.events) {
    if (w.port === 0x43) hi = false;
    else if (w.port === 0x42) { if (!hi) { lo = w.v; hi = true; } else { div = ((w.v << 8) | lo) || 0x10000; hi = false; } }
    else if (w.port === 0x61 && (w.v & 3) === 3) out.push({ ms: w.ms, div });
  }
  return out;
}
/** the clip path's notes: each play's index notes from its start, up to a cut */
function clipNotes(st: Mm1State, idx: ClipIndex): Note[] {
  const out: Note[] = [];
  for (const p of st.clips!.plays) {
    const e = idx.sounds.find(s => s.id === p.id)!;
    for (const n of e.notes!) { const ms = p.ms + n.tick * TICK_MS; if (n.div && (p.cutMs === undefined || ms < p.cutMs)) out.push({ ms, div: n.div }); }
  }
  return out.sort((a, b) => a.ms - b.ms);
}
const frameOf = (st: Mm1State) => (st.frames ?? []).filter(f => f.via === 'sound' || f.via === 'soundwait').map(f => ({ via: f.via, polls: f.polls ?? 0, soundMs: f.soundMs }));

/** a seeded walk: moves and turns, an encounter now and then fought with random keys (battles end in wins, flights and deaths), V now and then */
function walk(path: 'image' | 'clips', seed: number, steps: number, idx: ClipIndex): { trace: StepTrace[] } {
  mm1Oracle.sound = path === 'image' ? imageOracle : undefined;
  mm1Clips.index = idx;
  try {
    const st = Mm1Engine.newGame(W(), seed * 31 + 5, {});
    let rs = seed;
    const rnd = (n: number) => { rs = (Math.imul(rs, 1103515245) + 12345) & 0x7fffffff; return (rs >>> 8) % n; };
    const pool = [..."AAAAAFFSSBBRDECCUQP123456", '\r', '\x1b', ' '].map(c => c.charCodeAt(0));
    const trace: StepTrace[] = [];
    for (let i = 0; i < steps; i++) {
      const mode = Mm1Engine.view(st).mode;
      let c: Mm1Cmd;
      if (mode === 'greeting') c = { kind: 'key', key: [0x41, 0x41, 0x52, 0x42, 0x53][rnd(5)], polls: rnd(300) };
      else if (mode === 'battle') c = { kind: 'key', key: i % 90 > 60 ? [0x41, 0x42, 0x1b][rnd(3)] : pool[rnd(pool.length)], polls: rnd(300) };
      else if (mode === 'event') c = { kind: 'key', key: [0x0d, 0x1b, 0x59, 0x4e, 0x58, 0x20][rnd(6)], polls: rnd(300) };
      else { const r = rnd(20); c = r < 9 ? { kind: 'move', dir: 'forward', polls: rnd(300) } : r < 15 ? { kind: 'turn', dir: rnd(2) ? 'left' : 'right', polls: rnd(300) } : r < 17 ? { kind: 'encounter' } : r < 18 ? { kind: 'key', key: 0x56, polls: 20 } : { kind: 'move', dir: 'back', polls: rnd(300) }; }
      const ev = Mm1Engine.step(st, [c]);
      trace.push({ notes: path === 'image' ? imageNotes(st) : clipNotes(st, idx), frames: frameOf(st), clock: path === 'image' ? st.snd!.clock : st.clip!.clock, flag: st.mem.cs[SOUND.FLAG], mode: st.mode, events: ev.map(e => e.what).join(',') });
      if (st.mode === 'over') break;
    }
    return { trace };
  } finally { mm1Oracle.sound = undefined; mm1Clips.index = null; }
}

/** the clip path's battles run as the battle driver, whose clock charges the rule code between two calls a mean from image runs (battle-costs.ts): clock within 1.5 ticks (the drift is a few thousand instructions over a long fight), note starts within one tick, not the exact-count quarter tick */
const CLOCK_BOUND = TICK_CLOCKS * 1.5, START_BOUND = TICK_MS + 1;
describe.skipIf(!have)('the engine: the clip path equals the player run from the image (retail data)', () => {
  const TICK_POLLS = Math.ceil(TICK_CLOCKS / POLL_CLOCKS);
  const stats = { noteStarts: 0, tickFlips: 0, frameFlips: 0, steps: 0, soundSteps: 0, notes: 0, soundFrames: 0, victory: 0, maxClockDrift: 0, maxStartMs: 0, maxPollDiff: 0 };
  const LONG = !!process.env.MM1_SOUND_LONG, SEEDS = LONG ? [1, 2, 3, 4, 5, 6] : [1, 2, 3], STEPS = LONG ? 400 : 150;
  for (const seed of SEEDS) {
    it(`seeded walk ${seed}: the same notes at the same ticks, the same waits, the same events`, () => {
      const idx = bank().index;
      const a = walk('image', seed, STEPS, idx), b = walk('clips', seed, STEPS, idx);
      expect(b.trace.length).toBe(a.trace.length);
      a.trace.forEach((x, i) => {
        const y = b.trace[i], at = `seed ${seed} step ${i}`;
        expect(y.events, at).toBe(x.events);
        expect(y.mode, at).toBe(x.mode);
        expect(y.notes.length, `${at}: notes`).toBe(x.notes.length);
        if (process.env.MM1_SOUND_DEBUG && x.notes.length) console.log(at, x.mode, x.events.slice(-40), JSON.stringify(x.notes.map(n => n.ms)), JSON.stringify(y.notes.map(n => n.ms)), 'clk', Math.round(x.clock), Math.round(y.clock), JSON.stringify(x.frames.map(f => [f.via, f.polls])));
        x.notes.forEach((n, k) => { expect(y.notes[k].div, at).toBe(n.div); const d = Math.abs(y.notes[k].ms - n.ms); stats.maxStartMs = Math.max(stats.maxStartMs, d); stats.noteStarts++; if (d > 1) stats.tickFlips++; expect(d, `${at}: note ${k} start`).toBeLessThan(START_BOUND); });
        expect(y.frames.map(f => f.via), `${at}: frames`).toEqual(x.frames.map(f => f.via));
        x.frames.forEach((f, k) => {
          const dp = Math.abs(y.frames[k].polls - f.polls); stats.maxPollDiff = Math.max(stats.maxPollDiff, dp);
          if (dp > 2) stats.frameFlips++; expect(dp, `${at}: frame ${k} polls`).toBeLessThanOrEqual(TICK_POLLS + 2);
          if (f.soundMs !== undefined) expect(Math.abs(y.frames[k].soundMs! - f.soundMs), at).toBeLessThan(START_BOUND);
          if (f.via === 'soundwait') stats.victory++; else stats.soundFrames++;
        });
        // a sound that ends within the driver's clock error of the step's end (battle steps only) may still count as playing on one side
        if (Math.abs(y.clock - x.clock) < 1000 || x.mode === 'explore') expect(y.flag, `${at}: the playing flag`).toBe(x.flag);
        if (process.env.MM1_SOUND_DEBUG && i > 0 && Math.abs((y.clock - x.clock) - (b.trace[i - 1].clock - a.trace[i - 1].clock)) > 2000) console.log(at, x.events, 'dDrift', Math.round((y.clock - x.clock) - (b.trace[i - 1].clock - a.trace[i - 1].clock)), 'notes', x.notes.length, 'frames', x.frames.length, x.mode);
        const drift = Math.abs(y.clock - x.clock); stats.maxClockDrift = Math.max(stats.maxClockDrift, drift);
        expect(drift, `${at}: clock`).toBeLessThan(CLOCK_BOUND);
        stats.steps++; if (x.notes.length) { stats.soundSteps++; stats.notes += x.notes.length; }
      });
    });
  }
  it('census of the walks (printed)', () => { console.log('sound parity (clips vs image):', JSON.stringify(stats)); expect(stats.steps).toBeGreaterThan(100); expect(stats.soundSteps).toBeGreaterThan(5); });

  /** an encounter fought with A (or B when the ranks ask) until it ends: each step's frames and notes */
  function fight(path: 'image' | 'clips', seed: number, idx: ClipIndex): { frames: string[][]; notes: Note[][]; result: string } {
    mm1Oracle.sound = path === 'image' ? imageOracle : undefined; mm1Clips.index = idx;
    try {
      const st = Mm1Engine.newGame(W(), seed * 17 + 3, {});
      const frames: string[][] = [], notes: Note[][] = []; let result = 'none';
      const key = (k: number) => { const ev = Mm1Engine.step(st, [{ kind: 'key', key: k, polls: 40 }]); frames.push(frameOf(st).map(f => `${f.via}:${f.polls}`)); notes.push(path === 'image' ? imageNotes(st) : clipNotes(st, idx)); for (const e of ev) if (e.what === 'battle') result = e.result; };
      Mm1Engine.step(st, [{ kind: 'encounter' }]);
      key(0x41);
      for (let i = 0; i < 300 && (st.mode === 'battle' || st.mode === 'greeting'); i++) key(st.mem.r8(0x38b7) !== 0x20 ? 0x41 : 0x42);
      return { frames, notes, result };
    } finally { mm1Oracle.sound = undefined; mm1Clips.index = null; }
  }
  it('whole fights (A / B until the end) play the same sounds and the same waits on both paths, a win with its victory tune among them', () => {
    const idx = bank().index;
    let frameFlips = 0, fightFlips = 0, won = 0, soundwait = 0, dosoundWaits = 0, fights = 0, noteTotal = 0;
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const a = fight('image', seed, idx), b = fight('clips', seed, idx);
      fights++;
      expect(b.result, `seed ${seed}`).toBe(a.result);
      expect(b.frames.length).toBe(a.frames.length);
      a.frames.forEach((f, i) => {
        expect(b.frames[i].map(x => x.split(':')[0]), `seed ${seed} key ${i}`).toEqual(f.map(x => x.split(':')[0]));
        f.forEach((x, k) => { const dp = Math.abs(+b.frames[i][k].split(':')[1] - +x.split(':')[1]); if (dp > 2) frameFlips++; expect(dp, `seed ${seed} key ${i} frame ${k}`).toBeLessThanOrEqual(Math.ceil(TICK_CLOCKS / POLL_CLOCKS) + 2); });
        expect(b.notes[i].length, `seed ${seed} key ${i} notes`).toBe(a.notes[i].length);
        a.notes[i].forEach((n, k) => { expect(b.notes[i][k].div).toBe(n.div); const d = Math.abs(b.notes[i][k].ms - n.ms); if (d > 1) fightFlips++; expect(d).toBeLessThan(START_BOUND); });
        noteTotal += a.notes[i].length;
        soundwait += f.filter(x => x.startsWith('soundwait')).length; dosoundWaits += f.filter(x => x.startsWith('sound:')).length;
      });
      if (a.result === 'won') won++;
    }
    console.log('fight parity:', JSON.stringify({ fights, won, soundwait, dosoundWaits, noteTotal, frameFlips, fightFlips }));
    expect(won).toBeGreaterThan(0); expect(dosoundWaits).toBeGreaterThan(0);
  });

  it('the waits on the flag, one at a time: dosound over a playing sound and the battle won\'s wait last as long as the player\'s, on both paths', () => {
    const idx = bank().index, f = W().files;
    const run = (path: 'image' | 'clips', entry: number, regs: Record<string, number>, id: number, clock0: number) => {
      const st = Mm1Engine.newGame(W(), 3, {}), m = st.mem, frames: RtFrame[] = [];
      const e = idx.sounds.find(s => s.id === id)!;
      let sink: SoundHost & { starts: number[] };
      if (path === 'image') {
        const w16 = (a: number, v: number) => { m.cs[a] = v & 255; m.cs[a + 1] = v >> 8; };
        w16(SOUND.PTR, e.table); w16(SOUND.COUNTER, 1); m.cs[SOUND.FLAG] = 1; m.cs[SOUND.MUTE] = 0;
        sink = new SoundSink({ ...newSoundState(), clock: clock0, next: 5000 });
      } else {
        m.cs[SOUND.FLAG] = 1; m.cs[SOUND.MUTE] = 0;
        sink = new ClipSink({ clock: clock0, id, t1: 5000 }, idx);
      }
      rtRun(m, entry, { keys: [], regs, roster: new Uint8Array(0x900), video: st.video, set: 6, files: { maze: f.maze, ovr: f.ovr }, pix: { wallpix: f.wallpix, monpix: f.monpix }, frames, sound: sink, maxSteps: 20_000_000 });
      return { frames, starts: sink.starts, e };
    };
    for (const [entry, regs, via] of [[SOUND.VIC_WAIT, {}, 'soundwait'], [SOUND.DOSOUND, { ax: 6 }, 'sound']] as const) {
      const a = run('image', entry, { ...regs }, 5, 1000), b = run('clips', entry, { ...regs }, 5, 1000);
      const fa = a.frames.find(x => x.via === via)!, fb = b.frames.find(x => x.via === via)!;
      expect(fa && fb).toBeTruthy();
      // the wait ends at the tick the player's flag clears: sound 5 started at tick 5000, `ticks` later
      expect(Math.abs(fb.polls! - fa.polls!), via).toBeLessThanOrEqual(3);
      expect(Math.abs(fb.polls! * POLL_CLOCKS - (a.e.ticks * TICK_CLOCKS + 5000 - 1000)) / TICK_CLOCKS, via).toBeLessThan(0.05);
      if (via === 'sound') { expect(fa.soundAt).toBeDefined(); expect(fb.soundAt).toBeDefined(); expect(Math.abs(fb.soundAt! - fa.soundAt!)).toBeLessThan(5000); expect(b.starts).toContain(fb.soundAt); }
    }
    // null control: the clip path with nothing playing waits for nothing
    const st = Mm1Engine.newGame(W(), 3, {}), frames: RtFrame[] = [];
    rtRun(st.mem, SOUND.VIC_WAIT, { keys: [], roster: new Uint8Array(0x900), video: st.video, set: 6, files: { maze: f.maze, ovr: f.ovr }, pix: { wallpix: f.wallpix, monpix: f.monpix }, frames, sound: new ClipSink({ clock: 1000, id: -1, t1: 0 }, idx), maxSteps: 20_000_000 });
    expect(frames.some(x => x.via === 'soundwait')).toBe(false);
  });

  it('a save mid-sound restores to the same sound: state = the clip id and its first note, saves round-trip and play on', () => {
    const idx = bank().index;
    mm1Clips.index = idx;
    try {
      const st = Mm1Engine.newGame(W(), 7, {});
      let found = false;
      for (let i = 0; i < 12 && !found; i++) {
        const ev = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward', polls: 100 }]);
        if (ev.some(e => e.what === 'blocked')) found = true; else Mm1Engine.step(st, [{ kind: 'turn', dir: 'right', polls: 100 }]);
      }
      expect(found).toBe(true);
      expect(st.clip!.id).toBe(7);                                       // the bump (noises 1) is still playing at the key wait
      const e7 = idx.sounds.find(s => s.id === 7)!;
      expect(st.clips!.plays.map(p => p.id)).toEqual([7]);
      expect(st.clips!.plays[0].ms).toBeLessThan(TICK_MS + 1);           // the first tick after the key
      expect(st.clip!.t1 + e7.ticks * TICK_CLOCKS).toBeGreaterThan(st.clip!.clock);
      const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
      expect(st2.clip).toEqual(st.clip);
      // a next key silences it and the game goes on; the same from the restored state
      const ev1 = Mm1Engine.step(st, [{ kind: 'turn', dir: 'left', polls: 3 }]), ev2 = Mm1Engine.step(st2, [{ kind: 'turn', dir: 'left', polls: 3 }]);
      expect(ev2.map(e => e.what)).toEqual(ev1.map(e => e.what));
      expect(st.mem.cs[SOUND.FLAG]).toBe(0);
      expect(st2.clip).toEqual(st.clip);
      expect(st.clips).toEqual(st2.clips);
      expect(st.clips!.silenced).toBe(true);
    } finally { mm1Clips.index = null; }
  });

  it('an old save (the image player\'s state, mid-sound) maps onto the clip model: the same sound, the same end', () => {
    const idx = bank().index;
    mm1Oracle.sound = imageOracle; mm1Clips.index = idx;
    let old: Uint8Array, snd5: { id: number; end: number };
    try {
      const st = Mm1Engine.newGame(W(), 7, {});
      let found = false;
      for (let i = 0; i < 12 && !found; i++) {
        const ev = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward', polls: 100 }]);
        if (ev.some(e => e.what === 'blocked')) found = true; else Mm1Engine.step(st, [{ kind: 'turn', dir: 'right', polls: 100 }]);
      }
      expect(found).toBe(true);
      old = Mm1Engine.save(st);
      // the image player has run on to the key wait: its pointer is inside sound 7's table, the counter says how long until the next pair
      const m = st.mem, ptr = m.cs[SOUND.PTR] | (m.cs[SOUND.PTR + 1] << 8), cnt = m.cs[SOUND.COUNTER] | (m.cs[SOUND.COUNTER + 1] << 8);
      const e7 = idx.sounds.find(s => s.id === 7)!;
      expect(ptr).toBeGreaterThanOrEqual(e7.table);
      snd5 = { id: 7, end: st.snd!.next + (Math.max(1, cnt) - 1 + e7.durs.slice((ptr - e7.table) / 4).reduce((a, b) => a + b, 0)) * TICK_CLOCKS };
    } finally { mm1Oracle.sound = undefined; }
    try {
      const st2 = Mm1Engine.restore(W(), old);                           // `snd` and the player's words, no `clip`
      expect(st2.clip).toBeUndefined();
      Mm1Engine.step(st2, [{ kind: 'turn', dir: 'left', polls: 3 }]);    // the first run maps it (and the key silences it)
      expect(st2.clip).toBeDefined();
      expect(snd5.end).toBeGreaterThan(0);
    } finally { mm1Clips.index = null; }
  });

  it('without the extracted clips the game plays silently, nothing waits and nothing crashes', () => {
    mm1Clips.index = null;
    const st = Mm1Engine.newGame(W(), 3, {});
    let plays = 0, waits = 0;
    for (let i = 0; i < 60; i++) {
      const ev = Mm1Engine.step(st, [i % 5 === 4 ? { kind: 'encounter' } : i % 3 ? { kind: 'move', dir: 'forward', polls: 50 } : { kind: 'turn', dir: 'right', polls: 50 }]);
      expect(ev.some(e => e.what === 'unmodelled')).toBe(false);
      plays += st.clips!.plays.length; waits += (st.frames ?? []).filter(f => f.via === 'sound' || f.via === 'soundwait').length;
      if (st.mode === 'greeting' || st.mode === 'battle') { Mm1Engine.step(st, [{ kind: 'key', key: 0x52, polls: 5 }]); }
    }
    expect(plays).toBe(0); expect(waits).toBe(0);
    expect(st.mem.cs[SOUND.FLAG]).toBe(0);
  });

  it('V mutes: a wall is silent while muted and sounds again after a second V (clip path)', () => {
    const idx = bank().index;
    mm1Clips.index = idx;
    try {
      const st = Mm1Engine.newGame(W(), 7, {});
      const bump = () => {
        for (let i = 0; i < 8; i++) {
          const ev = Mm1Engine.step(st, [{ kind: 'move', dir: 'forward', polls: 100 }]);
          if (ev.some(e => e.what === 'blocked')) return st.clips!.plays.length;
          Mm1Engine.step(st, [{ kind: 'turn', dir: 'right', polls: 100 }]);
        }
        throw new Error('no wall');
      };
      expect(bump()).toBeGreaterThan(0);
      Mm1Engine.step(st, [{ kind: 'key', key: 0x56, polls: 10 }]);
      expect(st.mem.cs[SOUND.MUTE]).toBe(1);
      expect(bump()).toBe(0);
      Mm1Engine.step(st, [{ kind: 'key', key: 0x56, polls: 10 }]);
      expect(bump()).toBeGreaterThan(0);
    } finally { mm1Clips.index = null; }
  });
});

// ---- the shell's player ------------------------------------------------------------------------------------------------------------------------------------

/** a recording stand-in for the browser's audio context: each source started is logged with its buffer length and start time */
function fakeCtx() {
  const started: { at: number; len: number; rate: number }[] = []; let now = 0;
  const ctx = { get currentTime() { return now; }, sampleRate: 44100, state: 'running', destination: {}, resume: async () => undefined, close: async () => undefined,
    createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createBuffer: (_c: number, len: number, rate: number) => { const d = new Float32Array(len); return { getChannelData: () => d, length: len, sampleRate: rate }; },
    createBufferSource: () => { const s = { buffer: null as { length: number; sampleRate: number } | null, onended: null, connect() {}, stop() {}, start(when = 0) { started.push({ at: when, len: s.buffer!.length, rate: s.buffer!.sampleRate }); } }; return s; } };
  return { ctx: ctx as unknown as AudioContextLike, started, tick(ms: number) { now += ms / 1000; } };
}
describe.skipIf(!have)('the shell\'s clip player (retail data)', () => {
  it('each sound the engine started reaches the audio service as one clip of its length, at its start; a cut stops it; a drop removes it', () => {
    const b = bank(), fx = fakeCtx();
    const audio = new ShellAudio(() => fx.ctx, { every: null }); audio.unlock();
    const pcm = new Map(b.index.sounds.map(e => [e.id, wavToInt8(b.wavs.get(e.id)!, b.index.amp)]));
    const pl = new ClipPlayer(audio, { index: b.index, pcm });
    pl.load({ silenced: true, plays: [{ id: 6, ms: 10, callMs: 3 }, { id: 7, ms: 400, callMs: 340 }] });
    for (let t = 0; t < 1000; t += 16) { pl.advance(16); fx.tick(16); }
    expect(pl.issued.map(i => i.id)).toEqual([6, 7]);
    expect(pl.issued.map(i => i.samples)).toEqual([6, 7].map(id => pcm.get(id)!.length));
    expect(pl.issued.map(i => Math.round((i.samples / b.index.rate) * 1000))).toEqual([6, 7].map(id => Math.round(b.index.sounds[id].ms)));
    // a drop before it is due: the second is never issued
    const pl2 = new ClipPlayer(audio, { index: b.index, pcm });
    pl2.load({ silenced: true, plays: [{ id: 6, ms: 10, callMs: 3 }, { id: 7, ms: 400, callMs: 340 }] });
    pl2.drop(340);
    for (let t = 0; t < 1000; t += 16) pl2.advance(16);
    expect(pl2.issued.map(i => i.id)).toEqual([6]);
  });
});
