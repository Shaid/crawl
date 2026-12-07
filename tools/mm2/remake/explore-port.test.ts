/**
 * Inventory phase M3 in the engine: the explore commands that run as TypeScript ports (`explore-run.ts` `PORTED`, `tools/mm2/explore.ts`) against the routine run
 * on the 68000 interpreter (test oracle only) from the same engine snapshots, key by key: the same drawing (the views replay the op list), the same stop and keys
 * taken, the same memory after. The ports' agreement with the game itself is `__tests__/explore.test.ts` (Unicorn vectors). Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runPicture } from './screenrun';
import { runPort, PORTED } from './explore-run';
import { GfxPages } from '../gfx-pages';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const ENTRY: Record<string, number> = { controls: 0x13cce, exchange: 0x20f58, dismiss: 0x141f4 };
const KEY: Record<string, number> = { controls: 0x43, exchange: 0x45, dismiss: 0x44 };
const pic = (ops: import('../gfx-pages').GfxOp[]) => { const p = new GfxPages(); p.replay(ops); return [p.rows(0), p.rows(1)]; };

/** two hirelings (roster records 24 and 25) after the six characters: party places 7 and 8 */
const hirelings = (st: Mm2State) => {
  const P = 0x167ffe - 31082;
  st.mem.w16(P + 12, 24); st.mem.w16(P + 14, 25); st.mem.w16(0x167ffe - 31066, 8);
};
/** both ways from the command's snapshot, after every prefix of `keys` */
function agree(name: string, keys: number[], prep?: (st: Mm2State) => void) {
  const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
  prep?.(st);
  run(st, { kind: 'command', key: KEY[name] });
  expect(st.mode).toBe('command');
  const c = st.xc!;
  expect(c.name).toBe(name);
  for (let n = 0; n <= keys.length; n++) {
    const a = c.snap.clone(), b = c.snap.clone();
    const ks = keys.slice(0, n);
    const p = runPort(world().exe!, a, name, c.args, ks);
    const q = runPicture(world().exe!, b, ENTRY[name], c.args, ks, world().strdat, undefined, { numReal: true, blits: true });
    expect(p.stop, `${name} ${n}`).toBe(q.stop);
    expect(p.used).toBe(q.used);
    expect(pic(p.ops)).toEqual(pic(q.ops));
    expect(Buffer.from(a.win).equals(Buffer.from(b.win)), 'memory').toBe(true);
    expect(p.calls).toEqual(q.calls);
    if (p.stop === 'done') break;
  }
}

describe.skipIf(!have)('inventory M3: ported explore commands equal the routine on the interpreter over engine states', () => {
  it('the port table names only routines the dispatch calls', () => {
    for (const k of Object.keys(PORTED)) expect(ENTRY[k]).toBeDefined();
  });
  it('C, the options screen: every toggle, a wrap of the difficulty and delay, Esc', () => {
    agree('controls', [0x31, 0x32, 0x33, 0x33, 0x33, 0x33, 0x34, 0x20, 0x41, 0x35, 0x1b]);
  });
  it('E, exchange: two places, then again the same place twice, a key out of range, Esc', () => {
    agree('exchange', [0x31, 0x33]);
    agree('exchange', [0x32, 0x20, 0x32]);
    agree('exchange', [0x31, 0x1b]);
  });
  it('D, dismiss: a character\'s digit (refused), a digit past the party, a hireling\'s digit; Esc; with no hireling', () => {
    agree('dismiss', [0x31, 0x39, 0x37, 0x1b], hirelings);
    agree('dismiss', [0x38, 0x1b], hirelings);
    agree('dismiss', [0x20, 0x1b], hirelings);
    agree('dismiss', [0x32, 0x1b]);
  });
  it('null control: a different key script changes the memory or the picture', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    run(st, { kind: 'command', key: 0x45 });
    const c = st.xc!, a = c.snap.clone(), b = c.snap.clone();
    runPort(world().exe!, a, 'exchange', c.args, [0x31, 0x33]);
    runPicture(world().exe!, b, 0x20f58, c.args, [0x31, 0x32], world().strdat);
    expect(Buffer.from(a.win).equals(Buffer.from(b.win))).toBe(false);
  });
  it('the engine runs them: a command, its keys, the end committed (save in the middle restores)', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    const p0 = st.mem.r16(0x167ffe - 31082), p2 = st.mem.r16(0x167ffe - 31082 + 4);
    run(st, { kind: 'command', key: 0x45 }, { kind: 'cmdKey', key: 0x31 });
    expect(st.mode).toBe('command');
    const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    for (const s of [st, saved]) {
      run(s, { kind: 'cmdKey', key: 0x33 });
      expect(s.mode).toBe('explore');
      expect([s.mem.r16(0x167ffe - 31082), s.mem.r16(0x167ffe - 31082 + 4)]).toEqual([p2, p0]);
    }
  });
  it('the engine runs D: a hireling dismissed (save in the middle restores), the party size and places as the routine leaves them', () => {
    const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
    hirelings(st);
    run(st, { kind: 'command', key: 0x44 }, { kind: 'cmdKey', key: 0x31 });
    expect(st.mode).toBe('command');
    const saved = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    for (const s of [st, saved]) {
      run(s, { kind: 'cmdKey', key: 0x37 });
      expect(s.mode).toBe('explore');
      expect(s.mem.r16(0x167ffe - 31066)).toBe(7);
      expect([s.mem.r16(0x167ffe - 31082 + 12), s.mem.r16(0x167ffe - 31082 + 14)]).toEqual([25, 0xffff]);
    }
  });
});
