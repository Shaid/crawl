/**
 * Perihelion (Amiga): music, samples and IFF pictures. Everything here is a standard container;
 * this only finds it. Spec: docs/perihelion/amiga/data-structure.md "Audio and IFF banks".
 *
 *   ProTracker modules   "M.K." at +1080; 15 files are one module each (one, map.wind, has
 *                        other data appended); the combat sound bank 0277022E... holds one more
 *                        module at +$7580, whose 16 samples are the named effects
 *   IFF 8SVX / ILBM      found by walking FORM headers (standalone files, the main program and
 *                        the intro bank); ANIM banks are listed, not decoded
 */

export interface ModuleSpan { offset: number; length: number; title: string }

const be16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const be32 = (b: Uint8Array, o: number) => ((be16(b, o) << 16) >>> 0) + be16(b, o + 2);
const ascii = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

/** The ProTracker module starting at `offset`, sized by its own header, or null. */
export function moduleAt(b: Uint8Array, offset: number): ModuleSpan | null {
  if (offset + 1084 > b.length || ascii(b.subarray(offset + 1080, offset + 1084)) !== 'M.K.') return null;
  let patterns = 0;
  for (let i = 0; i < 128; i++) patterns = Math.max(patterns, b[offset + 952 + i]!);
  let samples = 0;
  for (let i = 0; i < 31; i++) samples += be16(b, offset + 20 + 30 * i + 22) * 2;
  const length = 1084 + (patterns + 1) * 1024 + samples;
  if (offset + length > b.length) return null;
  return { offset, length, title: ascii(b.subarray(offset, offset + 20)).split('\0')[0]!.trim() };
}

/** every module in a file, searched at each "M.K." tag */
export function findModules(b: Uint8Array): ModuleSpan[] {
  const out: ModuleSpan[] = [];
  for (let i = 1080; i + 4 <= b.length; i++) {
    if (b[i] !== 0x4d || b[i + 1] !== 0x2e || b[i + 2] !== 0x4b || b[i + 3] !== 0x2e) continue;
    const m = moduleAt(b, i - 1080);
    if (m) out.push(m);
  }
  return out;
}

export interface FormSpan { offset: number; length: number; type: string }

/** top-level IFF FORMs of the given types anywhere in a file (an ANIM's frames are not listed) */
export function findForms(b: Uint8Array, types = ['8SVX', 'ILBM', 'ANIM']): FormSpan[] {
  const out: FormSpan[] = [];
  for (let i = 0; i + 12 <= b.length; i++) {
    if (b[i] !== 0x46 || b[i + 1] !== 0x4f || b[i + 2] !== 0x52 || b[i + 3] !== 0x4d) continue;
    const length = be32(b, i + 4) + 8;
    const type = ascii(b.subarray(i + 8, i + 12));
    if (!types.includes(type) || i + length > b.length + 1) continue;
    out.push({ offset: i, length, type });
    i += Math.min(length, b.length - i) - 1;
  }
  return out;
}
