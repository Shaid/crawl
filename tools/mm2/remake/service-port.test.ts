/**
 * Inventory phase M4 in the engine: the town services' screens run as TypeScript ports (`service-run.ts`, `tools/mm2/services.ts`) against the service routine run
 * on the 68000 interpreter (test oracle only) from the same engine memory, at every prefix of a key script: the same stop and answers taken, the same drawing (the
 * views replay the op list), the same host calls, the same memory after. The ports' agreement with the game itself is `__tests__/services.test.ts` (Unicorn
 * vectors). Seeds drive random key scripts per service over new games in several towns. Needs the user's files.
 */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2World, type Mm2State } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { runPicture, runSub } from './screenrun';
import { runServicePort } from './service-run';
import { GfxPages, type GfxOp } from '../gfx-pages';
import { SERVICE_ENTRY } from '../rules8';
import { SERVICE2_ENTRY } from '../rules12';
import type { PortSub } from './explore-run';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const pic = (ops: GfxOp[]) => { const p = new GfxPages(); p.replay(ops); return [p.rows(0), p.rows(1)]; };
const ENTRY: Record<string, number> = { ...SERVICE_ENTRY, ...SERVICE2_ENTRY };
const ARG: Record<string, number[]> = { item: [0, 1, 2], quest: [0, 1] };
/** keys a service's questions take (the door, members, letters of its lists, its commands, Esc / Space / Enter) */
const KEYS = [0x59, 0x59, 0x4e, 0x31, 0x32, 0x33, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x53, 0x54, 0x55, 0x1b, 0x1b, 0x20, 0x0d, 0x35, 0x30];
function* rnd(seed: number) { let x = seed >>> 0 || 1; for (;;) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; yield x; } }

function agree(name: string, arg: number, st: Mm2State, keys: number[]): number {
  const view = (mem: unknown) => (h: PortSub) => runSub(world().exe!, 0x53a0, [], { ...h, mem: mem as never, strdat: world().strdat, get handles() { return h.handles; }, set handles(v) { h.handles = v; } });
  let n = 0;
  for (; n <= keys.length; n++) {
    const a = st.mem.clone(), b = st.mem.clone(), ks = keys.slice(0, n);
    const p = runServicePort(world().exe!, a, name, arg, ks, world().strdat, true, view(a));
    const q = runPicture(world().exe!, b, ENTRY[name], name in ARG ? [arg] : [], ks, world().strdat, undefined, { numReal: true });
    const tag = `${name}(${arg}) after ${n} keys [${ks.map(k => k.toString(16)).join(' ')}]`;
    expect(p.error, tag).toBeUndefined();
    expect(p.stop, tag).toBe(q.stop);
    expect(p.used, tag).toBe(q.used);
    expect(pic(p.ops), tag).toEqual(pic(q.ops));
    expect(p.calls, tag).toEqual(q.calls);
    expect(Buffer.from(a.win).equals(Buffer.from(b.win)), `${tag}: memory`).toBe(true);
    if (p.stop !== 'key') break;
  }
  return n + 1;   // runs compared
}

describe.skipIf(!have)('inventory M4: service ports = the routines on the interpreter, key by key, from engine states', () => {
  for (const name of Object.keys(ENTRY)) {
    it(`${name}: random key scripts over new games`, () => {
      let runs = 0;
      for (const arg of ARG[name] ?? [0]) for (let s = 1; s <= 6; s++) {
        const r = rnd(s * 7919 + name.length), st = Mm2Engine.newGame(world(), s, { screen: (s - 1) % 5 }) as Mm2State;
        const keys = Array.from({ length: 14 }, () => KEYS[r.next().value! % KEYS.length]);
        if (s % 2) keys.unshift(0x59);
        runs += agree(name, arg, st, keys);
      }
      expect(runs).toBeGreaterThan(5);
    }, 300_000);
  }
  it('null control: the port with a changed key draws other than the routine with the original keys', () => {
    let differ = 0;
    for (const [name, keys] of [['temple', [0x59, 0x31]], ['shop', [0x59, 0x31]], ['tavern', [0x59, 0x41]], ['training', [0x59, 0x32]]] as [string, number[]][]) {
      const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
      const p = runServicePort(world().exe!, st.mem.clone(), name, 0, [keys[0], keys[1] + 1], world().strdat, true);
      const q = runPicture(world().exe!, st.mem.clone(), ENTRY[name], [], keys, world().strdat, undefined, { numReal: true });
      if (JSON.stringify(pic(p.ops)) !== JSON.stringify(pic(q.ops))) differ++;
    }
    expect(differ).toBeGreaterThan(2);
  });
});
