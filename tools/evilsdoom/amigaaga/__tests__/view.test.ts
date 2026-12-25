/**
 * Evil's Doom static view against per-level hashes of the game's own routine
 * (../emu/make_vectors.py), with null controls. Needs the user's files and the exported assets.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mirrorArt, type EdDoor, type Facing } from '../view-model.ts';
import { renderScene, composeMain, type EdMonster, type EdSceneLevel, type EdSceneTables } from '../scene.ts';

const R = resolve('public/assets/evilsdoom/amigaaga/walker');
const have = existsSync(resolve(R, 'scene/BEL.json')) && existsSync(resolve('data/evilsdoom/amigaaga/data/SAVE/Y/.BEL'));
const N = 24;
const PHASES = [null, 0, 3, 6, 10];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const b = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const json = (n: string) => JSON.parse(readFileSync(resolve(R, n), 'utf8'));

/** the oracle's sample (make_vectors.py) */
function sample(grid: Uint8Array): Array<[number, number, Facing]> {
  const cand: Array<[number, number, Facing]> = [];
  for (let c = 0; c < 900; c++) {
    if (grid[c]! & 0x80) continue;
    const x = c % 30, y = Math.floor(c / 30);
    for (let f = 0; f < 4; f++) {
      const [fx, fy] = DIRS[f]!;
      let hit = false;
      for (const r of [-1, 0, 1]) for (let k = 0; k < 3; k++) {
        const X = x + k * fx - r * fy, Y = y + k * fy + r * fx;
        if (X >= 0 && X < 30 && Y >= 0 && Y < 30 && grid[Y * 30 + X]! & 0x7c) hit = true;
      }
      if (hit) cand.push([x, y, f as Facing]);
    }
  }
  const step = Math.max(1, Math.floor(cand.length / N));
  return cand.filter((_, i) => i % step === 0).slice(0, N);
}

