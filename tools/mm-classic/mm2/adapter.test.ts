/**
 * The MM2 adapter's action list is the one dispatch path (docs/mm-classic-ui-design.md 2.2): a script played by the game's keys and the same script played by action
 * ids (and, where the screen has hotspots, by clicks) must send the engine the same commands and leave the same bytes. Retail-gated (the engine needs the user's
 * files); no retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { retailFiles, haveRetail } from '../../mm2/remake/node-files';
import { Mm2Classic, bribeOffer } from './adapter';
import type { Mm2View } from '../../mm2/remake/engine';
import { actionForKey } from '../dispatch';
import { MM2_KEYMAP } from '../../mm2/remake/shell-entry';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);

type Step = string | { engine: Mm2Cmd };
/** play `script` (key codes, or a raw engine command for what is debug only) through the adapter; returns the command log and the final state */
function byKeys(script: Step[], seed = 3) {
  const st = Mm2Engine.newGame(world(), seed, {}) as Mm2State, ad = new Mm2Classic(), log: Mm2Cmd[] = [];
  for (const s of script) {
    if (typeof s !== 'string') { log.push(s.engine); Mm2Engine.step(st, [s.engine]); continue; }
    const v = Mm2Engine.view(st), a = actionForKey(ad.actions(v), s);
    if (!a) continue;
    const c = ad.apply(v, a.id);
    if (c) { log.push(c); Mm2Engine.step(st, [c]); }
  }
  return { st, log, ad };
}
function byIds(script: (string | { engine: Mm2Cmd })[], seed = 3) {
  const st = Mm2Engine.newGame(world(), seed, {}) as Mm2State, ad = new Mm2Classic(), log: Mm2Cmd[] = [];
  for (const s of script) {
    if (typeof s !== 'string') { log.push(s.engine); Mm2Engine.step(st, [s.engine]); continue; }
    const c = ad.apply(Mm2Engine.view(st), s);
    if (c) { log.push(c); Mm2Engine.step(st, [c]); }
  }
  return { st, log, ad };
}
const bytes = (st: Mm2State) => Buffer.from(Mm2Engine.save(st));

// one walk, the panel toggles, a member view, a forced encounter, a bribe attempt typed in full, then one battle round ordered member by member
const KEYS: Step[] = ['ArrowRight', 'ArrowLeft', 'Numpad8', 'KeyP', 'KeyO', 'Digit2', 'Escape', 'ArrowDown', { engine: { kind: 'encounter' } },
  'KeyB', 'Digit2', 'Digit1', 'Digit0', 'Enter'];
const IDS: (string | { engine: Mm2Cmd })[] = ['turn.right', 'turn.left', 'move.forward', 'panel.protect', 'panel.options', 'view.2', 'cmd.key.Escape', 'move.back', { engine: { kind: 'encounter' } },
  'prompt.bribe', 'bribe.gold', 'bribe.digit.1', 'bribe.digit.0', 'bribe.pay'];

