import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EndingPlayer, EndingClock, endingTrace, endingFilesOk, SONG_C_CUES, SONG_C_LOOP, MUSIC_TICK_MS, type EndingFiles } from './ending';

// Harness: rules_oracle/vectors_ending.json.gz (make_vectors_ending.py: the bcdfu overlay's whole main routine in musashi on the user's bcdfu / bcdfv; the MED song start and
// player tick run for real). The vectors hold hashes and counts only; the port needs the user's two files, so the trace tests skip without them. game-rules 24.
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_ending.json.gz'))).toString()) as {
  cases: { name: string; hz: 50 | 60; press: [number, number, string][]; trace: string }[]; music: { song: string; start: number; hz: number; ticks: number; trace: string }[] };
const dataDir = resolve(here, '../../../data/blackcrypt/amiga');
const files: Partial<EndingFiles> = existsSync(resolve(dataDir, 'bcdfu')) && existsSync(resolve(dataDir, 'bcdfv'))
  ? { bcdfu: new Uint8Array(readFileSync(resolve(dataDir, 'bcdfu'))), bcdfv: new Uint8Array(readFileSync(resolve(dataDir, 'bcdfv'))) } : {};
const have = endingFilesOk(files);
const F = files as EndingFiles;
const ranges = (c: { press: [number, number, string][] }) => c.press.map(([a, b]) => [a, b] as [number, number]);
/** a trace with the port patched (a null control): the patch gets the player before it runs */
function patchedTrace(c: (typeof V.cases)[number], patch: (p: Record<string, unknown>) => void): string {
  const proto = EndingPlayer.prototype as unknown as Record<string, unknown>;
  const saved = { ...Object.fromEntries(Object.getOwnPropertyNames(proto).map(k => [k, proto[k]])) };
  patch(proto);
  try { return endingTrace(F, c.hz, ranges(c), 200000); } finally { for (const [k, v] of Object.entries(saved)) proto[k] = v; }
}

describe('the epilogue overlay (bcdfu), game-rules 24', () => {
  it('the vectors are hashes and counts only', () => {
    for (const c of V.cases) expect(c.trace).toMatch(/^([tTbBmcx][0-9a-f.]*\s?)+$/);
    expect(V.cases.length).toBeGreaterThanOrEqual(10);
  });
  it.skipIf(!have)('every input script: the waits, the screen and the palette at each wait, the music calls and cues are the overlay\'s', () => {
    for (const c of V.cases) expect(endingTrace(F, c.hz, ranges(c)), c.name).toBe(c.trace);
  });
  it.skipIf(!have)('null control: the ruin keeping plane 4 (the old extractor\'s reading) disagrees', () => {
    const c = V.cases[0];
    const t = patchedTrace(c, p => { const clear = p.clear as (this: unknown, a: number, n: number) => void; p.clear = function (this: unknown, a: number, n: number) { if (a !== 0x7d00) clear.call(this, a, n); }; });
    expect(t).not.toBe(c.trace);
  });
  it.skipIf(!have)('null control: two frames per typed character instead of three disagrees', () => {
    const c = V.cases[0];
    const t = patchedTrace(c, p => {
      p.type = function* (this: { f: EndingFiles; glyph(c: number, r: number, ch: number): void; tof(): Generator }, off: number) {
        const u = this.f.bcdfu; let q = 0x24 + off;
        for (;;) { const col0 = u[q++]; if (col0 & 0x80) return; const row = u[q++]; let col = col0; for (let ch = u[q++]; ch !== 0; ch = u[q++]) { this.glyph(col, row, ch); col++; yield* this.tof(); yield* this.tof(); } }
      };
    });
    expect(t).not.toBe(c.trace);
  });
  it.skipIf(!have)('null control: a dissolve without the 4 x 4 pattern (whole rows copied) disagrees', () => {
    const c = V.cases[0];
    const t = patchedTrace(c, p => { const set = p.setBlit as (this: unknown, r: Record<string, number>) => void; p.setBlit = function (this: unknown, r: Record<string, number>) { set.call(this, r.con0 === 0x07ca ? { ...r, adat: 0xffff } : r); }; });
    expect(t).not.toBe(c.trace);
  });
  it.skipIf(!have)('null control: a vertical-blank handler that never sets the click flag disagrees on a clicking script', () => {
    const c = V.cases.find(k => k.name.startsWith('right button'))!;
    const t = patchedTrace(c, p => { p.irq = function (this: { vbn: number; timer: number }) { this.vbn++; if (this.timer) this.timer = (this.timer - 1) & 0xffff; }; });
    expect(t).not.toBe(c.trace);
  });
  it('the music: song C\'s cue ranges and tick period are the player\'s (both regions); songs A and B carry no cue', () => {
    for (const m of V.music) {
      const toks = m.trace.split(' ');
      const timer = +toks[0].slice(1);
      if (m.song !== 'C') { expect(toks.slice(1).every(t => t.endsWith(':0'))).toBe(true); continue; }
      expect(timer / (m.hz === 50 ? 709.379 : 715.909)).toBeCloseTo(MUSIC_TICK_MS[m.hz === 50 ? 'PAL' : 'NTSC'], 6);
      const ch = toks.slice(1).filter(t => !t.startsWith('T')).map(t => t.split(':')).map(([k, v]) => [+k, parseInt(v, 16)] as [number, number]);
      const cues: [number, number][] = [];
      ch.forEach(([k, v], i) => { if (v === 0xf) cues.push([k, i + 1 < ch.length ? ch[i + 1][0] : m.ticks]); });
      expect(cues.filter(([a]) => a < SONG_C_LOOP)).toEqual(SONG_C_CUES);
      expect(cues.filter(([a]) => a >= SONG_C_LOOP && a < 2 * SONG_C_LOOP).map(([a, b]) => [a - SONG_C_LOOP, b - SONG_C_LOOP])).toEqual(SONG_C_CUES);
    }
  });
});

describe('the real-time driver (remake)', () => {
  it('the cue wait ends inside a cue range and never inside a gap', () => {
    const P = MUSIC_TICK_MS.PAL;
    for (let vb = 0; vb < 600; vb += 7) {
      const n = EndingClock.cueWait(vb, 20, P), t = (vb + n) * 20, cur = Math.floor(t / P) - 1;
      const m = cur % SONG_C_LOOP;
      expect(cur >= 0 && SONG_C_CUES.some(([a, b]) => m >= a && m < b), `vb ${vb} n ${n}`).toBe(true);
      if (n > 0) { const t0 = (vb + n - 1) * 20, c0 = Math.floor(t0 / P) - 1; expect(c0 < 0 || !SONG_C_CUES.some(([a, b]) => c0 % SONG_C_LOOP >= a && c0 % SONG_C_LOOP < b)).toBe(true); }
    }
  });
  it.skipIf(!have)('a run in real time: one click per page reaches the end; no click stops at the last wait', () => {
    const k = new EndingClock(F, 'PAL');
    for (let ms = 0; ms < 20 * 60 * 1000 && !k.done; ms += 20) { k.held = (ms / 20) % 400 < 2; k.advance(20); }
    expect(k.done).toBe(true);
    const idle = new EndingClock(F, 'PAL');
    for (let ms = 0; ms < 6 * 60 * 1000; ms += 20) idle.advance(20);
    expect(idle.done).toBe(false);
    expect(idle.player.shown).toBe(1);
  });
});
