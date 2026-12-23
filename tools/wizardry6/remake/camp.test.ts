/**
 * SPELL and USE outside combat in the engine (states 0x13 / 0x14, camp-run.ts; game-rules 29): on the user's own files (skipped without them).
 * The routines are harness-checked in __tests__/camp.test.ts; this checks the engine's wiring: the gate, the picks' waits with their regions,
 * clicks and keys replayed, the effect and the points committed at the end, a save mid-pick restores, the shell's screen replays the pick,
 * the keyboard policy, null controls. No game text is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4 } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6Keys } from './keys';

const have = haveRetail() && haveLevels();
const P = (i: number) => A4 - 17922 + i * 0x1b0;
const SPELLS = A4 - 31698;

describe.skipIf(!have)('SPELL / USE outside combat in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map((e) => e.what);
  const centre = (r: number[]) => ({ x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 });
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).camp!.wait!.regions[k]!; return run(st, { kind: 'menuClick', ...centre(r) }); };
  /** a spell of target kind 1 with the given level at most (the healer's spell: the first that raises HP in the harness's cases) */
  const heal = 64;
  /** member 3 (the priest of the stub party) knows only `spell`, with points in its realm; member 0 is hurt */
  const fresh = (seed = 1, spell = heal): W6State => {
    const st = E.newGame(world, seed, { start: 'stub' });
    const m = st.m, p = P(3), realm = m.u8(SPELLS + 6 * spell);
    for (let k = 0; k < 11; k++) m.w8(p + 392 + k, 0);
    m.w8(p + 392 + (spell >> 3), 1 << (spell & 7));
    m.w16(p + 40 + 4 * realm, 40); m.w16(p + 42 + 4 * realm, 40);
    m.w16(p + 36, 9);
    m.w16(P(0) + 24, 1);
    return st;
  };
  /** realm `r` (click twice), the first spell, power 1, member `who` */
  const castOn = (st: W6State, who: number, spell = heal): W6Event[] => {
    const realm = st.m.u8(SPELLS + 6 * spell), ev: W6Event[] = [];
    ev.push(...run(st, { kind: 'cast', who: 3 }));
    expect(E.view(st).camp?.wait?.prompt).toBe('realm');
    ev.push(...click(st, realm), ...click(st, realm));
    expect(E.view(st).camp?.wait?.prompt).toBe('list');
    ev.push(...click(st, 9));
    expect(E.view(st).camp?.wait?.prompt).toBe('power');
    ev.push(...click(st, 0), ...click(st, 0));
    if (st.m.u8(SPELLS + 6 * spell + 4) === 1 && E.view(st).camp?.wait?.prompt === 'pick') ev.push(...click(st, who));
    return ev;
  };

  it('a priest heals a hurt member: HP rises, points and stamina are charged, the state goes back to exploring', () => {
    const st = fresh();
    expect(st.m.u8(SPELLS + 6 * heal + 4)).toBe(1);   // target kind: a member
    const hp0 = st.m.s16(P(0) + 24), sp0 = st.m.s16(P(3) + 40 + 4 * st.m.u8(SPELLS + 6 * heal)), st0 = st.m.s16(P(3) + 28);
    const ev = castOn(st, 0);
    expect(st.mode).toBe('explore');
    expect(whats(ev)).toContain('camp-done');
    expect(st.m.s16(P(0) + 24)).toBeGreaterThan(hp0);
    expect(st.m.s16(P(3) + 40 + 4 * st.m.u8(SPELLS + 6 * heal))).toBe(sp0 - st.m.u8(SPELLS + 6 * heal + 2));
    expect(st.m.s16(P(3) + 28)).toBeLessThan(st0);
    expect(st.m.u16(A4 - 18610)).toBe(5);
  });

  it('WIZARD EYE: the map waits, drawn over the 3D view with the user\'s picture; Return or a click ends it, a save on the map restores', () => {
    const eye = 60, view = new Uint8Array(176 * 112).fill(5);
    const st = fresh(3, eye), realm = st.m.u8(SPELLS + 6 * eye), torch = st.m.u16(A4 - 11736);
    const before = Buffer.from(playScreenOf(st)!.indices);
    const ev = [...run(st, { kind: 'cast', who: 3 }), ...click(st, realm), ...click(st, realm), ...click(st, 9), ...click(st, 0)];
    if (E.view(st).camp?.wait?.prompt === 'power') ev.push(...click(st, 0));
    expect(whats(ev)).toContain('camp-eye');
    expect(E.view(st).camp?.wait?.prompt).toBe('eye');
    expect(E.view(st).camp?.wait?.regions).toEqual([[0, 0, 0x27, 0x18]]);
    const saved = E.save(st);
    run(st, { kind: 'menuKey', key: 0x1b });
    expect(E.view(st).camp?.wait?.prompt).toBe('eye');                       // only Return and clicks end it
    // the window lies at (24, 5), 6 x 6 cells (power 1): its cells are the map, the rest of the view window the 3D view given
    const pic = playScreenOf(st, false, undefined, 0, true, 0, undefined, { view })!;
    const box = (p: Uint8Array, x0: number, y0: number, w: number, h: number) => new Set(Array.from({ length: w * h }, (_, k) => p[(y0 + Math.floor(k / w)) * 320 + x0 + (k % w)]!));
    expect(box(pic.indices, 72, 32, 100, 100)).toEqual(new Set([5]));
    expect(box(pic.indices, 192, 40, 48, 48).size).toBeGreaterThan(1);
    expect(box(before, 72, 32, 100, 100)).not.toEqual(new Set([5]));
    const done = run(st, { kind: 'menuKey', key: 13 });
    expect(whats(done)).toContain('camp-done');
    expect(st.mode).toBe('explore');
    expect(st.m.s16(P(3) + 40 + 4 * realm)).toBeLessThan(40);
    expect(st.m.u8(A4 - 15096 + 4)).toBe(0xff);
    expect(st.m.u16(A4 - 11736)).toBe(torch);                               // two passes: one for the Esc, one for the Return
    const r = E.restore(world, saved) as W6State;
    expect(E.view(r).camp?.wait?.prompt).toBe('eye');
    run(r, { kind: 'menuClick', x: 3, y: 199 });
    expect(r.mode).toBe('explore');
    expect(r.rng.s).toEqual(st.rng.s);
    expect(r.m.s16(P(3) + 40 + 4 * realm)).toBe(st.m.s16(P(3) + 40 + 4 * realm));
  });

  it('nothing reaches the engine before the end; a save mid-pick restores and finishes the same', () => {
    const a = fresh(7), b = fresh(7);
    run(a, { kind: 'cast', who: 3 });
    const realm = a.m.u8(SPELLS + 6 * heal);
    click(a, realm);
    expect(a.mode).toBe('camp');
    expect(a.m.s16(P(3) + 40 + 4 * realm)).toBe(40);
    const saved = E.save(a), r = E.restore(world, saved) as W6State;
    expect(r.camp?.inputs.length).toBe(1);
    click(r, realm); click(r, 9); click(r, 0); click(r, 0);
    if (r.mode === 'camp') click(r, 0);   // the member pick: member 0
    castOn(b, 0);
    expect(r.mode).toBe('explore');
    for (const i of [0, 3]) for (const o of [24, 28, 40 + 4 * realm]) expect(r.m.s16(P(i) + o)).toBe(b.m.s16(P(i) + o));
    expect(r.rng.s).toEqual(b.rng.s);
  });

  it('the shell\'s screen replays the pick; the keys go to the picks; Esc-style cancel returns to exploring with nothing charged', () => {
    const st = fresh(3);
    run(st, { kind: 'cast', who: 3 });
    const pic = playScreenOf(st);
    if (pic) expect(pic.campWait?.prompt).toBe('realm');
    const k = new W6Keys();
    expect(k.key('ArrowDown', E.view(st))).toEqual({ kind: 'menuKey', key: 0x0b });
    expect(k.key('KeyW', E.view(st))).toBeNull();
    const v = E.view(st), cancel = v.camp!.wait!.regions[6]!;
    run(st, { kind: 'menuClick', ...centre(cancel) });
    expect(st.mode).toBe('explore');
    expect(st.m.s16(P(3) + 40 + 4 * st.m.u8(SPELLS + 6 * heal))).toBe(40);
    const k2 = new W6Keys(); k2.sel = 3;
    expect(k2.key('KeyC', E.view(st))).toEqual({ kind: 'cast', who: 3 });
    expect(k2.key('KeyT', E.view(st))).toEqual({ kind: 'use', who: 3 });
  });

  it('the gate: a member who cannot act is refused (sound 0); USE with nothing carried is refused', () => {
    const st = fresh();
    st.m.w8(P(3) + 292, 3);
    const ev = run(st, { kind: 'cast', who: 3 });
    expect(st.mode).toBe('explore');
    expect(ev.some((e) => e.what === 'refused')).toBe(true);
    expect(ev.some((e) => e.what === 'sound' && e.n === 0)).toBe(true);
    st.m.w8(P(3) + 292, 0); st.m.w8(P(3) + 428, 0);
    expect(run(st, { kind: 'use', who: 3 }).some((e) => e.what === 'refused')).toBe(true);
  });

  it('USE: the item list waits with its regions and its cancel leaves', () => {
    const st = fresh();
    run(st, { kind: 'use', who: 0 });
    expect(st.mode).toBe('camp');
    const w = E.view(st).camp!.wait!;
    expect(w.prompt).toBe('item');
    expect(w.regions.length).toBe(4);
    click(st, 3);
    expect(st.mode).toBe('explore');
  });

  it('null control: another seed draws other HP', () => {
    const seen = new Set<number>();
    for (let s = 1; s <= 8; s++) { const st = fresh(s); castOn(st, 0); seen.add(st.m.s16(P(0) + 24)); }
    expect(seen.size).toBeGreaterThan(1);
  });
});
