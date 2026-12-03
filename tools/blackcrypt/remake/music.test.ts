/**
 * The MED player port (music.ts) against the game's own player run in musashi (rules_oracle/oracle_ending.c mode `paula`, make_vectors_music.py -> vectors_music.json.gz):
 * every Paula / DMACON / CIA write, in order, per tick, per fade frame, at the start and the stop (game-rules section 30).
 *   synth   synthetic modules (committed, no retail bytes): full traces, run always.
 *   retail  the user's bcdfu / bcdfq modules: per-tag hashes, skipped without data/.
 * Plus the Paula renderer and the stream source on hand-made register writes, and the epilogue's cue ranges from the port.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MedPlayer, MusicTimeline, Paula, BcMusic, musicFile, fmtWrite, type PaulaWrite } from './music';
import { SONG_C_CUES, SONG_C_LOOP } from './ending';

const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_music.json.gz'))).toString()) as {
  retail: { name: string; file: 'bcdfu' | 'bcdfq'; args: string; hashes: string }[];
  synth: { name: string; hz: 50 | 60; ticks: number; flags: string; module: string; trace: string }[] };
const dataDir = resolve(here, '../../../data/blackcrypt/amiga');
const load = (n: string) => (existsSync(resolve(dataDir, n)) ? new Uint8Array(readFileSync(resolve(dataDir, n))) : null);
const U = load('bcdfu'), Q = load('bcdfq');
const MU = U ? musicFile(U, 'bcdfu') : null, MQ = Q ? musicFile(Q, 'bcdfq') : null;
const SLOT_C = 0x1a1a0;

interface Seg { off: number; n: number; fade: boolean; stop: boolean }
type Variant = { player?: (p: MedPlayer) => void; line?: (l: MusicTimeline) => void };
/** the harness's tags for a chain of segments, from the port */
function portTrace(chip: Uint8Array, hz: 50 | 60, segs: Seg[], v: Variant = {}): string {
  const p = new MedPlayer(chip, hz), line = new MusicTimeline(p);
  v.player?.(p); v.line?.(line);
  const out: string[] = [];
  let tickN = 0;
  const tag = (t: string) => out.push(`${t}:${p.take().map(fmtWrite).join(',')}`);
  const tick = () => { line.tick(); tag(String(++tickN)); };
  for (const s of segs) {
    line.start(s.off); tag('S');
    for (let k = 0; k < s.n; k++) tick();
    if (s.fade) {
      tag('F');
      for (let f = 1; f <= 106; f++) { line.nextFrame(() => tag(String(++tickN))); p.fadeFrame(); tag(`f${f}`); }
    }
    if (s.stop) { p.stop(); tag('X'); }
  }
  return out.join(' ');
}
const fnv = (s: string) => { let h = 2166136261; for (const b of new TextEncoder().encode(s)) h = Math.imul(h ^ b, 16777619) >>> 0; return h; };
const hashes = (trace: string) => trace.split(' ').map(t => `${t.split(':', 1)[0]}:${fnv(t).toString(16).padStart(8, '0')}`).join(' ');
/** "u 50 1:1600:fs 4:240:s" -> hz and segments on the file's songs */
function parseArgs(args: string, songs: Record<string, number>): { hz: 50 | 60; segs: Seg[] } {
  const [, hz, ...rest] = args.split(' ');
  const pick: Record<string, string> = { 1: 'A', 3: 'B', 4: 'C' };
  return { hz: +hz as 50 | 60, segs: rest.map(r => { const [s, n, f = ''] = r.split(':'); return { off: songs[pick[s]] ?? songs.title, n: +n, fade: f.includes('f'), stop: f.includes('s') }; }) };
}
function synthChip(c: (typeof V.synth)[number]): Uint8Array {
  const m = Uint8Array.from(Buffer.from(c.module, 'base64'));
  const chip = new Uint8Array(SLOT_C + m.length); chip.set(m, SLOT_C); return chip;
}
const synthSegs = (c: (typeof V.synth)[number]): Seg[] => [{ off: SLOT_C, n: c.ticks, fade: c.flags.includes('f'), stop: c.flags.includes('s') }];

