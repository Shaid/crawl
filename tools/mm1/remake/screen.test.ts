/**
 * MM1 engine round 3 (docs/mm1/remake-plan.md): the original-mode screen drawn by the game's own code, the explore keys through `inwait`, character
 * creation from the main menu, and the MM1 adapter / presenter over a real engine state. Retail data only at run time; skips cleanly without it.
 * Checks are structural (which screen regions the game drew, which modes the keys lead to) and replay-exact (a key-by-key event equals one run of the
 * same code with the whole script, picture included); no pixel or text of the retail game is in this file.
 */
import { describe, expect, it, vi } from 'vitest';
import { Mm1Engine, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { Mm1Presenter } from '../../mm-classic/mm1/presenter';
import { commandRows } from '../../mm-classic/mm1/adapter';
import { PLANE } from './video';

vi.setConfig({ testTimeout: 120000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const key = (st: Mm1State, ...ks: (number | string)[]): Mm1Event[] => Mm1Engine.step(st, ks.map(k => ({ kind: 'key' as const, key: typeof k === 'string' ? k.charCodeAt(0) : k })));
const bad = (ev: Mm1Event[]) => ev.filter(e => e.what === 'unmodelled');
/** lit pixels in a region of the screen (any plane) */
function lit(st: Mm1State, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let xb = x0 >> 3; xb < x1 >> 3; xb++) { const o = y * 40 + xb; if (o < PLANE) for (let p = 0; p < 4; p++) if (st.video.planes[p][o]) { n++; break; } }
  return n;
}

describe.skipIf(!have)('MM1 engine round 3: the game\'s own screen (retail data)', () => {
  it('a new game draws the play screen with the game\'s code: view, command list, party lines; the command table parses', () => {
    const st = Mm1Engine.newGame(W(), 3, {});
    expect(Mm1Engine.view(st).mode).toBe('explore');
    expect(lit(st, 0, 0, 240, 128)).toBeGreaterThan(200);        // the view from WALLPIX.DTA (plot + setgraph)
    expect(lit(st, 240, 0, 320, 128)).toBeGreaterThan(100);      // the command list (pcomand)
    expect(lit(st, 0, 136, 320, 200)).toBeGreaterThan(100);      // the party lines (pnames2 / to_ega's bottom copy)
    const rows = commandRows(a => st.mem.r8(a), a => st.mem.r16(a));
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.filter(r => typeof r.key === 'string').length).toBe(6);    // forward, back, two two-line turns
  });

  it('a step redraws the view: the picture changes and stays replay-exact', () => {
    const st = Mm1Engine.newGame(W(), 3, {});
    const before = Buffer.from(st.video.planes[0].subarray(0, 40 * 128));
    Mm1Engine.step(st, [{ kind: 'turn', dir: 'right' }]);
    expect(Buffer.from(st.video.planes[0].subarray(0, 40 * 128)).equals(before)).toBe(false);
    const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
    for (let p = 0; p < 4; p++) expect(Buffer.from(st2.video.planes[p]).equals(Buffer.from(st.video.planes[p]))).toBe(true);
  });

  it('explore keys run the game\'s own dispatch: Q, O, P and a digit open their screens and Esc comes back', () => {
    for (const k of ['Q', 'O', 'P', '1']) {
      const st = Mm1Engine.newGame(W(), 4, {});
      const ev = key(st, k);
      expect(bad(ev), k).toEqual([]);
      expect(Mm1Engine.view(st).mode, k).toBe('event');
      expect(Mm1Engine.view(st).kind, k).toBe('explore');
      const back = key(st, 0x1b, 0x1b, 0x1b);
      expect(bad(back), k).toEqual([]);
      expect(Mm1Engine.view(st).mode, k).toBe('explore');
    }
  });

  it('every letter and digit while exploring runs without leaving the modelled code', () => {
    for (const k of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']) {
      const st = Mm1Engine.newGame(W(), 6, {});
      const ev = [...key(st, k), ...key(st, 0x1b, 0x1b)];
      expect(bad(ev), k).toEqual([]);
    }
  });

  it('the main menu\'s C runs character creation from the image (the class list waits for a key; Esc goes back)', () => {
    const st = Mm1Engine.newGame(W(), 5, { inn: true });
    key(st, 0x1b);                 // the inn -> the main menu
    const ev = key(st, 'C');
    expect(bad(ev)).toEqual([]);
    expect(Mm1Engine.view(st).mode).toBe('event');
    expect(lit(st, 0, 0, 320, 200)).toBeGreaterThan(500);
    expect(bad(key(st, 0x0d, 0x1b))).toEqual([]);
  });

  it('pass 6: a typed name at creation is the game\'s line: a..z upper-cased, punctuation kept, Backspace clears the name, an empty Enter is ignored', () => {
    const st = Mm1Engine.newGame(W(), 5, { inn: true });
    key(st, 0x1b); key(st, 'C');
    // the class / race / alignment / sex choices: digits until the run waits in the name line (`wait_` called from 0x5734)
    for (let i = 0; i < 40 && st.event?.waitAt !== 0x5737; i++) expect(bad(key(st, [0x31, 0x32, 0x33, 0x34, 0x35][i % 5]))).toEqual([]);
    expect(st.event?.waitAt).toBe(0x5737);
    const name = () => Array.from({ length: 15 }, (_, i) => st.mem.r8(0x23ad + i)).filter(b => b).map(b => String.fromCharCode(b)).join('');
    for (const c of 'ab-c') key(st, c);
    expect(name()).toBe('AB-C');
    key(st, 0x08);                                   // Backspace: the whole name goes, the line asks again
    expect(name()).toBe('');
    key(st, 0x0d);                                   // Enter on an empty line: ignored
    expect(st.event?.waitAt).toBe(0x5737);
    for (const c of 'q.r!') key(st, c);
    key(st, 0x7e); key(st, 0x01);                    // ignored by the line
    expect(name()).toBe('Q.R!');
    for (const c of 'zzzzzzzzzzzzzz') key(st, c);   // 4 + 14 > 15: the 15th character ends the line
    expect(name()).toBe('Q.R!ZZZZZZZZZZZ');
    expect(st.event?.waitAt).not.toBe(0x5737);
  });

  it('the presenter shows the screen, the command rows are clickable and send the row\'s command', () => {
    const st = Mm1Engine.newGame(W(), 3, {});
    const p = new Mm1Presenter();
    expect(p.update(st)).toBe(true);
    let px = 0; for (let i = 0; i < p.rgba.length; i += 4) if (p.rgba[i] | p.rgba[i + 1] | p.rgba[i + 2]) px++;
    expect(px).toBeGreaterThan(1000);
    const rows = commandRows(a => st.mem.r8(a), a => st.mem.r16(a));
    const fwd = rows.find(r => r.key === 'forward')!;
    expect(p.clickAction(st, 250, fwd.row * 8 + 3)?.cmd).toEqual({ kind: 'move', dir: 'forward' });
    const q = rows.find(r => r.key === 0x51)!;
    expect(p.clickAction(st, 250, q.row * 8 + 3)?.cmd).toEqual({ kind: 'key', key: 0x51 });
    expect(p.clickAction(st, 100, 60)).toBeNull();
  });

  it('audit 2026-12-13: the encounter and the battle show the game\'s own screen as drawn, with no remake panel over it (the battle driver\'s state)', () => {
    const st = Mm1Engine.newGame(W(), 3, {});
    Mm1Engine.step(st, [{ kind: 'encounter' }]);
    const same = (p: Mm1Presenter) => Buffer.from(p.rgba).equals(Buffer.from(st.video.rgba()));
    let seen = 0;
    for (let i = 0; i < 6 && (st.mode === 'greeting' || st.mode === 'battle'); i++) {
      expect(st.drv, `step ${i}`).toBeDefined();
      const p = new Mm1Presenter();
      p.update(st);
      expect(same(p), `${st.mode} ${i}`).toBe(true);
      seen++;
      key(st, 'A');
    }
    expect(seen).toBeGreaterThan(1);
    // null control: the end of the game keeps its panel, so the picture differs from the video there
    const p = new Mm1Presenter();
    const over = { ...st, mode: 'over' as const, over: 'test', video: st.video } as Mm1State;
    p.update(over);
    expect(Buffer.from(p.rgba).equals(Buffer.from(st.video.rgba()))).toBe(false);
  });

  it('audit 2026-12-13 (mm1-remaster-log-pieces): the text log holds screen lines: pieces on one row join, rows with no letter are left out', () => {
    const st = Mm1Engine.newGame(W(), 3, {});
    const pieces: Mm1Event[] = [];
    const run = (ev: Mm1Event[]) => { pieces.push(...ev.filter(e => e.what === 'text' && e.text.trim())); return ev; };
    run(Mm1Engine.step(st, [{ kind: 'encounter' }]));
    for (let i = 0; i < 6 && (st.mode === 'greeting' || st.mode === 'battle'); i++) run(key(st, 'A'));
    expect(st.lines.length).toBeGreaterThan(3);
    for (const l of st.lines) expect(l, l).toMatch(/[A-Za-z]/);
    // null control: the printed pieces include letterless ones (the order grid), and there are more pieces than log lines
    expect(pieces.some(e => e.what === 'text' && !/[A-Za-z]/.test(e.text))).toBe(true);
    expect(st.lines.length).toBeLessThan(pieces.length);
    // the line being printed survives a save
    const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
    expect(st2.linePend).toEqual(st.linePend);
  });

  it('a save made inside a game screen restores and plays on identically, picture included', () => {
    const st = Mm1Engine.newGame(W(), 8, {});
    key(st, 'Q');
    const st2 = Mm1Engine.restore(W(), Mm1Engine.save(st));
    expect(JSON.stringify(key(st2, 0x1b))).toBe(JSON.stringify(key(st, 0x1b)));
    for (let p = 0; p < 4; p++) expect(Buffer.from(st2.video.planes[p]).equals(Buffer.from(st.video.planes[p]))).toBe(true);
  });
});
