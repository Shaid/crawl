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
import { OracleScript, oracleBinary, parseBytes, parseCall, type OracleTarget } from '@seer-project/m68k-oracle';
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
