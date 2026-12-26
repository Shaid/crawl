/** A party of one's own through the engine: sign in at an inn, make a character, take it along, leave, save and load. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeMm3Engine, viewOf, type Mm3Cmd, type Mm3State, type WorldJson } from '../remake/engine';
import { fileSetFromMap } from '../../remake/engine';
import { g } from '../rules-mem';
import { MOVE, W } from '../walk';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json';
const present = existsSync(EXE) && existsSync(json);
const INN = 3;

describe.skipIf(!present)('mm3 remake: the roster and creation', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  /** a new game with the party at the inn's door (by warp), signed in */
  const signIn = (st: Mm3State) => {
    const ev = st.world.events.get(st.m.r8(g(W.map)))!;
    for (let i = 0; i < ev.length; i += ev[i]! + 1) {
      if (ev[i + 5] !== 0x11 || ev[i + 6] !== INN) continue;
      st.m.w8(g(W.x), ev[i + 1]!); st.m.w8(g(W.y), ev[i + 2]!); st.m.w8(g(W.facing), ev[i + 3]! < 4 ? ev[i + 3]! : 0);
      st.m.w16(g(-0x131a), 600); st.m.w8(g(0x715e), 0);
      for (let t = 0; t < 5 && !st.ask; t++) engine.step(st, [{ kind: 'move', code: MOVE.left }]);
      engine.step(st, [{ kind: 'fight', code: 'Y'.charCodeAt(0) }]);
      return;
    }
    throw new Error('no inn on the map');
  };

  it('signs in, makes a character, takes it along and leaves; the save holds it', async () => {
    const world = await engine.load(files, 'amiga');
    const st = engine.newGame(world, 7) as Mm3State;
    const go = (cmd: Mm3Cmd) => engine.step(st, [cmd]);
    const code = (n: number) => go({ kind: 'fight', code: n });
    const page = () => { const p = viewOf(st).inn; if (p?.screen !== 'roster') throw new Error(`not on the roster: ${p?.screen}`); return p; };
    const shipped = viewOf(st).party.map(m => m.name);
    signIn(st);
    expect(page().rows.length).toBeGreaterThan(0);
    // send the last of the shipped party home
    code(82); code(200 + shipped.length);
    expect(viewOf(st).party.map(m => m.name)).toEqual(shipped.slice(0, -1));
    // make a character: the offered class under the cursor, the first alignment, a name
    code(67);
    expect(viewOf(st).inn?.screen).toBe('create');
    for (let i = 0; i < 20; i++) { const p = viewOf(st).inn; if (p?.screen === 'create' && p.classes.some(c => c.offered)) break; code(32); }
    code(13); code(13); code(67);
    expect(viewOf(st).ask?.kind).toBe('text');
    go({ kind: 'type', text: 'ZED' });
    code(27);
    // find it in the list and take it along
    let found = -1;
    for (let k = 0; k < 6 && found < 0; k++) { found = page().rows.findIndex(r => r.name === 'ZED'); if (found < 0) code(243); }
    expect(found).toBeGreaterThanOrEqual(0);
    code(7 + found);
    expect(viewOf(st).party.map(m => m.name)).toContain('ZED');
    // saved while the screen is up, and loaded again
    const mid = engine.restore(world, engine.save(st)) as Mm3State;
    expect(viewOf(mid).inn).toEqual(viewOf(st).inn);
    engine.step(mid, [{ kind: 'fight', code: 69 }]);
    expect(viewOf(mid).party.map(m => m.name)).toContain('ZED');
    code(69);
    const v = viewOf(st);
    expect(v.inn).toBe(null);
    expect(v.ask).toBe(null);
    expect(v.party.map(m => m.name)).toEqual([...shipped.slice(0, -1), 'ZED']);
    const again = engine.restore(world, engine.save(st)) as Mm3State;
    expect(viewOf(again).party).toEqual(v.party);
    expect(again.roster).toEqual(st.roster);
    // the party walks
    const at = () => { const w = viewOf(st); return `${w.x},${w.y},${w.facing}`; };
    const before = at();
    // forward is away from the door the party was turned from; a question met on the way is left with Esc
    for (const c of [MOVE.forward, MOVE.right, MOVE.forward, MOVE.back]) {
      go({ kind: 'move', code: c });
      if (viewOf(st).ask) code(27);
      if (at() !== before) break;
    }
    expect(at()).not.toBe(before);
    // a new game still holds the shipped party
    expect(viewOf(engine.newGame(world, 7) as Mm3State).party.map(m => m.name)).toEqual(shipped);
  });
});