describe.skipIf(!have)("Evil's Doom view against the game code (all five modules)", () => {
  const vectors = JSON.parse(readFileSync(resolve(__dirname, '../vectors/view.json'), 'utf8')) as Record<string, Record<string, { n: number; sha256: string; mirrored: string; monsterViews?: number; monsters?: string }>>;
  const hashLevel = (tag: string, levelNo: number, change: (l: EdSceneLevel) => EdSceneLevel = (l) => l, mirror: 0 | 1 = 0) => {
    const d = json('dungeons.json').find((v: { tag: string }) => v.tag === tag);
    const sc = json(`scene/${tag}.json`);
    const t = Object.fromEntries(Object.entries(sc.tables).map(([k, v]) => [k, b(v as string)])) as unknown as EdSceneTables;
    const walls = b(json(`art/${d.wal}.json`).data);
    const l = d.levels.find((v: { level: number }) => v.level === levelNo);
    const files = (l.monsterFiles as string[]).map((n) => b(sc.monsterFiles[n]));
    const art = { monsters: files, walls, wallsMirrored: mirrorArt(walls, d.slots), slots: d.slots, main: composeMain(b(sc.main), b(sc.doorSets[l.door]), t), eve: b(sc.eveFiles[l.eve]) };
    const grid = b(l.grid);
    const h = createHash('sha256');
    const picked = sample(grid);
    picked.forEach(([x, y, f], i) => {
      const phase = PHASES[i % 5]!;
      const level: EdSceneLevel = {
        grid, faces: l.faces, eves: l.eves, passages: l.links, monsters: l.monsters, rawMonsterFacing: l.rawMonsterFacing, monsterFrame: l.monsterFrame,
        doors: phase === null ? l.doors : (l.doors as EdDoor[]).map((r) => ({ ...r, state: phase })),
      };
      h.update(renderScene(change(level), art, t, l.eve, x, y, f, mirror));
    });
    return { n: picked.length, sha256: h.digest('hex') };
  };
  /** make_vectors.py `view_of` */
  const viewOf = (grid: Uint8Array, k: number, mx: number, my: number): [Facing, number, number] | null => {
    const open = (x: number, y: number) => x >= 0 && x < 30 && y >= 0 && y < 30 && !(grid[y * 30 + x]! & 0x80);
    for (let j = 0; j < 4; j++) {
      const f = ((k + j) % 4) as Facing;
      const [fx, fy] = DIRS[f]!;
      for (const dist of [1 + (k % 3), 2, 1]) for (const r of [[0, 1, -1][Math.floor(k / 3) % 3]!, 0]) {
        const x = mx - dist * fx + r * fy, y = my - dist * fy - r * fx;
        if (open(x, y) && Array.from({ length: dist }, (_, i) => open(x + (i + 1) * fx, y + (i + 1) * fy)).every(Boolean)) return [f, x, y];
      }
    }
    return null;
  };
  /** make_vectors.py `monsters`: altered records, marked cells, one view per monster */
  const hashMonsters = (tag: string, levelNo: number, draw = true) => {
    const d = json('dungeons.json').find((v: { tag: string }) => v.tag === tag);
    const sc = json(`scene/${tag}.json`);
    const t = Object.fromEntries(Object.entries(sc.tables).map(([k, v]) => [k, b(v as string)])) as unknown as EdSceneTables;
    const walls = b(json(`art/${d.wal}.json`).data);
    const l = d.levels.find((v: { level: number }) => v.level === levelNo);
    const files = (l.monsterFiles as string[]).map((n) => b(sc.monsterFiles[n]));
    const art = { walls, wallsMirrored: mirrorArt(walls, d.slots), slots: d.slots, main: composeMain(b(sc.main), b(sc.doorSets[l.door]), t), eve: b(sc.eveFiles[l.eve]), monsters: files };
    const grid = b(l.grid);
    const recs: EdMonster[] = (l.monsters as EdMonster[]).map((m, k) => ({
      ...m, quad: k % 5, facing: (Math.floor(k / 5) + k) % 4, type: k % files.length, flags: [0, 1, 2, 4, 0, 3][k % 6]!,
    }));
    for (const m of recs) if (m.x < 30 && m.y < 30 && !(grid[m.y * 30 + m.x]! & 0x80)) grid[m.y * 30 + m.x]! |= 2;
    const level: EdSceneLevel = {
      grid, doors: l.doors, faces: l.faces, eves: l.eves, passages: l.links, rawMonsterFacing: l.rawMonsterFacing, monsterFrame: l.monsterFrame,
      monsters: draw ? recs : [],
    };
    const h = createHash('sha256');
    let n = 0;
    recs.forEach((m, k) => {
      const pose = n < N ? viewOf(grid, k, m.x, m.y) : null;
      if (!pose) return;
      h.update(renderScene(level, art, t, l.eve, pose[1], pose[2], pose[0]));
      n++;
    });
    return { n, sha256: h.digest('hex') };
  };
  for (const tag of ['BEL', 'CLL', 'MIN', 'MYT', 'IOW']) {
    it(`${tag}: every level equals the game on its sample, in both wall phases`, () => {
      const want = vectors[tag]!;
      expect(Object.keys(want).length).toBeGreaterThan(3);
      for (const [L, v] of Object.entries(want)) {
        if (v.monsters) {
          expect(hashMonsters(tag, +L), `level ${L} monsters`).toEqual({ n: v.monsterViews, sha256: v.monsters });
          if (v.monsterViews) expect(hashMonsters(tag, +L, false).sha256, `level ${L} null`).not.toBe(v.monsters);
        }
        expect(hashLevel(tag, +L), `level ${L}`).toEqual({ n: v.n, sha256: v.sha256 });
        expect(hashLevel(tag, +L, (l) => l, 1).sha256, `level ${L} mirrored`).toBe(v.mirrored);
      }
    }, 60_000);
  }
  it('null controls: without doors, or without each kind of decoration, the hashes differ', () => {
    expect(hashLevel('BEL', 0, (l) => ({ ...l, doors: l.doors!.map((r) => ({ ...r, state: 10 })) })).sha256).not.toBe(vectors.BEL!['0']!.sha256);
    for (const change of [
      (l: EdSceneLevel) => ({ ...l, faces: [] }),
      (l: EdSceneLevel) => ({ ...l, eves: [] }),
      (l: EdSceneLevel) => ({ ...l, passages: [] }),
    ]) {
      const differing = Object.entries(vectors.BEL!).filter(([L, want]) => hashLevel('BEL', +L, change).sha256 !== want.sha256);
      expect(differing.length).toBeGreaterThan(0);
    }
  }, 60_000);
});
