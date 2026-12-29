/**
 * A save of the EOB1 remake (`engine.ts` `save`) in the layout of the program's own `EOBDATA.SAV`, as far as a later
 * game reads it to take the party over: the six member records, 0x40 bytes it does not use, the 500 item records.
 * The remake's save holds what differs from the program's data segment, and both of these are empty there
 * (checked on the user's `EOB.EXE`), so the save alone is enough.
 */
import { A } from '../rules.ts';
import { I } from '../items.ts';
import { CHARS } from './play.ts';

const SIZE = 33101, ITEMS = CHARS.count * CHARS.size + 0x40;

/** null when this is no EOB1 save, or one with no party yet (still being made) */
export function eotb1PartyFile(save: Uint8Array): Uint8Array | null {
  let s: { v?: number; create?: unknown; runs?: [number, string][]; meeting?: unknown };
  try { s = JSON.parse(new TextDecoder().decode(save)) as typeof s; } catch { return null; }
  if ((s.v !== 7 && s.v !== 8) || !Array.isArray(s.runs) || s.create) return null;
  const d = new Uint8Array(0x10000);
  for (const [at, b64] of s.runs) d.set(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), at);
  const out = new Uint8Array(SIZE);
  out.set(d.subarray(A.chars, A.chars + CHARS.count * CHARS.size), 0);
  out.set(d.subarray(I.records, I.records + 14 * I.count), ITEMS);
  return Array.from({ length: CHARS.count }, (_, c) => out[c * CHARS.size + CHARS.flags]! & 1).some(x => x) ? out : null;
}
