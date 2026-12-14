/**
 * `mm1-remake-title-intro` (game-rules section 16): the title sequence.
 *   1. the ports (tools/mm1/screen.ts `gettitle`, `titlescr`, `demoHead` / `demoPage` / `demoNext`) against the routines run from the user's MM.EXE on the
 *      interpreter (test oracle only) with only the file layer `readscr_` and `machdelay` stubbed: whole DS / CS, the four planes, the back buffer, the shape
 *      buffers, the map mask, the stub calls and the instruction count equal; `titlescr`'s screen after every ring (its `call 0xDE75`) and each demo page
 *      at its `machdelay` equal. Null controls: the map mask ignored, a page's delay answered with another key.
 *   2. the engine: a new game with `title` stops before the tune, `wait` draws the rings as frames and starts sound 0, a key opens the demo (timed pages),
 *      Esc in the demo or at the title goes to the main menu; saves inside the title restore and play on identically; `?intro=0`'s options skip it.
 * The copy protection `start_` calls after its first `titlescr` is never run: the oracle runs the three routines alone.
 * Needs the user's files (data/mm1/dosega with SCREEN0..9); skips without them. No retail byte or text is in this file.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { StubDef } from '../x86.ts';
import { imageFetch } from '../ovr.ts';
import { x86Video } from './runtime.ts';
import { Mm1Video, BACK_SEG, SHP_SEGS, PLANE } from './video.ts';
import { Mm1Mem, image } from './image.ts';
import { Scr, egaSetup, startUp, readScrMem } from '../screen.ts';
import { Mm1Engine, type Mm1State, type Mm1World, type Mm1Cmd } from './engine.ts';
import { haveRetail, retailFiles } from './node-files.ts';
import { mm1Clips, type ClipIndex } from './sound.ts';
import { TITLE_FILES } from './title.ts';
import { Mm1Presenter } from '../../mm-classic/mm1/presenter.ts';
import { Mm1Remaster } from '../../mm-classic/mm1/remaster.ts';
import { ClipPlayer, LoopSource } from './clip-player.ts';
import type { ShellAudio, StreamSource } from '../../remake/audio.ts';

vi.setConfig({ testTimeout: 600000 });
const DATA = 'data/mm1/dosega';
const have = haveRetail() && TITLE_FILES.every(n => existsSync(`${DATA}/${n}`));
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const exe = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)) : new Uint8Array(0);
const files = new Map<string, Uint8Array>(have ? TITLE_FILES.map(n => [n, new Uint8Array(readFileSync(`${DATA}/${n}`))]) : []);
const nameAt = (m: Mm1Mem) => { let s = ''; for (let a = 0x90ba; a < 0x90ca && m.r8(a); a++) s += String.fromCharCode(m.r8(a)); return s.toUpperCase(); };
const planes = (v: Mm1Video) => { const o = new Uint8Array(4 * PLANE); for (let p = 0; p < 4; p++) o.set(v.planes[p].subarray(0, PLANE), p * PLANE); return sha1(o); };

function baseMem(): Mm1Mem { const m = Mm1Mem.fromImage(image(exe)); egaSetup(m, { back: BACK_SEG, shp: SHP_SEGS }); startUp(m); return m; }
function same(a: { m: Mm1Mem; v: Mm1Video }, b: { m: Mm1Mem; v: Mm1Video }): string[] {
  const bad: string[] = [];
  if (sha1(a.m.ds.subarray(0, 0xf000)) !== sha1(b.m.ds.subarray(0, 0xf000))) bad.push('ds');
  if (sha1(a.m.cs) !== sha1(b.m.cs)) bad.push('cs');
  for (let p = 0; p < 4; p++) if (sha1(a.v.planes[p]) !== sha1(b.v.planes[p])) bad.push(`plane ${p}`);
  if (sha1(a.v.back) !== sha1(b.v.back)) bad.push('back');
  a.v.shp.forEach((x, i) => { if (sha1(x) !== sha1(b.v.shp[i])) bad.push(`shp ${i}`); });
  if (a.v.mapMask !== b.v.mapMask) bad.push('mask');
  return bad;
}
/** the routine at `entry` on the interpreter: `readscr_` and `machdelay` stubbed (the file layer; the delay answers from `keys`, the screen grabbed there),
 *  `titlescr`'s rings grabbed at 0xDE75 */
