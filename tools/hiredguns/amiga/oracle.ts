/**
 * Hired Guns (Amiga): run the retail executable's own routines under `@seer-project/m68k-oracle`.
 *
 * The program is the RNC1-unpacked `Hired Guns` (one CODE hunk, 0x20 B of HUNK header), so a
 * protocol offset is the file offset minus 0x20. It is unpacked into the ignored build cache on
 * demand. Build the core with `npx build-m68k-oracle`; without it (or without the game data)
 * {@link hgAvailable} is false and the tests skip.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { OracleScript, oracleBinary, parseBytes, parseCall, parseChipLog, parseHex, type ChipWrite, type OracleTarget } from '@seer-project/m68k-oracle';
import { ancientDecompressFile } from '@seer-project/pipeline';

export const DATA_DIR = resolve('data/hiredguns/amiga/game');
export const CACHE_DIR = resolve('build/cache/hiredguns/unpacked');
export const EXE = resolve(CACHE_DIR, 'Hired Guns');

/** Retail routines, CODE-hunk offsets (file offset - 0x20). Register ABIs are at the call sites. */
export const ROUTINE = {
  /** RNC1 unpacker: a0 packed, a1 output. Helpers follow it, up to `rncEnd`. */
  rnc: 0x21a0,
  rncEnd: 0x23cc,
  /** Figure decruncher (the dev archive's `decrunchc`): a0 packed, a1 output, D0.b = checksum residue. */
  decrunch: 0x259c,
  decrunchEnd: 0x267c,
  /** `scan_view`: a0 player struct (writes a0+118, 67 longs), a1 party cell address, a2 direction table. */
  scanView: 0x8534,
  /** `blit_view`: a0 player struct, a5 variables; draws through `drawBob` (patched to a recorder here). */
  blitView: 0x85dc,
  blitViewEnd: 0x9118,
  /** Bob draw called by `blit_view`: a0 = record header. */
  drawBob: 0x0006,
  drawBobEnd: 0x0a00,
  /** north/east/south/west offset tables, 67 longs each. */
  dirTables: 0x188dc,
  /** Longword: base of chip memory (graphics banks are found relative to it). */
  chipBasePtr: 0x26a6,
  /** Words: the draw clip top / bottom. */
  clipLeft: 0x0c10,
  clipTop: 0x0c12,
  clipRight: 0x0c14,
  clipBottom: 0x0c16,
  /** Draw target: screen pointer (long), bytes per row (word), bytes from plane to plane (long). */
  screenPtr: 0x0c04,
  rowBytes: 0x0c08,
  planeBytes: 0x0c0a,
} as const;

export function hgAvailable(): boolean {
  return existsSync(oracleBinary()) && existsSync(resolve(DATA_DIR, 'Hired Guns'));
}

/** RNC1-unpacked game file (through `ancient`, cached). */
export function unpacked(rel: string): Uint8Array {
  const out = resolve(CACHE_DIR, rel);
  if (!existsSync(out)) {
    mkdirSync(dirname(out), { recursive: true });
    ancientDecompressFile(resolve(DATA_DIR, rel), out);
  }
  return new Uint8Array(readFileSync(out));
}

export function hgTarget(): OracleTarget {
  unpacked('Hired Guns');
  return {
    id: 'hiredguns',
    executables: [EXE],
    options: { memSize: 0x800000, stackTop: 0x1f0000, heap: 0x100000, a4: 'none' },
    expect: { mode: 'hunk', code: 0x20000, codeLength: 0x1f9b8 },
  };
}

/** Run one of the two unpackers on `packed`, returning `len` output bytes and D0. */
export function runUnpacker(which: 'rnc' | 'decrunch', packed: Uint8Array, len: number): { out: Uint8Array; d0: number; stubs: number } {
  const SRC = 0x200000, DST = 0x400000;
  const [lo, hi] = which === 'rnc' ? [ROUTINE.rnc, ROUTINE.rncEnd] : [ROUTINE.decrunch, ROUTINE.decrunchEnd];
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(lo, hi); // the routine and its own helpers; nothing in the range calls out
  s.wb(SRC, packed);
  s.setReg('a0', SRC);
  s.setReg('a1', DST);
  const c = s.call(lo);
  const m = s.readBytes(DST, len);
  const r = s.run();
  const call = parseCall(r[c]!);
  return { out: parseBytes(r[m]!), d0: call.d0, stubs: call.stubCount };
}

