/** Walking, doors and the clock against the game's routines (synthetic vectors). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { advanceClock, forward, leavesMap, type MoveState, type Walker } from '../rules.ts';
import type { Facing } from '../view.ts';

interface Member {
  strength: number;
  exceptional: number;
  memorised: number[];
  pick: number;
  thief: number;
  thiefOld: number;
  able: number;
  awake: number;
  age: number;
}
interface Move {
  base: number;
  patch: [number, number][];
  x: number;
  y: number;
  facing: Facing;
  level: number;
  members: Member[];
  blocked: number;
  search: number;
  offers: number[];
  key: number;
  dice: number[];
  out: {
    hang?: boolean;
    leaving: number;
    x: number;
    y: number;
    doors: [number, number][];
    offers: number[];
    blocked: number;
    spent: [number, number][];
    log: unknown[];
    moved: unknown[];
  };
}
interface Clock { clock: number[]; count: number; digit: number; members: Member[]; out: { clockAfter: number[]; ages: number[] } }

const vectors: { moves: Move[]; clocks: Clock[] } = JSON.parse(
  gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/move.json.gz'))).toString('utf8'),
);

const bases = new Map<number, Uint8Array>();
function baseMap(k: number): Uint8Array {
  let map = bases.get(k);
  if (!map) {
    let s = k + 500;
    map = Uint8Array.from({ length: 1024 }, () => {
      s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
      return (s >>> 16) % 256;
    });
    bases.set(k, map);
  }
  return map;
}

const signed = (v: number) => (v << 24) >> 24;
const walkers = (c: Move): Walker[] => c.members.map((m) => ({
  strength: m.strength, exceptional: m.exceptional, memorised: Uint8Array.from(m.memorised), pick: m.pick,
  thief: signed(m.thief) > 0 || (signed(m.thiefOld) > 0 && m.able !== 0), ready: m.awake === 0,
}));

function run(c: Move, change: Partial<MoveState> = {}): unknown {
  const planes = baseMap(c.base).slice();
  for (const [i, v] of c.patch) planes[i] = v;
  const before = planes.slice(0x300);
  const state: MoveState = {
    map: { planes, level: c.level }, x: c.x, y: c.y, facing: c.facing,
    offers: { bash: !!c.offers[0], pick: !!c.offers[1], knock: !!c.offers[2] },
    search: c.search, blocked: c.blocked, ...change,
  };
  const leaving = leavesMap(state) ? 1 : 0;
  const members = walkers(c);
  const dice = [...c.dice];
  const log: unknown[] = [];
  const result = forward(state, members, {
    roll: (sides) => {
      log.push(['roll', 1, sides]);
      return 1 + ((dice.shift() ?? 0) % sides);
    },
    choose: (o) => {
      log.push(['menu', [Number(o.bash), Number(o.pick), Number(o.knock)]]);
      return c.key === 0x42 ? 'bash' : c.key === 0x50 ? 'pick' : c.key === 0x4b ? 'knock' : 'exit';
    },
  });
  if (result.kind === 'hang') return { hang: true };
  return {
    leaving, x: state.x, y: state.y,
    doors: [...state.map.planes.slice(0x300)].flatMap((v, i) => (v === before[i] ? [] : [[i, v]])),
    offers: [state.offers.bash, state.offers.pick, state.offers.knock].map(Number),
    blocked: state.blocked,
    spent: members.flatMap((m, i) => [...m.memorised].flatMap((v, k) => (v === c.members[i].memorised[k] ? [] : [[i, k]]))),
    log,
    moved: result.kind === 'moved' ? [['sound', 10], ['clock', 1, result.minutes === 10 ? 2 : 1]] : [],
  };
}

const expected = (c: Move): unknown => (c.out.hang ? { hang: true } : {
  leaving: c.out.leaving, x: c.out.x, y: c.out.y, doors: c.out.doors, offers: c.out.offers,
  blocked: c.out.blocked, spent: c.out.spent, log: c.out.log, moved: c.out.moved,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

describe('gateway movement', () => {
  it('steps, stays and opens doors as the game does', () => {
    const bad = vectors.moves.flatMap((c, n) => (same(run(c), expected(c)) ? [] : [n]));
    if (bad.length) expect({ n: bad[0], of: bad.length, out: run(vectors.moves[bad[0]]) }).toEqual({ n: bad[0], of: 0, out: expected(vectors.moves[bad[0]]) });
  });

  it('control: turned about, or with no search flag, the outcomes differ', () => {
    const turned = vectors.moves.filter((c) => !same(run(c, { facing: ((c.facing + 4) % 8) as Facing }), expected(c)));
    expect(turned.length).toBeGreaterThan(vectors.moves.length / 3);
    const quick = vectors.moves.filter((c) => c.search & 1 && !same(run(c, { search: 0 }), expected(c)));
    expect(quick.length).toBeGreaterThan(100);
  });

  it('advances the clock and ages the party by the carried years', () => {
    for (const c of vectors.clocks) {
      const clock = [...c.clock];
      const years = advanceClock(clock, c.count, c.digit);
      expect([clock, c.members.map((m) => m.age + years)]).toEqual([c.out.clockAfter, c.out.ages]);
    }
  });
});
