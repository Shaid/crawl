/** The key waits of the finds, a lock's report and an offered spell, played in the shell engine on made-up squares and finds. */
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { loadSquareData } from '../events';
import { makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { g } from '../rules-mem';
import { MOVE, setWall, W } from '../walk';
import { EXE } from './retail';

afterEach(() => new Promise<void>(done => { setImmediate(done); }));

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && existsSync(`${ASSETS}/world.json`);
const CHARS = -0xc78, SIZE = 0x130;

describe.skipIf(!present)('mm3 key waits of the program\'s windows', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const world = () => engine.load(files, 'amiga') as ReturnType<typeof engine.load> & object;
  const fresh = () => engine.newGame(world() as never, 3) as Mm3State;
  /** a made-up script on the party's square, to run at the next command */
  const script = (st: Mm3State, op: number, params: number[]) => {
    const m = st.m, rec = [m.r8(g(W.x)), m.r8(g(W.y)), 4, 0, op, ...params];
    loadSquareData(m, new Uint8Array([rec.length, ...rec]), new Uint8Array(1));
    m.w8(g(W.events), 1);
  };
  const gold = (st: Mm3State) => st.m.r32(g(-0x1308));
  const packs = (st: Mm3State) => Array.from({ length: st.m.r8(g(W.count)) * 18 }, (_, k) => st.m.r8(g(CHARS) + Math.trunc(k / 18) * SIZE + 0xdc + (k % 18))).filter(Boolean).length;
  const go = (st: Mm3State) => engine.step(st, [{ kind: 'move', code: MOVE.wait }]);
  const key = (st: Mm3State) => engine.step(st, [{ kind: 'fight', code: 13 }]);
  /** a thing on the ground: 50 gold and two made-up items */
  const found = (st: Mm3State) => script(st, 0x14, [0x22, 50, 0, 0, 0, 0x15, 3, 0x15, 4]);

  it('waits once at the end of a hand-out, and keeps that wait over a save', () => {
    const st = fresh(), before = [gold(st), packs(st)];
    found(st);
    go(st);
    expect(st.ask?.kind).toBe('key');
    // nothing has happened yet for the rules: the command waits
    expect([gold(st), packs(st)]).toEqual(before);
    const shown = engine.view(st).shown;
    expect(shown.boxes?.at(-1)?.reveal).toBeGreaterThan(0);
    expect(shown.boxes!.at(-1)!.texts.length).toBe(4);       // the heading, a page for each thing, the last line
    const copy = engine.restore(world() as never, engine.save(st)) as Mm3State;
    for (const s of [st, copy]) {
      key(s);
      expect(s.ask).toBeNull();
      expect([gold(s), packs(s)]).toEqual([before[0]! + 50, before[1]! + 2]);
    }
  });

  it('warns first when every pack is full', () => {
    const st = fresh(), m = st.m;
    for (let k = 0; k < m.r8(g(W.count)); k++) for (let s = 0; s < 18; s++) if (!m.r8(g(CHARS) + k * SIZE + 0xdc + s)) m.w8(g(CHARS) + k * SIZE + 0xdc + s, 1);
    found(st);
    go(st);
    expect(st.ask?.kind).toBe('key');
    expect(engine.view(st).shown.boxes!.length).toBeGreaterThan(1);
    key(st);
    expect(st.ask?.kind).toBe('key');
    key(st);
    expect(st.ask).toBeNull();
  });

  it('waits for a key after the last blow of a fight, with the fallen out of the view', () => {
    const st = fresh(), { x, y } = engine.view(st), m = st.m;
    m.w8(g(0x1f72), 1);
    for (const [base, v] of [[0xf42, x + 1], [0xdee, y], [0x11ea, 0], [0x1096, 0], [0x188e, 1], [0x133e, 0], [0x1492, 1], [0x173a, 1]] as const) m.w16(g(base), v);
    setWall(m, x, y, 1, 0);
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    m.w8(g(0x709b), 1); m.w8(g(0x70ae), 3);                  // made-up: what the monster leaves
    const before = packs(st);
    for (let i = 0; i < 40 && st.sub?.kind !== 'key'; i++) engine.step(st, [{ kind: 'fight', code: 65 }]);
    expect(st.sub?.kind).toBe('key');
    expect(engine.view(st).shown.scene).toBeTruthy();
    expect(packs(st)).toBe(before);
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);  // any command is the key
    expect(st.sub).toBeNull();
    expect(engine.view(st).fight).toBeNull();
    expect(packs(st)).toBe(before + 1);
  });

  it('reports a lock before what it guards', () => {
    const st = fresh(), m = st.m;
    script(st, 0x14, [0x22, 50, 0, 0, 0, 0x22, 0, 0, 0, 0, 0x22, 0, 0, 0, 0]);
    // a made-up chest (kind 4) on the party's square, its lock open to anyone
    const at = m.r8(g(-0x1668)) * 0x2e + 2, s8 = (v: number) => (v << 24) >> 24;
    m.w8(g(0x3344), 1); m.w16(g(-0x1042), m.r8(g(-0x1666)) + s8(m.r8(g(-0x252c) + at))); m.w16(g(-0x1040), m.r8(g(-0x1667)) + s8(m.r8(g(-0x25e4) + at)));
    m.w16(g(-0x103a), 4); m.w8(g(0x6fdc), m.r8(g(-0x1668))); m.w8(g(-0xde) + 0x312, 0);
    const before = gold(st);
    go(st);
    expect(st.ask?.kind).toBe('pick');
    engine.step(st, [{ kind: 'pick', who: 0 }]);
    expect(st.ask?.kind).toBe('key');                         // the report
    engine.step(st, [{ kind: 'pick', who: 0 }]);
    expect(st.ask?.kind).toBe('key');                         // the finds
    key(st);
    expect(st.ask).toBeNull();
    expect(gold(st)).toBe(before + 50);
  });

  it('asks about an offered spell in the program\'s window and reports who learns it', () => {
    const st = fresh();
    script(st, 0x14, [0x43, 1, 0x22, 0, 0, 0, 0, 0x22, 0, 0, 0, 0]);
    go(st);
    expect(st.ask?.kind).toBe('yesno');
    expect(engine.view(st).shown.boxes?.length).toBeGreaterThan(0);
    engine.step(st, [{ kind: 'yes', yes: true }]);
    expect(st.ask?.kind).toBe('pick');
    // whoever of the party may hold it
    for (let who = 0; who < 8 && st.ask?.kind === 'pick'; who++) {
      engine.step(st, [{ kind: 'pick', who }]);
      if ((st.ask?.kind as string | undefined) === 'key') key(st);
      if (!st.ask) break;
    }
    expect(st.ask).toBeNull();
  });
});
