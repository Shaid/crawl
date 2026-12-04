/**
 * Strings and constants the MM2 draw routines take from the executable, read from the user's own `mm2` at load (never stored in the repository). A routine's
 * PC-relative string (`PEA d16(PC)`) is located through its call site: the site's opcode must be `PEA d16(PC)` (0x487A), else the executable is not the one the
 * layout was traced on and loading fails.
 */
export class Mm2Exe {
  readonly code: Uint8Array;
  constructor(exe: Uint8Array) { this.code = codeHunk(exe); }
  /** the NUL-terminated bytes at CODE + off */
  cstr(off: number): Uint8Array {
    let e = off; while (e < this.code.length && this.code[e] !== 0) e++;
    return this.code.subarray(off, e);
  }
  /** the string a `PEA d16(PC)` at CODE + site pushes */
  peaString(site: number): Uint8Array {
    const op = (this.code[site] << 8) | this.code[site + 1];
    if (op !== 0x487a) throw new Error(`mm2: CODE+0x${site.toString(16)} is not PEA d16(PC) (0x${op.toString(16)}): unknown executable`);
    const d = ((this.code[site + 2] << 8) | this.code[site + 3]) << 16 >> 16;
    return this.cstr(site + 2 + d);
  }
}

/** the root CODE hunk of an AmigaDOS load file (hunk 0) */
export function codeHunk(exe: Uint8Array): Uint8Array {
  const dv = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  if (dv.getUint32(0) !== 0x3f3) throw new Error('mm2: not an AmigaDOS load file');
  const first = dv.getUint32(12), last = dv.getUint32(16);
  let p = 20 + 4 * (last - first + 1);
  const t = dv.getUint32(p) & 0x3fffffff;
  if (t !== 0x3e9) throw new Error('mm2: first hunk is not CODE');
  const n = dv.getUint32(p + 4) * 4; p += 8;
  return exe.subarray(p, p + n);
}
