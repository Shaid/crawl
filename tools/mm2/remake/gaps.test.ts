/**
 * Game-rules 25 in the engine: the explore routines' host calls applied (25.1), the message line of search and rest drawn by the game (25.2), the 3D view and
 * M's auto-map from the game's own routines (25.4, 25.5). The routines' agreement with the game is rules16.test.ts (Unicorn vectors); here the engine's use.
 * Needs the user's files; without them the file skips.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm2Engine, viewPicture, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail, RETAIL_DIR } from './node-files';
import { GfxPages } from '../cpu';
import { charPtr } from '../rules';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const row = (gfx: unknown[] | null | undefined, r: number) => { if (!gfx) return 0; const p = new GfxPages(); p.replay(gfx as never); return p.pages[0][r].filter(c => c && c.ch > 0x20).length; };

/** the party's cleric (member 4 of the new game) with the eighth-level clerical spell 4 known, SP, gems and spell level 9 */
function caster(st: Mm2State) {
  const ch = charPtr(st.mem, 3), n = 43;
  st.mem.w8(ch + 0x51 + (n >> 3), st.mem.r8(ch + 0x51 + (n >> 3)) | (1 << (n & 7)));
  st.mem.w16(ch + 0x58, 200); st.mem.w16(ch + 0x5a, 200); st.mem.w8(ch + 114, 9); st.mem.w16(ch + 0x5c, 50);
}
/** member 4's sheet, C(ast), level 8, number 4, Return, then the town key */
const CAST = [0x43, 0x38, 0x34, 0x0d];

describe.skipIf(!have)('game-rules 25 in the engine', () => {
  it('25.1: a screen change cast from the sheet goes through the map loader inside the routine; the engine takes the new screen; a save mid-command agrees', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State; caster(st);
    run(st, { kind: 'command', key: 0x34 });
    for (const k of CAST) run(st, { kind: 'cmdKey', key: k });
    expect(st.mode).toBe('command');
    const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
    const ev = run(st, { kind: 'cmdKey', key: 0x32 }), ev2 = run(st2, { kind: 'cmdKey', key: 0x32 });
    expect(ev.some(e => e.what === 'command-error')).toBe(false);
    const go = ev.find(e => e.what === 'command-goto') as { screen: number } | undefined;
    expect(go?.screen).toBe(1);
    expect(st.screen).toBe(1);
    expect(st.mode).toBe('explore');
    expect(st.mem.r8(g(-31218))).toBe(1);
    expect(Buffer.from(st2.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
    expect(st2.screen).toBe(st.screen);
    expect(ev2.map(e => e.what)).toEqual(ev.map(e => e.what));
  });
  it('25.1 null control: Esc at the town key leaves the screen', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State; caster(st);
    run(st, { kind: 'command', key: 0x34 });
    for (const k of [...CAST, 0x1b, 0x1b, 0x1b]) if (st.mode === 'command') run(st, { kind: 'cmdKey', key: k });
    expect(st.screen).toBe(0);
    expect(st.mem.r8(g(-31218))).toBe(0);
  });

  it('25.2: search finding nothing and rest put the game\'s own message on the message line (row 17) until the next command', () => {
    for (const kind of ['search', 'rest'] as const) {
      const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
      run(st, { kind });
      const v = Mm2Engine.view(st);
      expect(v.line, kind).toBeTruthy();
      expect(row(v.line, 17), kind).toBeGreaterThan(5);
      run(st, { kind: 'turn', by: 1 });
      expect(Mm2Engine.view(st).line ?? null, kind).toBeNull();
    }
  });

  it('25.4: the view is the game\'s redraw: ground and sky clips first, the files are the user\'s .32 pictures, turning changes the clips', () => {
    const lists: string[] = [];
    for (const screen of [0, 1, 11, 30]) {
      const st = Mm2Engine.newGame(world(), 3, { screen }) as Mm2State;
      const v = viewPicture(st)!;
      expect(v, String(screen)).toBeTruthy();
      expect(v.blits.length).toBeGreaterThanOrEqual(2);
      expect(v.blits.slice(0, 2).map(b => b.x)).toEqual([8, 8]);
      expect(v.blits.slice(0, 2).map(b => b.y)).toEqual([68, 8]);
      for (const b of v.blits) expect(existsSync(resolve(RETAIL_DIR, b.file)), b.file).toBe(true);
      const turned = (() => { run(st, { kind: 'turn', by: 1 }); return viewPicture(st)!; })();
      lists.push(JSON.stringify(v.blits) + '|' + JSON.stringify(turned.blits));
    }
    // null control: at least one square shows other clips after a turn
    expect(lists.some(l => { const [a, b] = l.split('|'); return a !== b; })).toBe(true);
  });

  it('25.5: M draws the auto-map with the area\'s tiles on the game\'s grid (x = 264 - 14 col, y = 172 - 11 row); nothing marked draws no tile', () => {
    for (const marked of [true, false]) {
      const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
      if (marked) for (let i = 0; i < 32; i++) st.mem.w8(g(-20300) + i, 0xff);
      run(st, { kind: 'command', key: 0x4d });
      expect(st.mode).toBe('command');
      const b = Mm2Engine.view(st).command!.blits;
      if (!marked) { expect(b.length).toBe(0); continue; }
      expect(b.length).toBeGreaterThan(256);
      for (const x of b) { expect((264 - x.x) % 14).toBe(0); expect((172 - x.y) % 11).toBe(0); }
      expect(new Set(b.map(x => x.file)).size).toBe(1);
    }
  });
});
