/**
 * The loaders both sides of the other comparisons are fed with, against the program's own on the user's files
 * (`rules_oracle/loadset.py`): each level's grid and wall tables, and the unpacker of pictures, tile sets and shapes.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeKyraBitmap } from '../kyra-bitmap';
import { readPak } from '../pak';
import { LolRules, loadSegments } from '../rules';
import { loadGrid } from '../remake/engine';

type Case = { kind: 'level'; name: number; blocks: string; walls: string } | { kind: string; name: string; size: number; sha: string };
const ROOT = join(__dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const PAKS = join(ROOT, 'build/cache/landsoflore/iso/DATA');
const all = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/loadset.json.gz'))).toString()) as Case[];
const sha = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');

describe.skipIf(!existsSync(EXE) || !existsSync(join(PAKS, 'L01.PAK')))('the loaders', () => {
  const paks = new Map<string, Map<string, Uint8Array>>();
  const pak = (name: string) => paks.get(name) ?? paks.set(name, readPak(readFileSync(join(PAKS, name)))).get(name)!;
  const two = (n: number) => String(n).padStart(2, '0');
  /** the number of levels whose grid and wall tables differ; `skew` reads the grid one byte on */
  const levels = (skew: number) => all.filter(c => {
    if (!('blocks' in c)) return false;
    const files = pak(`L${two(c.name)}.PAK`), { ds, fs } = loadSegments(readFileSync(EXE));
    const g = new LolRules({ call: () => 0 }, ds, fs);
    for (const [at, n] of [[0x531e, 80], [0x53be, 80], [0x8203, 0x2800]] as const) g.ds.fill(0, at, at + n);
    for (const at of [0x56, 0x3835]) g.fs.fill(0, at, at + 80);
    g.loadWalls(files.get(`LEVEL${c.name}.WLL`)!, 0);
    const cmz = decodeKyraBitmap(files.get(`LEVEL${c.name}.CMZ`)!);
    loadGrid(g, skew ? Uint8Array.from([...cmz.subarray(0, 6), ...cmz.subarray(6 + skew)]) : cmz);
    const walls = Uint8Array.from([g.ds.subarray(0x531e, 0x531e + 80), g.ds.subarray(0x53be, 0x53be + 80), g.fs.subarray(0x56, 0x56 + 80), g.fs.subarray(0x3835, 0x3835 + 80)].flatMap(a => [...a]));
    return sha(g.ds.subarray(0x8203, 0x8203 + 0x2800)) !== c.blocks || sha(walls) !== c.walls;
  }).length;

  it('load every level\'s grid and wall tables as the program does', () => {
    expect(all.filter(c => 'blocks' in c).length).toBeGreaterThan(20);
    expect(levels(0)).toBe(0);
  });
  it('null control: a grid read one byte on differs', () => {
    expect(levels(1)).toBeGreaterThan(20);
  });
  it('unpack the packed files as the program does', () => {
    const files = all.filter(c => 'sha' in c) as { name: string; size: number; sha: string }[];
    expect(files.length).toBeGreaterThan(40);
    expect(files.filter(c => {
      const [p, f] = c.name.split('/') as [string, string];
      return sha(decodeKyraBitmap(pak(p).get(f)!).subarray(0, c.size)) !== c.sha;
    }).map(c => c.name)).toEqual([]);
  });
});
