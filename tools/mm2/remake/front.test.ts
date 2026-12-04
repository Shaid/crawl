/**
 * The front end in the engine (front.ts, game-rules 19): a new game with `front` starts at the title; the menu opens the text pages, the roster viewer and
 * creation; 'town' runs the start-up's roster screen, and Z leaves it into play in the chosen town; the inn's sign-in hands over to the same screen. Keys wait
 * in the 'front' mode and replay the routine from its snapshot. Parity: the engine's bytes equal a direct run of the verified routine on a copy with the same
 * keys; save / restore in the middle continues identically. Retail-gated (the user's own files), no retail text asserted.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { createScreen, nullTty, noText } from '../rules9';
import { g } from '../rules-mem';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const keys = (st: Mm2State, ks: number[]) => ks.flatMap(k => run(st, { kind: 'feKey', key: k }));
const fresh = (seed = 7) => Mm2Engine.newGame(world(), seed, { front: true }) as Mm2State;
const A = g;

describe.skipIf(!have)('MM2 engine: the front end (retail files)', () => {
  it('a new game starts at the title; the menu opens creation and the viewer, Esc goes back', () => {
    const st = fresh();
    expect(st.mode).toBe('front'); expect(Mm2Engine.view(st).front).toEqual({ screen: 'title', keys: 0 });
    expect(Mm2Engine.view(st).party.length).toBe(0);
    run(st, { kind: 'menu', item: 'create' });
    expect(Mm2Engine.view(st).front?.screen).toBe('create');
    keys(st, [0x0d, 0x0d, 0x1b]);
    expect(Mm2Engine.view(st).front?.screen).toBe('title');
    run(st, { kind: 'menu', item: 'roster' });
    expect(Mm2Engine.view(st).front?.screen).toBe('view');
    keys(st, [0x1b]);
    expect(Mm2Engine.view(st).front?.screen).toBe('title');
    expect(run(st, { kind: 'feKey', key: 0x20 })[0].what).toBe('refused');
    expect(run(st, { kind: 'move', dir: 'forward' })[0].what).toBe('refused');
  });

  it('creation in the engine equals the verified routine run directly, and a made character lands in the roster (saved)', () => {
    const st = fresh(11);
    run(st, { kind: 'menu', item: 'create' });
    const snap = st.fe!.snap.clone();
    // reroll until some class is allowed, then make one: class digit, race 1, alignment 1, sex 1, a name, Enter
    const ks: number[] = [];
    for (let i = 0; i < 6; i++) ks.push(0x0d);
    const cls = 0x31;   // the knight needs might 15: try every class digit, the screen ignores the ones not allowed
    for (let c = 0; c < 8; c++) ks.push(cls + c, 0x31, 0x31, 0x31, 0x51, 0x52, 0x0d);
    const ev = keys(st, ks);
    const copy = snap.clone(), q = [...ks];
    try { createScreen({ m: copy, t: nullTty(), s: noText, io: { key: () => { if (!q.length) throw new Error('out'); return q.shift()!; }, call: () => 0 } }); } catch { /* waits for more keys */ }
    expect(Buffer.from(st.mem.win).equals(Buffer.from(copy.win))).toBe(true);
    const saves = ev.filter(e => e.what === 'front-save').length;
    const made = Array.from({ length: 24 }, (_, k) => A(-10814) + 130 * k + 0x0b).filter(a => snap.r8(a) === 0 && st.mem.r8(a) === 1);
    expect(saves).toBeGreaterThan(0);
    expect(made.length).toBe(saves);   // each made character takes a free roster slot (town byte 1) and the roster is saved once for it
  });

  it('save / restore in the middle of a screen continues identically', () => {
    const a = fresh(3);
    run(a, { kind: 'menu', item: 'create' });
    keys(a, [0x0d, 0x41, 0x42]);
    const b = Mm2Engine.restore(world(), Mm2Engine.save(a)) as Mm2State;
    expect(b.mode).toBe('front'); expect(Mm2Engine.view(b).front).toEqual(Mm2Engine.view(a).front);
    for (const st of [a, b]) keys(st, [0x0d, 0x43, 0x41, 0x1b]);
    expect(Buffer.from(a.mem.win).equals(Buffer.from(b.mem.win))).toBe(true);
  });

  it("'town': the roster screen picks the party (Ctrl-letters) and Z sets out from the town the screen shows", () => {
    const st = fresh(5);
    run(st, { kind: 'menu', item: 'town' });
    expect(Mm2Engine.view(st).front?.screen).toBe('roster');
    const town = st.mem.r8(A(-31218));
    const here = Array.from({ length: 24 }, (_, k) => k).filter(k => (st.mem.r8(A(-10814) + 130 * k + 0x0b) & 0x7f) === town + 1);
    keys(st, here.slice(0, 6).map(k => k + 1));
    const ev = keys(st, [0x5a]);
    if (!here.length) { expect(st.mode).toBe('front'); return; }   // Z with no party does nothing
    expect(st.mode).toBe('explore');
    const v = Mm2Engine.view(st);
    expect(v.party.map(p => p.roster)).toEqual(here.slice(0, 6));
    expect(v.pose.screen).toBe(town);
    expect(ev.some(e => e.what === 'front-play')).toBe(true);
  });

  it('the inn hands over to the roster screen, then the party sets out from that town', () => {
    const st = Mm2Engine.newGame(world(), 9, {}) as Mm2State;
    run(st, { kind: 'visit', service: 'inn' });
    run(st, { kind: 'svcKey', key: 'Y' });
    expect(st.mode).toBe('front'); expect(Mm2Engine.view(st).front?.screen).toBe('inn');
    const town = st.mem.r8(A(-31218));
    const here = Array.from({ length: 24 }, (_, k) => k).filter(k => (st.mem.r8(A(-10814) + 130 * k + 0x0b) & 0x7f) === town + 1);
    expect(here.length).toBeGreaterThan(0);
    keys(st, [here[0] + 1, 0x5a]);
    expect(st.mode).toBe('explore');
    expect(Mm2Engine.view(st).pose.screen).toBe(town);
  });
});
