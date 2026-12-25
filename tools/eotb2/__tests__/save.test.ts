/** `save.ts` against START.EXE's loader on the user's saved game (`rules_oracle/save.py`): digests only. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSave, SAVE } from '../save.ts';

const FILE = join(import.meta.dirname, '../../../data/eotb2/dosvga/EOBDATA0.SAV');
const VECTOR = join(import.meta.dirname, '../rules_oracle/vectors/save.json');

describe('a saved game of EOB2', () => {
  it('refuses a file of another size', () => expect(() => parseSave(new Uint8Array(100))).toThrow(/bytes/));
  it.skipIf(!existsSync(FILE))('is read into the blocks the program\'s loader leaves', () => {
    const v = JSON.parse(readFileSync(VECTOR, 'utf8')) as Record<'members' | 'party' | 'items', string>;
    const bytes = new Uint8Array(readFileSync(FILE)), s = parseSave(bytes);
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    for (let c = 0; c < 6; c++) s.members.fill(0, 345 * c + 0x35, 345 * c + 0x39);        // the portrait pointer
    expect([sha(s.members), sha(s.party), sha(s.items)]).toEqual([v.members, v.party, v.items]);
    expect(sha(bytes.slice(SAVE.title, SAVE.title + SAVE.party))).not.toBe(v.party);      // a shifted read fails
  });
});
