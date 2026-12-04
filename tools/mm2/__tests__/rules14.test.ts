/**
 * Sound (game-rules section 23): the audio start-up CODE+0x7070 / 0x766E, a sound CODE+0x6FB8 (through CODE+0x77AA / 0x76AC / 0x738C / 0x7532) and the title tune
 * OVL+0x2AC0(0) run WHOLE in the oracle (`rules_oracle/rules16.py`, units `sndinit` / `sndplay` / `sndtune`; synthetic tables and scripts). The port must read only
 * what the game read, write the same bytes and issue the same audio.device requests between the same Delay(1) ticks. With the user's executable the retail
 * sounds and the tune are checked against hashes of the game's request streams (`sndretail-hash`, `sndtune-hash`: no retail byte is committed), through the
 * remake's own player (`remake/sound.ts` `Mm2Sound`).
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { type SndOpts, soundInit, waveInit, playSound, playTune } from '../rules14.ts';
import { Mm2Sound, Mm2Mixer, recordingIo, type SndEvent } from '../remake/sound.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hash = (calls: unknown) => createHash('sha1').update(JSON.stringify(calls)).digest('hex').slice(0, 16);
const gz = (n: string) => JSON.parse(gunzipSync(readFileSync(resolve('tools/mm2/rules_oracle/vectors', n))).toString('utf8'));

function initRun(v: any) {
  const m = new StrictMem(v.init, v.wpre), calls: unknown[] = [];
  const addr = [v.base, v.wave];
  let p = 0;
  const io = {
    alloc: (size: number, flags: number) => { calls.push(['alloc', size, flags]); return addr.shift()!; },
    port: (name: number) => { calls.push(['port', name >= 0x100000 ? name - 0x100000 : name]); return 0x3d0000 + 0x40 * ++p; },
    open: () => { calls.push(['open']); return 0; },
  };
  soundInit(m, io); waveInit(m, io);
  return { m, calls };
}
/** a sound or tune vector replayed: the keys and CheckIO answers the routine got are the ones its log shows */
function playRun(v: any, which: 'play' | 'tune', o: SndOpts = {}) {
  const m = new StrictMem(v.init, v.wpre);
  const keys = v.calls.filter((c: any) => c[0] === 'poll').map((c: any) => c[1]);
  const checks = v.calls.filter((c: any) => c[0] === 'check').map((c: any) => c[2]);
  const io = recordingIo(m, () => v.base, () => v.wave, keys, checks);
  let err: unknown = null;
  try { if (which === 'play') playSound(m, io, v.id, o); else playTune(m, io, o); } catch (e) { err = e; }
  return { m, calls: io.log, err };
}
const agrees = (v: any, which: 'play' | 'tune', o: SndOpts = {}) => { const r = playRun(v, which, o); return !r.err && same(r.calls, v.calls) && same(r.m.changes(), v.fin); };

