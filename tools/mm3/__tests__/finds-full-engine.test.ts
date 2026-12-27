/** Winning a fight with every pack full and a needed thing among the finds opens the item screen (`OV4+0x13FD0`). Numbers only. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { CHAR0, CHAR_SIZE } from '../rules';
import { g } from '../rules-mem';
import { MOVE, W } from '../walk';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && existsSync(`${ASSETS}/world.json`);

describe.skipIf(!present)('mm3 remake: full packs at the end of a fight', () => {
  const run = async (thing: (needed: number) => number) => {
    const engine = makeMm3Engine(JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson);
    const exe = new Uint8Array(readFileSync(EXE));
    const st = engine.newGame(await engine.load(fileSetFromMap(new Map([['Might&MagicIII', exe], ['global.cc', new Uint8Array(1)]])), 'amiga') as never, 7) as Mm3State;
    st.title = false;
    const { m } = st, n = m.r8(g(W.count));
    for (let i = 0; i < n; i++) {
      const c = g(CHAR0) + i * CHAR_SIZE;
      m.w16(c + 0x126, 500);
      for (let s = 0; s < 18; s++) { if (!m.r8(c + 0xdc + s)) m.w8(c + 0xdc + s, 1); m.w8(c + 0x90 + s, 0); }
    }
    for (let i = 0; i < 3; i++) { m.w16(g(0xf42) + 2 * i, m.r8(g(W.x))); m.w16(g(0xdee) + 2 * i, m.r8(g(W.y))); }
    engine.step(st, [{ kind: 'move', code: MOVE.wait }]);
    expect(engine.view(st).fight).not.toBeNull();
    // one needed thing among the finds, and every foe at its last point
    m.w8(g(0x709b), 1); m.w8(g(0x70ae), thing(m.r8(g(-0x55ce))));
    for (let i = 0; i < m.r8(g(0x1f72)); i++) m.w16(g(0x1492) + 2 * i, 1);
    for (let k = 0; k < 400 && st.sub?.kind !== 'items'; k++) engine.step(st, [{ kind: 'fight', code: 0 }]);
    return [st.sub?.kind ?? null, engine.view(st).fight === null];
  };

  it('opens the item screen instead of leaving a needed thing', async () => {
    expect((await run(needed => needed))[0]).toBe('items');
  }, 60000);
  // an ordinary thing is passed over, and the fight just ends
  it('does not for an ordinary thing', async () => {
    expect(await run(() => 1)).toEqual([null, true]);
  }, 60000);
});
