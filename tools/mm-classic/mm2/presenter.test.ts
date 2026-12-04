/**
 * The original-mode screen around the harness-verified explore screen: the user's font, the painter's cell geometry, the per-mode overlays (code-read encounter
 * list, provisional popups), the hotspots, and a click resolving to the same action and command as the key. Retail-gated; no retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm2Engine, type Mm2World, type Mm2State } from '../../mm2/remake/engine';
import { retailFiles, haveRetail, RETAIL_DIR } from '../../mm2/remake/node-files';
import { parseAmigaFont } from './font';
import { loadAssets, Mm2Presenter, animFrame, type FetchData } from './presenter';
import { mainScreen } from './screen';
import { composeScreen } from './screens';
import { paintText, W } from './painter';
import { rowsOf } from './grid-hash';
import { parseAnm } from '../../mm2/anm';
import { Mm2Exe } from './exe';
import type { TextScreen } from './textscreen';

const rowsText = (s: TextScreen) => s.cells.map(r => r.map(c => (c ? String.fromCharCode(c.ch) : ' ')).join(''));

const have = haveRetail() && existsSync(resolve(RETAIL_DIR, 'fonts/mm2/8'));
const fetchDisk: FetchData = async n => { const p = resolve(RETAIL_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
let Wd: Mm2World | null = null;
const world = (): Mm2World => (Wd ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);

describe.skipIf(!have)('MM2 original mode: font, painter, overlays, hotspots (retail files)', () => {
  it('the user\'s fonts/mm2/8 parses as the game uses it: 8 x 8, baseline 6, codes 0-127, frame glyphs drawn', () => {
    const f = parseAmigaFont(new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'fonts/mm2/8'))));
    expect([f.ySize, f.xSize, f.baseline, f.loChar, f.hiChar]).toEqual([8, 8, 6, 0, 127]);
    for (const c of [0x01, 0x05, 0x0b, 0x10, 0x41]) expect(f.glyph(c)!.some(b => b !== 0)).toBe(true);
    expect(f.glyph(0x20)!.every(b => b === 0)).toBe(true);
  });

  it('explore: the composed screen is the harnessed main screen; the painter puts cell (0, 0) at pixel (0, 8) and leaves the view window transparent', async () => {
    const a = await loadAssets(fetchDisk);
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, p = new Mm2Presenter(a);
    p.update(st);
    const ui = p.adapter.ui;
    const s = composeScreen({ m: st.mem, exe: a.exe, v: Mm2Engine.view(st), ui, monsterName: () => '' });
    expect(rowsOf(s)).toEqual(rowsOf(mainScreen(st.mem, a.exe, { mode: 0 }).scr));
    const alpha = (x: number, y: number) => p.text[(y * W + x) * 4 + 3];
    expect(alpha(0, 7)).toBe(0); expect(alpha(3, 8)).toBe(255);      // above the 192-row window: nothing; the frame's first cell: drawn
    expect(alpha(100, 60)).toBe(0);                                  // inside the view window
    const t2 = new Uint8ClampedArray(W * 200 * 4); paintText(t2, s, a.font, a.pal);
    expect(Buffer.from(t2).equals(Buffer.from(p.text))).toBe(true);
  });

  it('encounter: the code-read monster list window at (22, 1) with the popup glyphs, one row per group; the options row on the status line', async () => {
    const a = await loadAssets(fetchDisk);
    const st = Mm2Engine.newGame(world(), 5, {}) as Mm2State, p = new Mm2Presenter(a);
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    const v = Mm2Engine.view(st);
    if (v.mode !== 'prompt') return;   // surprised: straight into battle
    p.update(st);
    const s = composeScreen({ m: st.mem, exe: a.exe, v, ui: p.adapter.ui, monsterName: () => '' });
    expect(s.cells[1][22]!.ch).toBe(0x10); expect(s.cells[1][38]!.ch).toBe(0x11);
    const n = Math.min(v.prompt!.monsters.length, 10), more = v.prompt!.count > 10 ? 3 : 0;
    expect(s.cells[n + 2 + more][22]!.ch).toBe(0x12);
    expect(s.cells[17].filter(c => c && c.ch !== 0x20).length).toBeGreaterThan(10);
    expect(p.picture(st)).toEqual({ picture: world().monstersRaw[v.prompt!.monsters[0].id * 26 + 0x15] & 0x7f });
  });

  it('a click on an options label sends what its key sends (B: bash), the party line selects the member, the status key toggles the panel', async () => {
    const a = await loadAssets(fetchDisk);
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, p = new Mm2Presenter(a);
    p.update(st);
    const ids = p.hotspots.map(h => h.id);
    for (const id of ['action:bash', 'action:rest', 'action:unlock', 'action:move.forward', 'action:turn.right', 'action:panel.protect', 'action:view.1', 'action:view.6']) expect(ids).toContain(id);
    const h = p.hotspots.find(x => x.id === 'action:bash')!;
    const byClick = p.clickAction(st, h.c0 * 8 + 4, h.r0 * 8 + 12)!;
    expect(byClick.id).toBe('bash');
    expect(byClick.cmd).toEqual(p.keyAction(st, 'KeyB')!.cmd);
    const party = p.hotspots.find(x => x.id === 'action:view.4')!;
    const pick = p.clickAction(st, party.c0 * 8, party.r0 * 8 + 8)!;
    expect(pick.cmd).toEqual({ kind: 'command', key: 0x34 });   // the character sheet CODE+0x907A, run by the game's routine (game-rules 24.3)
    p.apply(st, pick.id);
    expect(p.adapter.ui.selected).toBe(3);
    p.update(st);
    const key = p.hotspots.find(x => x.id === 'action:panel.protect')!;
    p.apply(st, p.clickAction(st, key.c0 * 8, key.r0 * 8 + 8)!.id);
    expect(p.adapter.ui.panel).toBe('protect');
  });

  it('a typed number (service 126) is the game\'s reader: digits, Backspace and Enter go to the engine as keys; the routine\'s picture echoes them (game-rules 28)', async () => {
    const a = await loadAssets(fetchDisk);
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, p = new Mm2Presenter(a);
    Mm2Engine.step(st, [{ kind: 'visit', service: 'tele' }]);
    expect(Mm2Engine.view(st).service?.need).toBe('line');
    const rows = () => { p.update(st); const s = composeScreen({ m: st.mem, exe: a.exe, v: Mm2Engine.view(st), ui: p.adapter.ui, monsterName: () => '' });
      return s.cells.map(r => r.map(c => (c ? String.fromCharCode(c.ch) : ' ')).join('')); };
    const before = rows();
    const key = (code: string) => { const c = p.apply(st, p.keyAction(st, code)!.id); expect(c).not.toBeNull(); Mm2Engine.step(st, [c!]); };
    expect(p.keyAction(st, 'Digit1')!.cmd).toEqual({ kind: 'svcKey', key: 0x31 });
    key('Digit1'); key('Digit2');
    expect(Mm2Engine.view(st).service?.line?.text).toBe('12');
    // the game's reader echoes the digits on the routine's own screen
    expect(rows().some((r, i) => r.includes('12') && !before[i].includes('12'))).toBe(true);
    key('Backspace'); expect(Mm2Engine.view(st).service?.line?.text).toBe('1');
    key('Digit2'); key('Enter');
    // x = 12 taken: the routine asks y (a new line, empty)
    expect(Mm2Engine.view(st).service?.need).toBe('line');
    expect(Mm2Engine.view(st).service?.line?.text).toBe('');
  });

  it('play audit: the game-over window (CODE+0x14106) draws the executable\'s ten lines at (7, 6); Enter is its only key', async () => {
    const a = await loadAssets(fetchDisk);
    const st = Mm2Engine.newGame(world(), 11, {}) as Mm2State, p = new Mm2Presenter(a);
    Mm2Engine.step(st, [{ kind: 'warp', screen: 53 }, { kind: 'encounter' }]);
    if (st.mode === 'prompt') Mm2Engine.step(st, [{ kind: 'prompt', choice: 'attack' }]);
    for (let r = 0; r < 100 && st.mode === 'battle'; r++) Mm2Engine.step(st, [{ kind: 'round' }]);
    expect(st.mode).toBe('over');
    p.update(st);
    const s = composeScreen({ m: st.mem, exe: a.exe, v: Mm2Engine.view(st), ui: p.adapter.ui, monsterName: () => '' });
    expect(s.cells[6][7]!.ch).toBe(0x10); expect(s.cells[0x11][0x21]!.ch).toBe(0x13);   // the popup corners
    expect(s.cells.slice(7, 17).filter(r => r.slice(8, 33).some(c => c && c.ch > 0x20)).length).toBeGreaterThan(4);
    expect(p.adapter.actions(Mm2Engine.view(st)).map(x => x.keys)).toEqual([['Enter', 'NumpadEnter']]);
    // the window is the routine's own picture (CODE+0x14106 on the interpreter, harness `gameover`, game-rules 29.3); the code-read stand-in draws the same text
    const v = Mm2Engine.view(st);
    expect(v.gameOverGfx?.length).toBeGreaterThan(0);
    const t = composeScreen({ m: st.mem, exe: a.exe, v: { ...v, gameOverGfx: null }, ui: p.adapter.ui, monsterName: () => '' });
    const txt = (sc: typeof s) => sc.cells.slice(6, 18).map(r => r.slice(7, 34).map(c => String.fromCharCode(c?.ch ?? 0x20)).join(''));
    expect(txt(t)).toEqual(txt(s));
    // the frame's pen is the routine's own (the stand-in's frame pen was a guess and differs: the routine's picture is what the view shows)
    expect(s.cells[6][7]!.fg).not.toBe(t.cells[6][7]!.fg);
  });

  it('party lines: the number after "/" is the current hit points (+0x5E), not the maximum (+0x74); the game prints no maximum (game-rules 26.1)', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State;
    Mm2Engine.step(st, [{ kind: 'warp', screen: 53 }, { kind: 'encounter' }]);
    if (st.mode === 'prompt') Mm2Engine.step(st, [{ kind: 'prompt', choice: 'attack' }]);
    for (let r = 0; r < 3 && st.mode === 'battle'; r++) Mm2Engine.step(st, [{ kind: 'round' }]);
    const A = (d: number) => 0x167ffe + d, exe = new Mm2Exe(new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'mm2'))));
    const rows = rowsText(mainScreen(st.mem, exe, { mode: 0 }).scr);
    let hurt = 0;
    for (let i = 0; i < 8; i++) {
      const slot = st.mem.r16(A(-31082) + 2 * i); if (slot === 0xffff) continue;
      const ch = A(-10814) + ((slot << 16) >> 16) * 0x82, cur = st.mem.r16(ch + 0x5e), max = st.mem.r16(ch + 0x74);
      const line = rows[0x13 + (i >> 1)].slice(i & 1 ? 0x14 : 1, i & 1 ? 0x27 : 0x14);
      const shown = Number(/\/(\d+)/.exec(line)![1]);
      expect(shown).toBe(cur);
      if (cur !== max) { hurt++; expect(shown).not.toBe(max); }   // null control: the maximum would disagree here
    }
    expect(hurt).toBeGreaterThan(0);
  });

  it('a monster picture animates through its first sequence block', () => {
    const anm = parseAnm(new Uint8Array(readFileSync(resolve(RETAIL_DIR, '01.anm'))));
    const frames = new Set(Array.from({ length: 200 }, (_, i) => animFrame(anm, i * 50)));
    expect(frames.size).toBeGreaterThan(1);
  });
});
