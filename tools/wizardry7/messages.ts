/**
 * Wizardry 7 Gold messages: MSG.HDR (the index) and MSG.GLD (the text) of the Windows
 * release, read as WIZARD.EXE reads them (CODE 0x467D5E, 0x467CCE, 0x467E33).
 * See docs/wizardry7/pc/data-structure.md "Messages".
 *
 * Text comes from the user's files at run time; nothing here holds any of it.
 */

export interface MessageRun {
  /** first message number of the run */
  first: number;
  /** how many numbers follow it in the run */
  extra: number;
  /** 1,024-byte block of MSG.GLD, and the offset of the first message in it */
  block: number;
  offset: number;
}

export const BLOCK = 1024;
const RECORD = 7;

export function parseMessageIndex(hdr: Uint8Array): MessageRun[] {
  const d = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
  return Array.from({ length: d.getUint16(0, true) }, (_, i) => {
    const at = 2 + i * RECORD;
    return { first: d.getInt16(at, true), offset: d.getInt16(at + 2, true), extra: d.getUint8(at + 4), block: d.getInt16(at + 5, true) };
  });
}

/** The run that holds message `id` (the runs are in ascending order), or null. */
export function findRun(runs: MessageRun[], id: number): MessageRun | null {
  let low = 0;
  let high = runs.length - 1;
  while (low <= high) {
    const mid = ((high - low) >> 1) + low;
    const run = runs[mid]!;
    if (id < run.first) high = mid - 1;
    else if (id <= run.first + run.extra) return run;
    else low = mid + 1;
  }
  return null;
}

/**
 * The bytes of message `id`, or null if the index has no such number. Each message is a
 * length byte and that many bytes; a run is walked from its first message, and only a
 * message's bytes (not its length) may run on into the next block.
 */
export function readMessage(runs: MessageRun[], text: Uint8Array, id: number): Uint8Array | null {
  const run = findRun(runs, id);
  if (!run) return null;
  const start = run.block * BLOCK;
  let at = start + run.offset;
  for (let n = run.first; n < id; n++) at += text[at]! + 1;
  return text.slice(at + 1, at + 1 + text[at]!);
}

// -- the DOS release: the same numbering, the text packed --------------------------------
// MSG.HDR (6-byte records), MSG.DBS and the code tree MISC.HDR. Worked out from the files
// and checked against the Windows release's text, not against the DOS program.

const DOS_RECORD = 6;

export function parseDosMessageIndex(hdr: Uint8Array): MessageRun[] {
  const d = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
  return Array.from({ length: d.getUint16(0, true) }, (_, i) => {
    const at = 2 + i * DOS_RECORD;
    return { first: d.getInt16(at, true), offset: d.getUint16(at + 2, true), extra: d.getUint8(at + 4), block: d.getUint8(at + 5) };
  });
}

/**
 * The bytes of message `id` in the DOS release, or null. An entry is a byte counting what
 * follows it, the decoded length, and the code bits (first bit highest). `tree` holds 256
 * nodes of two signed words; a negative word is the next node, any other a byte of text.
 */
export function readDosMessage(runs: MessageRun[], text: Uint8Array, tree: Uint8Array, id: number): Uint8Array | null {
  const run = findRun(runs, id);
  if (!run) return null;
  let at = run.block * BLOCK + run.offset;
  for (let n = run.first; n < id; n++) at += text[at]! + 1;
  const d = new DataView(tree.buffer, tree.byteOffset, tree.byteLength);
  const out = new Uint8Array(text[at + 1]!);
  const bits = (text[at]! - 1) * 8;
  let node = 0;
  let n = 0;
  for (let bit = 0; bit < bits && n < out.length; bit++) {
    const side = (text[at + 2 + (bit >> 3)]! >> (7 - (bit & 7))) & 1;
    const value = d.getInt16(node * 4 + side * 2, true);
    if (value < 0) node = -value;
    else {
      out[n++] = value & 0xff;
      node = 0;
    }
  }
  return out.subarray(0, n);
}
