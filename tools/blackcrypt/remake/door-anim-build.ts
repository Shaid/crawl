/**
 * Generates `public/assets/blackcrypt/amiga/data/door-anim.json` (gitignored) for the door slide (`door-anim.ts`) from the user's own files: the decompressed
 * bcdft S_1 (`build/cache/blackcrypt/bcdft_decompressed.bin`, `tools/bcdft_decompress`) and the three tilesets `data/blackcrypt/amiga/bcdf{x,y,z}`.
 * Every constant is read out of the routine's own instructions, which are checked opcode by opcode first; nothing retail is embedded here.
 *   npx tsx tools/blackcrypt/remake/door-anim-build.ts
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDoorScript, type DoorAnimTable, type DoorLeaf } from './door-anim';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const be16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const s16 = (v: number) => (v & 0x8000 ? v - 0x10000 : v);

/** the RLE of bcdfu LAB_0043 (0x00 end; bit 0 set: literal ctrl>>1 bytes; clear: fill ctrl>>1 copies of the next byte) */
export function rle(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let p = 0; p < b.length;) {
    const c = b[p++]; if (c === 0) break;
    const n = c >> 1;
    if (c & 1) { for (let i = 0; i < n; i++) out.push(b[p++]); } else { const v = b[p++]; for (let i = 0; i < n; i++) out.push(v); }
  }
  return Uint8Array.from(out);
}

/** the tileset chunk directories in S_1 (data-structure.md "bcdfx/bcdfy/bcdfz": size, compressed, A5 slot; zero-size terminated) */
export const CHUNK_DIRS: Record<string, number> = { bcdfx: 0x1de10, bcdfy: 0x1de5a, bcdfz: 0x1de86 };

/** slot `$0C` of a tileset file, decoded; throws unless the directory sums to the file's exact size */
export function slot0C(s1: Uint8Array, raw: Uint8Array, tileset: string): Uint8Array {
  let off = CHUNK_DIRS[tileset], pos = 0, got: Uint8Array | null = null;
  for (;; off += 6) {
    const size = be16(s1, off), comp = be16(s1, off + 2), slot = be16(s1, off + 4);
    if (size === 0) break;
    if (slot === 0x0c) { const blk = raw.subarray(pos, pos + size); got = comp ? rle(blk) : blk.slice(); }
    pos += size;
  }
  if (pos !== raw.length) throw new Error(`${tileset}: chunk directory sums to ${pos}, file is ${raw.length}`);
  if (!got) throw new Error(`${tileset}: no slot $0C`);
  return got;
}

/** check the bytes at `at` (hex, '..' = any byte) */
function expectOp(s1: Uint8Array, at: number, hex: string) {
  const want = hex.replace(/\s+/g, '');
  for (let i = 0; i < want.length / 2; i++) {
    const h = want.slice(i * 2, i * 2 + 2); if (h === '..') continue;
    if (s1[at + i] !== parseInt(h, 16)) throw new Error(`door anim: S_1 +0x${at.toString(16)} is not the expected instruction (${hex})`);
  }
}

/** the atlas names of the depth-1 leaves by their mask offset in slot `$0C` (scripts/bclib/bcdfxyz.py SUB_IMAGES) */
const LEAF_FRAMES: Record<number, string> = { 0: 'door-type0-1', 11648: 'door-type1-1' };

