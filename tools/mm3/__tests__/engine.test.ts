/** The MM3 shell engine on the user's files (skipped without them or without `npm run mm3:extract`): no values are written here. */
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { enterMap, makeMm3Engine, type Mm3Cmd, type Mm3State, type WorldJson } from '../remake/engine';
import { paintView, type SheetsJson } from '../remake/draw';
import { g } from '../rules-mem';
import { MOVE, setWall, W } from '../walk';
import { EXE } from './retail';
import { keyCommand } from '../remake/longplay';

// these tests hold the thread for over a minute together: a pause after each lets the runner's messages through
afterEach(() => new Promise<void>(done => { setImmediate(done); }));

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
      const cmd: Mm3Cmd = st.ask !== null ? (st.ask.kind === 'yesno' ? { kind: 'yes', yes: false } : st.ask.kind === 'text' ? { kind: 'type', text: 'nothing' } : { kind: 'pick', who: 0 }) : { kind: 'move', code: (s >>> 16) % 10 < 5 ? MOVE.forward : codes[(s >>> 8) % codes.length]! };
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
    expect(st.ask?.code).toBe(MOVE.forward);
    expect(Buffer.from(st.m.bytes).equals(Buffer.from(bytes))).toBe(true);
    engine.step(st, [{ kind: 'move', code: MOVE.back }]);  // ignored while asking
    expect(st.ask?.code).toBe(MOVE.forward);
    engine.step(st, [{ kind: 'pick', who: -1 }]);
    expect(st.ask).toBeNull();
    expect(place()).toBe(before);
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    const events = engine.step(st, [{ kind: 'pick', who: 0 }]);
    expect(st.ask).toBeNull();
    expect(events.some(e => e.type === 'message' && /lock (holds|gives way)/.test(e.text))).toBe(true);
    expect(place()).toBe(before);
  });

  it('lets a monster walk up to the party, which starts a fight and holds the party', () => {
    const st = engine.newGame(world() as never, 1), { x, y } = engine.view(st);
    const m = st.m, word = (base: number, i: number, v: number) => m.w16(g(base) + 2 * i, v);
    // the start map's monsters are put aside for one made-up one behind the party's square
    m.w8(g(0x1f72), 1);
    for (const [base, v] of [[0xf42, x - 1], [0xdee, y], [0x11ea, 0], [0x1096, 0], [0x188e, 0], [0x133e, 1], [0x1492, 1], [0x173a, 1]] as const) word(base, 0, v);
    for (const [wx, facing] of [[x - 1, 1], [x, 1], [x, 3], [x + 1, 3]] as const) setWall(m, wx, y, facing, 0);
    const events = [] as ReturnType<typeof engine.step>;
    for (let i = 0; i < 6; i++) events.push(...engine.step(st, [{ kind: 'move', code: i % 2 ? MOVE.back : MOVE.forward }]));
    expect(events.filter(e => e.type === 'message' && /^A fight!/.test(e.text)).length).toBe(1);
    expect(engine.view(st).fight).not.toBeNull();
  });

  /** one made-up monster stepped into on the start map: the fight it starts */
  const brawl = (hp: number) => {
    const st = engine.newGame(world() as never, 3), { x, y } = engine.view(st), m = st.m;
    m.w8(g(0x1f72), 1);
    for (const [base, v] of [[0xf42, x + 1], [0xdee, y], [0x11ea, 0], [0x1096, 0], [0x188e, 1], [0x133e, 0], [0x1492, hp], [0x173a, 1]] as const) m.w16(g(base), v);
    setWall(m, x, y, 1, 0);
    engine.step(st, [{ kind: 'move', code: MOVE.forward }]);
    return st;
  };
  const press = (st: Mm3State, code: number, until: () => boolean, most = 300) => {
    const said: string[] = [];
    for (let i = 0; i < most && !until(); i++) for (const e of engine.step(st, [{ kind: 'fight', code }])) if (e.type === 'message') said.push(e.text);
    return said;
  };

  it('fights a monster to its end, with a save in the middle', () => {
    const st = brawl(60);
    expect(engine.view(st).fight?.foes[0]).toBeTruthy();
    expect(engine.view(st).fight!.actor).toBeGreaterThanOrEqual(0);
    engine.step(st, [{ kind: 'fight', code: 65 }]);
    const copy = engine.restore(world() as never, engine.save(st)) as Mm3State;
    const rest = press(st, 65, () => !engine.view(st).fight);
    expect(press(copy, 65, () => !engine.view(copy).fight)).toEqual(rest);
    expect(rest.some(t => / kills the /.test(t))).toBe(true);
    expect(engine.view(st).lost).toBe(false);
  });
  const sends = (st: Mm3State, codes: number[]) => codes.flatMap(code => engine.step(st, [{ kind: 'fight', code }])).flatMap(e => (e.type === 'message' ? [e.text] : []));
  it('casts from the spell list, with a save at its screen, and sets the quick action', () => {
    const st = brawl(60000);
    for (let i = 0; i < 40 && !(engine.view(st).fight!.actor >= 0 && st.m.r8(g(-0xc78) + engine.view(st).fight!.actor * 0x130 + 0x7a) && engine.view(st).party[engine.view(st).fight!.actor]!.sp > 1); i++) sends(st, [66]);
    const who = engine.view(st).fight!.actor, sp = engine.view(st).party[who]!.sp;
    sends(st, [79]);
    expect(engine.view(st).fight!.screen?.kind).toBe('quick');
    sends(st, [78, 13]);
    expect(st.m.r8(g(-0xc78) + who * 0x130 + 0x7c)).toBeGreaterThan(0);
    sends(st, [67]);
    expect(engine.view(st).fight!.screen?.kind).toBe('spell');
    const copy = engine.restore(world() as never, engine.save(st)) as Mm3State;
    sends(st, [78]);
    expect(engine.view(st).fight!.screen!.lines.length).toBeGreaterThan(2);
    const said = sends(st, [49, 13]);
    expect(engine.view(st).fight!.screen?.kind).toBe('spell');
    // cast it; answer whatever it asks with the first choice
    for (const code of [67, 201, 70, 13, 27]) if (engine.view(st).fight?.screen) said.push(...sends(st, [code]));
    expect(engine.view(st).fight?.screen ?? null).toBeNull();
    expect(said.some(t => / casts |cannot|Not enough|Not in the remake/.test(t))).toBe(true);
    expect(engine.view(st).party[who]!.sp).toBeLessThanOrEqual(sp);
    sends(copy, [27]);
    expect(engine.view(copy).fight!.screen).toBeNull();
  });

  it('opens a member page and the item screen, wears an item, and keeps it over a save', () => {
    const st = engine.newGame(world() as never, 5), m = st.m, c = g(-0xc78);
    // a made-up first item: number 1 is held in the hand, and any class of this test may use it
    for (const [p, v] of [[0x7d, 0], [0x90, 0], [0xa3, 0], [0xb6, 0], [0xc9, 0], [0xdc, 1], [0xef, 0]] as const) m.w8(c + p, v);
    m.w8(c + 0x13, 0);
    for (let i = 1; i < 18; i++) if (m.r8(c + 0x7d + i) === 1 || m.r8(c + 0x7d + i) === 13) m.w8(c + 0x7d + i, 0);
    engine.step(st, [{ kind: 'fight', code: 201 }]);
    expect(engine.view(st).screen?.kind).toBe('page');
    sends(st, [73]);
    expect(engine.view(st).screen?.kind).toBe('items');
    const copy = engine.restore(world() as never, engine.save(st)) as Mm3State;
    for (const s of [st, copy]) sends(s, [49, 69, 27, 27]);
    expect(engine.view(st).screen).toBeNull();
    expect(m.r8(c + 0x7d)).toBe(1);
    expect(copy.m.r8(c + 0x7d)).toBe(1);
  });
  it('casts out of a fight from the casting screen', () => {
    const st = engine.newGame(world() as never, 5);
    sends(st, [67]);
    expect(engine.view(st).screen?.kind).toBe('spell');
    sends(st, [78]);
    expect(engine.view(st).screen?.kind).toBe('book');
    sends(st, [49, 13, 67]);
    expect(engine.view(st).screen).toBeNull();
    // Light asks for nobody, so 201 is a member's page; there 13 is the fourteenth stat box, as in the program
    sends(st, [201, 70, 13]);
    expect(engine.view(st).screen?.kind).toBe('stat');
    sends(st, [27, 27]);
    expect(engine.view(st).screen).toBeNull();
  });
  it('rests: the party eats and its points come back', () => {
    const st = engine.newGame(world() as never, 5), c = g(-0xc78);
    st.m.w16(c + 0x126, 1);
    const food = st.m.r16(g(-0x1318));
    sends(st, [82]);
    // the program's report of the night waits for a key
    expect(st.ask?.kind).toBe('key');
    engine.step(st, [keyCommand(engine.view(st), 'Space')!]);
    expect(engine.view(st).party[0]!.hp).toBeGreaterThan(1);
    expect(st.m.r16(g(-0x1318))).toBeLessThan(food);
  });
  it('lets the party run', () => {
    const st = brawl(5000);
    st.m.w8(g(-0xde) + 0x307, 101);                       // a made-up certain escape
    const said = press(st, 82, () => !engine.view(st).fight, 20);
    expect(said.filter(t => / gets away/.test(t)).length).toBe(engine.view(st).party.length);
    expect(engine.view(st).fight).toBeNull();
    expect(engine.view(st).lost).toBe(false);
  });
  it('takes a command while the turn stands on no member (a fight that opened with its round used up)', () => {
    for (const code of [82, 65, 66]) {
      const st = brawl(5000);
      st.m.w8(g(-0x3309), 7);                             // a made-up turn past the party, as the program can leave it
      expect(engine.view(st).fight!.actor).toBe(-1);
      expect(() => engine.step(st, [{ kind: 'fight', code }])).not.toThrow();
    }
  });

  it('ends the game when the whole party falls', () => {
    const st = brawl(60000);
    for (let i = 0; i < engine.view(st).party.length; i++) st.m.w16(g(-0xc78) + i * 0x130 + 0x126, 1);
    press(st, 66, () => !engine.view(st).fight, 2000);
    expect(engine.view(st).lost).toBe(true);
    expect(engine.over!(st)).toBe(true);
    expect(engine.step(st, [{ kind: 'move', code: MOVE.forward }])).toEqual([]);
  });

  it('shows missiles in flight once, and keeps none of it in a save', () => {
    const st = engine.newGame(world() as never, 1), m = st.m;
    // give the first member a bow (the ids the program counts as one), so that someone can shoot
    m.w8(g(-0xc78) + 0xdc, 0x1e);
    m.w8(g(-0xc78) + 0x7d, 1);
    engine.step(st, [{ kind: 'fight', code: 83 }]);
    const v = engine.view(st);
    expect(v.flight.length).toBeGreaterThan(0);
    expect(v.flight.every(list => list.some(d => (d.sheet >>> 16) === 0x00bb))).toBe(true);
    for (let i = 0; i < 8; i++) expect(st.m.r8(g(0x21e8) + i)).toBe(0);
    expect(v.draws.some(d => (d.sheet >>> 16) === 0x00bb)).toBe(false);
    const again = engine.restore(world() as never, engine.save(st)) as Mm3State;
    expect(engine.view(again).flight).toEqual([]);
    // turning is another command: the flight is not shown again
    engine.step(st, [{ kind: 'move', code: MOVE.left }]);
    expect(engine.view(st).flight).toEqual([]);
  });

  it('a flight that meets a wall is heard, after as many steps as were drawn', () => {
    const steps: (number | undefined)[] = [];
    for (let f = 0; f < 4; f++) {
      const st = engine.newGame(world() as never, 1), m = st.m;
      m.w8(g(-0xc78) + 0xdc, 0x1e);
      m.w8(g(-0xc78) + 0x7d, 1);
      for (let k = 0; k < f; k++) engine.step(st, [{ kind: 'move', code: MOVE.left }]);
      const stop = engine.step(st, [{ kind: 'fight', code: 83 }]).filter(e => e.type === 'sound' && e.n === 9) as { step?: number }[];
      // arrows leave together: heard only if the flight was cut short of the four steps, and then where it ended
      const drawn = engine.view(st).flight.length;
      if (stop.length) expect(stop.every(s => s.step === drawn)).toBe(true);
      else expect(drawn).toBeGreaterThan(0);
      steps.push(stop[0]?.step);
    }
    expect(steps.some(s => s !== undefined)).toBe(true);
  });

  // over a minute of work: it pauses as it goes, so that the runner's messages get through
  const breathe = () => new Promise<void>(done => { setImmediate(done); });

  it('wanders, saves and restores to the same play', { timeout: 300_000 }, async () => {
    const w = world() as never;
    const sheets = JSON.parse(readFileSync(`${ASSETS}/sheets.json`, 'utf8')) as SheetsJson;
    let places = 0, missed = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const a = engine.newGame(w, seed);
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) {
        await breathe();
        wander(a, seed * 100 + i, 10);
        const v = engine.view(a);
        seen.add(`${v.map},${v.x},${v.y}`);
        missed += paintView(new Uint8Array(64000), sheets, v).length;
      }
      places += seen.size;
      const b = engine.restore(w, engine.save(a));
      await breathe();
      wander(a, seed, 100);
      await breathe();
      wander(b, seed, 100);
      expect(engine.view(b)).toEqual(engine.view(a));
      expect(Buffer.from(engine.save(b)).equals(Buffer.from(engine.save(a)))).toBe(true);
    }
    expect(places).toBeGreaterThan(30);
    expect(missed).toBe(0);
  });
});

