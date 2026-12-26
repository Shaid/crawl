/** The DATA hunk of the user's `Might&MagicIII` executable: the program's constant tables, read at load (nothing of it is run). */
export function dataHunkOf(exe: Uint8Array): Uint8Array {
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const u32 = (p: number) => view.getUint32(p);
  let p = 4;
  while (u32(p)) p += 4 + u32(p) * 4;
  p += 4;
  p += 12 + 4 * (u32(p + 8) - u32(p + 4) + 1);
  while (p < exe.length) {
    const t = u32(p) & 0x3fffffff;
    if (t === 0x3ea) return exe.subarray(p + 8, p + 8 + u32(p + 4) * 4);
    if (t === 0x3e9) p += 8 + u32(p + 4) * 4;
    else if (t === 0x3eb) p += 8;
    else if (t === 0x3ec) { p += 4; while (u32(p)) p += 8 + 4 * u32(p); p += 4; }
    else if (t === 0x3f2) p += 4;
    else break;
  }
  throw new Error('no DATA hunk in the MM3 executable');
}

/** the NUL-terminated strings the relocated pointers at DATA offsets `at` point at (read from the user's executable) */
export function dataStrings(exe: Uint8Array, at: readonly number[]): string[] {
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const u32 = (p: number) => view.getUint32(p);
  let p = 4;
  while (u32(p)) p += 4 + u32(p) * 4;
  p += 4;
  p += 12 + 4 * (u32(p + 8) - u32(p + 4) + 1);
  const hunks: { data: Uint8Array; relocs: Map<number, number> }[] = [];
  while (p < exe.length) {
    const t = u32(p) & 0x3fffffff;
    if (t === 0x3e9 || t === 0x3ea) { const n = u32(p + 4) * 4; hunks.push({ data: exe.subarray(p + 8, p + 8 + n), relocs: new Map() }); p += 8 + n; }
    else if (t === 0x3eb) { hunks.push({ data: new Uint8Array(0), relocs: new Map() }); p += 8; }
    else if (t === 0x3ec) {
      p += 4;
      while (u32(p)) {
        const n = u32(p), target = u32(p + 4);
        for (let i = 0; i < n; i++) hunks[hunks.length - 1]!.relocs.set(u32(p + 8 + 4 * i), target);
        p += 8 + 4 * n;
      }
      p += 4;
    } else if (t === 0x3f2) p += 4;
    else break;
  }
  const data = hunks[1];
  if (!data) throw new Error('no DATA hunk in the MM3 executable');
  return at.map(off => {
    const target = hunks[data.relocs.get(off) ?? -1];
    if (!target) return '';
    const from = new DataView(data.data.buffer, data.data.byteOffset).getUint32(off);
    let s = '';
    for (let i = from; i < target.data.length && target.data[i]; i++) s += String.fromCharCode(target.data[i]!);
    return s;
  });
}
