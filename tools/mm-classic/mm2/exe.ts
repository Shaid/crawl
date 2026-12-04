/**
 * Strings and constants the MM2 draw routines take from the executable, read from the user's own `mm2` at load (never stored in the repository). A routine's
 * PC-relative string (`PEA d16(PC)`) is located through its call site: the site's opcode must be `PEA d16(PC)` (0x487A), else the executable is not the one the
 * layout was traced on and loading fails.
 */
export class Mm2Exe {
  readonly code: Uint8Array;
  /** the overlay hunk (start-up, title menu, character creation; file 0x28854, 0xF2E longs, position independent), empty when the file is not the Amiga release */
  readonly ovl: Uint8Array;
  constructor(exe: Uint8Array) { this.code = codeHunk(exe); this.ovl = overlayHunk(exe); }
  /** the string a `PEA d16(PC)` at OVL + site pushes (the overlay's own strings) */
  ovlPea(site: number): Uint8Array {
    const b = this.ovl, op = (b[site] << 8) | b[site + 1];
    if (op !== 0x487a) throw new Error(`mm2: OVL+0x${site.toString(16)} is not PEA d16(PC) (0x${op.toString(16)}): unknown executable`);
    const t = site + 2 + (((b[site + 2] << 8) | b[site + 3]) << 16 >> 16);
    let e = t; while (e < b.length && b[e] !== 0) e++;
    return b.subarray(t, e);
  }
  /** the string a `LEA d16(PC), A0` at OVL + site points at (the title menu's labels, OVL+0x2DDA) */
  ovlLea(site: number): Uint8Array {
    const b = this.ovl, op = (b[site] << 8) | b[site + 1];
    if (op !== 0x41fa) throw new Error(`mm2: OVL+0x${site.toString(16)} is not LEA d16(PC),A0 (0x${op.toString(16)}): unknown executable`);
    const t = site + 2 + (((b[site + 2] << 8) | b[site + 3]) << 16 >> 16);
    let e = t; while (e < b.length && b[e] !== 0) e++;
    return b.subarray(t, e);
  }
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

/** the overlay hunk of the Amiga `mm2` (HUNK_OVERLAY payload at file 0x28854, 0xF2E longs: the oracle maps the same bytes, emu.py `load_overlay`) */
export const OVL_FILE = 0x28854, OVL_LEN = 0xf2e * 4;
export function overlayHunk(exe: Uint8Array): Uint8Array {
  if (exe.length < OVL_FILE + OVL_LEN || exe[OVL_FILE] !== 0x4e || exe[OVL_FILE + 1] !== 0x55) return new Uint8Array(0);
  return exe.subarray(OVL_FILE, OVL_FILE + OVL_LEN);
}
