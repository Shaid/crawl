/**
 * A save of the EOB2 remake (`engine.ts` `save`) in the layout of the program's own `EOBDATA<n>.SAV` (`../save.ts`), as
 * far as the third game reads it to take the party over: the six member records, the party block and the item records.
 * The stored levels, marks and flags are left empty: this is no saved game the second program could go on from.
 */
import { CH } from '../items.ts';
import { SAVE } from '../save.ts';
import { KEPT } from './engine.ts';
import { B } from './rules.ts';

const SIZE = Object.values(SAVE).reduce((a, n) => a + n, 0);

/** null when this is no EOB2 save of this version, or one whose party is still being made */
export function eotb2PartyFile(save: Uint8Array): Uint8Array | null {
  let s: { game?: string; v?: number; create?: unknown; data?: string[] };
  try { s = JSON.parse(new TextDecoder().decode(save)) as typeof s; } catch { return null; }
  if (s.game !== 'eotb2' || s.v !== 9 || s.create || !Array.isArray(s.data)) return null;
  const d = new Uint8Array(0x10000);
  // older saves have fewer regions: those added later stand at the end of the list
  s.data.forEach((b64, i) => d.set(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), KEPT[i]![0]));
  const out = new Uint8Array(SIZE);
  out.set(d.subarray(CH.records, CH.records + SAVE.members), SAVE.title);
  out.set(d.subarray(B.level, B.level + 8), SAVE.title + SAVE.members);
  out.set(d.subarray(B.items, B.items + SAVE.items), SAVE.title + SAVE.members + SAVE.party);
  return out;
}

/** the names in the first four records, the ones the third game takes */
export function partyNames(file: Uint8Array): string[] {
  return [0, 1, 2, 3].map(c => {
    const at = SAVE.title + CH.size * c;
    let name = '';
    for (let i = at + 2; i < at + 13 && file[i]; i++) name += String.fromCharCode(file[i]!);
    return file[at + CH.flags]! & 1 ? name : '(nobody)';
  });
}
