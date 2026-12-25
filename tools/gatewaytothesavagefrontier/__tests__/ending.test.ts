/** The closing pages as read from the user's executable: their shape only. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readEnding } from '../amiga/ending.ts';

const EXE = 'data/ssi/GatewayToSavageFrontier/data/GateWay';

describe.skipIf(!existsSync(EXE))('the ending', () => {
  const read = () => readEnding(readFileSync(EXE));

  it('is six pages of a picture and four lines', () => {
    const { pages, palette } = read();
    expect(pages.map((p) => p.picture)).toEqual([126, 127, 128, 129, 130, 131]);
    expect(pages.map((p) => [p.col, p.row])).toEqual([[1, 1], [1, 1], [1, 1], [1, 9], [26, 1], [21, 9]]);
    expect(pages.every((p) => p.lines.every((l) => l.length > 0 && l.length <= 38 && [...l].every((c) => c >= ' ' && c <= '~')))).toBe(true);
    expect(palette.length).toBe(32);
    expect(palette.every((c) => c.every((g) => g % 17 === 0))).toBe(true);
  });
});