describe('the MED player port: synthetic modules (harness, no retail data)', () => {
  it('the vectors: 16 modules, every effect command used, more than four tracks in some', () => {
    expect(V.synth.length).toBe(16);
    const cmds = new Set<number>();
    for (const c of V.synth) {
      const m = Buffer.from(c.module, 'base64'), L = (o: number) => m.readUInt32BE(o);
      const nb = m.readUInt16BE(0x34 + 0x1f8);
      for (let b = 0; b < nb; b++) { const bp = L(L(0x10) + 4 * b), nt = m[bp], nl = m[bp + 1] + 1; for (let k = 0; k < nt * nl; k++) cmds.add(m[bp + 2 + 3 * k + 1] & 15); }
    }
    expect([...cmds].sort((a, b) => a - b)).toEqual([...Array(16).keys()]);
  });
  it('every Paula / DMACON / CIA write of every tick, fade frame, start and stop is the game player\'s', () => {
    for (const c of V.synth) {
      const got = portTrace(synthChip(c), c.hz, synthSegs(c)).split(' '), want = c.trace.split(' ');
      const i = got.findIndex((t, k) => t !== want[k]);
      expect(i === -1 && got.length === want.length ? 'equal' : `${c.name}: first difference at tag ${i}: ${got[i]?.slice(0, 200)} vs ${want[i]?.slice(0, 200)}`).toBe('equal');
    }
  });
  const differs = (v: Variant) => V.synth.filter(c => portTrace(synthChip(c), c.hz, synthSegs(c), v) !== c.trace).length;
  it('null control: the effects one tick late (arpeggio phase, F1 / F2 / F3 retrigger, slides on tick 0) disagrees', () => {
    expect(differs({ player: p => { const q = p as unknown as { effects(d3: number, a4: number): void }; const e = q.effects.bind(p); q.effects = (d3, a4) => e((d3 + 1) & 0xff, a4); } })).toBeGreaterThan(8);
  });
  it('null control: a fade of 1 per frame instead of 2 disagrees', () => {
    expect(differs({ player: p => { const f = p.fadeFrame.bind(p); let odd = false; p.fadeFrame = () => { odd = !odd; if (odd) f(); else { const w = p.writes.length; f(); p.writes.length = w; } }; } })).toBeGreaterThan(0);
  });
  it('null control: a tempo change taking effect at once (no CIA latch reload delay) disagrees', () => {
    expect(differs({ line: l => { l.tick = function (this: MusicTimeline) { this.t = this.nextTick; this.ticks++; this.player.tick(); this.nextTick = this.t + this.player.latch * this.hz; }; } })).toBeGreaterThan(0);
  });
});