describe.skipIf(!have)('MM2 adapter: keys and the action list send the same commands', () => {
  it('a walk + encounter + bribe script: equal command logs and equal engine bytes', () => {
    const k = byKeys(KEYS), i = byIds(IDS);
    expect(k.log.length).toBeGreaterThan(4);
    expect(k.log).toEqual(i.log);
    expect(bytes(k.st).equals(bytes(i.st))).toBe(true);
    // the bribe is the prompt's own keys (game-rules 28): B, 2 gold, the amount through the game's reader (1 0 Enter)
    const pk = k.log.filter(c => c.kind === 'promptKey').map(c => (c as { key: number }).key);
    expect(pk).toEqual([0x42, 0x32, 0x31, 0x30, 0x0d]);
  });

  it('battle: every key goes to the game\'s party command menu (battleKey); the menu\'s member and prompt come from the engine', () => {
    for (let seed = 1; seed < 40; seed++) {
      const pre: Step[] = [{ engine: { kind: 'encounter' } }, 'KeyA'];
      const k0 = byKeys(pre, seed);
      if (k0.st.mode !== 'battle') continue;
      const mn = Mm2Engine.view(k0.st).battle!.menu;
      if (!mn || !mn.allowed.melee) continue;
      const k = byKeys([...pre, 'KeyB', 'KeyA', 'KeyR'], seed), i = byIds([{ engine: { kind: 'encounter' } }, 'prompt.attack', 'order.block', 'order.attack', 'order.run'], seed);
      expect(k.log).toEqual(i.log);
      expect(k.log.slice(-3)).toEqual([0x42, 0x41, 0x52].map(key => ({ kind: 'battleKey', key })));
      expect(bytes(k.st).equals(bytes(i.st))).toBe(true);
      // the view model's actor is the member the menu asks
      const ad = new Mm2Classic(); ad.sync(Mm2Engine.view(k0.st));
      expect(ad.ui.actor).toBe(mn.member);
      // null control: a key the member may not give (S with no missile weapon) is not an action
      if (!mn.allowed.shoot) expect(actionForKey(ad.actions(Mm2Engine.view(k0.st)), 'KeyS')).toBeNull();
      return;
    }
    throw new Error('no seed gave a battle');
  });

  it('null control: another key script sends other commands', () => {
    const k = byKeys(KEYS), other = byKeys(KEYS.map(s => (s === 'ArrowRight' ? 'ArrowLeft' : s)));
    expect(other.log).not.toEqual(k.log);
  });

  it('the game\'s keys only: W is not an action of the original mode (the shell key map keeps it as an alias); M is the game\'s auto-map', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, ad = new Mm2Classic(), acts = ad.actions(Mm2Engine.view(st));
    expect(actionForKey(acts, 'KeyW')).toBeNull();
    for (const k of ['ArrowUp', 'Numpad4', 'KeyB', 'KeyR', 'KeyU', 'KeyP', 'Digit1', 'KeyS', 'KeyM']) expect(actionForKey(acts, k)).not.toBeNull();
  });

  it('M runs the dispatch\'s CODE+0x223A (the auto-map, game-rules 25.5) as the game\'s command; Esc leaves it; the debug encounter moved to F6 in the shell key map', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, ad = new Mm2Classic();
    const a = actionForKey(ad.actions(Mm2Engine.view(st)), 'KeyM')!;
    expect(a.cmd).toEqual({ kind: 'command', key: 0x4d });
    Mm2Engine.step(st, [ad.apply(Mm2Engine.view(st), a.id)!]);
    expect(st.mode).toBe('command');
    expect(Mm2Engine.view(st).command).toBeTruthy();   // the routine's screen (tiles only for squares the view redraw marked, A4-20300)
    const esc = actionForKey(ad.actions(Mm2Engine.view(st)), 'Escape')!;
    Mm2Engine.step(st, [ad.apply(Mm2Engine.view(st), esc.id)!]);
    expect(st.mode).toBe('explore');
    expect(MM2_KEYMAP.F6.cmd).toEqual({ kind: 'encounter' });
    // null control: outside explore (an encounter's prompt) M is not the auto-map
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    if (st.mode !== 'explore') expect(actionForKey(ad.actions(Mm2Engine.view(st)), 'KeyM')?.cmd ?? null).not.toEqual({ kind: 'command', key: 0x4d });
  });

  it('S searches (the game\'s own command, game-rules 20.5); the chest screen takes 1-4 and its picker a digit or Esc', () => {
    const st = Mm2Engine.newGame(world(), 24, {}) as Mm2State, ad = new Mm2Classic();
    expect(ad.keyAction(Mm2Engine.view(st), 'KeyS')?.cmd).toEqual({ kind: 'search' });
    st.mem.w32(0x167ffe - 16144, 100);   // gold in the found buffer: the chest screen opens
    Mm2Engine.step(st, [ad.apply(Mm2Engine.view(st), 'search')!]);
    expect(st.mode).toBe('chest');
    const v = Mm2Engine.view(st);
    expect(ad.actions(v).map(x => x.id)).toEqual(['chest.open', 'chest.disarm', 'chest.detect', 'chest.leave']);
    expect(ad.view(v).mode).toBe('chest');
    Mm2Engine.step(st, [ad.apply(v, 'chest.leave')!]);
    expect(st.mode).toBe('explore');
  });
});

describe('bribeOffer (browser audit 2026-12-05)', () => {
  const view = (keys: number[], text: string) => ({ mode: 'prompt', prompt: { surprise: 0, monsters: [], count: 1, keys, ask: 'amount', amount: { text, max: 5 } } }) as unknown as Mm2View;
  it('what is offered is the sub-key after B, not a digit of the typed amount', () => {
    // B, 2 (gold), then 1 5 Backspace 0: the typed 1 is not the food sub-key
    expect(bribeOffer(view([0x42, 0x32, 0x31, 0x35, 0x08, 0x30], '10'))).toEqual({ what: 'gold', text: '10' });
    expect(bribeOffer(view([0x42, 0x33, 0x31], '1'))).toEqual({ what: 'gems', text: '1' });
    // null control: the food sub-key is food
    expect(bribeOffer(view([0x42, 0x31, 0x32], '2'))).toEqual({ what: 'food', text: '2' });
    // a second bribe after Esc back to the menu: the last B counts
    expect(bribeOffer(view([0x42, 0x31, 0x1b, 0x42, 0x33, 0x31], '1'))?.what).toBe('gems');
  });
});
