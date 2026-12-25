/**
 * The interpreter's initial data: its executable (the user's T.X) laid out in VM memory the way AmigaOS loads it,
 * so that every global starts with the original's value. Only data is used; none of its code ever runs.
 */
export function loadHunks(file: Uint8Array, memory: Uint8Array): number {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let p = 0;
  const u32 = () => { const v = view.getUint32(p); p += 4; return v; };
  if (u32() !== 0x3f3) throw new Error('not an Amiga executable');
  while (u32() !== 0) throw new Error('resident library names are not expected');
  const count = u32();
  u32(); u32();
  const bases: number[] = [];
  let top = 0;
  for (let i = 0; i < count; i++) { bases.push(top); top += (u32() & 0x3fffffff) * 4; }
  const relocs: [number, number, number][] = [];
  for (let i = 0; i < count;) {
    const type = u32() & 0x3fffffff;
    if (type === 0x3e9 || type === 0x3ea) {
      const n = u32() * 4;
      memory.set(file.subarray(p, p + n), bases[i]!);
      p += n;
    } else if (type === 0x3eb) u32();
    else if (type === 0x3ec) {
      for (let n = u32(); n; n = u32()) {
        const target = u32();
        for (let k = 0; k < n; k++) relocs.push([i, u32(), target]);
      }
    } else if (type === 0x3f2) i++;
    else if (type === 0x3f1) p += u32() * 4;
    else throw new Error(`unknown hunk ${type.toString(16)}`);
  }
  const out = new DataView(memory.buffer, memory.byteOffset);
  for (const [i, off, target] of relocs) {
    const at = bases[i]! + off;
    out.setUint32(at, out.getUint32(at) + bases[target]!);
  }
  return top;
}
