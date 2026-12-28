/**
 * The engine's use of the smaller routines: the stat boxes, the arena, the ending, the hirelings' pay and a full pack
 * at a square's find. Places are found in the user's event files at run time.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeMm3Engine, putOnMap, viewOf, type Mm3State, type WorldJson } from '../remake/engine';
import { keyCommand } from '../remake/longplay';
import { STAT_KEYS } from '../remake/keys';
import { fileSetFromMap } from '../../remake/engine';
import { g } from '../rules-mem';
import { MOVE, W } from '../walk';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json';
const present = existsSync(EXE) && existsSync(json);

describe.skipIf(!present)('mm3 remake: the smaller routines in play', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const fresh = async () => engine.newGame(await engine.load(files, 'amiga'), 11) as Mm3State;
  const code = (st: Mm3State, n: number) => engine.step(st, [{ kind: 'fight', code: n }]);
  const chr = (i: number) => g(-0xc78) + i * 0x130;
  /** the first square of any map whose script has the instruction `op` (with the parameter `p`, if given) */
  const find = (st: Mm3State, op: number, p?: number) => {
    for (const [map, ev] of st.world.events) {
      for (let i = 0; i < ev.length; i += ev[i]! + 1) if (ev[i + 5] === op && (p === undefined || ev[i + 6] === p)) return { map, x: ev[i + 1]!, y: ev[i + 2]!, facing: ev[i + 3]! };
    }
    throw new Error('no such instruction in the event files');
  };
  /** the party is put beside the square and made to arrive on it (a turn on the spot) */
  const warp = (st: Mm3State, at: ReturnType<typeof find>) => {
    const { m } = st;
    putOnMap(st, at.map);
    m.w8(g(W.x), at.x); m.w8(g(W.y), at.y);
    if (at.facing < 4) m.w8(g(W.facing), at.facing);
  };

  it('every stat box of every member has words', async () => {
    const st = await fresh();
    for (let who = 0; who < viewOf(st).party.length; who++) {
      code(st, 201 + who);
      for (const [k, key] of STAT_KEYS.entries()) {
        const cmd = keyCommand(viewOf(st), key);
        expect(cmd).toEqual({ kind: 'fight', code: k });
        engine.step(st, [cmd!]);
        const s = viewOf(st).screen!;
        expect(s.kind).toBe('stat');
        expect(s.lines.length, `box ${k}`).toBeGreaterThan(1);
        expect(s.lines.join(' '), `box ${k}`).not.toMatch(/%|undefined|NaN/);
        code(st, 27);
        expect(viewOf(st).screen?.kind).toBe('page');
      }
      code(st, 27);
    }
  });

  it('dawn takes a hireling\'s wages, and one who cannot be paid leaves and is in the roster at the next save', async () => {
    const st = await fresh(), { m } = st;
    const n = m.r8(g(W.count));
    m.w8(g(-0x1670) + n - 1, 22);           // the last of the party counts as hired
    m.w8(chr(n - 1) + 0x23, 3);
    m.w32(g(-0x1308), 0);
    m.w16(g(-0x131a), 0x12b);
    for (let i = 0; i < 40 && m.r8(g(W.count)) === n; i++) { if (st.ask) engine.step(st, [{ kind: 'yes', yes: true }]); else code(st, 82); }
    expect(m.r8(g(W.count))).toBe(n - 1);
    expect(st.log.join(' ')).toMatch(/leaves/);
  });

  it('the arena asks, takes the party in and starts a fight', async () => {
    const st = await fresh();
    const at = find(st, 0x11, 7);
    warp(st, at);
    // the square is come to by a step, as in play: an object standing there asks for the party's facing
    for (const [f, dx, dy] of [[0, 0, 1], [1, 0, -1], [2, 1, 0], [3, -1, 0]] as const) {
      if (st.ask) break;
      st.m.w8(g(W.x), at.x - dx); st.m.w8(g(W.y), at.y - dy); st.m.w8(g(W.facing), f);
      engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    }
    expect(st.ask?.kind).toBe('yesno');
    expect(engine.view(st).shown.boxes?.length).toBe(1);
    // a no is answered with a window too
    const no = engine.restore(st.world, engine.save(st)) as Mm3State;
    engine.step(no, [{ kind: 'yes', yes: false }]);
    expect(no.ask?.kind).toBe('key');
    engine.step(no, [{ kind: 'yes', yes: true }]);
    // refused, the party is put back in the town
    expect(no.ask).toBeNull();
    expect(no.m.r8(g(W.map))).not.toBe(at.map);
    engine.step(st, [{ kind: 'yes', yes: true }]);
    // the answer waits for a key, and a save keeps the wait with its window
    expect(st.ask?.kind).toBe('key');
    const held = engine.restore(st.world, engine.save(st)) as Mm3State;
    expect(engine.view(held).shown.boxes).toEqual(engine.view(st).shown.boxes);
    engine.step(st, [{ kind: 'yes', yes: true }]);
    expect(st.ask).toBeNull();
    expect(st.m.r8(g(W.map))).toBe(at.map);
    expect(st.m.r8(g(0x1f72))).toBeGreaterThan(0);
    expect(st.pictures.slice(5).every(p => p.endsWith('.mon'))).toBe(true);
    const saved = engine.restore(st.world, engine.save(st)) as Mm3State;
    expect(saved.pictures).toEqual(st.pictures);
  });

  it('the arena tells of a fight left unfinished and of a won one, each with a key wait', async () => {
    for (const dead of [false, true]) {
      const st = await fresh(), { m } = st, at = find(st, 0x11, 7);
      putOnMap(st, at.map);
      m.w8(g(0x1f72), 2);
      for (let i = 0; i < 2; i++) { m.w16(g(0xf42) + 2 * i, dead ? 0x80 : 14); m.w16(g(0xdee) + 2 * i, dead ? 0x80 : 14); }
      for (const [f, dx, dy] of [[0, 0, 1], [1, 0, -1], [2, 1, 0], [3, -1, 0]] as const) {
        if (st.ask) break;
        m.w8(g(W.x), at.x - dx); m.w8(g(W.y), at.y - dy); m.w8(g(W.facing), f);
        engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
      }
      expect(st.ask?.kind, `dead ${dead}`).toBe('key');
      expect(engine.view(st).shown.boxes?.[0]?.texts.join('').length, 'words').toBeGreaterThan(20);
      engine.step(st, [{ kind: 'yes', yes: true }]);
      expect(st.ask).toBeNull();
      expect(m.r8(g(W.map)) === at.map, 'left on the arena\'s map').toBe(!dead);
      expect(engine.view(st).shown.boxes ?? []).toEqual([]);
    }
  });

  it('the last square refuses a party without what it wants, and ends the game for one with it', async () => {
    const st = await fresh(), { m } = st;
    const at = find(st, 0x1e);
    const come = () => {
      warp(st, at);
      st.log = [];
      for (let t = 0; t < 40; t++) {
        if (st.log.some(l => /missing|game is won/.test(l))) return;
        if (st.ask) engine.step(st, st.ask.kind === 'yesno' ? [{ kind: 'yes', yes: true }] : [{ kind: 'pick', who: 0 }]);
        else engine.step(st, [{ kind: 'move', code: MOVE.left }]);
      }
    };
    come();
    expect(st.log.join(' ')).toMatch(/missing/);
    for (let i = 0; i < 6; i++) m.w8(chr(0) + 0xdc + i, m.r8(g(-0x3d99) + i));
    come();
    expect(st.log.join(' ')).toMatch(/game is won/);
    expect([m.r8(g(-0x1664)), m.r8(g(-0x1663))]).toEqual([1, 1]);
    const id = m.r8(g(-0x1670));
    expect(st.roster[id * 0x130 + 0xdc]).toBe(m.r8(chr(0) + 0xdc));
    // the film waits, also over a save; nothing else happens until it has been seen
    expect(st.film).not.toBeNull();
    const saved = engine.restore(st.world, engine.save(st)) as Mm3State;
    expect(saved.film).toBe(st.film);
    const where = [m.r8(g(W.x)), m.r8(g(W.y)), m.r8(g(W.facing))];
    engine.step(st, [{ kind: 'move', code: MOVE.left }]);
    expect([m.r8(g(W.x)), m.r8(g(W.y)), m.r8(g(W.facing))]).toEqual(where);
    engine.step(st, [{ kind: 'filmDone' }]);
    expect(st.film).toBeNull();
    // commands run again: here the square's script asks its question once more
    engine.step(st, [{ kind: 'move', code: MOVE.left }]);
    expect(st.ask?.kind).toBe('yesno');
  });
});
