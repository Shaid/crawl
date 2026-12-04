/**
 * The MM2 adapter's action list is the one dispatch path (docs/mm-classic-ui-design.md 2.2): a script played by the game's keys and the same script played by action
 * ids (and, where the screen has hotspots, by clicks) must send the engine the same commands and leave the same bytes. Retail-gated (the engine needs the user's
 * files); no retail text is asserted.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { retailFiles, haveRetail } from '../../mm2/remake/node-files';
import { Mm2Classic } from './adapter';
import { actionForKey } from '../dispatch';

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
const IDS: (string | { engine: Mm2Cmd })[] = ['turn.right', 'turn.left', 'move.forward', 'panel.protect', 'panel.options', 'view.2', 'sheet.close', 'move.back', { engine: { kind: 'encounter' } },
  'prompt.bribe', 'bribe.gold', 'bribe.digit.1', 'bribe.digit.0', 'bribe.pay'];

describe.skipIf(!have)('MM2 adapter: keys and the action list send the same commands', () => {
  it('a walk + encounter + bribe script: equal command logs and equal engine bytes', () => {
    const k = byKeys(KEYS), i = byIds(IDS);
    expect(k.log.length).toBeGreaterThan(4);
    expect(k.log).toEqual(i.log);
    expect(bytes(k.st).equals(bytes(i.st))).toBe(true);
    expect(k.log.some(c => c.kind === 'prompt' && c.choice === 'bribe' && c.bribe?.amount === 10 && c.bribe.what === 'gold')).toBe(true);
  });

  it('battle: one key per able member, the last one sends the round with every order', () => {
    // find a seed whose forced encounter ends in a fight the party must order (the prompt answered A)
    for (let seed = 1; seed < 40; seed++) {
      const pre: Step[] = [{ engine: { kind: 'encounter' } }, 'KeyA'];
      const k0 = byKeys(pre, seed);
      if (k0.st.mode !== 'battle') continue;
      const v = Mm2Engine.view(k0.st), able = v.party.filter(p => p.able).length;
      const orderKeys = ['KeyA', 'KeyF', 'KeyS', 'KeyB', 'KeyR', 'KeyA'].slice(0, able);
      const orderIds = ['order.attack', 'order.fight', 'order.shoot', 'order.block', 'order.run', 'order.attack'].slice(0, able);
      const k = byKeys([...pre, ...orderKeys], seed), i = byIds([{ engine: { kind: 'encounter' } }, 'prompt.attack', ...orderIds], seed);
      expect(k.log).toEqual(i.log);
      const round = k.log.at(-1)!;
      expect(round.kind).toBe('round');
      expect((round as Extract<Mm2Cmd, { kind: 'round' }>).orders!.filter(Boolean).length).toBe(able);
      expect(bytes(k.st).equals(bytes(i.st))).toBe(true);
      // null control: one order key fewer sends no round
      const short = byKeys([...pre, ...orderKeys.slice(0, -1)], seed);
      expect(short.log.at(-1)!.kind).not.toBe('round');
      return;
    }
    throw new Error('no seed gave a battle');
  });

  it('null control: another key script sends other commands', () => {
    const k = byKeys(KEYS), other = byKeys(KEYS.map(s => (s === 'ArrowRight' ? 'ArrowLeft' : s)));
    expect(other.log).not.toEqual(k.log);
  });

  it('the game\'s keys only: W and M are not actions of the original mode (the shell map keeps them as aliases)', () => {
    const st = Mm2Engine.newGame(world(), 1, {}) as Mm2State, ad = new Mm2Classic(), acts = ad.actions(Mm2Engine.view(st));
    for (const k of ['KeyW', 'KeyM']) expect(actionForKey(acts, k)).toBeNull();
    for (const k of ['ArrowUp', 'Numpad4', 'KeyB', 'KeyR', 'KeyU', 'KeyP', 'Digit1', 'KeyS']) expect(actionForKey(acts, k)).not.toBeNull();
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
