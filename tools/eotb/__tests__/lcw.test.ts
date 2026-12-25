/**
 * tools/eotb/lcw.ts against the decompressor of the retail EOB.EXE: vectors from tools/eotb/codec_oracle/lcw.py.
 * The synthetic set is complete (made-up streams and the routine's output); the sets for the user's files hold
 * hashes only and are skipped where the files are missing.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decompressLCW } from '../lcw.ts';
import { parsePak } from '../remake/pak.ts';

const load = <T>(name: string): T =>
  JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../codec_oracle/vectors', name))).toString()) as T;

interface FileVector { file: string; entry: string | null; body: number; size: number; length: number; sha: string }

describe('decompressLCW vs EOB.EXE', () => {
  const synth = load<[string, number, string][]>('lcw-synth.json.gz').map(([src, size, out]) => ({
    src: Uint8Array.from(Buffer.from(src, 'hex')),
    size,
    out,
  }));
  const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

  it('equals the routine on synthetic streams (zeros behind the stream, as in the harness)', () => {
    const padded = new Uint8Array(0x10000);
    for (const v of synth) {
      padded.fill(0).set(v.src);
      expect(hex(decompressLCW(padded, v.size))).toBe(v.out);
    }
  });

  it('gives a prefix of that output when the source ends without an end marker', () => {
    for (const v of synth) expect(v.out.startsWith(hex(decompressLCW(v.src, v.size)))).toBe(true);
  });

  it('can tell a wrong decoder apart (null control: size argument off by one)', () => {
    const wrong = synth.filter((v) => v.size > 0 && hex(decompressLCW(v.src, v.size - 1)) !== v.out);
    expect(wrong.length).toBeGreaterThan(synth.length / 2);
  });

  for (const set of ['eotb', 'eotb2', 'lol']) {
    const vectors = load<FileVector[]>(`lcw-files-${set}.json.gz`).filter((v) => existsSync(resolve(v.file)));
    it.skipIf(vectors.length === 0)(`equals the routine on the compressed files of ${set}`, () => {
      const files = new Map<string, Uint8Array>();
      for (const v of vectors) {
        let data = files.get(v.file);
        if (!data) files.set(v.file, (data = new Uint8Array(readFileSync(resolve(v.file)))));
        const blob = v.entry ? parsePak(data).get(v.entry)! : data;
        const out = decompressLCW(blob.subarray(v.body), v.size);
        expect([v.file, v.entry, createHash('sha256').update(out).digest('hex')]).toEqual([v.file, v.entry, v.sha]);
      }
    });
  }
});
