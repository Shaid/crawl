/**
 * The character maker's program without its screens: its data segment (from the user's CHGEN.EXE, ITEM.DAT and
 * ITEMTYPE.DAT), four members chosen and rolled, their gear, and the party file the game reads. The order of the
 * calls is CHGEN's (code); the rules themselves are `chargen.ts`.
 */
import { C, DS, ITEM, ITEMS, Maker } from './chargen.ts';

/** what the export keeps of the character maker: its load module (relocated to segment 0x1000) and its two item files */
export interface MakerData { image: Uint8Array; dataSegment: number; items: Uint8Array; types: Uint8Array }
export const LOAD = 0x1000;
/** ITEMTYPE.DAT's records in the data segment (16 bytes each) */
const TYPE_RECORDS = 0x3117;

export interface Choice { name: string; sexRace: number; cls: number; alignment: number; portrait: number }
export interface Party { file: Uint8Array; maker: Maker }

export function makerMemory(data: MakerData, seed: number): Maker {
  const m = new Uint8Array(0x10000);
  m.set(data.image.subarray((data.dataSegment - LOAD) * 16, (data.dataSegment - LOAD) * 16 + 0x10000));
  const g = new Maker(m), count = data.items[0]! | (data.items[1]! << 8);
  for (let i = 0; i < ITEMS; i++) {
    m.fill(0, DS.items + ITEM * i, DS.items + ITEM * (i + 1));
    g.w16(DS.items + ITEM * i + 6, 0xffff);
  }
  m.set(data.items.subarray(2, 2 + ITEM * count), DS.items);
  m.set(data.types.subarray(2), TYPE_RECORDS);
  g.w32(DS.seed, seed);
  return g;
}

export const farOf = (data: MakerData) => (seg: number, off: number): number => data.image[(seg - LOAD) * 16 + off]!;

/** four members, each refused if the maker's menus would not offer it */
export function makeParty(data: MakerData, choices: Choice[], seed: number): Party {
  if (choices.length !== 4) throw new Error('a party is four');
  const g = makerMemory(data, seed), far = farOf(data);
  choices.forEach((c, k) => {
    const o = g.at(k);
    if (!(g.classesFor(c.sexRace) & (1 << c.cls))) throw new Error('that race has no such class here');
    if (!(g.alignmentsFor(c.cls) & (1 << c.alignment))) throw new Error('that class has no such alignment here');
    g.w8(o + C.sexRace, c.sexRace); g.w8(o + C.cls, c.cls); g.w8(o + C.alignment, c.alignment);
    g.w16(DS.member, k);
    g.rollCharacter(k, far);
    g.w8(o + C.portrait, c.portrait);
    const name = c.name.slice(0, 10);
    if (!name) throw new Error('a member needs a name');
    for (let i = 0; i < 11; i++) g.w8(o + C.name + i, i < name.length ? name.charCodeAt(i) : 0);
  });
  g.startingGear(far);
  g.firstSpells();
  g.settle();
  return { file: g.partyFile(), maker: g };
}
