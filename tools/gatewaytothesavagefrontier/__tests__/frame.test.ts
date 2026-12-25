/** frame.ts against the draw calls of the game's frame routines (oracle/frame.py). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { frameOps, type FrameName, type FrameOp } from '../frame.ts';

type Raw = ['t', number, number, number, number] | ['f', number, number, number, number, number];
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/frame.json.gz'))).toString()) as
  Record<FrameName, { picks: [number, number][]; ops: Raw[] }[]>;

const cell = (u: number) => (u - 8000) / 4;
const px = (u: number) => (u - 8000) * 2;
const game = (o: Raw): FrameOp => (o[0] === 't'
  ? { kind: 'tile', row: cell(o[1]), col: cell(o[2]), image: o[4] }
  : { kind: 'fill', top: px(o[1]), left: px(o[2]), bottom: px(o[3]), right: px(o[4]), colour: o[5] });

function replay(picks: [number, number][]) {
  let k = 0;
  return (n: number) => {
    const [want, value] = picks[k++];
    expect(n).toBe(want);
    return value;
  };
}

describe('screen frames', () => {
  for (const name of Object.keys(v) as FrameName[]) {
    it(`draws the ${name} frame as the game does`, () => {
      for (const run of v[name]) expect(frameOps(name, replay(run.picks))).toEqual(run.ops.map(game));
    });
  }

  it('control: other picks give other pieces', () => {
    const run = v.adventure[0];
    expect(frameOps('adventure', (n) => n - 1)).not.toEqual(run.ops.map(game));
    expect(frameOps('plain', replay(v.plain[0].picks))).not.toEqual(v.split16[0].ops.map(game));
  });
});