/** Offsets of the two graphics banks from the game's chip-memory base (`gamegfx`, `miscgfx`). */
export const CHIP_OFFSET = { style: 0x46a08, misc: 0x15cf0 } as const;

const CODE = 0x20000;
const CHIP = 0x600000, VARS = 0x500000, PLAYER = 0x380000, MAP = 0x390000, LOG_PTR = 0x300000, LOG = 0x310000;
const REC = 30;

const words = (...w: number[]): Uint8Array => new Uint8Array(w.flatMap((v) => [(v >> 8) & 255, v & 255]));
const long = (v: number): number[] => [(v >>> 16) & 0xffff, v & 0xffff];

/**
 * Stand-in for the bob draw at CODE+6: append the record header the game built (data pointer, size,
 * mask/control, plane ops), its x/y, flip, plane mask and clip to a log. It chooses nothing.
 */
const RECORDER = words(
  0x2279, ...long(LOG_PTR), 0x22d0, 0x22e8, 4, 0x22e8, 8, 0x22e8, 12, 0x32e8, 16,
  0x32c5, 0x32c7, 0x32c4, 0x32ed, 0x17be,
  0x32f9, ...long(CODE + ROUTINE.clipTop), 0x32f9, ...long(CODE + ROUTINE.clipBottom),
  0x23c9, ...long(LOG_PTR), 0x4e75,
);

/** Bake an unpacked game file into memory (`wfile`; `wb` is quadratic in the line length). */
function load(s: OracleScript, addr: number, rel: string): number {
  const len = unpacked(rel).length; // also fills the cache
  s.writeFile(addr, resolve(CACHE_DIR, rel));
  return len;
}

export interface GameDraw {
  bank: 'style' | 'misc' | 'other';
  data: number; w: number; h: number; x: number; y: number;
  flip: boolean; planes: number; clipTop: number; clipBottom: number;
}
export interface GameView { view: Uint32Array; draws: GameDraw[]; stubs: number }

/**
 * Run the game's `scan_view` then `blit_view` for each pose over one map image (the unpacked
 * `.map` file, whose planes are the game's memory image).
 */
export function runViews(mapRel: string, plane1: number, styleRel: string, miscRel: string, poses: Array<{ cell: number; facing: number }>): GameView[] {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(ROUTINE.drawBob, ROUTINE.drawBob + RECORDER.length);
  s.allow(ROUTINE.blitView, ROUTINE.blitViewEnd);
  s.wb(CODE + ROUTINE.drawBob, RECORDER);
  s.w32(CODE + ROUTINE.chipBasePtr, CHIP);
  load(s, CHIP + CHIP_OFFSET.style, styleRel);
  const miscSize = load(s, CHIP + CHIP_OFFSET.misc, miscRel);
  load(s, MAP, mapRel);
  const ids = poses.map((p) => {
    s.wb(PLAYER, new Uint8Array(512));
    s.w8(PLAYER + 5, p.facing);
    s.w32(PLAYER + 22, MAP + plane1 + 4 * p.cell);
    s.setReg('a0', PLAYER);
    s.setReg('a1', MAP + plane1 + 4 * p.cell);
    s.setReg('a2', CODE + ROUTINE.dirTables + 268 * p.facing);
    s.setReg('a5', VARS);
    s.setReg('d5', 0);
    s.setReg('d7', 0);
    s.w16(CODE + ROUTINE.clipTop, 0);
    s.w16(CODE + ROUTINE.clipBottom, 84);
    const scan = s.call(ROUTINE.scanView);
    const view = s.readBytes(PLAYER + 118, 268);
    s.w32(LOG_PTR, LOG);
    s.setReg('a0', PLAYER);
    s.setReg('d5', 0);
    s.setReg('d7', 0);
    const blit = s.call(ROUTINE.blitView);
    const end = s.read(32, LOG_PTR);
    const log = s.readBytes(LOG, 400 * REC);
    return { scan, view, blit, end, log };
  });
  const r = s.run();
  return ids.map((id) => {
    parseCall(r[id.scan]!);
    const call = parseCall(r[id.blit]!);
    const v = parseBytes(r[id.view]!);
    const view = new Uint32Array(67);
    const vd = new DataView(v.buffer, v.byteOffset, v.byteLength);
    for (let i = 0; i < 67; i++) view[i] = vd.getUint32(4 * i);
    const bytes = parseBytes(r[id.log]!);
    const n = (parseHex(r[id.end]!) - LOG) / REC;
    if (n > 400) throw new Error(`hiredguns: draw log overflow ${n} ${parseHex(r[id.end]!).toString(16)} ${r[id.blit]!.text} ${r[id.scan]!.text}`);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const draws: GameDraw[] = [];
    for (let k = 0; k < n; k++) {
      const o = k * REC;
      const ptr = dv.getUint32(o);
      const bank = ptr >= CHIP + CHIP_OFFSET.style ? 'style' : ptr >= CHIP + CHIP_OFFSET.misc && ptr < CHIP + CHIP_OFFSET.misc + miscSize ? 'misc' : 'other';
      draws.push({
        bank,
        data: bank === 'other' ? ptr : ptr - CHIP - CHIP_OFFSET[bank],
        w: dv.getInt16(o + 4), h: dv.getInt16(o + 6),
        x: dv.getInt16(o + 18), y: dv.getInt16(o + 20),
        flip: (dv.getUint16(o + 22) & 1) === 1,
        planes: dv.getUint16(o + 24),
        clipTop: dv.getInt16(o + 26), clipBottom: dv.getInt16(o + 28),
      });
    }
    return { view, draws, stubs: call.stubCount };
  });
}

