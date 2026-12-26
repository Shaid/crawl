/** remake/sound.ts against INTERP.EXE's sound natives (sound.py): made-up tables, no files needed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadSoundBlock, newSound, setSoundStatus, soundEffect } from '../remake/sound.ts';

type Op = ['load', number, number, number[]] | ['status', number, number] | ['effect', number, number[], [number, number] | null];
const runs = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/sound.json.gz', import.meta.url))).toString()) as Op[][];

function differing(shift = 0): number {
  return runs.filter(ops => {
    const s = newSound();
    return ops.some(op => {
      if (op[0] === 'load') { loadSoundBlock(s, op[1], op[3]); return false; }
      if (op[0] === 'status') { setSoundStatus(s, op[1]); return false; }
      // the voices the program's mixer still holds
      s.busy = [0, 1, 2, 3].map(v => (op[2].includes(v) ? 2 : 0));
      const before = s.seq;
      soundEffect(s, op[1] + shift, 1, () => 8000);
      const got = s.seq === before ? null : [s.played.at(-1)!.voice, s.played.at(-1)!.id];
      return JSON.stringify(got) !== JSON.stringify(op[3]);
    });
  }).length;
}

describe('AESOP/32 sound requests', () => {
  it('starts what the program starts', () => { expect(differing()).toBe(0); });
  it('notices a change (null control)', () => { expect(differing(1)).toBeGreaterThan(0); });
});
