import { describe, expect, it } from 'vitest';
import { hasDisc, openDisc } from '../disc.ts';
import { BANK_SECTORS, bankLba, parseQuest, QUEST_COUNT, RECORD_SIZES, startPosition, teleporterTarget, type Quest, type Thing } from '../dungeon.ts';
import { BLOCK_SECTORS, blockLba, GameReader } from '../oracle.ts';

const ref = (t: Thing): number => (t.cell << 14) | (t.type << 10) | t.index;

/** The square's own chain: the parser lists possessions straight after their owner. */
function chain(things: Thing[]): Thing[] {
  const out: Thing[] = [];
  let want: number | undefined = things[0] && ref(things[0]);
  for (const t of things) {
    if (ref(t) !== want) continue;
    out.push(t);
    want = t.next;
  }
  return out;
}

/** Squares on which the game's routines and the parser disagree. */
function compare(game: GameReader, quest: Quest, swap = false): { squares: number; wrong: number } {
  let squares = 0;
  let wrong = 0;
  quest.maps.forEach((map, m) => {
    const size = game.setMap(m);
    if (size.width !== map.width || size.height !== map.height) wrong++;
    for (let x = 0; x < map.width; x++) {
      for (let y = 0; y < map.height; y++) {
        const got = game.square(x, y, RECORD_SIZES);
        squares++;
        const at = map.squares.find((s) => s.x === (swap ? y : x) && s.y === (swap ? x : y));
        const mine = chain(at?.things ?? []);
        const words = got.records.map((r) => Array.from({ length: r.length / 2 }, (_, i) => r[2 * i]! | (r[2 * i + 1]! << 8)));
        const same =
          got.refs.join() === mine.map(ref).join() &&
          words.every((w, i) => w.join() === [mine[i]!.next, ...mine[i]!.words].join());
        if (!same) wrong++;
      }
    }
  });
  return { squares, wrong };
}

describe.skipIf(!hasDisc())("the program's own dungeon reader (user's disc)", () => {
  it('agrees with the parser on every square of the seven dungeons', () => {
    const disc = openDisc();
    let squares = 0;
    for (let q = 0; q < QUEST_COUNT; q++) {
      const quest = parseQuest(disc.read(bankLba(q), BANK_SECTORS));
      const game = new GameReader(disc.read(blockLba(q), BLOCK_SECTORS));
      const r = compare(game, quest);
      expect(r.wrong).toBe(0);
      squares += r.squares;
      // Control: asked with x and y exchanged, it must disagree.
      expect(compare(game, quest, true).wrong).toBeGreaterThan(50);
    }
    disc.close();
    expect(squares).toBe(5619);
  }, 120_000);

  it('reads the teleporter fields the parser reads', () => {
    const disc = openDisc();
    let total = 0;
    for (let q = 0; q < QUEST_COUNT; q++) {
      const quest = parseQuest(disc.read(bankLba(q), BANK_SECTORS));
      const block = disc.read(blockLba(q), BLOCK_SECTORS);
      const game = new GameReader(block);
      expect(startPosition(block.subarray(0, 0x2000))).toEqual({ map: 0, x: 0, y: 0, direction: 1 });
      for (const sq of quest.maps.flatMap((m) => m.squares)) {
        for (const t of sq.things.filter((x) => x.type === 1)) {
          const w0 = t.words[0]!;
          expect(game.teleporter(ref(t))).toEqual({
            ...teleporterTarget(t),
            rotation: (w0 >> 10) & 3,
            relative: ((w0 >> 12) & 1) === 1,
            scope: (w0 >> 13) & 3,
          });
          total++;
        }
      }
    }
    disc.close();
    expect(total).toBeGreaterThan(300);
  }, 120_000);
});
