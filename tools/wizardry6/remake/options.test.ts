/**
 * The exploration options menu in the engine (LAB_0898, options-run.ts; game-rules 30): on the user's own files (skipped without them).
 * The routines are harness-checked in __tests__/options.test.ts; this checks the wiring: the menu opens in its own mode, SPELL reaches the camp
 * pick and a cast commits, REST camps, the unported items report, the configuration writes the game's bytes and reports them for the shell's
 * store, a save mid-menu restores, the shell's screen replays the menu, the keyboard policy. No game text is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4, SEC1 } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6Keys } from './keys';

const have = haveRetail() && haveLevels();
const P = (i: number) => A4 - 17922 + i * 0x1b0;
const SPELLS = A4 - 31698;

describe.skipIf(!have)('the options menu in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map((e) => e.what);
  const centre = (r: number[]) => ({ x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 });
  const optClick = (st: W6State, k: number): W6Event[] => { const r = E.view(st).options!.wait!.regions[k]!; return run(st, { kind: 'menuClick', ...centre(r) }); };
  const campClick = (st: W6State, k: number): W6Event[] => { const r = E.view(st).camp!.wait!.regions[k]!; return run(st, { kind: 'menuClick', ...centre(r) }); };
  const heal = 64;
  const fresh = (seed = 1): W6State => {
    const st = E.newGame(world, seed, { start: 'stub' });
    const m = st.m, p = P(3), realm = m.u8(SPELLS + 6 * heal);
    for (let k = 0; k < 11; k++) m.w8(p + 392 + k, 0);
    m.w8(p + 392 + (heal >> 3), 1 << (heal & 7));
    m.w16(p + 40 + 4 * realm, 40); m.w16(p + 42 + 4 * realm, 40);
    m.w16(p + 36, 9);
    m.w16(P(0) + 24, 1);
    return st;
  };

  it('opens in its own mode with the nine items as regions; EXIT returns to exploring with nothing changed', () => {
    const st = fresh();
    const ev = run(st, { kind: 'options' });
    expect(whats(ev)).toContain('options');
    expect(st.mode).toBe('options');
    const w = E.view(st).options!.wait!;
    expect(w.prompt).toBe('menu');
    expect(w.regions.length).toBe(9);
    const before = st.m.u16(P(0) + 24);
    const ev2 = optClick(st, 8);
    expect(whats(ev2)).toContain('options-done');
    expect(st.mode).toBe('explore');
    expect(st.m.u16(P(0) + 24)).toBe(before);
    expect(run(st, { kind: 'menuKey', key: 13 }).map((e) => e.what)).toContain('refused');
  });

  it('SPELL: the member pick, the gate, then the camp cast; HP rises', () => {
    const st = fresh();
    run(st, { kind: 'options' });
    optClick(st, 2);
    expect(E.view(st).options!.wait!.prompt).toBe('pick');
    const ev = optClick(st, 3);
    expect(whats(ev)).toContain('camp-cast');
    expect(st.mode).toBe('camp');
    expect(E.view(st).camp?.who).toBe(3);
    const realm = st.m.u8(SPELLS + 6 * heal), hp0 = st.m.s16(P(0) + 24);
    campClick(st, realm); campClick(st, realm); campClick(st, 9); campClick(st, 0); campClick(st, 0);
    if (E.view(st).camp?.wait?.prompt === 'pick') campClick(st, 0);
    expect(st.mode).toBe('explore');
    expect(st.m.s16(P(0) + 24)).toBeGreaterThan(hp0);
  });

  it('SPELL refused by LAB_081A for a member who cannot act: sound 0, back to exploring', () => {
    const st = fresh();
    st.m.w8(P(3) + 417, 3);
    run(st, { kind: 'options' });
    optClick(st, 2);
    const ev = optClick(st, 3);
    expect(ev.some((e) => e.what === 'sound' && e.n === 0)).toBe(true);
    expect(st.mode).toBe('explore');
  });

  it('REVIEW opens the character sheet of the picked member; its last command (exit) returns to exploring', () => {
    const st = fresh();
    run(st, { kind: 'options' });
    optClick(st, 1);
    const ev = optClick(st, 0);
    expect(whats(ev)).not.toContain('not-ported');
    expect(st.mode).toBe('options');
    const wait = E.view(st).options!.wait!;
    expect(wait.prompt).toBe('menu');
    const [x0, y0] = wait.regions[wait.regions.length - 1]!;
    const out = run(st, { kind: 'menuClick', x: x0 * 8 + 1, y: y0 * 8 + 1 });
    expect(whats(out)).toContain('options-done');
    expect(st.mode).toBe('explore');
  });

  it('the sheet\'s SPELL casts through the sheet\'s own pick: points and stamina paid, HP raised, committed when the sheet ends; a save in the pick restores it', () => {
    const st = fresh();
    run(st, { kind: 'options' });
    optClick(st, 1);
    optClick(st, 3);
    const wait = () => E.view(st).options!.wait!;
    const realm = st.m.u8(SPELLS + 6 * heal), hp0 = st.m.s16(P(0) + 24), sp0 = st.m.s16(P(3) + 40 + 4 * realm);
    optClick(st, 1);                                             // SPELL is the second command shown
    expect(wait().prompt).toBe('realm');
    optClick(st, realm);
    if (wait().prompt === 'realm') optClick(st, realm);
    expect(wait().prompt).toBe('list');
    const saved = E.restore(world, E.save(st));
    expect(E.view(saved).options!.wait!.prompt).toBe('list');
    optClick(st, 9);                                             // the spell in the middle row
    expect(wait().prompt).toBe('power');
    optClick(st, 0);                                             // power 1, then again to take it
    if (wait().prompt === 'power') optClick(st, 0);
    if (wait().prompt === 'who') optClick(st, 0);
    expect(wait().prompt).toBe('menu');
    expect(st.m.s16(P(0) + 24)).toBe(hp0);                      // nothing is committed until the sheet ends
    const exit = wait().regions[wait().regions.length - 1]!;
    const ev = run(st, { kind: 'menuClick', ...centre(exit) });
    expect(whats(ev)).not.toContain('not-ported');
    expect(st.mode).toBe('explore');
    expect(st.m.s16(P(0) + 24)).toBeGreaterThan(hp0);
    expect(st.m.s16(P(3) + 40 + 4 * realm)).toBeLessThan(sp0);
  });

  it('the sheet\'s TRADE moves a typed amount of gold, and a save during the number line restores it', () => {
    const st = fresh();
    st.m.w16(P(0) + 20, 0); st.m.w16(P(0) + 22, 900);
    run(st, { kind: 'options' });
    optClick(st, 1);
    optClick(st, 0);
    const wait = () => E.view(st).options!.wait!;
    // TRADE is the third command shown (EQUIP, SPELL, TRADE)
    optClick(st, 2);
    expect(wait().prompt).toBe('who');
    optClick(st, 1);
    expect(wait().kind).toBe('line');
    const keys = new W6Keys();
    const type = (code: string) => { const c = keys.key(code, E.view(st)); expect(c, code).not.toBeNull(); run(st, c!); };
    type('Digit3'); type('Digit7'); type('Backspace'); type('Digit5');
    const saved = E.restore(world, E.save(st));
    expect(E.view(saved).options!.wait!.kind).toBe('line');
    type('Enter');
    expect(st.m.u16(P(0) + 22)).toBe(900);      // nothing is committed until the sheet ends
    while (wait().prompt !== 'menu') type('Enter');
    const exit = wait().regions[wait().regions.length - 1]!;
    run(st, { kind: 'menuClick', ...centre(exit) });
    expect(st.mode).toBe('explore');
    expect(st.m.u16(P(0) + 22)).toBe(865);
  });

  /** the sheet of member `who`: the command list's regions in the order the commands are shown */
  const sheetOf = (st: W6State, who: number) => {
    run(st, { kind: 'options' });
    optClick(st, 1);
    optClick(st, who);
    return () => E.view(st).options!.wait!;
  };
  /** the command list's last region (EXIT): the sheet ends and its writes are committed */
  const leave = (st: W6State) => { const w = E.view(st).options!.wait!; return run(st, { kind: 'menuClick', ...centre(w.regions[w.regions.length - 1]!) }); };
  const NAMED = 9, SKILLS = 8, USE = 6;   // a member with two or more carried rows: all twelve commands are shown

  it('the sheet\'s USE casts an item\'s spell and takes one charge, committed when the sheet ends', () => {
    let st!: W6State, spent = false;
    // an item of the user's scenario whose use is a spell (byte +69 = 0, word +28 not 0): tried until one takes a charge through the sheet
    for (let id = 1; id < 400 && !spent; id++) {
      const at = SEC1.off + id * SEC1.size;
      if (world.scenario[at + 69] !== 0 || !world.scenario[at + 29]) continue;
      st = fresh();
      const row = P(0) + 64;
      st.m.w16(row, id); st.m.w8(row + 4, world.scenario[at + 60]!); st.m.w8(row + 6, 3); st.m.w8(row + 7, 0);
      const wait = sheetOf(st, 0);
      if (st.m.u8(P(0) + 428) < 2) continue;
      optClick(st, USE);
      if (wait().prompt !== 'item') continue;
      optClick(st, 0);
      for (let n = 0; n < 6 && wait().prompt !== 'menu'; n++) optClick(st, 0);
      if (wait().prompt !== 'menu') continue;
      expect(st.m.u8(row + 6)).toBe(3);                        // not committed yet
      expect(whats(leave(st))).not.toContain('not-ported');
      expect(st.mode).toBe('explore');
      spent = st.m.u8(row + 6) === 2;
    }
    expect(spent).toBe(true);
  });

  it('the sheet\'s SKILL shows the pages and EXIT returns to the command list, nothing changed', () => {
    const st = fresh();
    const wait = sheetOf(st, 0);
    const before = Array.from({ length: 432 }, (_, k) => st.m.u8(P(0) + k));
    const ev = optClick(st, SKILLS);
    expect(whats(ev)).not.toContain('not-ported');
    expect(wait().prompt).toBe('menu');
    optClick(st, 0);                                           // another page
    optClick(st, wait().regions.length - 1);                   // EXIT of the pages
    leave(st);
    expect(st.mode).toBe('explore');
    expect(Array.from({ length: 432 }, (_, k) => st.m.u8(P(0) + k))).toEqual(before);
  });

  it('the sheet\'s EDIT: a typed name (a save in the line restores it), the next portrait, a change of profession', () => {
    const st = fresh();
    const k = new W6Keys();
    const wait = sheetOf(st, 0);
    const type = (code: string, ch?: string) => { const c = k.key(code, E.view(st), ch); expect(c, code).not.toBeNull(); run(st, c!); };
    const [cls, portrait] = [st.m.u8(P(0) + 415), st.m.u8(P(0) + 412)];
    optClick(st, NAMED);
    expect(wait().regions.length).toBe(4);                     // rename, portrait, profession, exit
    optClick(st, 0);
    expect(wait().prompt).toBe('name');
    type('KeyQ', 'q'); type('KeyZ', 'z'); type('Digit7', '7'); type('Backspace');
    const saved = E.restore(world, E.save(st));
    expect(E.view(saved).options!.wait!.prompt).toBe('name');
    type('Enter');
    optClick(st, 1);
    expect(wait().prompt).toBe('portrait');
    optClick(st, 1);                                           // next
    const pic = playScreenOf(st);
    if (pic) expect(pic.optWait?.prompt).toBe('portrait');
    optClick(st, 2);                                           // done
    for (let a = 0; a < 7; a++) st.m.w8(P(0) + 300 + a, 18);   // every profession is open (the run replays from the state it began in)
    optClick(st, 2);
    expect(wait().prompt).toBe('menu');
    optClick(st, 1);                                           // the first profession offered
    for (let n = 0; n < 40 && wait().prompt !== 'menu'; n++) optClick(st, wait().regions.length - 1);   // EQUIP's lists: nothing
    optClick(st, wait().regions.length - 1);                   // leave EDIT
    leave(st);
    expect(st.mode).toBe('explore');
    expect(String.fromCharCode(st.m.u8(P(0)), st.m.u8(P(0) + 1), st.m.u8(P(0) + 2))).toBe('QZ\0');
    expect(st.m.u8(P(0) + 412)).toBe((portrait + 1) % 42);
    expect(st.m.u8(P(0) + 415)).not.toBe(cls);
    expect(st.m.u16(P(0) + 36)).toBe(1);
    expect(st.m.u32(P(0) + 12)).toBe(0);
  });

  it('SEARCH and OPEN with nothing there finish quietly', () => {
    for (const [k, nothing] of [[0, true], [4, false]] as const) {
      const st = fresh();
      run(st, { kind: 'options' });
      const ev = optClick(st, k);
      expect(whats(ev)).toContain('options-done');
      expect(whats(ev)).not.toContain('not-ported');
      if (nothing) expect(ev.some((e) => e.what === 'sound' && e.n === 0)).toBe(true);   // SEARCH finds nothing: the refusal sound
      expect(st.mode).toBe('explore');
    }
  });

  it('ORDER: five member picks (no cancel) rotate the line; the last member left goes last', () => {
    const st = fresh();
    const name = (i: number) => Array.from({ length: 16 }, (_, k) => st.m.u8(P(i) + k)).join(',');
    const before = [0, 1, 2, 3, 4, 5].map(name);
    run(st, { kind: 'options' });
    optClick(st, 5);
    for (let k = 0; k < 5; k++) {
      expect(E.view(st).options!.wait!.prompt).toBe('pick');
      optClick(st, 1);
    }
    expect(st.mode).toBe('explore');
    expect([0, 1, 2, 3, 4, 5].map(name)).toEqual([before[1], before[2], before[3], before[4], before[5], before[0]]);
  });

  it('OPEN on a locked door: the door screen, the member pick, the tumbler and force games answered by thief.ts, LEAVE ends it', () => {
    const st = fresh(3);
    run(st, { kind: 'options' });
    const m = st.m, B = m.u32(A4 - 18458), region = m.u16(A4 - 18330), x = m.u16(A4 - 18334), y = m.u16(A4 - 18332), face = m.u16(A4 - 18328);
    const i = m.u8(B + 1728 + region);
    m.w8(B + 864 + i, 7); m.w8(B + 1008 + i, x); m.w8(B + 1152 + i, y); m.w8(B + 1296 + i, region); m.w8(B + 1440 + i, 0); m.w8(B + 1584 + i, 6);
    m.w16(B + 576 + 2 * i, 1 << (2 * face));
    const lockOf = () => (m.u16(B + 576 + 2 * i) >> (2 * face)) & 3;
    optClick(st, 4);
    const seen = new Set<string>();
    let done = false;
    for (let n = 0; n < 60 && !done; n++) {
      const w = E.view(st).options?.wait;
      if (!w) break;
      seen.add(w.prompt);
      let ev: W6Event[];
      if (w.prompt === 'menu') ev = optClick(st, lockOf() === 0 || n > 45 ? 2 : n % 2);
      else ev = optClick(st, n % 6);
      done = whats(ev).includes('options-done');
    }
    expect(done).toBe(true);
    expect(seen.has('pick')).toBe(true);
    expect([0, 1, 2]).toContain(lockOf());
    expect(st.mode).toBe('explore');
  });

  it('SEARCH finds a hidden door entity on the cell: the wall opens, the search field clears', () => {
    const st = fresh(4);
    run(st, { kind: 'options' });
    const m = st.m, B = m.u32(A4 - 18458), L2 = m.u32(A4 - 18462), region = m.u16(A4 - 18330), x = m.u16(A4 - 18334), y = m.u16(A4 - 18332), face = m.u16(A4 - 18328);
    const i = m.u8(B + 1728 + region);
    m.w8(B + 864 + i, 7); m.w8(B + 1008 + i, x); m.w8(B + 1152 + i, y); m.w8(B + 1296 + i, region); m.w8(B + 1440 + i, 0);
    m.w16(B + 576 + 2 * i, 2 << (2 * face + 8));
    const ev = optClick(st, 0);
    expect(whats(ev)).toContain('options-done');
    expect((m.u16(B + 576 + 2 * i) >> (2 * face + 8)) & 3).toBe(0);
    expect(ev.some((e) => e.what === 'sound' && e.n === 4)).toBe(true);
    void L2;
  });

  it('REST camps through restParty (an interruption starts a wandering fight)', () => {
    let fights = 0, camps = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const st = fresh(seed);
      run(st, { kind: 'options' });
      const ev = optClick(st, 6);
      if (whats(ev).includes('camp')) camps++;
      if (st.mode === 'combat') fights++;
    }
    expect(camps).toBe(12);
    expect(fights).toBeLessThan(12);
  });

  it('the configuration: a change writes the game\'s bytes and reports them; a save mid-menu restores; the shell screen replays it', () => {
    const st = fresh();
    const s0 = st.m.u8(A4 - 29902);
    run(st, { kind: 'options' });
    optClick(st, 7);
    expect(E.view(st).options!.wait!.prompt).toBe('disk');
    optClick(st, 3);
    expect(E.view(st).options!.wait!.prompt).toBe('config');
    optClick(st, 0);
    const saved = E.save(st);
    const st2 = E.restore(world, saved);
    expect(E.view(st2).options?.wait?.prompt).toBe('config');
    const pic = playScreenOf(st2);
    if (pic) expect(pic.optWait?.prompt).toBe('config');
    const regs = E.view(st).options!.wait!.regions;
    optClick(st, regs.length - 1);   // the exit cell on row 18
    expect(E.view(st).options!.wait!.prompt).toBe('disk');
    const ev = optClick(st, 4);
    const done = ev.find((e) => e.what === 'options-done')!;
    expect(done.wrote).toBe(true);
    expect((done.config as number[])[0]).toBe((s0 + 1) % 6);
    expect(st.m.u8(A4 - 29902)).toBe((s0 + 1) % 6);
    const st3 = fresh();
    run(st3, { kind: 'config', bytes: done.config as number[] });
    expect(E.view(st3).config).toEqual(done.config);
  });

  it('keys: Return opens the menu, the cursor keys and Return choose (EXIT)', () => {
    const st = fresh(), k = new W6Keys();
    const open = k.key('Enter', E.view(st))!;
    expect(open.kind).toBe('options');
    run(st, open);
    for (const code of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'Enter']) { const c = k.key(code, E.view(st)); if (c) run(st, c); }
    expect(st.mode).toBe('explore');
  });
});
