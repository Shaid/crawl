/** The `.mx` sound files: a made-up one, and the user's files read to their last byte. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMx } from '../sound/mx';

const DIR = 'data/mm3/amiga';

/** one track of two events, a note block, one instrument of two octaves */
function madeUp(): Uint8Array {
  const b: number[] = [...'MXTX'].map(c => c.charCodeAt(0));
  const u16 = (x: number) => b.push(x >> 8, x & 255);
  const u32 = (x: number) => { u16(x >>> 16); u16(x & 0xffff); };
  const fill = (n: number, v: number) => { for (let i = 0; i < n; i++) b.push(v); };
  u16(100); u16(0x8003); fill(0x100, 1);
  u16(1); u32(2); fill(12, 2);
  u16(1);
  for (const x of [3, 4, 5, 2]) u16(x);
  u32(4); u32(2); u16(1); u16(2);
  fill(4, 3); fill(8, 4); fill(6, 5); fill(12, 6);
  return Uint8Array.from(b);
}

describe('mm3 .mx files', () => {
  it('reads a made-up file, octaves doubling', () => {
    const m = parseMx(madeUp());
    expect([m.tempo, m.flags, m.tracks.map(t => t.length)]).toEqual([100, 0x8003, [12]]);
    const i = m.instruments[0]!;
    expect([i.slot, i.w1, i.w2, i.envA.length, i.envB.length, i.octaves.map(o => [o.oneShot, o.repeat, o.data.length])]).toEqual([3, 4, 5, 4, 8, [[4, 2, 6], [8, 4, 12]]]);
    expect(() => parseMx(madeUp().subarray(0, -1))).toThrow();
  });
  const present = existsSync(`${DIR}/fx.mx`);
  it.skipIf(!present)("reads each of the user's files to its end", () => {
    const names = readdirSync(DIR).filter(f => f.toLowerCase().endsWith('.mx'));
    expect(names.length).toBe(16);
    for (const f of names) expect(() => parseMx(readFileSync(`${DIR}/${f}`)), f).not.toThrow();
  });
});
