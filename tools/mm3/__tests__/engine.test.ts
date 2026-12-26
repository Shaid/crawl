/** The MM3 shell engine on the user's files (skipped without them or without `npm run mm3:extract`): no values are written here. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, type Mm3Cmd, type Mm3State, type WorldJson } from '../remake/engine';
import { paintView, type SheetsJson } from '../remake/draw';
import { MOVE, setWall } from '../walk';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && existsSync(`${ASSETS}/world.json`);

describe.skipIf(!present)('mm3 shell engine', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const world = () => engine.load(files, 'amiga') as ReturnType<typeof engine.load> & object;
  const codes = Object.values(MOVE);
  /** a repeatable wander; answers a lock question with the first member */
  const wander = (st: Mm3State, from: number, n: number) => {
    let s = from * 7919 + 1;
    for (let i = 0; i < n; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      const cmd: Mm3Cmd = st.ask !== null ? { kind: 'pick', who: 0 } : { kind: 'move', code: (s >>> 16) % 10 < 5 ? MOVE.forward : codes[(s >>> 8) % codes.length]! };
      engine.step(st, [cmd]);
    }
  };

  it('starts a game with a party on an indoor map and draws it from known pictures', () => {
    const st = engine.newGame(world() as never, 1);
    const v = engine.view(st);
    expect(v.party.length).toBeGreaterThan(0);
    expect(v.outdoor).toBe(false);
    expect(v.draws.length).toBeGreaterThan(1);
    const sheets = JSON.parse(readFileSync(`${ASSETS}/sheets.json`, 'utf8')) as SheetsJson;
    expect(paintView(new Uint8Array(64000), sheets, v)).toEqual([]);
  });

  it('asks who tries a lock, changes nothing until answered, and can be called off', () => {
    const st = engine.newGame(world() as never, 1);
    const { x, y, facing } = engine.view(st);
    setWall(st.m, x, y, facing, 10);                       // a made-up locked door in front: blocking bit 8, kind 2
    const place = () => JSON.stringify([engine.view(st).x, engine.view(st).y, engine.view(st).minutes]);
    const before = place(), bytes = st.m.bytes.slice();
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    expect(st.ask).toBe(MOVE.forward);
    expect(Buffer.from(st.m.bytes).equals(Buffer.from(bytes))).toBe(true);
    engine.step(st, [{ kind: 'move', code: MOVE.back }]);  // ignored while asking
    expect(st.ask).toBe(MOVE.forward);
    engine.step(st, [{ kind: 'pick', who: -1 }]);
    expect(st.ask).toBeNull();
    expect(place()).toBe(before);
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    const events = engine.step(st, [{ kind: 'pick', who: 0 }]);
    expect(st.ask).toBeNull();
    expect(events.some(e => e.type === 'message' && /lock (holds|gives way)/.test(e.text))).toBe(true);
    expect(place()).toBe(before);
  });

  it('wanders, saves and restores to the same play', () => {
    const w = world() as never;
    const sheets = JSON.parse(readFileSync(`${ASSETS}/sheets.json`, 'utf8')) as SheetsJson;
    let places = 0, missed = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const a = engine.newGame(w, seed);
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) {
        wander(a, seed * 100 + i, 10);
        const v = engine.view(a);
        seen.add(`${v.map},${v.x},${v.y}`);
        missed += paintView(new Uint8Array(64000), sheets, v).length;
      }
      places += seen.size;
      const b = engine.restore(w, engine.save(a));
      wander(a, seed, 100); wander(b, seed, 100);
      expect(engine.view(b)).toEqual(engine.view(a));
      expect(Buffer.from(engine.save(b)).equals(Buffer.from(engine.save(a)))).toBe(true);
    }
    expect(places).toBeGreaterThan(30);
    expect(missed).toBe(0);
  });
});
