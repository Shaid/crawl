/** `remake/rules.ts` against START.EXE: the vectors of `rules_oracle/rules.py` (made-up state only) and, with the
 * user's files, a fresh entry of every level against what the program's own loader leaves (`rules_oracle/level.py`). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { EOB1_PROFILE } from '../../eotb/rules.ts';
import { B, EOB2_PROFILE, Game2 } from '../remake/rules.ts';
import { decompressInf, parseInfLevelData } from '../decode-inf.ts';
import { readDataSegment, readStart } from '../remake/exe.ts';
import { loadLevel2, regions, subLevels } from '../remake/level.ts';

interface Vector {
  op: string; pokes: [number, string][]; writes: [number, string][]; calls: (string | number)[][]; rets: Record<string, number>;
  ax?: number; how?: 'forward' | 'back' | 'left' | 'right'; block?: number; dir?: number;
}
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/rules.json.gz'))).toString()) as Vector[];

/** the names whose arguments the harness records */
const ARGS: Record<string, number> = { print: 1, sound: 1, script: 2, 'sound.door': 1, 'timer.on': 2, hit: 1 };

function play(v: Vector, patch: (g: Game2) => void = () => {}): string | null {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name, args) => { calls.push([name, ...args.slice(0, ARGS[name] ?? 0)]); return v.rets[name] ?? 0; } });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  const expected = g.d.slice();
  for (const [o, h] of v.writes) expected.set(Buffer.from(h, 'hex'), o);
  patch(g);
  const run = (block: number, flags: number) => { calls.push(['script', block, flags]); };
  let ax: number | undefined;
  if (v.op === 'pass') ax = g.passable(v.block!, v.dir!);
  else if (v.op === 'move') g.move(v.how!, run);
  else if (v.op === 'turn') g.turn(v.how as 'left' | 'right');
  else if (v.op === 'open') g.openDoor(v.block!);
  else if (v.op === 'close') g.closeDoor(v.block!);
  else if (v.op === 'toggle') g.toggleDoor(v.block!);
  else if (v.op === 'tick') g.doorStep();
  else ax = g.click(run);
  if (v.ax !== undefined && ax !== v.ax) return `result ${ax} for ${v.ax}`;
  // EOB2 passes a second argument to the script runner that the port's callback takes as the flags
  if (JSON.stringify(calls) !== JSON.stringify(v.calls)) return `calls ${JSON.stringify(calls)} for ${JSON.stringify(v.calls)}`;
  const at = g.d.findIndex((c, i) => c !== expected[i]);
  return at < 0 ? null : `byte ${at.toString(16)}: ${g.d[at]} for ${expected[at]}`;
}

describe('EOB2 movement, doors and wall clicks equal START.EXE', () => {
  for (const op of ['pass', 'move', 'turn', 'open', 'close', 'toggle', 'tick', 'click', 'force']) {
    it(op, () => {
      const set = vectors.filter(v => v.op === op);
      expect(set.length).toBeGreaterThan(0);
      const wrong = set.map(v => play(v)).filter(r => r !== null);
      expect(wrong.slice(0, 3)).toEqual([]);
    });
  }
  it('null controls: the first game\'s block size, side table or walls of force left out are caught', () => {
    const failing = (ops: string[], patch: (g: Game2) => void) => vectors.filter(v => ops.includes(v.op) && play(v, patch) !== null).length;
    const profile = (p: Partial<typeof EOB2_PROFILE>) => (g: Game2) => { Object.assign(g, { p: { ...EOB2_PROFILE, ...p } }); };
    expect(failing(['pass', 'move'], profile({ blockSize: EOB1_PROFILE.blockSize }))).toBeGreaterThan(100);
    expect(failing(['move'], profile({ party: B.dir, dir: B.party }))).toBeGreaterThan(100);
    expect(failing(['pass', 'move'], g => { g.removeForce = () => {}; })).toBeGreaterThan(5);
    expect(failing(['tick'], g => { g.d.fill(0, B.doors, B.doors + 3); })).toBeGreaterThan(20);
  });
});

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');
const file = (n: string) => new Uint8Array(readFileSync(join(DATA, n)));
const levels = JSON.parse(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/level.json'), 'utf8')) as
  { newGame: { level: number; block: number; facing: number }; levels: { level: number; sub: number; sha: Record<string, string> }[] };

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 level entry equals what START.EXE\'s loader leaves', () => {
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const enter = (level: number, sub = 0, spoil: (g: Game2) => void = () => {}) => {
    const g = new Game2({ call: () => 0 }, readDataSegment(file('START.EXE')));
    const inf = decompressInf(file(`LEVEL${level}.INF`));
    const own = parseInfLevelData(inf.subarray(subLevels(inf)[sub]! - 2));
    g.w32(B.seed, 0x1234);                                // as `level.py` seeds the dice for the monsters' hit points
    loadLevel2(g, level, inf, file(own.mazStem.toUpperCase()), sub);
    spoil(g);
    return Object.fromEntries(Object.entries({ ...regions(g), code: g.script }).map(([k, v]) => [k, sha(v)]));
  };
  it('walls, square flags, script offsets, wall tables, monsters, their types and timers of all levels and sub-levels', () => {
    expect(levels.levels.length).toBe(22);
    for (const l of levels.levels) {
      const got = enter(l.level, l.sub);
      for (const k of Object.keys(got)) expect([l.level, l.sub, k, got[k]]).toEqual([l.level, l.sub, k, l.sha[k]]);
    }
  });
  it('null control: one wall byte or one square flag changed is caught', () => {
    const want = levels.levels.find(l => l.level === 4)!.sha;
    expect(enter(4, 0, g => { g.w8(g.block(40), g.u8(g.block(40)) ^ 1); }).walls).not.toBe(want.walls);
    expect(enter(4, 0, g => { g.w8(g.block(40) + 4, 0x80 ^ g.u8(g.block(40) + 4)); }).flags).not.toBe(want.flags);
  });
  it('a new game starts where the program\'s own routine puts it', () => {
    expect(readStart(file('START.EXE'))).toEqual({ level: levels.newGame.level, sub: 0, block: levels.newGame.block, dir: levels.newGame.facing });
  });
});
