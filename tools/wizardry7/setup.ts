/** What the view walk needs besides the maze, put together from the user's files. */
import { ANCHOR_SIZE, TABLES_END, TABLES_VA } from './walk.ts';
import type { Read } from './program.ts';

export const walkTables = (read: Read): Uint8Array => read(TABLES_VA, TABLES_END - TABLES_VA);

/** The picture records of the loaded slots; `records` is SCENARIO section 8 (record n = MON n). */
export function slotAnchors(records: Uint8Array, pics: Record<number, number>): Uint8Array {
  const out = new Uint8Array(16 * ANCHOR_SIZE);
  for (const [slot, n] of Object.entries(pics)) {
    out.set(records.subarray(n * ANCHOR_SIZE, (n + 1) * ANCHOR_SIZE), Number(slot) * ANCHOR_SIZE);
  }
  return out;
}
