/**
 * MM1 on the MM2 engine, R8 `m1m2-play-screen`: the mode plays on MM2's original-mode screen (tools/mm-classic/mm2/view.ts with the optional
 * `Mm2OriginalHooks` for its pictures), so its keys are MM2's classic adapter's: M is the auto-map (MM2's explore command M, CODE+0x223A), not the debug
 * encounter of the old walker key map; game over takes Enter; the gate's Esc reaches the gate as a key. Numbers only; skips without both titles' files.
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld } from '../node-files';
import { M1m2Engine } from '../shell-entry';
import { Mm2Engine, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { Mm2Classic } from '../../mm-classic/mm2/adapter';
import { actionForKey } from '../../mm-classic/dispatch';
import { MM2_KEYMAP } from '../../mm2/remake/shell-entry';

describe('R8: the screen\'s keys (no data)', () => {
  it('null control: the old walker key map sent M as the debug encounter', () => {
    expect(JSON.stringify(MM2_KEYMAP['KeyM'] ?? null)).toContain('encounter');
  });
});

describe.skipIf(!haveBoth())('R8: MM2\'s screen keys in this mode (user data)', () => {
  const press = (st: Mm2State, ad: Mm2Classic, code: string) => {
    const v = Mm2Engine.view(st);
    ad.sync(v);
    const a = actionForKey(ad.actions(v), code);
    const c = a ? ad.apply(v, a.id) : null;
    if (c) M1m2Engine.step(st, [c as Mm2Cmd]);
    return c;
  };
  it('M in Sorpigal opens the auto-map (a command routine), no fight', () => {
    const w = builtWorld({ roster: 'mm2' });
    const st = M1m2Engine.newGame(w, 3, { front: false, screen: 0, party: [0, 1, 2, 3, 4, 5] }) as Mm2State, ad = new Mm2Classic();
    expect(press(st, ad, 'KeyM')).toEqual({ kind: 'command', key: 0x4d });
    expect(st.mode).toBe('command');
    expect(Mm2Engine.view(st).battle).toBeNull();
    expect(Mm2Engine.view(st).prompt).toBeNull();
  }, 300_000);
  it('at the CAVE7 typed-word square the screen\'s Esc ends the gate and the party walks on', () => {
    const w = builtWorld({ roster: 'mm2' });
    const st = M1m2Engine.newGame(w, 3, { front: false, screen: 0, party: [0, 1, 2, 3, 4, 5] }) as Mm2State, ad = new Mm2Classic();
    const s = w.mm1.screens.findIndex(x => x.ovr.name === 'CAVE7.OVR');
    M1m2Engine.step(st, [{ kind: 'warp', screen: s, x: 7, y: 11, facing: 0 }, { kind: 'trigger' }]);
    expect(st.mode).toBe('event');
    for (const k of ['KeyQ', 'Enter', 'Digit5']) press(st, ad, k);   // made-up wrong input
    expect(st.mode).toBe('event');
    for (let i = 0; i < 4 && st.mode === 'event'; i++) press(st, ad, 'Escape');
    expect(st.mode).toBe('explore');
  }, 300_000);
});
