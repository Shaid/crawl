import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { drawBackdrop, wallLayer, type ViewRules } from '../renderer.ts';
import type { VmpData, VmpTileRef } from '../decode-vmp.ts';
import type { MazeData } from '../decode-maze.ts';
import type { Facing } from '../view-model.ts';

interface Case { block: number; dir: Facing; level: number; wallVmp: number[]; door: boolean[]; blocks: Record<string, number[]>; map: number[] }
interface Vectors { vmp: number[]; cases: Case[] }
const load = (name: string) => JSON.parse(gunzipSync(readFileSync(resolve(import.meta.dirname, `../view_oracle/vectors/${name}.json.gz`))).toString()) as Vectors;

const ref = (w: number): VmpTileRef => ({ tileIndex: w & 0x3fff, mirrorX: (w & 0x4000) !== 0, zMask: (w & 0x8000) !== 0 });
const word = (r: VmpTileRef | null) => (r ? r.tileIndex | (r.mirrorX ? 0x4000 : 0) | (r.zMask ? 0x8000 : 0) : 0);
const viewMap = (vectors: Vectors): VmpData => ({
  header: vectors.vmp.length,
  backdrop: Array.from({ length: 22 }, (_, x) => Array.from({ length: 15 }, (_, y) => ref(vectors.vmp[22 * y + x]!))),
  wallTiles: Array.from({ length: 6 }, (_, t) => vectors.vmp.slice(330 + 431 * t, 761 + 431 * t).map(ref)),
});

// the second game's routine has no rule by level
describe.each([['EOB.EXE 679a:044b', 'walls', true], ['START.EXE 6000:04ba', 'walls2', false]])('the wall layer equals %s', (_, name, byLevel) => {
  const vectors = load(name);
  const vmp = viewMap(vectors);

  function run(c: Case, rules: ViewRules, shift = 0): number[] {
    const maze: MazeData = {
      width: 32, height: 32,
      cells: Array.from({ length: 1024 }, (_, i) => Uint8Array.from(c.blocks[i] ?? [0, 0, 0, 0])),
    };
    const facing = ((c.dir + shift) % 4) as Facing;
    return wallLayer(maze, c.block % 32, Math.floor(c.block / 32), facing, vmp, Uint8Array.from(c.wallVmp), rules).map(word);
  }
  const rulesOf = (c: Case): ViewRules => ({ door: w => !!c.door[w], level: byLevel ? c.level : undefined });
  const failures = (f: (c: Case) => number[]) => vectors.cases.filter(c => f(c).some((w, i) => w !== c.map[i])).length;

  it('on every case', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(200);
    expect(failures(c => run(c, rulesOf(c)))).toBe(0);
  });

  it('backdrop: the second map of the routine, mirrored when x + y + facing is odd', () => {
    const tiles: Uint8Array[] = Array.from({ length: 0x4000 }, () => new Uint8Array(64));
    const index = new Map<Uint8Array, number>(tiles.map((t, i) => [t, i]));
    let odd = 0;
    for (const c of vectors.cases) {
      const flip = ((c.block % 32) + Math.floor(c.block / 32) + c.dir) % 2 === 1;
      const drawn: number[] = [];
      const surface = {
        blit: (src: { data: Uint8Array }, _sx: number, _sy: number, _w: number, _h: number, dx: number, dy: number, mirrorX: boolean) => {
          drawn[(dy / 8) * 22 + dx / 8] = index.get(src.data)! | (mirrorX ? 0x4000 : 0);
        },
      };
      drawBackdrop(surface as never, { tiles }, vmp, flip);
      // the routine skips zero words, so those cells of its map are not written; the z bit means nothing here
      for (let i = 0; i < 330; i++) if (c.map[330 + i] !== 0xeeee) expect(drawn[i]).toBe(c.map[330 + i]! & 0x7fff);
      if (flip) odd++;
    }
    expect(odd).toBeGreaterThan(50);
  }, 60000);    // 16k tile pictures a case: slow on a loaded machine

  it('null controls: a wrong facing, no door rule or no level rule are caught', () => {
    expect(failures(c => run(c, rulesOf(c), 1))).toBeGreaterThan(vectors.cases.length / 2);
    expect(failures(c => run(c, { ...rulesOf(c), door: () => false }))).toBeGreaterThan(vectors.cases.length / 2);
    // the level rule left out where the game has one, added where it has none
    expect(failures(c => run(c, { door: rulesOf(c).door, level: byLevel ? undefined : c.level }))).toBeGreaterThan(5);
  });
});
