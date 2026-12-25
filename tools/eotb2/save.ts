/**
 * A saved game of `START.EXE` (`EOBDATA%d.SAV`), as its loader at 0x6BE50 reads it: a 20 byte description, six member
 * records, the party block (DS:6DCE), the items (DS:71CA), the stored levels (the program writes them to LEVELS.TMP),
 * three bytes (DS:65FC, 65FA, E4C5) and 96 flag bytes (DS:979E). The loader changes none of the first three blocks
 * but the portrait pointers (`rules_oracle/save.py`). docs/eotb2/dosvga/data-structure.md "Saved game".
 */
import type { Game } from '../eotb/rules.ts';
import { CH } from './items.ts';
import { B } from './remake/rules.ts';

export const SAVE = { title: 20, members: 6 * CH.size, party: 92, items: 14 * 600, levels: 36210, marks: 3, flags: 96 } as const;
export interface SavedGame { members: Uint8Array; party: Uint8Array; items: Uint8Array; levels: Uint8Array; marks: Uint8Array; flags: Uint8Array }

export function parseSave(b: Uint8Array): SavedGame {
  const size = Object.values(SAVE).reduce((a, n) => a + n, 0);
  if (b.length !== size) throw new Error(`a saved game is ${size} bytes, this file ${b.length}`);
  let at: number = SAVE.title;
  const take = (n: number) => b.slice(at, (at += n));
  return { members: take(SAVE.members), party: take(SAVE.party), items: take(SAVE.items), levels: take(SAVE.levels), marks: take(SAVE.marks), flags: take(SAVE.flags) };
}

/** the portrait's far pointer, built by the program when it loads */
const PORTRAIT_POINTER = 0x35;
const rec = (i: number) => (B.items + 14 * i) & 0xffff;

/**
 * The saved party without the saved world: the member records, and what each carries copied into free records of the
 * item table now in memory (a fresh ITEM.DAT). The remake's own way of starting a game with a saved party; the program
 * itself resumes the whole save, stored levels included, which is not ported.
 */
export function importParty(g: Game, save: SavedGame): void {
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  const copy = (from: number): number => {
    const r = save.items.subarray(14 * from, 14 * from + 14);
    // `make` copies a record that is in use, so the saved one is written to the first free slot by hand
    let i = 1;
    while (i < 600 && g.u16(rec(i) + 6) !== 0xffff) i++;
    if (i === 600) return 0;
    r.forEach((v, k) => g.w8(rec(i) + k, v));
    for (const k of [6, 8, 10]) g.w16(rec(i) + k, 0);
    return i;
  };
  for (let c = 0; c < CH.count; c++) {
    const at = CH.records + CH.size * c, m = save.members.slice(CH.size * c, CH.size * (c + 1));
    m.fill(0, PORTRAIT_POINTER, PORTRAIT_POINTER + 4);
    for (let s = 0; s < CH.slots; s++) m.fill(0, CH.inventory + 2 * s, CH.inventory + 2 * s + 2);
    g.d.set(m, at);
    if (!(m[CH.flags]! & 1)) continue;
    for (let s = 0; s < CH.slots; s++) {
      const from = u16(save.members, CH.size * c + CH.inventory + 2 * s), slot = at + CH.inventory + 2 * s;
      if (!from) continue;
      if (s !== CH.quiver) { g.w16(slot, copy(from)); continue; }
      const ring: number[] = [];                                   // the quiver: a ring of records, kept in order
      for (let i = from, n = 0; i && n < 600 && !(n && i === from); i = u16(save.items, 14 * i + 10), n++) {
        const item = copy(i);
        if (!item) break;
        g.w8(rec(item) + 12, save.items[14 * i + 12]!);
        g.w16(rec(item) + 6, u16(save.items, 14 * i + 6));
        ring.push(item);
      }
      ring.forEach((item, n) => {
        g.w16(rec(item) + 8, ring[(n + ring.length - 1) % ring.length]!);
        g.w16(rec(item) + 10, ring[(n + 1) % ring.length]!);
      });
      g.w16(slot, ring[0] ?? 0);
    }
  }
}
