/**
 * The user's saved party. A character (record of 0x1B2 bytes, its items and
 * effects) is stored as in Gateway, so that reader is shared; the saved game
 * around the characters is this game's own (writer 0x2F8FE: area letter, two
 * blocks of 0x800 bytes, the word 0xCA99, the 0x668 bytes of script words,
 * 8 bytes of pose, 2 of mode, three wall slot pairs, the member count).
 * The user's files match this to their exact length.
 */
import { readCharacter, standInParty, type Character } from '../../gatewaytothesavagefrontier/remake/party.ts';

export { standInParty, type Character };

const MAGIC_AT = 1 + 0x800 + 0x800;
export const SAVE_PARTY = MAGIC_AT + 4 + 0x668 + 8 + 1 + 1 + 12;

export function readSavedGame(data: Uint8Array): Character[] {
  if (data.length < SAVE_PARTY + 2 || data[MAGIC_AT + 2] !== 0xca || data[MAGIC_AT + 3] !== 0x99) throw new Error('not a saved game');
  const count = (data[SAVE_PARTY] << 8) | data[SAVE_PARTY + 1];
  if (count < 1 || count > 8) throw new Error(`not a saved game: ${count} members`);
  let at = SAVE_PARTY + 2;
  const members: Character[] = [];
  for (let i = 0; i < count; i++) {
    const { character, end } = readCharacter(data, at);
    members.push(character);
    at = end;
  }
  if (at !== data.length) throw new Error('not a saved game: bytes left over');
  return members;
}
