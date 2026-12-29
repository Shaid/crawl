import { describe, expect, it } from 'vitest';
import {
  decodeRoster,
  encodeRoster,
  ROSTER_FILE_SIZE,
  ROSTER_CHAR_RECORD_SIZE,
  ROSTER_CHAR_COUNT,
  ROSTER_GLOBAL_SIZE,
  conditionName,
} from '../roster.ts';

/** a made-up roster file; the game's own is checked in real-data.test.ts */
function madeUp(): Uint8Array {
  let s = 1;
  return Uint8Array.from({ length: ROSTER_FILE_SIZE }, () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24);
}

describe('roster.dat codec', () => {
  it('round-trips a whole file byte-exact (encode(decode(file)) === file)', () => {
    const data = madeUp();
    expect(Buffer.from(encodeRoster(decodeRoster(data))).equals(Buffer.from(data))).toBe(true);
  });

  it('preserves the global stream and per-record tail bytes', () => {
    const roster = decodeRoster(madeUp());
    expect(roster.global.length).toBe(ROSTER_GLOBAL_SIZE);
    expect(roster.characters.length).toBe(ROSTER_CHAR_COUNT);
    for (const c of roster.characters) {
      expect(c.tail.length).toBe(ROSTER_CHAR_RECORD_SIZE - 0x7a);
    }
  });
});

describe('roster enums', () => {
  it('conditionName maps the documented codes', () => {
    expect(conditionName(0)).toBe('Good');
    expect(conditionName(1)).toBe('Cursed');
    expect(conditionName(4)).toBe('Poisoned');
    expect(conditionName(0x80)).toBe('Dead/Stone/Eradicated');
  });
});
