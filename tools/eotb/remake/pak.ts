/** Westwood PAK directory (same layout as scripts/kyralib/pak.py): u32 offset, then (name NUL, u32 next offset)... */
export function parsePak(data: Uint8Array): Map<string, Uint8Array> {
  const u32 = (o: number) => (data[o]! | (data[o + 1]! << 8) | (data[o + 2]! << 16) | (data[o + 3]! << 24)) >>> 0;
  const out = new Map<string, Uint8Array>();
  let start = u32(0), pos = 4;
  const first = start;
  while (pos < data.length) {
    if (start < pos || start > data.length) throw new Error('PAK directory corrupt');
    let name = '';
    while (pos < data.length && data[pos] !== 0) name += String.fromCharCode(data[pos++]!);
    pos++;
    if (!name) break;
    let end = u32(pos);
    pos += 4;
    if (!end || pos === first) end = data.length;
    if (end !== start) out.set(name.toUpperCase(), data.subarray(start, end));
    if (end === data.length) break;
    start = end;
  }
  return out;
}
