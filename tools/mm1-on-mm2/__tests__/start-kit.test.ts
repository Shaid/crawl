/**
 * MM1 on the MM2 engine, R8 `m1m2-start-kit`: a character made at the mode's front end (MM2's own creation screen) starts with the gold of MM2's pre-made
 * roster record `START_KIT_SLOT`, read from the user's roster.dat at load (the amount is never written here: the test compares with the file).
 * Null controls: plain MM2's creation still gives 0 (MM2 game-rules 14.2); the kit's helper leaves records that already held a character alone.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { haveBoth, builtWorld, mm2World } from '../node-files';
import { M1m2Engine } from '../shell-entry';
import { startGoldOf, giveStartKit, START_KIT_SLOT } from '../start-kit';
import { Mm2Engine, type Mm2State, type Mm2World } from '../../mm2/remake/engine';
import { FlatMem, WIN } from '../../mm2/remake/image';
import { g } from '../../mm2/rules-mem';

const ROSTER = -10814, CH = 130;
// make one character: Enter rerolls, then every class digit with race / alignment / sex 1, a made-up two-letter name and Enter (the screen ignores
// the class digits its rolls do not allow)
const KEYS = [0x0d, 0x0d, 0x0d, 0x0d, 0x0d, 0x0d, ...Array.from({ length: 8 }, (_, c) => [0x31 + c, 0x31, 0x31, 0x31, 0x51, 0x52, 0x0d]).flat()];

function create(eng: typeof Mm2Engine, w: Mm2World) {
  const st = eng.newGame(w as never, 11, { front: true }) as Mm2State;
  eng.step(st, [{ kind: 'menu', item: 'create' }]);
  const empty = (k: number) => Array.from({ length: CH }, (_, i) => st.mem.r8(g(ROSTER) + k * CH + i)).every(b => b === 0);
  const was = Array.from({ length: 48 }, (_, k) => empty(k));
  for (const k of KEYS) eng.step(st, [{ kind: 'feKey', key: k }]);
  eng.step(st, [{ kind: 'feKey', key: 0x1b }]);   // back to the title: the next screen starts from this memory
  const made = was.map((e, k) => (e && !empty(k) ? k : -1)).filter(k => k >= 0);
  return { st, made, gold: (k: number) => st.mem.r32(g(ROSTER) + k * CH + 0x66) };
}

describe.skipIf(!haveBoth())('R8: the start kit (user data)', () => {
  it('the kit is the gold of the slot\'s record in the user\'s roster.dat, and non-zero', () => {
    const raw = new Uint8Array(readFileSync(resolve(__dirname, '../../../data/mm2/amiga/data/roster.dat')));
    expect(startGoldOf(raw)).toBe(new DataView(raw.buffer).getUint32(START_KIT_SLOT * CH + 0x66, true));
    expect(startGoldOf(raw)).toBeGreaterThan(0);
    expect(builtWorld().startGold).toBe(startGoldOf(mm2World().rosterRaw));
  }, 300_000);
  it('a character made in this mode has the kit (after leaving the screen, and in the roster save); plain MM2 gives 0 (null control)', () => {
    const w = builtWorld();
    const a = create(M1m2Engine as unknown as typeof Mm2Engine, w);
    expect(a.made.length).toBeGreaterThan(0);
    for (const k of a.made) expect(a.gold(k)).toBe(w.startGold);
    expect(a.st.mode).toBe('front');
    if (a.st.disk) for (const k of a.made) expect(new DataView(a.st.disk.buffer, a.st.disk.byteOffset).getUint32(k * CH + 0x66)).toBe(w.startGold);
    const b = create(Mm2Engine, mm2World());
    expect(b.made.length).toBeGreaterThan(0);
    for (const k of b.made) expect(b.gold(k)).toBe(0);
  }, 300_000);
});

describe('R8: start kit helper (synthetic)', () => {
  it('only records empty at the screen start get the gold; no gold = nothing', () => {
    const snap = new FlatMem(new Uint8Array(WIN)), mem = new FlatMem(new Uint8Array(WIN));
    const put = (m: FlatMem, k: number) => m.w8(g(ROSTER) + k * CH, 0x41);
    put(snap, 2); put(mem, 2); put(mem, 5);
    expect(giveStartKit(mem, snap, 123)).toEqual([5]);
    expect(mem.r32(g(ROSTER) + 5 * CH + 0x66)).toBe(123);
    expect(mem.r32(g(ROSTER) + 2 * CH + 0x66)).toBe(0);
    expect(giveStartKit(mem, snap, 0)).toEqual([]);
  });
});
