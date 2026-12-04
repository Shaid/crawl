/**
 * The engine's battle through the party command menu (game-rules 21, rules11 `commandMenu`): `battleKey` replays the round from its start with the keys so far;
 * `round` feeds the menu the orders' keys. Needs the user's files (skips without them).
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]): Mm2Event[] => Mm2Engine.step(st, c);
const at = (ev: Mm2Event[], what: string) => ev.filter(e => e.what === what);
const V = (st: Mm2State) => Mm2Engine.view(st);
const buff = (st: Mm2State) => { for (let k = 0; k < 6; k++) { const ch = charPtr(st.mem, k); for (const o of [0x5e, 0x60, 0x74]) st.mem.w16(ch + o, 250); } };
const strip = (ev: Mm2Event[]) => ev.map(({ tick: _t, ...e }) => e);
function battle(seed: number): Mm2State | null {
  const st = Mm2Engine.newGame(world(), seed); buff(st);
  run(st, { kind: 'warp', screen: 17 }, { kind: 'encounter' });
  if (st.mode === 'prompt') run(st, { kind: 'prompt', choice: 'attack' });
  return st.mode === 'battle' ? st : null;
}
const clone = (st: Mm2State) => Mm2Engine.restore(world(), Mm2Engine.save(st));

describe.skipIf(!have)('MM2 battle through the party command menu', () => {
  it('the menu asks a member on entering the battle; B for each member plays the same round as the round command with wait orders', () => {
    let n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const st = battle(seed); if (!st) continue;
      const ref = clone(st);
      expect(V(st).battle!.menu?.ctx ?? 'menu').toBe('menu');
      const ev: Mm2Event[] = [];
      for (let k = 0; k < 20 && st.mode === 'battle' && V(st).battle!.round === ref.round; k++) ev.push(...run(st, { kind: 'battleKey', key: 'B' }));
      const ev2 = run(ref, { kind: 'round', orders: Array(8).fill({ kind: 'wait' }) });
      expect(strip(ev)).toEqual(strip(ev2));
      expect(Buffer.from(st.mem.win).equals(Buffer.from(ref.mem.win))).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3);
  });

  it('a key the member may not give is filtered (the prompt stays); Esc at the target prompt goes back to the orders', () => {
    let n = 0;
    for (let seed = 1; seed <= 20 && n < 3; seed++) {
      const st = battle(seed); if (!st) continue;
      const a = V(st).battle!.menu;
      if (!a || a.allowed.shoot) continue;
      run(st, { kind: 'battleKey', key: 'S' });
      expect(V(st).battle!.menu).toEqual(a);
      expect(V(st).battle!.keys).toBe(1);
      if (a.allowed.melee && V(st).battle!.melee > 1) {
        run(st, { kind: 'battleKey', key: 'F' });
        expect(V(st).battle!.menu!.ctx).toBe('target');
        run(st, { kind: 'battleKey', key: 0x1b });
        expect(V(st).battle!.menu!.ctx).toBe('menu');
        expect(V(st).battle!.menu!.member).toBe(a.member);
      }
      n++;
    }
    expect(n).toBeGreaterThan(0);
  });

  it('a round opens up to its first question: the monsters before it have acted, shown once (play audit 2026-12-04)', () => {
    let n = 0;
    for (let seed = 1; seed <= 40 && n < 2; seed++) {
      const st = Mm2Engine.newGame(world(), seed); buff(st);
      run(st, { kind: 'warp', screen: 17 }, { kind: 'encounter' });
      if (st.mode !== 'prompt') continue;
      const hp0 = V(st).party.reduce((a, p) => a + p.hp, 0);
      const ev = run(st, { kind: 'prompt', choice: 'attack' });
      if ((st.mode as string) !== 'battle' || !V(st).battle!.menu || !at(ev, 'monster-attack').some(e => (e.damage as number) > 0)) continue;
      // the blows are in the memory the view reads before any key (null control: the round's start snapshot still has the party unhurt)
      expect(V(st).party.reduce((a, p) => a + p.hp, 0)).toBeLessThan(hp0);
      expect(st.bk!.snap.r16(charPtr(st.bk!.snap, 0) + 0x5e)).toBe(250);
      // the first key replays the round from its start and shows only what is new
      const ev2 = run(st, { kind: 'battleKey', key: 'B' });
      expect(at(ev2, 'round')).toHaveLength(0);
      n++;
    }
    expect(n).toBeGreaterThan(0);
  });

  it('cast: C asks the level, Esc goes back to the orders', () => {
    let n = 0;
    for (let seed = 1; seed <= 30 && n < 2; seed++) {
      const st = battle(seed); if (!st) continue;
      const a = V(st).battle!.menu;
      if (!a?.allowed.cast) continue;
      run(st, { kind: 'battleKey', key: 'C' });
      expect(V(st).battle!.menu!.ctx).toBe('level');
      run(st, { kind: 'battleKey', key: 0x1b });
      expect(V(st).battle!.menu!.ctx).toBe('menu');
      n++;
    }
    expect(n).toBeGreaterThan(0);
  });

  it('save / restore in the middle of a round continues identically', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const st = battle(seed); if (!st) continue;
      run(st, { kind: 'battleKey', key: 'A' });
      if (st.mode !== 'battle' || !st.bk) continue;
      const st2 = clone(st);
      const keys: Mm2Cmd[] = ['A', 'B', 'A', 'R', 'B', 'A', 'B', 'A'].map(key => ({ kind: 'battleKey', key }));
      const e1 = run(st, ...keys), e2 = run(st2, ...keys);
      expect(strip(e1)).toEqual(strip(e2));
      expect(Buffer.from(st.mem.win).equals(Buffer.from(st2.mem.win))).toBe(true);
      return;
    }
    throw new Error('no battle with a round under way');
  });

  it('a whole fight by menu keys: attacks hit, the battle ends', () => {
    for (let seed = 24; seed <= 40; seed++) {
      const st = battle(seed); if (!st) continue;
      const ev: Mm2Event[] = [];
      for (let k = 0; k < 600 && st.mode === 'battle'; k++) {
        const a = V(st).battle!.menu;
        ev.push(...run(st, a && !a.allowed.melee ? { kind: 'battleKey', key: 'B' } : { kind: 'battleKey', key: 'A' }));
      }
      if (st.mode === 'battle') continue;
      expect(at(ev, 'swing').length).toBeGreaterThan(0);
      if (at(ev, 'victory').length) return;
    }
    throw new Error('no fight won by menu keys');
  });

  it('V opens the character sheet (CODE+0x907A, game-rules 23.4): the sheet asks, V the spell book, Esc back to the orders', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const st = battle(seed); if (!st) continue;
      const a = V(st).battle!.menu; if (!a || a.ctx !== 'menu') continue;
      const ev = run(st, { kind: 'battleKey', key: 'V' });
      expect(at(ev, 'battle-screen').length).toBe(1);
      expect(V(st).battle!.menu!.ctx).toBe('sheet');
      run(st, { kind: 'battleKey', key: 'V' });
      expect(V(st).battle!.menu!.ctx).toBe('book');
      run(st, { kind: 'battleKey', key: 0x1b });
      expect(V(st).battle!.menu!.ctx).toBe('sheet');
      run(st, { kind: 'battleKey', key: 'Q' });   // Q ends the member's sheet into the quick reference
      expect(V(st).battle!.menu!.ctx).toBe('sheet');
      run(st, { kind: 'battleKey', key: 0x1b });
      expect(V(st).battle!.menu).toEqual(a);
      return;
    }
    throw new Error('no battle');
  });

  it('D opens the options screen (CODE+0x13CCE): 1 toggles the sounds, 4 steps the delay, Esc back; the switches stay changed', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const st = battle(seed); if (!st) continue;
      const a = V(st).battle!.menu; if (!a || a.ctx !== 'menu') continue;
      const s0 = st.mem.r8(0x167ffe - 31152), d0 = st.mem.r8(0x167ffe - 31149);
      run(st, { kind: 'battleKey', key: 'D' });
      expect(V(st).battle!.menu!.ctx).toBe('options');
      run(st, { kind: 'battleKey', key: '1' }, { kind: 'battleKey', key: '4' });
      const ev = run(st, { kind: 'battleKey', key: 0x1b });
      expect(V(st).battle!.menu!.ctx).toBe('menu');
      const o = at(ev, 'options');
      expect(o.length).toBe(1);
      expect(o[0].sounds).toBe(s0 ^ 1);
      expect(o[0].delay).toBe(((d0 + 1) & 0xff) > 9 ? 0 : d0 + 1);
      expect(st.mem.r8(0x167ffe - 31152)).toBe(s0 ^ 1);
      return;
    }
    throw new Error('no battle');
  });
});
