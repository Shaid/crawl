/**
 * MM1 engine round 2 (docs/mm1/remake-plan.md) on the user's own files (skips cleanly without data/mm1/dosega): special cells, town services, the
 * inn and the chest run from the game's own bytes through the runtime (runtime.ts). Cells are found from the overlay's own dispatcher table
 * (`dispatch`), handlers by the MM.EXE routine they jump to, so no retail coordinates or text are written down here.
 */
import { describe, expect, it } from 'vitest';
import { Mm1Engine, type Mm1State, type Mm1Event, type Mm1World } from './engine';
import { applyRuns, member, loadScreen, diffRuns, setFacing } from './image';
import { rtRun, RT } from './runtime';
import { Mm1Video } from './video';
import { tableLayout, dispatch, cellLoad, OVR_CODE, type Ovr } from '../ovr';
import { haveRetail, retailFiles } from './node-files';

const d = haveRetail() ? describe : describe.skip;
const MASK = [0xc0, 0x30, 0x0c, 0x03];
const Y = 0x59, ESC = 0x1b;

/** the (x, y, facing) of the first table entry of screen `o` whose handler's first jump out of the overlay (E9 rel16 within 40 bytes) goes to the
 *  MM.EXE routine `target` (a byte scan: good enough for the town handlers, which are short straight-line code) */
function cellFor(o: Ovr, target: number): { x: number; y: number; facing: number } | undefined {
  const lay = tableLayout(o)!;
  for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
    const h = dispatch(o, lay, c, MASK[f]);
    if (typeof h !== 'number') continue;
    for (let i = h - OVR_CODE; i < h - OVR_CODE + 40 && i + 2 < o.code.length; i++) {
      if (o.code[i] !== 0xe9) continue;
      const dest = (OVR_CODE + i + 3 + (o.code[i + 1] | (o.code[i + 2] << 8))) & 0xffff;
      if (dest >= OVR_CODE) continue;
      if (dest === target) return { x: c & 15, y: c >> 4, facing: f };
      break;
    }
  }
  return undefined;
}

