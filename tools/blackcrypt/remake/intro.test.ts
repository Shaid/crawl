import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIntro, introTrace, IntroMachine, IntroTime, IntroClock, type IntroExe } from './intro';
import { effectiveConfig, configFile, cfgFromHex, cfgHex } from './front-view';

// Harness: rules_oracle/vectors_intro.json.gz (make_vectors_intro.py: bcdfq's entry run whole in oracle_intro on the user's bcdfq / bcdfr). The vectors hold hashes and
// counts only; the port reads its tables from the user's bcdfq and the pictures from bcdfr, so the trace tests skip without them. game-rules 31.
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_intro.json.gz'))).toString()) as { cases: { name: string; hz: 50 | 60; press: [number, number][]; trace: string }[] };
const dir = resolve(here, '../../../data/blackcrypt/amiga');
const q = existsSync(`${dir}/bcdfq`) ? new Uint8Array(readFileSync(`${dir}/bcdfq`)) : null;
const r = existsSync(`${dir}/bcdfr`) ? new Uint8Array(readFileSync(`${dir}/bcdfr`)) : null;
const exe: IntroExe | null = q ? parseIntro(q) : null;
const ok = !!(exe && r);
const failing = (patch?: (m: IntroMachine) => void, x: IntroExe = exe!) => (V.cases.some(c => introTrace(x, r!, c.hz, c.press, patch) !== c.trace) ? 1 : 0);

describe('bcdfq intro (the overlay entry), game-rules 31', () => {
  it('the vectors are hashes and counts only', () => {
    for (const c of V.cases) expect(c.trace).toMatch(/^([tTkKmxE][0-9a-f.]*\s?)+$/);
    expect(V.cases.length).toBeGreaterThanOrEqual(16);
    expect(V.cases.some(c => c.trace.endsWith('E'))).toBe(true);           // no click: the plot text waits for ever
    expect(V.cases.filter(c => /x\d+\.\d+$/.test(c.trace)).length).toBeGreaterThanOrEqual(14);
  });
  it('a file that is not the overlay is refused', () => { expect(parseIntro(new Uint8Array(4096))).toBeNull(); });
  it.skipIf(!ok)('the tables read from the user\'s bcdfq add up to bcdfr', () => {
    const n = exe!.chunks.flat().reduce((a, b) => a + b, 0) + exe!.plot;
    expect(n).toBe(r!.length);
    expect(exe!.timers).toEqual([500, 165]);
    expect([exe!.logoCopy, exe!.screenCopy, exe!.musicFade]).toEqual([32000, 48000, 106]);
  });
  it.skipIf(!ok)('every case: each wait, the screen and palette at it, the song start / stop and the return are the entry\'s', () => {
    for (const c of V.cases) expect(introTrace(exe!, r!, c.hz, c.press), c.name).toBe(c.trace);
  });
  it.skipIf(!ok)('null controls: each fails the vectors', () => {
    // the timer counted down one tick less
    expect(failing(m => { const t = m.tick.bind(m); let first = true; m.tick = left => { if (first && m.timer) { first = false; if (left) m.skip = 1; return; } t(left); }; })).toBe(1);
    // the skip flag cleared by a release (the overlay keeps it set)
    expect(failing(m => { m.tick = function (left) { this.skip = left ? 1 : 0; if (this.timer) this.timer--; }; })).toBe(1);
    // the music fade one frame short; the dissolve's pattern words one step late
    expect(failing(undefined, { ...exe!, musicFade: exe!.musicFade - 1 })).toBe(1);
    expect(failing(undefined, { ...exe!, wipePats: exe!.wipePats + 2 })).toBe(1);
  });
  it.skipIf(!ok)('the timer and the music share the CIA-B tick: the logo shows 500 ticks of the song\'s latch after its fade', () => {
    const m = new IntroMachine(exe!, r!), t = new IntroTime(m, 50, () => false);
    const g = m.run(); let y = g.next();
    while (!y.done && m.timer === 0) { t.step(y.value); y = g.next(); }
    const at = t.ticks; while (!y.done && m.timer) { t.step(y.value); y = g.next(); }
    expect(t.ticks - at).toBe(500);
    expect(t.player.latch).toBe(14687);
  });
  it.skipIf(!ok)('real time: the title replaces the logo after its fade and 500 ticks (10.35 s PAL); two clicks on the plot text end it after the music fade', () => {
    const c = new IntroClock(new IntroMachine(exe!, r!), 50); const music: string[] = []; c.onMusic = op => music.push(op);
    let ms = 0, titleAt = -1; const first = c.m.rev;
    const step = (n: number) => { for (let i = 0; i < n; i++) { c.advance(20); ms += 20; if (titleAt < 0 && c.m.up === 0 && c.m.rev !== first && c.m.timer === 0 && ms > 1000) titleAt = ms; } };
    step(500);   // 10 s: the logo is still up
    expect(c.m.timer).toBeGreaterThan(0);
    step(1000);   // 30 s: the plot text waits for a click
    expect(c.done).toBe(false);
    c.press(true); step(2); c.press(false); step(200);   // the plot text's fade out / in
    c.press(true); step(1); c.press(false); step(300);   // the end: fade out, the music fade (106 frames)
    expect(c.done).toBe(true);
    expect(music[0]).toBe('start'); expect(music.filter(m => m === 'fade')).toHaveLength(106); expect(music.at(-1)).toBe('stop');
  });
});

describe('the configuration the remake runs with (game-rules 31.4)', () => {
  const store = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }; };
  it('saved bytes win over the user\'s file, which wins over the defaults; Read finds whichever is there', () => {
    const s = store(), file = Uint8Array.from([1, 2, 3, 4, 5, 6, 1, 0]);
    expect([...effectiveConfig(undefined, null)]).toEqual([0x4d, 0x4c, 0x4f, 0x4e, 0x46, 0x5f, 1, 0]);
    expect([...effectiveConfig(s, file)]).toEqual([...file]);
    const f = configFile(s, file);
    expect(f.read()).toEqual({ open: true, bytes: file });
    expect(f.write(Uint8Array.from([9, 9, 9, 9, 9, 9, 1, 1]))).toEqual({ open: true });
    expect(cfgHex(effectiveConfig(s, file))).toBe('0909090909090101');
    expect(configFile(undefined, null).read()).toEqual({ open: false });
    expect(cfgFromHex('zz')).toBeNull();
  });
});