describe.skipIf(!present)('mm3 engine: squares run their scripts', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  it('every map is placed by the loader, and what it holds is kept while the party is away', () => {
    const w = engine.load(files, 'amiga') as never;
    const st = engine.newGame(w, 3);
    let maps = 0, monsters = 0, objects = 0, at = st.m.r8(g(W.map));
    for (const map of st.world.bins.keys()) {
      enterMap(st, map, at);
      at = map; maps++;
      monsters += st.m.r8(g(0x1f72)); objects += st.m.r8(g(0x3344));
    }
    console.log('mm3 loader: maps', maps, 'monsters', monsters, 'objects', objects);
    expect(monsters).toBeGreaterThan(100);
    expect(objects).toBeGreaterThan(100);
    // change one monster's hit points, leave, come back: the program writes places only, so it is whole again
    const first = st.world.bins.keys().next().value!;
    enterMap(st, first, at);
    const whole = st.m.r16(g(0x1492));
    st.m.w16(g(0x1492), 1);
    const places = () => Array.from({ length: st.m.r8(g(0x3344)) }, (_, i) => st.m.r16(g(-0x1042) + 12 * i)).join();
    const before = places();
    enterMap(st, at, first);
    enterMap(st, first, at);
    expect(st.m.r16(g(0x1492))).toBe(whole);
    expect(places()).toBe(before);
  });

  /**
   * The party set down on every scripted square of the start map, from every side. Counts only: no text is read here.
   */
  it('every scripted square of the start map runs, asking for what it needs', () => {
    const w = engine.load(files, 'amiga') as never;
    let squares = 0, spoke = 0, asked = 0;
    const base = engine.newGame(w, 1);
    const events = base.world.events.get(base.m.r8(g(W.map)))!;
    const places = new Set<string>();
    for (let off = 0; off < events.length; off += events[off]! + 1) places.add(`${events[off + 1]},${events[off + 2]}`);
    for (const place of places) {
      for (let facing = 0; facing < 4; facing++) {
        const st = engine.newGame(w, 2);
        const [x, y] = place.split(',').map(Number);
        st.m.w8(g(W.x), x!); st.m.w8(g(W.y), y!); st.m.w8(g(W.facing), facing);
        st.m.w8(g(W.events), 1);
        const out = engine.step(st, [{ kind: 'move', code: MOVE.wait }]);
        for (let i = 0; i < 8 && st.ask; i++) {
          asked++;
          out.push(...engine.step(st, [st.ask.kind === 'yesno' ? { kind: 'yes', yes: true } : st.ask.kind === 'text' ? { kind: 'type', text: 'nothing' } : { kind: 'pick', who: 0 }]));
        }
        squares++;
        if (out.some(e => e.type === 'message') || engine.view(st).window.length) spoke++;
      }
    }
    console.log('mm3 start map: squares', places.size, 'arrivals', squares, 'that said something', spoke, 'questions', asked);
    expect(spoke).toBeGreaterThan(10);
  });
});