describe('MM2 sound against the game (game-rules 23)', () => {
  it('the audio start-up CODE+0x7070 and the wave CODE+0x766E: footprint and calls', () => {
    const V = load('sndinit');
    expect(V.length).toBeGreaterThan(2);
    for (const v of V) { const r = initRun(v); expect(r.calls).toEqual(v.calls); expect(r.m.changes()).toEqual(v.fin); }
  });
  const P = load('sndplay');
  it('a sound CODE+0x6FB8: footprint, requests, ticks, polls (synthetic tables and scripts)', () => {
    expect(P.length).toBeGreaterThan(100);
    for (const v of P) { const r = playRun(v, 'play'); if (r.err) throw r.err; expect(r.calls).toEqual(v.calls); expect(r.m.changes()).toEqual(v.fin); }
  }, 120_000);
  it('the vectors cover every request, both switches, a key stop and a done CheckIO', () => {
    const kinds = new Set(P.flatMap((v: any) => v.calls.map((c: any) => c[0])));
    for (const k of ['pervol', 'finish', 'write', 'check', 'wait', 'tick', 'poll', 'flush']) expect(kinds.has(k), k).toBe(true);
    expect(P.some((v: any) => v.calls.some((c: any) => c[0] === 'poll' && c[1]))).toBe(true);
    expect(P.some((v: any) => v.calls.some((c: any) => c[0] === 'check' && c[2]))).toBe(true);
    expect(P.some((v: any) => v.id < 10 && !v.calls.length)).toBe(true);   // switched off
  });
  const T = load('sndtune');
  it('the title tune OVL+0x2AC0(0): footprint, requests, ticks, polls (synthetic tune)', () => {
    expect(T.length).toBeGreaterThan(5);
    for (const v of T) { const r = playRun(v, 'tune'); if (r.err) throw r.err; expect(r.calls).toEqual(v.calls); expect(r.m.changes()).toEqual(v.fin); }
  }, 120_000);
  const bad = (o: SndOpts) => P.filter((v: any) => !agrees(v, 'play', o)).length;
  it('null control: no volume decay disagrees', () => { expect(bad({ noDecay: true })).toBeGreaterThan(0); });
  it('null control: voices 0 / 1 at the note itself disagree', () => { expect(bad({ noOctaveDown: true })).toBeGreaterThan(0); });
  it('null control: a new write for every note (no PERVOL) disagrees', () => { expect(bad({ alwaysWrite: true })).toBeGreaterThan(0); });

  it.skipIf(!have)('the retail sounds and the tune through the remake player match the game\'s request streams (hashes)', () => {
    const exe = new Uint8Array(readFileSync(EXE));
    const rows = gz('sndretail-hash.json.gz');
    expect(rows.length).toBe(400);
    for (const r of rows) {
      const s = new Mm2Sound(exe);
      for (const [n, d] of r.prior) s.note(n, d);
      const keys = new Array(40).fill(0); if (r.abort !== null) keys[r.abort] = r.key || 0x20;
      const calls = s.sound(r.id, { sounds: 1, step: 1 }, keys);
      expect(hash(calls), `sound ${r.id} abort ${r.abort}`).toBe(r.hash);
    }
    for (const r of gz('sndtune-hash.json.gz')) {
      const s = new Mm2Sound(exe);
      for (const [n, d] of r.prior) s.note(n, d);
      const keys = new Array(120).fill(0); if (r.abort !== null) keys[r.abort] = r.key || 0x20;
      const io = recordingIo(s.m, () => s.base, () => s.wave, keys);
      playTune(s.m, io);
      expect(hash(io.log), `tune abort ${r.abort}`).toBe(r.hash);
    }
  });
  it.skipIf(!have)('the player\'s wave is the game\'s sawtooth and its decimated copies', () => {
    const s = new Mm2Sound(new Uint8Array(readFileSync(EXE)));
    const w = s.waveBytes();
    for (let i = 0; i < 256; i++) expect(w[i]).toBe(((i << 24) >> 24));
    expect(w[256 + 1]).toBe(2); expect(w[384 + 1]).toBe(4); expect(w[504 + 3]).toBe(((192 << 24) >> 24));
  });
});

describe('MM2 mixer (code / hyp: audio.device semantics)', () => {
  const wave = new Int8Array(1024); for (let i = 0; i < 256; i++) wave[i] = (i << 24) >> 24;
  const write = (unit: number, period: number, vol: number): SndEvent => ['write', 5, 3, 0x11, unit, 0, 256, period, vol, 0];
  it('a write plays on the voices of its unit mask, ticks pace the stream, FINISH and volume 0 silence', () => {
    const mx = new Mm2Mixer(wave);
    mx.push([write(1, 428, 32), ['tick'], ['pervol', 1, 428, 0], ['tick']]);
    const n = 960, l = new Float32Array(n), r = new Float32Array(n);
    mx.render(l, r, 48000);   // the first tick: 960 samples at 48 kHz
    expect(l.some(x => x !== 0)).toBe(true); expect(r.every(x => x === 0)).toBe(true);
    mx.render(l, r, 48000);   // the second: volume 0
    expect(l.every(x => x === 0)).toBe(true);
    mx.push([write(2, 428, 20), ['tick'], ['finish', 2]]);
    mx.render(l, r, 48000);
    expect(r.some(x => x !== 0)).toBe(true);
    mx.render(l, r, 48000);
    expect(r.every(x => x === 0)).toBe(true);
    expect(mx.busy).toBe(false);
  });
  it('the period sets the pitch (one 256-byte cycle at period 428 is about 32 Hz)', () => {
    const mx = new Mm2Mixer(wave, { gain: 1 });
    mx.push([write(1, 428, 64), ...new Array(50).fill(['tick'])]);
    const n = 48000, l = new Float32Array(n), r = new Float32Array(n);
    mx.render(l, r, 48000);
    let wraps = 0; for (let i = 1; i < n; i++) if (l[i] - l[i - 1] < -1) wraps++;   // the wave jumps from +127 to -128 once a cycle
    expect(Math.abs(wraps - 32)).toBeLessThanOrEqual(2);
  });
});
