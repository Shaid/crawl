/**
 * MM1 on the MM2 engine, R8 `m1m2-gate-exit`: a remake-only Esc ends a by-reference gate run (gate-run.ts `escExit`) as "no match", so the party can walk
 * off a gate square whose original asks for keys for ever on a wrong path (CAVE7's typed-word square). Wrong paths only: the keys are Esc, Enter, Space and
 * '#', which no stored word, letter or digit can match. Numbers only; skips without both titles' files.
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld } from '../node-files';
import { runGate, GATE_FORBID } from '../gate-run';
import { GATE_HANDLERS } from '../translate/gates';
import { entriesOf } from '../translate/events';
import { MASK } from '../world';
import { M1m2Engine } from '../shell-entry';
import { Mm2Engine, type Mm2State } from '../../mm2/remake/engine';

const KEYS = [0x23, 0x0d, 0x20, 0x1b];   // '#', Enter, Space, Esc

describe.skipIf(!haveBoth())('R8: Esc leaves a gate (user data, wrong paths only)', () => {
  const runs = (escExit: boolean) => {
    const w = builtWorld(), out: { ov: string; h: number; cell: number; end: string; match: boolean; keys: number }[] = [];
    for (const [ov, hs] of Object.entries(GATE_HANDLERS)) {
      const s = w.mm1.screens.findIndex(x => x.ovr.name === ov + '.OVR');
      for (const [, cell, mask, h] of entriesOf(w.mm1, s)) {
        if (!hs.includes(h)) continue;
        const o = w.mm1.screens[s].ovr, od = new Uint8Array(o.data.length + o.bss);
        od.set(o.data);
        let n = 0, end = 'out of keys', match = false;
        try {
          const r = runGate(w.mm1, { screen: s, cell, facing: MASK.findIndex(m => m & mask), nparty: 1, od, record: () => new Uint8Array(0x80),
            key: () => { if (n >= 24) throw new Error('out of keys'); return KEYS[n++ % KEYS.length]; }, rand: () => 1, forbid: GATE_FORBID[ov], escExit });
          end = r.end; match = r.match;
        } catch (e) { expect((e as Error).message).toBe('out of keys'); }
        out.push({ ov, h, cell, end, match, keys: n });
      }
    }
    return out;
  };
  it('with escExit every gate run ends, none matches; runs that ended by themselves are unchanged; the original (escExit off) keeps asking somewhere', () => {
    const on = runs(true), off = runs(false);
    expect(on.length).toBeGreaterThanOrEqual(8);
    expect(on.every(r => r.end !== 'out of keys' && r.end !== 'forbid' && !r.match)).toBe(true);
    expect(on.filter(r => r.end === 'esc').length).toBeGreaterThan(0);
    // other gates unchanged: a run the original ends by itself ends the same way with the same keys
    on.forEach((r, i) => { if (off[i].end !== 'out of keys') expect(r).toEqual(off[i]); });
    // null control: without the remake's Esc at least one gate (CAVE7's typed-word square) never lets go
    expect(off.some(r => r.end === 'out of keys' && r.ov === 'CAVE7')).toBe(true);
  }, 300_000);

  it('in play: the stuck square takes Esc, the event ends and the party moves', () => {
    const w = builtWorld({ roster: 'mm2' });
    const st = M1m2Engine.newGame(w, 3, { front: false, screen: 0, party: [0, 1, 2, 3, 4, 5] }) as Mm2State;
    const s = w.mm1.screens.findIndex(x => x.ovr.name === 'CAVE7.OVR');
    M1m2Engine.step(st, [{ kind: 'warp', screen: s, x: 7, y: 11, facing: 0 }]);
    M1m2Engine.step(st, [{ kind: 'trigger' }]);
    expect(st.mode).toBe('event');
    for (const k of [0x23, 0x0d, 0x20, 0x23, 0x0d]) M1m2Engine.step(st, [{ kind: 'answer', key: k }]);
    expect(st.mode).toBe('event');   // the original keeps asking on a wrong path
    M1m2Engine.step(st, [{ kind: 'answer', key: 0x1b }]);
    for (let i = 0; i < 4 && st.mode === 'event'; i++) M1m2Engine.step(st, [{ kind: 'answer', key: 0x1b }]);   // Esc ends the gate; any page after it
    expect(st.mode).toBe('explore');
    const pose = () => Mm2Engine.view(st).pose, before = pose();
    let moved = false;
    for (let t = 0; t < 4 && !moved; t++) {
      // a turn on the square asks again (MM2 runs a cell's event after a turn; the gate is on every facing): Esc again
      for (let i = 0; i < 4 && st.mode === 'event'; i++) M1m2Engine.step(st, [{ kind: 'answer', key: 0x1b }]);
      M1m2Engine.step(st, [{ kind: 'move', dir: 'forward' }]);
      moved = pose().x !== before.x || pose().y !== before.y;
      if (!moved) M1m2Engine.step(st, [{ kind: 'turn', by: 1 }]);
    }
    expect(moved).toBe(true);
  }, 300_000);
});
