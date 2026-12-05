/**
 * MM1 on the MM2 engine, round R3 (`m1m2-sound-map`, docs/mm1-on-mm2/design.md 8 R3 note): MM1 sound -> MM2 sound id, as integers.
 *
 * The lifter names a sound by MM1's call: `noises(AL)` as AL (0..3; `stanp`'s sound is `noises(2)`), `dosound(n)` as 0x100 | n. MM1 game-rules 14.1/14.2:
 * `noises(AL)` plays MM1 sound (AL xor 3) + 5 (AL 3: sound 6 three times). MM2 game-rules 20/23 (code): sound 0 = the step, 1 = a refused step / wall,
 * 2 = a fight starts, 7 = the game over, 8 = a member goes down, 9 = a monster dies / special. The pairing is by role; MM2 has no tune for a won battle
 * or a title (-1 = no sound). MM2's own event scripts use 0, 1 and 9 (opcode 0x0D x < 0x80).
 */
export const SOUND_MAP: readonly (readonly [number, number])[] = [
  [0, 8],          // noises(0) = MM1 sound 8: a member goes down
  [1, 1],          // noises(1) = MM1 sound 7: a wall, a closed door
  [2, 0],          // noises(2) = MM1 sound 6: one short tone (refusals, a handler's `stanp`) -> MM2's short step tone
  [3, 0],          // noises(3) = sound 6 three times -> one MM2 tone (accepted: R3 note)
  [0x100, -1],     // dosound(0): the title tune
  [0x101, 2],      // dosound(1): monsters appear -> a fight starts
  [0x102, 9],      // dosound(2): special places (ALAMAR, BLACKRN/S, DOOM, DRAGAD, WHITEW)
  [0x103, -1],     // dosound(3): the victory tune
  [0x104, 7],      // dosound(4): the party is dead
  [0x105, 9],      // dosound(5): a chest's payout
  [0x106, 0], [0x107, 1], [0x108, 8], [0x109, 9],
];
const BY = new Map(SOUND_MAP.map(([a, b]) => [a, b]));
/** the MM2 sound id for an MM1 sound as the lifter names it, or -1 */
export const mm2Sound = (id: number): number => BY.get(id) ?? -1;
