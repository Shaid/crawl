import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hasDisc, openDisc } from '../disc.ts';
import { BANK_SECTORS, bankLba, parseQuest, pitCheck, QUEST_COUNT, RECORD_SIZES, teleporterCheck } from '../dungeon.ts';

/** A made-up one-map dungeon in the two-bank layout: a door square and a teleporter square. */
function synthetic(): Uint8Array {
  const banks = new Uint8Array(0x4000);
  const put = (address: number, ...bytes: number[]) => banks.set(bytes, address - 0x6000);
  const words = (address: number, ...w: number[]) => put(address, ...w.flatMap((v) => [v & 255, v >> 8]));
  put(0x61f7, 2, 3, 0, 0, 0, 0, 0, 1, 2); // the nine per-map arrays; one creature type
  words(0x62fd, 0x62ff); // creature list pointer, then the list, then the map pointers
  put(0x62ff, 7);
  const counts = [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 50];
  words(0x6200, ...counts);
  words(0x6220, 0x100, 3, 0); // two unused per-map words, column start
  words(0x6226, 0, 1); // column table
  put(0x622a, ...RECORD_SIZES);
  const things = [0x6800, 0x6810, ...Array<number>(14).fill(0x6820)];
  put(0x623a, ...things.map((p) => p & 255), ...things.map((p) => p >> 8));
  put(0x625a, ...Array<number>(16).fill(12));
  words(0x6300, 0x6302, 0x6306, 0x6309); // map pointer, two column pointers
  put(0x6306, 0x90, 0x20, 0x00, 0x20, 0xb0, 0x20); // door at (0,0), teleporter at (1,1)
  words(0x6500, 0x0000, 0x0400); // object list
  words(0x6800, 0xfffe, 0x0021);
  words(0x6810, 0xfffe, 1 | (2 << 5), 0);
  return banks;
}

describe("Theron's Quest dungeon reader (synthetic)", () => {
  it('finds every structure and reads the chains', () => {
    const q = parseQuest(synthetic());
    expect(q.layout).toMatchObject({ counts: 0x6200, columnTable: 0x6226, mapPointers: 0x6300, objectList: 0x6500 });
    expect(q.maps).toHaveLength(1);
    expect(q.maps[0]).toMatchObject({ width: 2, height: 3 });
    expect(q.closure).toMatchObject({ listed: 2, reached: 2, duplicates: 0, badRefs: 0 });
    expect(teleporterCheck(q)).toEqual({ good: 1, total: 1 });
  });

  it('rejects a column table that does not match the squares', () => {
    const banks = synthetic();
    banks[0x228] = 2;
    expect(() => parseQuest(banks)).toThrow(/column table/);
  });
});

describe.skipIf(!hasDisc())("Theron's Quest dungeons (user's disc)", () => {
  const quests = () => {
    const disc = openDisc();
    const out = Array.from({ length: QUEST_COUNT }, (_, q) => parseQuest(disc.read(bankLba(q), BANK_SECTORS)));
    disc.close();
    return out;
  };

  it('closes all seven dungeons', () => {
    const all = quests();
    expect(all.map((q) => q.maps.length)).toEqual([4, 8, 5, 6, 3, 4, 4]);
    for (const q of all) {
      expect(q.closure).toMatchObject({ duplicates: 0, badRefs: 0 });
      expect(q.closure.unreachedOther).toBeLessThanOrEqual(6);
      const pits = pitCheck(q);
      expect(pits.good).toBe(pits.total);
    }
    const sum = (f: (q: (typeof all)[number]) => number) => all.reduce((s, q) => s + f(q), 0);
    expect(sum((q) => teleporterCheck(q).good)).toBe(330);
    expect(sum((q) => teleporterCheck(q).total)).toBe(335);
    // Controls: swapped coordinates and ignored map offsets must do worse.
    expect(sum((q) => teleporterCheck(q, true).good)).toBeLessThan(150);
    expect(sum((q) => pitCheck(q, false).good)).toBeLessThan(sum((q) => pitCheck(q).good));
  });

  it('parses the same content as when it was verified', () => {
    const digest = createHash('sha256').update(JSON.stringify(quests().map((q) => [q.counts, q.maps]))).digest('hex');
    expect(digest).toBe('77086a0499156ccdae9c5b26c6b4198d6f12c67fb4efc65b4ce941ec034364ec');
  });
});
