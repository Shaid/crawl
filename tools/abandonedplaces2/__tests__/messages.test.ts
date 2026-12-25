/** AP2 message splitter against the game's routine (vectors: amiga/oracle/messages.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { splitMessages } from '../amiga/messages.ts';

const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/messages.json.gz');
const CACHE = resolve('build/cache/abandonedplaces2');
interface Result { bounds: number[]; count: number; hash: string }
const vectors: { madeUp: (Result & { first: string; second: string })[]; user: (Result & { language: string })[] } = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString());
const enc = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const result = (a: Uint8Array, b: Uint8Array): Result => {
  const m = splitMessages(a, b);
  const joined = Buffer.concat(m.list.flatMap((s, i) => [...(i ? [Buffer.from([0])] : []), Buffer.from(s, 'latin1')]));
  return { bounds: m.bounds, count: m.list.length, hash: createHash('sha1').update(joined).digest('hex').slice(0, 16) };
};

describe('AP2 messages', () => {
  it('made-up texts split as the game splits them', () => {
    for (const v of vectors.madeUp) expect(result(enc(v.first), enc(v.second))).toEqual({ bounds: v.bounds, count: v.count, hash: v.hash });
    expect(vectors.madeUp.length).toBe(40);
  });
  it.skipIf(!existsSync(resolve(CACHE, 'Play_00.txt')))('the user\'s three languages split as the game splits them', () => {
    expect(vectors.user.length).toBe(3);
    for (const v of vectors.user) {
      const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, `${n}_${v.language}.txt`)));
      expect(result(read('Game'), read('Play'))).toEqual({ bounds: v.bounds, count: v.count, hash: v.hash });
      // null control: joining the lines differently does not give the same table
      expect(result(read('Game'), read('Play').map((c) => (c === 10 ? 46 : c))).hash).not.toBe(v.hash);
    }
  });
});
