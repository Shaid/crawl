/**
 * The control room (game-rules 22.1; rules13 `controlRoom`, harness `ctlroom`) in the engine's 'control' mode: keys and idle polls replayed from the snapshot, the
 * three endings and what the interpreter does after them (the home town and the inn's hand-over, the game-over routine, the plain abort), save / restore inside
 * the room. Uses the debug `controlRoom` command. The room's two constant words are replaced by synthetic ones here (the world's copy): no answer of the game is
 * typed, read or written by this test. Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';
import { g } from '../rules-mem';
import { controlRoom } from '../rules13';
import { nullBcTty } from '../rules11';
import { noText } from '../rules9';

const have = haveRetail();
let W: Mm2World | null = null;
const SYN = { word: Uint8Array.from([0x51, 0x58, 0x5a, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0]), answer: Uint8Array.from([0x4b, 0x4a, 0x57, 0x56, 0x4b, 0x4a, 0x57, 0x56]) };
const world = (): Mm2World => (W ??= { ...(Mm2Engine.load(retailFiles(), 'amiga') as Mm2World), secret: SYN });
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const at = (ev: Mm2Event[], what: string) => ev.filter(e => e.what === what);
const V = (st: Mm2State) => Mm2Engine.view(st);
const A = g;
const type = (st: Mm2State, s: number[]) => s.flatMap(k => run(st, { kind: 'ctlKey', key: k }));
/** a party with the bit the room wants (+0x81 bit 5) on its first member */
function ready(): Mm2State {
  const st = Mm2Engine.newGame(world(), 7);
  const ch = charPtr(st.mem, 0); st.mem.w8(ch + 129, st.mem.r8(ch + 129) | 0x20);
  return st;
}
/** the word through the substitution the room drew (A4-23888, the live memory holds the state reached) */
const wanted = (st: Mm2State) => Array.from({ length: 8 }, (_, i) => st.mem.r8(A(-23888) + i));

