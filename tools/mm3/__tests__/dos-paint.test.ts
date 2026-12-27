import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { paintDos, SEGMENT, ZOOM, CLIP, MIRROR, type Patterns } from '../dos/paint';

const read = <T>(path: string) => JSON.parse(gunzipSync(readFileSync(path)).toString()) as T;
const made = read<{ sheets: string[]; cases: [number, number, number, number, string][] }>('tools/mm3/dos/vectors/paint.json.gz');
const sheets = made.sheets.map(s => Uint8Array.from(Buffer.from(s, 'base64')));
const retail = 'build/mm3-dos/retail-paint.json.gz';
const data = existsSync('data/mm3/dosvga/MM3.CC');

/** the shrink patterns and the named picture files, from the user's own archive */
function userFiles(names: string[]): { patterns: Patterns; files: Map<string, Uint8Array> } {
  const out = execFileSync('python3', ['-c', `
import sys,json,base64,struct
sys.path.insert(0,'scripts'); sys.path.insert(0,'tools/mm3/dos')
from vga_extract import archive
get=archive()
print(json.dumps({'patterns':list(struct.unpack_from('<4H',get('vga'),0xB6A)),'files':{n:base64.b64encode(get(n)).decode() for n in sys.argv[1:]}}))`, ...names], { maxBuffer: 1 << 26 }).toString();
  const j = JSON.parse(out) as { patterns: number[]; files: Record<string, string> };
  return { patterns: j.patterns, files: new Map(Object.entries(j.files).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, 'base64'))])) };
}

const run = (sheet: Uint8Array, frame: number, x: number, y: number, flags: number, patterns: Patterns) => {
  const screen = new Uint8Array(SEGMENT).fill(0xee);
  paintDos(screen, sheet, frame, x, y, flags, patterns);
  return createHash('sha1').update(screen).digest('hex');
};
const shrunk = (flags: number) => !(flags & ZOOM) && (flags & 0x300) !== 0;

describe('MM3 DOS sprite blitter against the driver (made-up sheets)', () => {
  const failures = (cases: typeof made.cases, patterns: Patterns, twist: (f: number, x: number) => [number, number] = (f, x) => [f, x]) =>
    cases.filter(([s, x, y, flags, want]) => { const [f, at] = twist(flags, x); return run(sheets[s]!, 0, at, y, f, patterns) !== want; }).length;

  it('full size, mirrored, clipped and enlarged', () => {
    const cases = made.cases.filter(c => !shrunk(c[3]));
    expect(cases.length).toBeGreaterThan(500);
    expect(failures(cases, [])).toBe(0);
  });

  it.skipIf(!data)('shrunk, with the patterns of the user\'s driver', () => {
    const { patterns } = userFiles([]);
    const cases = made.cases.filter(c => shrunk(c[3]));
    expect(cases.length).toBeGreaterThan(500);
    expect(failures(cases, patterns)).toBe(0);
    expect(failures(cases, [0xffff, 0xffff, 0xffff, 0xffff])).toBeGreaterThan(cases.length / 2);
  });

  it('null controls: one column off, mirror or clip dropped', () => {
    const plain = made.cases.filter(c => !shrunk(c[3]) && !(c[3] & ZOOM));
    expect(failures(plain, [], (f, x) => [f, x + 1])).toBeGreaterThan(plain.length / 2);
    const mirrored = plain.filter(c => c[3] & MIRROR), clipped = plain.filter(c => c[3] & CLIP);
    expect(failures(mirrored, [], (f, x) => [f & ~MIRROR, x])).toBeGreaterThan(mirrored.length / 2);
    expect(failures(clipped, [], (f, x) => [f & ~CLIP, x])).toBeGreaterThan(clipped.length / 8);
  });
});

describe.skipIf(!data || !existsSync(retail))('MM3 DOS sprite blitter on the user\'s pictures (hashes)', () => {
  it('draws what the driver drew', () => {
    const cases = read<[string, number, number, number, number, string][]>(retail);
    const { patterns, files } = userFiles([...new Set(cases.map(c => c[0]))]);
    const different = cases.filter(([name, frame, x, y, flags, want]) => run(files.get(name)!, frame, x, y, flags, patterns) !== want);
    expect(cases.length).toBeGreaterThan(1000);
    expect(different.map(c => c.slice(0, 5))).toEqual([]);
  });
});