export function extractDoorAnim(s1: Uint8Array, tilesets: Record<string, Uint8Array>): DoorAnimTable {
  // entry points: LEA d16(PC),A4 at +0x262C6 (close) / +0x262D0 (open)
  expectOp(s1, 0x262c2, '48e7343e 49fa'); expectOp(s1, 0x262cc, '48e7343e 49fa');
  const close = 0x262c8 + s16(be16(s1, 0x262c8)), open = 0x262d2 + s16(be16(s1, 0x262d2));
  // leaf descriptors: LEA d16(PC),A0 / CMPI.W #$35,D0 / BEQ / LEA d16(PC),A0
  expectOp(s1, 0x262d8, '41fa .... 0c40 0035 6704 41fa');
  const gfxA = be16(s1, 0x262de);
  const dA = 0x262da + s16(be16(s1, 0x262da)), dB = 0x262e4 + s16(be16(s1, 0x262e4));
  // save rect: BSR.W +0x26482 with inline x, y, w, h
  expectOp(s1, 0x262e8, '6100'); if (0x262ea + s16(be16(s1, 0x262ea)) !== 0x26482) throw new Error('door anim: save-rect call moved');
  const rect = { x: be16(s1, 0x262ec), y: be16(s1, 0x262ee), w: be16(s1, 0x262f0), h: be16(s1, 0x262f2) };
  // leaf blit: LSL.W #6,D2 / ADDQ.W #5,D2 / MOVEQ #h,D3 / SUB.W D5,D3 / MULU.W #10,D3
  expectOp(s1, 0x26302, 'ed4a 5a42 76.. 9645 c6fc000a');
  const leafH = s1[0x26307];
  // stencil pass: ADDA.L #imm,A3 ; ... LEA d16(A2),A2 (dest) ; MOVE.W #bltsize,$58(A6)
  expectOp(s1, 0x26388, '266d000c d7fc'); expectOp(s1, 0x263c8, '45ea'); expectOp(s1, 0x263d4, '3d7c .... 0058');
  const stencilOff = be32(s1, 0x2638e), stencilRows = be16(s1, 0x263d6) >> 6, stencilWords = be16(s1, 0x263d6) & 0x3f;
  const destOff = be16(s1, 0x263ca);
  if (destOff !== rect.y * 40 + rect.x / 8) throw new Error('door anim: stencil destination is not the saved rect');
  if (stencilWords !== rect.w / 16) throw new Error('door anim: stencil width is not the rect width');
  const leaf = (d: number, gfx: number): DoorLeaf => {
    const slot = be16(s1, d), mask = be32(s1, d + 0x0a), w = be16(s1, d + 0x18), h = be16(s1, d + 0x1a);
    if (slot !== 0x0c || w !== rect.w || h !== leafH) throw new Error(`door anim: leaf descriptor +0x${d.toString(16)} is not an 80x92 slot $0C record`);
    const frame = LEAF_FRAMES[mask]; if (!frame) throw new Error(`door anim: leaf mask offset ${mask} has no atlas frame`);
    return { gfx, descriptor: d, frame, w, h, destX: be16(s1, d + 0x12), destY: be16(s1, d + 0x14) };
  };
  const readScript = (at: number) => { const s = parseDoorScript(s1, at); return Array.from(s1.subarray(at, at + s.bytes)); };
  const STENCIL_START = 42434, STENCIL_BYTES = 320;
  const row0 = (stencilOff - STENCIL_START) / 10;
  if (!Number.isInteger(row0) || row0 < 0 || row0 + stencilRows > 32) throw new Error('door anim: stencil offset outside the 80x32 stencil');
  const stencils: Record<string, number[]> = {};
  for (const [t, raw] of Object.entries(tilesets)) {
    const c = slot0C(s1, raw, t);
    if (c.length !== STENCIL_START + STENCIL_BYTES) throw new Error(`${t}: slot $0C is ${c.length} B, not ${STENCIL_START + STENCIL_BYTES}`);
    stencils[t] = Array.from(c.subarray(STENCIL_START));
  }
  return {
    source: 'generated by tools/blackcrypt/remake/door-anim-build.ts from the user\'s bcdft S_1 and tilesets (do not commit)',
    open: readScript(open), close: readScript(close),
    leaf0x35: leaf(dA, gfxA), leafOther: leaf(dB, -1),
    rect, stencilRow0: row0, stencilRows, stencils,
    msPerStep: 20,
  };
}

/** build from the default paths; null when the inputs are missing */
export function buildDoorAnim(cacheDir = resolve(ROOT, 'build/cache/blackcrypt'), dataDir = resolve(ROOT, 'data/blackcrypt/amiga')): DoorAnimTable | null {
  const f1 = resolve(cacheDir, 'bcdft_decompressed.bin');
  if (!existsSync(f1)) return null;
  const ts: Record<string, Uint8Array> = {};
  for (const t of Object.keys(CHUNK_DIRS)) { const p = resolve(dataDir, t); if (existsSync(p)) ts[t] = new Uint8Array(readFileSync(p)); }
  return extractDoorAnim(new Uint8Array(readFileSync(f1)), ts);
}

export function writeDoorAnim(out = resolve(ROOT, 'public/assets/blackcrypt/amiga/data/door-anim.json')): boolean {
  const t = buildDoorAnim(); if (!t) return false;
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(t));
  return true;
}

if (process.argv[1] && /door-anim-build\.ts$/.test(process.argv[1])) {
  console.log(writeDoorAnim() ? 'wrote public/assets/blackcrypt/amiga/data/door-anim.json' : 'skipped: build/cache/blackcrypt/bcdft_decompressed.bin missing (run tools/bcdft_decompress)');
}