describe('the MED player port: the user\'s modules (harness)', () => {
  it('the retail vectors are hashes only', () => {
    for (const r of V.retail) expect(r.hashes).toMatch(/^([A-Zf0-9]+:[0-9a-f]{8} ?)+$/);
  });
  it.skipIf(!MU || !MQ)('the songs are found in both files; bcdfq\'s title module is bcdfu\'s song B byte for byte', () => {
    expect(Object.keys(MU!.songs)).toEqual(['A', 'B', 'C']);
    const len = (f: { chip: Uint8Array }, o: number) => new DataView(f.chip.buffer, f.chip.byteOffset).getUint32(o + 4);
    const b = MU!.chip.subarray(MU!.songs.B, MU!.songs.B + len(MU!, MU!.songs.B)), t = MQ!.chip.subarray(MQ!.songs.title, MQ!.songs.title + len(MQ!, MQ!.songs.title));
    expect(b.length).toBe(t.length); expect(Buffer.compare(Buffer.from(b), Buffer.from(t))).toBe(0);
  });
  it.skipIf(!MU || !MQ)('songs A, B, C alone and chained with the fades and stops, PAL and NTSC, and bcdfq\'s title: every tag\'s writes hash equal', () => {
    for (const r of V.retail) {
      const f = r.file === 'bcdfq' ? MQ! : MU!;
      const { hz, segs } = parseArgs(r.args, f.songs);
      const got = hashes(portTrace(f.chip, hz, segs)).split(' '), want = r.hashes.split(' ');
      const i = got.findIndex((t, k) => t !== want[k]);
      expect(i === -1 && got.length === want.length ? 'equal' : `${r.name}: first difference at ${want[i]}`).toBe('equal');
    }
  });
  it.skipIf(!MU)('the epilogue\'s cue: track 3\'s command byte under the port is 0x0F in exactly SONG_C_CUES of every 324-tick loop (game-rules 24.2)', () => {
    const p = new MedPlayer(MU!.chip, 50); p.start(MU!.songs.C);
    const up: number[] = [];
    for (let k = 0; k < 2 * SONG_C_LOOP; k++) { p.tick(); if (p.cueByte === 0x0f) up.push(k); }
    const inCue = (k: number) => SONG_C_CUES.some(([a, b]) => k % SONG_C_LOOP >= a && k % SONG_C_LOOP < b);
    expect(up.length).toBe(2 * SONG_C_CUES.reduce((s, [a, b]) => s + b - a, 0));
    expect(up.every(inCue)).toBe(true);
    expect(p.latch).toBe(31333);
  });
});

describe('Paula (renderer)', () => {
  const W = (r: number, v: number): PaulaWrite => ({ k: 'w', r, v });
  it('DMA on starts the latched sample, the latches written after it are the loop, DMA off stops; channels 0 / 3 left, 1 / 2 right; volume bit 6 = 64', () => {
    const chip = new Uint8Array(64); for (let i = 0; i < 8; i++) chip[16 + i] = 64; for (let i = 0; i < 4; i++) chip[32 + i] = 0xc0;   // 8 bytes at +64, then 4 at -64
    const p = new Paula(chip, 50); p.filters = false;
    [{ k: 'lc', ch: 1, v: 16 } as PaulaWrite, W(0xb4, 4), W(0xb6, 3546895 / 8000), W(0xb8, 0x40), W(0x96, 0x8002), { k: 'lc', ch: 1, v: 32 } as PaulaWrite, W(0xb4, 2)].forEach(w => p.write(w));
    const l = new Float32Array(24), r = new Float32Array(24);
    p.render(l, r, 0, 24, 8000);
    expect(Array.from(l).every(x => x === 0)).toBe(true);
    expect(Array.from(r.slice(0, 8))).toEqual(Array(8).fill(Math.fround(0.25 * 0.9)));      // 64 x 64 / (128 x 64) / 2 (two channels a side), 0.9 headroom
    expect(Array.from(r.slice(8, 12))).toEqual(Array(4).fill(Math.fround(-0.25 * 0.9)));   // the loop: the latches written after the start
    expect(Array.from(r.slice(12, 16))).toEqual(Array(4).fill(Math.fround(-0.25 * 0.9)));
    p.write(W(0x96, 0x0002)); p.render(l, r, 0, 4, 8000);
    expect(Array.from(r.slice(0, 4))).toEqual([0, 0, 0, 0]);
    p.write({ k: 'b', r: 0xb9, v: 0x20 }); p.write(W(0x96, 0x8002)); p.render(l, r, 0, 2, 8000);
    expect(r[0]).toBeCloseTo(-0.125 * 0.9, 6);   // a byte write to AUDxVOL's low byte: volume 32; DMA restarted from the current latches (the loop)
  });
  it('the LED filter is a low-pass while on (led 0); off passes more of a high tone', () => {
    const chip = new Uint8Array(8); chip.set([127, 127, 0x81, 0x81], 0);
    const energy = (led: number) => {
      const p = new Paula(chip, 50); p.write({ k: 'led', v: led });
      [{ k: 'lc', ch: 0, v: 0 } as PaulaWrite, W(0xa4, 2), W(0xa6, 124), W(0xa8, 64), W(0x96, 0x8001)].forEach(w => p.write(w));
      const l = new Float32Array(4800), r = new Float32Array(4800); p.render(l, r, 0, 4800, 48000);
      return l.slice(1000).reduce((s, x) => s + x * x, 0);
    };
    expect(energy(0)).toBeLessThan(energy(1) * 0.5);
  });
});

