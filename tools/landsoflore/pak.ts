/**
 * The game's archive: pairs of `[u32 LE offset, name\0]` ending with a zero offset; each file runs to the next offset
 * (the last to the end). The same reading as in `export-dungeon.ts`, without its Node imports.
 */
export function readPak(data: Uint8Array): Map<string, Uint8Array> {
  const entries: { name: string; offset: number }[] = [];
  let p = 0;
  while (p + 4 <= data.length) {
    const offset = (data[p]! | (data[p + 1]! << 8) | (data[p + 2]! << 16) | (data[p + 3]! << 24)) >>> 0;
    p += 4;
    if (offset === 0 || offset > data.length) break;
    let end = p;
    while (end < data.length && data[end] !== 0) end++;
    entries.push({ name: String.fromCharCode(...data.subarray(p, end)).toUpperCase(), offset });
    p = end + 1;
  }
  return new Map(entries.map((e, i) => [e.name, data.subarray(e.offset, entries[i + 1]?.offset ?? data.length)]));
}
