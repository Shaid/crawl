import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { disassembleEmc } from '../decode-emc.ts';

/** [first word, next word, opcode, parameter (16 bits), words taken]: made-up words through the game's own decoder (emc_oracle.py) */
const VECTORS = JSON.parse(readFileSync(resolve(import.meta.dirname, '../vectors/emc-decode.json'), 'utf8')) as number[][];

function script(words: number[]): Uint8Array {
  const data = words.flatMap((w) => [w >> 8, w & 255]);
  const body = [...Buffer.from('EMC2DATA'), 0, 0, data.length >> 8, data.length & 255, ...data];
  return Uint8Array.from([...Buffer.from('FORM'), 0, 0, body.length >> 8, body.length & 255, ...body]);
}

/** the decoder against one vector; the second word stays in the script only when the first one takes it */
function agrees([first, second, opcode, param, words]: number[], flip = false): boolean {
  const input = script(words === 2 ? [first!, second!] : [first!]);
  if (opcode! > 18) {
    expect(() => disassembleEmc(input)).toThrow(/out of range|missing/);
    return true;
  }
  const out = disassembleEmc(input);
  return out.length === 1 && out[0]!.opcode === opcode && (out[0]!.param & 0xffff) === (flip ? param! ^ 0x8000 : param);
}

describe('decode-emc instruction split', () => {
  it('matches the game on every vector', () => {
    expect(VECTORS.length).toBeGreaterThan(2000);
    expect(VECTORS.filter((v) => !agrees(v))).toEqual([]);
  });

  it('null control: a changed expectation does not match', () => {
    expect(VECTORS.filter((v) => v[2]! <= 18 && agrees(v, true))).toEqual([]);
  });
});
