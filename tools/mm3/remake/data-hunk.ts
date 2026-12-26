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