describe.skipIf(!have)('MM2 control room in the engine', () => {
  it('a wrong word sends the party to (0, 0) of the screen and back to exploring', () => {
    const st = ready();
    run(st, { kind: 'controlRoom' });
    expect(st.mode).toBe('control');
    expect(V(st).control!.phase).toBe('word');
    const ev = type(st, [0x41, 0x0d]);
    expect(at(ev, 'control-wrong')).toHaveLength(1);
    expect(st.mode).toBe('explore');
    expect([V(st).pose.x, V(st).pose.y]).toEqual([0, 0]);
  });
  it('the word without the party bit is refused too', () => {
    const st = Mm2Engine.newGame(world(), 7);
    for (let i = 0; i < 6; i++) { const ch = charPtr(st.mem, i); st.mem.w8(ch + 129, st.mem.r8(ch + 129) & ~0x20); }
    run(st, { kind: 'controlRoom' });
    expect(at(type(st, [0x51, 0x58, 0x5a, 0x0d]), 'control-wrong')).toHaveLength(1);
  });
  it('the word, the timed prompt and the win: 50,000,000 experience each once, the roster save, the inn; equal to the routine run straight through', () => {
    const st = ready();
    const xp0 = [0, 1, 2, 3, 4, 5].map(i => st.mem.r32(charPtr(st.mem, i) + 98));
    run(st, { kind: 'controlRoom' });
    const snap = st.ctl!.snap.clone();
    type(st, [0x71, 0x78, 0x7a, 0x0d]);   // lower case: the routine upper-cases the word
    expect(V(st).control!.phase).toBe('timed');
    const t0 = V(st).control!.time;
    run(st, { kind: 'ctlWait', polls: 10 });
    expect(t0 - V(st).control!.time).toBe(750);
    type(st, [0x41, 0x42, 0x0d]);          // too short: asked again
    expect(V(st).control!.phase).toBe('timed');
    const w = wanted(st);
    const keys = [0x71, 0x78, 0x7a, 0x0d, -10, 0x41, 0x42, 0x0d, ...w, 0x0d];
    type(st, [...w, 0x0d]);
    expect(V(st).control!.phase).toBe('closing');
    run(st, { kind: 'ctlWait', polls: 30 });
    const ev = type(st, [0x20]);
    expect(at(ev, 'game-won')).toHaveLength(1);
    expect(at(ev, 'roster-saved')).toHaveLength(1);
    expect(st.mode).toBe('front');
    expect(st.fe!.screen).toBe('inn');
    for (let i = 0; i < 6; i++) expect(st.ctl ?? null).toBe(null), expect(st.mem.r32(charPtr(st.mem, i) + 98)).toBe((xp0[i] + 50_000_000) >>> 0);
    // the routine straight through on the snapshot with the same keys (and 30 idle polls in the closing pictures) leaves the same bytes before the interpreter's tail
    const ref = snap.clone(), q = [...keys, -30, 0x20];
    const io = { key: () => { while (q[0] < 0) q.shift(); return q.shift()!; }, poll: () => { if (q[0] < 0) { q[0]++; if (!q[0]) q.shift(); return 0; } return q.shift()!; }, call: (n: string, a: number[]) => (n === 'load' ? 0x3c0000 + a[0] : 0) };
    expect(controlRoom({ m: ref, t: nullBcTty(), s: noText, io, secret: SYN })).toBe('won');
    for (let i = 0; i < 6; i++) expect(ref.r32(charPtr(ref, i) + 98)).toBe(st.mem.r32(charPtr(st.mem, i) + 98));
    // null control: the timed word typed as it is (not through the substitution) is not taken
    const s2 = ready(); run(s2, { kind: 'controlRoom' }); type(s2, [0x51, 0x58, 0x5a, 0x0d]);
    if (wanted(s2).join() !== Array.from(SYN.answer).join()) { type(s2, [...SYN.answer, 0x0d]); expect(V(s2).control!.phase).toBe('timed'); }
  });
  it('the time runs out: the game-over routine (death counter + 1, Enter), the home town, the inn', () => {
    const st = ready();
    const d0 = st.mem.r16(A(-31090));
    run(st, { kind: 'controlRoom' });
    type(st, [0x51, 0x58, 0x5a, 0x0d]);
    const ev = run(st, { kind: 'ctlWait', polls: 12001 });   // 900,000 / 75 = 12,000 polls bring the clock to 0; the next poll reads it as Enter
    expect(at(ev, 'control-timeout')).toHaveLength(1);
    expect(st.mem.r16(A(-31090))).toBe(d0 + 1);
    // the routine's window waits for Enter (play audit 2026-12-04: the same routine as the party's death), then the roster read back and the inn
    expect(st.mode).toBe('over');
    expect(at(run(st, { kind: 'answer', key: 0x0d }), 'roster-read')).toHaveLength(1);
    expect(st.mode).toBe('front');
  });
  it('save / restore inside the room continues identically', () => {
    const st = ready();
    run(st, { kind: 'controlRoom' });
    type(st, [0x51, 0x58, 0x5a, 0x0d]);
    run(st, { kind: 'ctlWait', polls: 5 });
    const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
    expect(st2.mode).toBe('control');
    for (const s of [st, st2]) { const w = wanted(s); type(s, [...w, 0x0d, 0x20]); }
    expect(Buffer.from(st2.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
    expect(st2.mode).toBe('front');
  });
});

describe.skipIf(!have)('MM2 water hazard in the engine (game-rules 20.2)', () => {
  it('the message waits for a key; the key puts the party on the attrib entry square; save / restore while it waits', async () => {
    const { terrainClass } = await import('../rules10');
    // an overland square of water (terrain class 4) on a screen whose graphics set is not 10, with nobody of skill 12 in the starting party
    let st: Mm2State | null = null;
    for (let sc = 0; sc < 60 && !st; sc++) for (let p = 0; p < 256 && !st; p++) {
      const s = Mm2Engine.newGame(world(), 11, { screen: sc, x: p & 15, y: p >> 4, facing: 0 });
      if (!V(s).outdoor || s.mem.r8(A(-30304)) === 10) { p = 256; continue; }
      if (terrainClass(s.mem, s.mem.r8(A(-21946) + p)) === 4 && s.mem.r8(A(-21974)) < 0x80) st = s;   // not an event square
    }
    if (!st) return;   // no such square in these files
    let ev: Mm2Event[] = [];
    for (let i = 0; i < 200 && st.mode === 'explore'; i++) { ev = run(st, { kind: 'turn', by: 1 }); const md: string = st.mode; if (md === 'prompt' || md === 'battle') return; }
    expect(st.mode).toBe('event');
    expect(V(st).event!.hazard).toBe(true);
    expect(at(ev, 'swept')).toHaveLength(1);
    const st2 = Mm2Engine.restore(world(), Mm2Engine.save(st));
    for (const s of [st, st2]) run(s, { kind: 'answer', key: 0x20 });
    for (const s of [st, st2]) {
      expect(s.mode).not.toBe('event');
      const e = s.mem.r8(A(-22028));
      expect([V(s).pose.x, V(s).pose.y]).toEqual([e & 15, e >> 4]);
    }
    expect(Buffer.from(st2.mem.win).equals(Buffer.from(st.mem.win))).toBe(true);
  });
});
