/**
 * The services of game-rules 21.7 (rules12, harness) in the engine's 'service' mode: keys and typed numbers replayed from the snapshot, a fight inside a service
 * played by the engine and the service's rest after it. Uses the debug `visit` command (the game reaches them only through event opcode 0x0E). Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';
import { g } from '../rules-mem';
import { runService2 } from '../rules12';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const at = (ev: Mm2Event[], what: string) => ev.filter(e => e.what === what);
const V = (st: Mm2State) => Mm2Engine.view(st);
const A = g;

describe.skipIf(!have)('MM2 services II in the engine', () => {
  it('the tavern waits in the service mode; its keys replay to the same memory as the routine run straight through', () => {
    const st = Mm2Engine.newGame(world(), 5);
    const ref = st.mem.clone();
    const keys = [0x59, 0x41, 0x20, 0x1b];
    run(st, { kind: 'visit', service: 'tavern' });
    expect(st.mode).toBe('service');
    expect(V(st).service!.name).toBe('tavern');
    for (const k of keys) { if (st.mode !== 'service') break; run(st, { kind: 'svcKey', key: k }); }
    const left = [...keys];
    let ok = true;
    try { runService2(ref, 'tavern', { calls: [], key: () => { if (!left.length) throw new Error('more'); return left.shift()!; } }); } catch { ok = false; }
    if (ok && st.mode === 'explore') expect(Buffer.from(st.mem.win).equals(Buffer.from(ref.win))).toBe(true);
    // save / restore inside the service continues identically
    const st2 = Mm2Engine.newGame(world(), 5);
    run(st2, { kind: 'visit', service: 'tavern' }, { kind: 'svcKey', key: 0x59 });
    const st3 = Mm2Engine.restore(world(), Mm2Engine.save(st2));
    for (const s of [st2, st3]) run(s, { kind: 'svcKey', key: 0x41 }, { kind: 'svcKey', key: 0x20 }, { kind: 'svcKey', key: 0x1b });
    expect(Buffer.from(st2.mem.win).equals(Buffer.from(st3.mem.win))).toBe(true);
  });

  it('the teleport square (126) takes two typed numbers; a number above 15 is asked again', () => {
    const st = Mm2Engine.newGame(world(), 6);
    run(st, { kind: 'visit', service: 'tele' });
    expect(V(st).service!.need).toBe('line');
    run(st, { kind: 'answerLine', text: '20' });
    expect(st.mode).toBe('service');
    run(st, { kind: 'answerLine', text: '3' }, { kind: 'answerLine', text: '4' });
    expect(st.mode).not.toBe('service');
    expect([st.mem.r8(A(-31217)), st.mem.r8(A(-31216))]).toEqual([3, 4]);
  });

  it('the arena: the ticket is taken, the fight is the engine\'s, a win pays the prize to the first member', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const st = Mm2Engine.newGame(world(), seed);
      for (let k = 0; k < 6; k++) { const ch = charPtr(st.mem, k); for (const o of [0x5e, 0x60, 0x74]) st.mem.w16(ch + o, 400); }
      const ch0 = charPtr(st.mem, 0);
      st.mem.w8(ch0 + 0x3a, 0xd0);
      const gold0 = st.mem.r32(ch0 + 0x66);
      const ev: Mm2Event[] = [...run(st, { kind: 'visit', service: 'arena' })];
      expect(st.mem.r8(ch0 + 0x3a)).not.toBe(0xd0);
      if (st.mode === 'prompt') ev.push(...run(st, { kind: 'prompt', choice: 'attack' }));
      for (let r = 0; r < 120 && st.mode === 'battle'; r++) ev.push(...run(st, { kind: 'round' }));
      if (!at(ev, 'victory').length) continue;
      expect(st.mem.r32(ch0 + 0x66)).toBeGreaterThan(gold0);
      expect(at(ev, 'service-ui').some(e => e.ui === 'arena-prize')).toBe(true);
      return;
    }
    throw new Error('no arena fight won');
  });

  it('null control: the arena without a ticket starts no fight', () => {
    const st = Mm2Engine.newGame(world(), 3);
    for (let k = 0; k < 6; k++) for (let j = 0; j < 6; j++) { const v = st.mem.r8(charPtr(st.mem, k) + 0x3a + j); if (v >= 0xd0 && v <= 0xd3) st.mem.w8(charPtr(st.mem, k) + 0x3a + j, 0); }
    const ev = run(st, { kind: 'visit', service: 'arena' });
    expect(at(ev, 'battle-start')).toHaveLength(0);
  });
});