d('MM1 engine round 2: events, towns, inn, chest (retail data)', () => {
  const world = haveRetail() ? Mm1Engine.load(retailFiles(), 'dosega') as Mm1World : (null as unknown as Mm1World);
  const sorp = () => world.ovr.get(0)!;
  const fresh = (seed = 7, opts?: object): Mm1State => Mm1Engine.newGame(world, seed, opts);
  const keys = (st: Mm1State, ks: number[]): Mm1Event[] => ks.flatMap(k => Mm1Engine.step(st, [{ kind: 'key', key: k }]));
  const gold = (st: Mm1State, i: number) => { const c = member(st.mem, i); return st.mem.r8(c + 0x39) | (st.mem.r8(c + 0x3a) << 8) | (st.mem.r8(c + 0x3b) << 16); };

  it('starts at the inn, the game\'s own keys pick the party (digit = Ctrl+letter) and X leaves to the town start', () => {
    const st = fresh(7, { inn: true });
    expect(Mm1Engine.view(st).mode).toBe('event');
    expect(Mm1Engine.view(st).kind).toBe('inn');
    keys(st, [0x31, 0x32, 0x58]);
    const v = Mm1Engine.view(st);
    expect(v.mode).toBe('explore');
    expect(v.party.length).toBe(2);
    expect([v.pose.slug, v.pose.x, v.pose.y, v.pose.facing]).toEqual(['sorpigal', 8, 3, 0]);
    // the inn exit copied the two roster records the game listed first for town 1 into the party copies
    const roster = world.files.roster;
    const slots = [...Array(18).keys()].filter(s => roster[0x8ee + s] === 1).slice(0, 2);
    for (let i = 0; i < 2; i++) for (let b = 0; b < 0x7f; b++) expect(st.mem.r8(member(st.mem, i) + b)).toBe(roster[0x7f * slots[i] + b]);
  });

  it('every special cell of every overlay runs through the runtime without leaving the modelled opcode set', () => {
    const st = fresh(3);
    const stops: Record<string, number> = {};
    let n = 0;
    for (const [scr, o] of world.ovr) {
      const lay = tableLayout(o);
      if (!lay) continue;
      const base = st.mem.clone();
      loadScreen(base, world.files, scr);
      for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
        if (typeof dispatch(o, lay, c, MASK[f]) !== 'number') continue;
        const m = base.clone();
        m.w8(0x3c39, c >> 4); m.w8(0x3c38, c & 15); m.w8(0x3c3d, MASK[f]);
        cellLoad(m); m.w8(0x3c10, m.r8(0x3c10) | 0x80);
        const r = rtRun(m, RT.STCLR, { keys: [Y, 0x31, ESC, ESC, ESC, ESC, ESC, ESC], roster: world.files.roster });
        const k = String(r.stop);
        stops[k] = (stops[k] ?? 0) + 1; n++;
      }
    }
    console.log('runtime census', n, stops);
    expect(n).toBeGreaterThan(2000);
    expect(stops.unmodelled ?? 0).toBe(0);
  });

  it('food: Y buys a ration for every member who can pay, then the party turns round and walks on', () => {
    const st = fresh(7);
    const g = cellFor(sorp(), 0x1df3)!;
    Mm1Engine.step(st, [{ kind: 'goto', ...g }]);
    expect(Mm1Engine.view(st).mode).toBe('event');
    const pay = [...Array(Mm1Engine.view(st).party.length).keys()].map(i => gold(st, i) >= 5);
    keys(st, [Y, Y]);
    const v = Mm1Engine.view(st);
    expect(v.mode).toBe('explore');
    expect(v.pose.facing).toBe((g.facing + 2) & 3);
    pay.forEach((p, i) => { if (p) expect(st.mem.r8(member(st.mem, i) + 0x3e)).toBe(40); });
  });

  for (const [name, entry] of [['general store', 0x2196], ['temple', 0x1f2d], ['tavern', 0x2544], ['training hall', 0x1b08]] as const) {
    it(`${name}: entered from its cell, waits for the game's keys, ESC leaves`, () => {
      const st = fresh(7);
      const g = cellFor(sorp(), entry)!;
      Mm1Engine.step(st, [{ kind: 'goto', ...g }]);
      keys(st, [Y]);
      expect(Mm1Engine.view(st).mode).toBe('event');
      keys(st, [ESC]);
      expect(Mm1Engine.view(st).mode).toBe('explore');
      expect(Mm1Engine.view(st).pose.facing).toBe((g.facing + 2) & 3);
    });
  }

  it('a teleport cell (loadnext) moves the party to another screen and square', () => {
    const st = fresh(7);
    const g = cellFor(sorp(), 0x509d)!;
    Mm1Engine.step(st, [{ kind: 'goto', ...g }]);
    const ev = keys(st, [Y]);
    expect(ev.some(e => e.what === 'screen')).toBe(true);
    expect(Mm1Engine.view(st).pose.slug).not.toBe('sorpigal');
  });

  it('the inn cell writes the party back to ROSTER.DTA (retfmaze + saveros) and the inn takes over', () => {
    const st = fresh(7);
    const c0 = member(st.mem, 0);
    st.mem.w8(c0 + 0x3e, 33);                         // something the roster on disk does not have yet
    const slot = st.mem.r8(c0 + 0x7e);
    Mm1Engine.step(st, [{ kind: 'inn' }]);
    expect(Mm1Engine.view(st).kind).toBe('inn');
    const disk = Uint8Array.from(atob(st.roster), ch => ch.charCodeAt(0));
    expect(disk[0x7f * slot + 0x3e]).toBe(33);
    keys(st, [0x58]);
    expect(Mm1Engine.view(st).mode).toBe('explore');
  });

  it('search after a battle opens the chest flow 0x3740; opening it pays the gold out to the party', () => {
    const st = fresh(7);
    const m = st.mem;
    m.w8(0x3c78, 2); m.w8(0x3c79, 1); m.w8(0x3c7a, 0); m.w8(0x3c7b, 0); m.w8(0x3c7c, 0); m.w8(0x3c7d, 120); m.w8(0x3c7e, 0); m.w8(0x3c7f, 0);
    const n = Mm1Engine.view(st).party.length;
    const before = [...Array(n).keys()].reduce((a, i) => a + gold(st, i), 0);
    keys(st, [0x53]);
    expect(Mm1Engine.view(st).kind).toBe('chest');
    keys(st, [0x31]);
    if (Mm1Engine.view(st).mode === 'event') keys(st, [0x31]);
    for (let i = 0; i < 4 && Mm1Engine.view(st).mode === 'event'; i++) keys(st, [ESC]);
    expect(Mm1Engine.view(st).mode).toBe('explore');
    const after = [...Array(n).keys()].reduce((a, i) => a + gold(st, i), 0);
    expect(after - before).toBe(Math.floor(120 / n) * n);
    expect(st.mem.r8(0x3c7d)).toBe(0);
  });

  it('an event fed key by key equals one run of the same code with the whole script (the replay is exact)', () => {
    const st = fresh(9);
    const g = cellFor(sorp(), 0x2544)!;
    // round 4: the engine continues an event at each key wait, so the snapshot of the run's start is the state before the command
    const pre = st.mem.clone(), vpre = st.video.save();
    Mm1Engine.step(st, [{ kind: 'goto', ...g }]);
    pre.w8(0x3c38, g.x & 15); pre.w8(0x3c39, g.y & 15); setFacing(pre, g.facing);
    // P2 (2026-12-08): the engine runs `draw` as a port and `stclr` from the image; the check is still one image run from `draw` with the whole script
    const ev = st.event!, snap = diffRuns(pre, world.base), entry = RT.DRAW, roster0 = ev.roster0, vsnap = vpre, enter = true;
    const ks = [Y, 0x41, 0x31, 0x42, 0x31], polls = [3, 250, 17, 0, 1000];
    ks.forEach((k, i) => Mm1Engine.step(st, [{ kind: 'key', key: k, polls: polls[i] }]));
    if (Mm1Engine.view(st).mode !== 'event') return;
    const m = applyRuns(world.base, snap);
    const video = Mm1Video.restore(vsnap);
    // pass 6: the run of the arrival (`draw`) was continued with the keys: one run with the whole script and the same polls (set 6) must equal it
    rtRun(m, entry, { keys: ks, polls, set: 6, files: world.files, roster: Uint8Array.from(atob(roster0), ch => ch.charCodeAt(0)), video, enter, pix: { wallpix: world.files.wallpix, monpix: world.files.monpix } });
    expect(Buffer.from(m.ds).equals(Buffer.from(st.mem.ds))).toBe(true);
    // round 3: the picture the replayed run drew is the one the engine holds
    for (let p = 0; p < 4; p++) expect(Buffer.from(video.planes[p]).equals(Buffer.from(st.video.planes[p]))).toBe(true);
    expect(Buffer.from(video.back).equals(Buffer.from(st.video.back))).toBe(true);
  });

  it('save / restore round-trips mid-event and plays on identically', () => {
    const st = fresh(5);
    const g = cellFor(sorp(), 0x1f2d)!;
    Mm1Engine.step(st, [{ kind: 'goto', ...g }, { kind: 'key', key: Y }]);
    expect(Mm1Engine.view(st).mode).toBe('event');
    const st2 = Mm1Engine.restore(world, Mm1Engine.save(st));
    expect(Mm1Engine.view(st2)).toEqual(Mm1Engine.view(st));
    const cmds = [{ kind: 'key' as const, key: 0x41 }, { kind: 'key' as const, key: ESC }, { kind: 'key' as const, key: ESC }];
    expect(JSON.stringify(Mm1Engine.step(st2, cmds))).toBe(JSON.stringify(Mm1Engine.step(st, cmds)));
  });
});