function oracle(m: Mm1Mem, v: Mm1Video, entry: number, keys: number[] = []) {
  const grabs: string[] = [];
  const stubs = new Map<number, StubDef>([
    [0x2c3, { name: 'readscr', args: x => [x.mem.r8(0x90c0)], fn: x => readScrMem(x.mem, files.get(nameAt(x.mem as Mm1Mem))!) }],
    [0x661, { name: 'machdelay', args: x => [x.ax], fn: x => { grabs.push(planes(v)); x.ax = keys.shift() ?? 0; } }],
  ]);
  const x = x86Video(m, imageFetch(a => m.cs[a]), stubs, [], v, undefined, new Map([[0xde75, () => grabs.push(planes(v))]]));
  x.run(entry, 50_000_000);
  return { x, grabs };
}
function port(m: Mm1Mem, v: Mm1Video, f: (s: Scr) => void) {
  const grabs: string[] = [];
  const calls: [string, number[]][] = [];
  const s = new Scr({ m, seg: v.seg, out: v.out, calls, screen: n => files.get(n), ring: () => grabs.push(planes(v)) });
  f(s);
  return { s, grabs, calls };
}
/** the port's `demo` with a key script: head, the pages, each `machdelay` answered from `keys` (0 = none) */
function demoPort(s: Scr, v: Mm1Video, keys: number[], grabs: string[]): number {
  s.demoHead(); s.demoPage();
  for (;;) {
    grabs.push(planes(v));
    const r = s.demoNext(keys.shift() ?? 0);
    if (r === 'esc') return 0x1b;
    if (r === 'end') return 0;
  }
}

describe.skipIf(!have)('title routines: ports equal the routines run from the image', () => {
  it('gettitle, then titlescr four times (both pictures twice): state, rings and steps equal', () => {
    const ma = baseMem(), va = new Mm1Video(), mb = baseMem(), vb = new Mm1Video();
    const o = oracle(ma, va, 0xdc8c), p = port(mb, vb, s => s.gettitle());
    expect(same({ m: ma, v: va }, { m: mb, v: vb })).toEqual([]);
    expect(p.s.n).toBe(o.x.steps);
    expect(p.calls).toEqual(o.x.calls);
    expect(sha1(vb.shp[0].subarray(0, 0x8200))).not.toBe(sha1(new Uint8Array(0x8200)));
    for (let i = 0; i < 4; i++) {
      const a = oracle(ma, va, 0xdce3), b = port(mb, vb, s => s.titlescr());
      expect(same({ m: ma, v: va }, { m: mb, v: vb }), `titlescr ${i}`).toEqual([]);
      expect(b.s.n, `steps ${i}`).toBe(a.x.steps);
      expect(b.grabs.length).toBe(19);
      expect(b.grabs, `rings ${i}`).toEqual(a.grabs);
      expect(new Set(b.grabs).size).toBeGreaterThan(10);
    }
  });
  it('null control: titlescr with the map mask ignored differs', () => {
    const m = baseMem(), v = new Mm1Video();
    port(m, v, s => s.gettitle());
    const ma = m.clone(), va = v.clone(), mb = m.clone(), vb = v.clone();
    oracle(ma, va, 0xdce3);
    vb.wrongMask = true;
    port(mb, vb, s => s.titlescr());
    expect(same({ m: ma, v: va }, { m: mb, v: vb })).not.toEqual([]);
  });
  for (const [label, keys] of [['no key', []], ['a key on page 3', [0, 0, 0x41]], ['Esc on page 5', [0, 0, 0, 0, 0x1b]], ['Esc on the last page', [0, 0, 0, 0, 0, 0, 0, 0x1b]]] as [string, number[]][]) {
    it(`demo (${label}): every page at its delay, the end state, AL and steps equal`, () => {
      const m = baseMem(), v = new Mm1Video();
      port(m, v, s => { s.gettitle(); s.titlescr(); });
      const ma = m.clone(), va = v.clone(), mb = m.clone(), vb = v.clone();
      const o = oracle(ma, va, 0xde8f, [...keys]);
      const grabs: string[] = [];
      const p = port(mb, vb, s => { (s as unknown as { al: number }).al = demoPort(s, vb, [...keys], grabs); });
      expect(same({ m: ma, v: va }, { m: mb, v: vb })).toEqual([]);
      expect(p.s.n).toBe(o.x.steps);
      expect(grabs).toEqual(o.grabs);
      expect((p.s as unknown as { al: number }).al).toBe(o.x.ax & 0xff);
      expect(p.calls.filter(c => c[0] === 'readscr')).toEqual(o.x.calls.filter(c => c[0] === 'readscr'));
      if (!keys.includes(0x1b)) expect(grabs.length).toBe(8);
    });
  }
  it('null control: a page answered with Esc instead of no key ends the demo early', () => {
    const m = baseMem(), v = new Mm1Video();
    port(m, v, s => { s.gettitle(); s.titlescr(); });
    const ma = m.clone(), va = v.clone(), mb = m.clone(), vb = v.clone();
    const o = oracle(ma, va, 0xde8f, []);
    const grabs: string[] = [];
    port(mb, vb, s => demoPort(s, vb, [0, 0x1b], grabs));
    expect(grabs.length).toBeLessThan(o.grabs.length);
    expect(same({ m: ma, v: va }, { m: mb, v: vb })).not.toEqual([]);
  });
});