/** Chip-memory layout for {@link runPixels}: below 2 MB, where the draw routine uses the blitter. */
export const PIXELS = { chip: 0x80000, screen: 0x180000, row: 40, plane: 40 * 200, margin: 40 * 60 + 4, x: 2, y: 14 } as const;

/**
 * Run `scan_view` + `blit_view` with the game's own draw routine and return, per pose, every
 * custom-register store it made (to be replayed by a blitter model). The view is drawn at
 * (PIXELS.x, PIXELS.y) of the screen at `PIXELS.screen + PIXELS.margin`, as the game places a
 * window (two pixels in, so the right clip edge x + 142 falls on a word boundary).
 */
export function runPixels(mapRel: string, plane1: number, styleRel: string, miscRel: string, poses: Array<{ cell: number; facing: number }>): Array<{ writes: ChipWrite[]; stubs: number }> {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(ROUTINE.drawBob, ROUTINE.drawBobEnd);
  s.allow(ROUTINE.blitView, ROUTINE.blitViewEnd);
  s.w32(CODE + ROUTINE.chipBasePtr, PIXELS.chip);
  load(s, PIXELS.chip + CHIP_OFFSET.misc, miscRel);
  load(s, PIXELS.chip + CHIP_OFFSET.style, styleRel);
  load(s, MAP, mapRel);
  s.w32(CODE + ROUTINE.screenPtr, PIXELS.screen + PIXELS.margin);
  s.w16(CODE + ROUTINE.rowBytes, PIXELS.row);
  s.w32(CODE + ROUTINE.planeBytes, PIXELS.plane);
  const ids = poses.map((p) => {
    s.wb(PLAYER, new Uint8Array(512));
    s.w8(PLAYER + 5, p.facing);
    s.w32(PLAYER + 22, MAP + plane1 + 4 * p.cell);
    s.setReg('a0', PLAYER);
    s.setReg('a1', MAP + plane1 + 4 * p.cell);
    s.setReg('a2', CODE + ROUTINE.dirTables + 268 * p.facing);
    s.setReg('a5', VARS);
    s.call(ROUTINE.scanView);
    s.w16(CODE + ROUTINE.clipLeft, PIXELS.x);
    s.w16(CODE + ROUTINE.clipTop, PIXELS.y);
    s.w16(CODE + ROUTINE.clipRight, PIXELS.x + 142);
    s.w16(CODE + ROUTINE.clipBottom, PIXELS.y + 84);
    s.chipClear();
    s.setReg('a0', PLAYER);
    s.setReg('a6', 0xdff000);
    s.setReg('d5', PIXELS.x);
    s.setReg('d7', PIXELS.y);
    return { call: s.call(ROUTINE.blitView), log: s.chipLog() };
  });
  const r = s.run();
  return ids.map((id) => ({ stubs: parseCall(r[id.call]!).stubCount, writes: parseChipLog(r[id.log]!) }));
}