describe('BcMusic (the stream source)', () => {
  const c = V.synth[1];
  it('posted start / fade / stop drive the player at their vertical blanks; the render is deterministic and silent after the stop', () => {
    const mk = () => { const m = new BcMusic(synthChip(c), 50); m.post({ at: 0, op: 'start', off: SLOT_C }); for (let f = 0; f < 20; f++) m.post({ at: 100 + f, op: 'fade' }); m.post({ at: 150, op: 'stop' }); return m; };
    const a = mk(), b = mk();
    const L = new Float32Array(48000 * 4), R = new Float32Array(48000 * 4), L2 = new Float32Array(L.length), R2 = new Float32Array(L.length);
    a.render(L, R, 48000);
    for (let i = 0; i < 4; i++) b.render(L2.subarray(i * 48000, (i + 1) * 48000), R2.subarray(i * 48000, (i + 1) * 48000), 48000);
    expect(Array.from(L2)).toEqual(Array.from(L));
    expect(L.slice(0, 48000).some(x => x !== 0) || R.slice(0, 48000).some(x => x !== 0)).toBe(true);
    expect(a.player.trackVolume(0)).toBeLessThan(256);
    expect(a.log).toEqual([`start ${SLOT_C.toString(16)} @0`, 'stop @150']);
    expect(L.slice(48000 * 3.2).every(x => Math.abs(x) < 1e-3)).toBe(true);
  });
  it('an audio start that lags the title\'s clock catches up silently (the music stays with the picture)', () => {
    const m = new BcMusic(synthChip(c), 50); m.post({ at: 0, op: 'start', off: SLOT_C });
    m.syncTo(500);   // 10 s of picture before the audio could start
    m.render(new Float32Array(480), new Float32Array(480), 48000);
    expect(m.pos).toBeGreaterThanOrEqual(500);
    expect(m.line.ticks).toBeGreaterThan(200);
  });
  it('a stopped picture (the title\'s clock no longer advancing) holds the music: silence, no ticks, until the clock moves on', () => {
    const m = new BcMusic(synthChip(c), 50); m.post({ at: 0, op: 'start', off: SLOT_C });
    m.syncTo(10);
    const L = new Float32Array(48000), R = new Float32Array(48000);
    m.render(L, R, 48000);
    const t = m.line.ticks;
    m.render(L, R, 48000);
    expect(m.line.ticks).toBe(t); expect(L.every(x => x === 0)).toBe(true);
    m.syncTo(100); m.render(L, R, 48000); expect(m.line.ticks).toBeGreaterThan(t);
  });
  it('one second of stream runs the CIA timeline\'s ticks (not one per frame): as many as the timeline alone', () => {
    const m = new BcMusic(synthChip(c), 50); m.post({ at: 0, op: 'start', off: SLOT_C });
    m.render(new Float32Array(48000), new Float32Array(48000), 48000);
    const ref = new MusicTimeline(new MedPlayer(synthChip(c), 50)); ref.start(SLOT_C); ref.runTo(50 * ref.E);
    expect(m.line.ticks).toBe(ref.ticks);
    expect(ref.ticks).not.toBe(50);
  });
});