// ---------------------------------------------------------------- the engine

let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const step = (st: Mm1State, c: Mm1Cmd) => Mm1Engine.step(st, [c]);
/** a made-up clip index (no retail data): sound 0 loops, as the extractor marks the title tune */
const FAKE: ClipIndex = { version: 1, rate: 8000, amp: 0.1, tickClocks: 262144, clocksPerMs: 4770, tickMs: 262144 / 4770,
  sounds: [{ id: 0, file: '000.wav', ticks: 20, ms: 20 * 262144 / 4770, table: 0, durs: [1, 1, 18], loops: true, loopPair: 2, loopFromTick: 2, dependsOn: [] }] };

describe.skipIf(!have)('engine: the title before the main menu', () => {
  it('new game with the title: start, rings as frames, the tune, the demo pages (timed), back to the title, Esc to the main menu', () => {
    mm1Clips.index = FAKE;
    try {
      const st = Mm1Engine.newGame(W(), 3, { menu: true, title: true });
      expect(st.title?.phase).toBe('start');
      expect(Mm1Engine.view(st).kind).toBe('title');
      expect(Mm1Engine.view(st).timed).toBe(0);
      step(st, { kind: 'wait' });
      expect(st.title?.phase).toBe('title');
      expect(st.frames!.filter(f => f.via === 'title').length).toBe(20);
      expect(st.clips!.plays.map(p => p.id)).toEqual([0]);
      expect(st.clips!.silenced).toBe(false);
      const pic1 = planes(st.video);
      step(st, { kind: 'wait' });
      expect(planes(st.video)).not.toBe(pic1);           // the other picture
      expect(st.clips!.plays).toEqual([]);                // the tune plays on: nothing new, nothing silenced
      expect(st.clips!.silenced).toBe(false);
      step(st, { kind: 'key', key: 0x41 });
      expect(st.title?.phase).toBe('demo');
      expect(Mm1Engine.view(st).timed).toBe(1000);
      const pages = new Set<string>([planes(st.video)]);
      for (let i = 0; i < 7; i++) { step(st, { kind: 'wait' }); expect(st.title?.phase).toBe('demo'); pages.add(planes(st.video)); }
      expect(pages.size).toBe(8);
      step(st, { kind: 'wait' });
      expect(st.title?.phase).toBe('title');
      expect(st.clip?.id).toBe(0);                        // the tune is still playing
      step(st, { kind: 'key', key: 0x1b });
      expect(st.title).toBeUndefined();
      expect(st.clips!.silenced).toBe(true);
      expect(st.clip?.id).toBe(-1);
      expect(Mm1Engine.view(st).kind).toBe('menu');
      expect(Mm1Engine.view(st).timed).toBeUndefined();
    } finally { mm1Clips.index = null; }
  });
  it('Esc during the demo and a key at the first poll; the main menu equals the one a new game without the title starts at (but for the title\'s own bytes)', () => {
    const a = Mm1Engine.newGame(W(), 4, { menu: true, title: true });
    step(a, { kind: 'key', key: 0x20 });                // a key before the first poll: the tune, a titlescr, then the demo
    expect(a.title?.phase).toBe('demo');
    step(a, { kind: 'wait' });
    step(a, { kind: 'key', key: 0x1b });
    expect(a.title).toBeUndefined();
    const b = Mm1Engine.newGame(W(), 4, { menu: true });
    expect(Mm1Engine.view(a).kind).toBe(Mm1Engine.view(b).kind);
    expect(a.event?.waitAt).toBe(b.event?.waitAt);
    // the same key at both menus leads to the same screen kind
    step(a, { kind: 'key', key: 0x31 }); step(b, { kind: 'key', key: 0x31 });
    expect(Mm1Engine.view(a).kind).toBe(Mm1Engine.view(b).kind);
  });
  it('a save inside the title (title and demo) restores and plays on identically', () => {
    for (const keys of [[], [0x41], [0x41, -1, -1]]) {
      const st = Mm1Engine.newGame(W(), 5, { menu: true, title: true });
      step(st, { kind: 'wait' });
      for (const k of keys) step(st, k < 0 ? { kind: 'wait' } : { kind: 'key', key: k });
      const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
      for (const c of [{ kind: 'wait' }, { kind: 'key', key: 0x42 }, { kind: 'wait' }, { kind: 'key', key: 0x1b }] as Mm1Cmd[]) {
        expect(JSON.stringify(step(st2, c))).toBe(JSON.stringify(step(st, c)));
        expect(planes(st2.video)).toBe(planes(st.video));
        expect(st2.title).toEqual(st.title);
      }
    }
  });
  it('without the title option (?intro=0) a new game starts at the main menu as before; a wait outside the title does nothing', () => {
    const st = Mm1Engine.newGame(W(), 3, { menu: true });
    expect(st.title).toBeUndefined();
    expect(Mm1Engine.view(st).kind).toBe('menu');
    const before = planes(st.video);
    expect(step(st, { kind: 'wait' })).toEqual([]);
    expect(planes(st.video)).toBe(before);
  });
  it('the presenter sends `wait` when a timed wait is due (title at once after its rings, a demo page after its delay); the remaster\'s title buttons work while it draws', () => {
    const st = Mm1Engine.newGame(W(), 6, { menu: true, title: true });
    const p = new Mm1Presenter();
    p.advance(st, 0);
    expect(p.due(st, 0)).toEqual({ kind: 'wait' });
    expect(p.due(st, 1000)).toBeNull();                   // once per tick
    step(st, { kind: 'wait' });
    p.advance(st, 0);
    expect(p.playing).toBe(true);                          // the rings
    expect(p.due(st, 100)).toBeNull();
    // the remaster: during the rings a click on a title button keeps the key for the next poll; the buttons are listed actions
    const rem = new Mm1Remaster(p);
    const regions = rem.compose(st).regions.map(r => r.id);
    expect(regions).toContain('action:key.Space');
    expect(regions).toContain('action:key.Esc');
    const b = rem.compose(st).regions.find(r => r.id === 'action:key.Esc')!;
    rem.pointer(st, { type: 'down', x: b.x + 2, y: b.y + 2, button: 'left' });
    const out = rem.pointer(st, { type: 'up', x: b.x + 2, y: b.y + 2, button: 'left' });
    expect(out.pend).toBe('Escape');
    p.keyDuring(out.pend!);
    while (p.playing) p.advance(st, 1e6);
    expect(p.takePending()).toBe('Escape');
    expect(p.keyAction(st, 'Escape')?.cmd).toEqual({ kind: 'key', key: 0x1b });
    // a demo page: nothing before its delay, `wait` after
    step(st, { kind: 'key', key: 0x41 });
    p.skip(); p.advance(st, 0); p.skip();
    expect(p.due(st, 0)).toBeNull();
    expect(p.due(st, 1000 * p.msPerUnit * 0.5)).toBeNull();
    expect(p.due(st, 1000 * p.msPerUnit * 0.6)).toEqual({ kind: 'wait' });
    // null control: outside the title nothing is due
    const m = Mm1Engine.newGame(W(), 6, { menu: true });
    expect(new Mm1Presenter().due(m, 1e9)).toBeNull();
  });
});

