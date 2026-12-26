/** The decoration records the engine reads are those the program's loader keeps (`rules_oracle/decoset.py`). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { loadAssets } from '../remake/level-data';

const DIR = join(__dirname, '../../../public/assets/landsoflore/dosvga/engine');
const want = JSON.parse(gunzipSync(readFileSync(join(__dirname, '../rules_oracle/vectors/decoset.json.gz'))).toString()) as { name: string; size: number; sha1: string }[];

describe.skipIf(!existsSync(DIR))('the decoration records', () => {
  it('equal what the program keeps; with the count word left in, none does', async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(DIR, p), 'utf8')) as T))!;
    const raw = JSON.parse(readFileSync(join(DIR, 'deco.json'), 'utf8')) as { dats: Record<string, string> };
    const sha = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
    expect(want.length).toBeGreaterThan(10);
    expect(want.filter(w => sha(a.decos.dats[w.name]!.subarray(0, w.size)) !== w.sha1)).toEqual([]);
    expect(want.filter(w => sha(Buffer.from(raw.dats[w.name]!, 'base64').subarray(0, w.size)) === w.sha1)).toEqual([]);
  });
});