describe('the title tune loops in the shell (synthetic clip, no retail data)', () => {
  it('LoopSource: the silence before it, one pass, then the part from the loop point, for ever', () => {
    const pcm = Int8Array.from({ length: 10 }, (_, i) => i * 10);
    const src = new LoopSource(pcm, 1000, 4, 1, 3);
    const l = new Float32Array(30), r = new Float32Array(30);
    src.render(l, r, 1000);
    const got = Array.from(l, v => Math.round(v * 128));
    expect(got).toEqual([0, 0, 0, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 40, 50, 60, 70, 80, 90, 40, 50, 60, 70, 80, 90, 40, 50, 60, 70, 80]);
    expect(Array.from(r)).toEqual(Array.from(l));
  });
  it('the player streams a looping clip and stops it at a cut (a new step that silenced it); a step that silenced nothing leaves it playing', () => {
    const streams: { src: StreamSource; stopped: boolean }[] = [];
    const audio = { play: () => ({}), stop: () => undefined, busy: () => false,
      stream: (src: StreamSource) => { const h = { src, stopped: false }; streams.push(h); return { stop() { h.stopped = true; }, get active() { return !h.stopped; }, scheduled: 0 }; } } as unknown as ShellAudio;
    const pl = new ClipPlayer(audio, { index: FAKE, pcm: new Map([[0, new Int8Array(100).fill(5)]]) });
    pl.load({ silenced: false, plays: [{ id: 0, ms: 20, callMs: 0 }] });
    pl.advance(16);
    expect(streams.length).toBe(1);
    expect(pl.looping).toBe(true);
    for (let i = 0; i < 100; i++) pl.advance(16);
    expect(streams[0].stopped).toBe(false);
    pl.load({ silenced: true, plays: [] });
    expect(streams[0].stopped).toBe(true);
    expect(pl.looping).toBe(false);
  });
});
