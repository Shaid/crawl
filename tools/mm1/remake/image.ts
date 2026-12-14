/**
 * The Might & Magic I (DOS/EGA) game image for the remake: a flat little-endian memory over `MM.EXE` addressed exactly as the verified
 * ports address it (tools/mm1/rules-mem.ts: keys 0..0xFFFF = DS offsets, `CS + n` = code-segment byte n), plus the loaders that put the
 * user's own files into it the way the game does (docs/mm1/dosega/data-structure.md "Party and roster memory").
 *
 *   image = MM.EXE[0x200:];  CS:0 = image 0;  DS:0 = image 0x107B0 (CS + 0x107B paragraphs; the one MZ relocation that matters)
 *   roster  `readrost_` CODE+0x188: ROSTER.DTA (0x900 bytes: 18 x 127-byte records + 18 town bytes at DS:0x45E8) -> DS:0x3CFA
 *   party   inn exit CODE+0x6368: member i (roster slot inparty[i], DS:0x2395, 0xFF = empty) copied to DS:0x45FC + 0x80*i;
 *           party table DS:0x3CA8 = 6 word pointers to those copies; DS:0x3BC0 = party size
 *   maze    `loadmaze` CODE+0xD35 / `readmaze_` CODE+0x142: the screen's 512-byte MAZEDATA record -> DS:0x3CFA (page 0 walls) and
 *           DS:0x3DFA (page 1 layer) - over the roster buffer, which is why the party lives in its own copies during play
 *   overlay `ovloader_`: `<slug>.OVR` code -> CS:0xF48F, data -> DS:0xC940 (+ zeroed bss); its code start sets DS:0x132 = 0xC940
 *           (`getod`) and DS:0x134 = 0xF4A1 (the special-cell dispatcher)
 * Nothing here is committed retail data: every byte comes from the user's files at run time.
 */
import type { Mem } from '../rules-mem.ts';
import { parseOvr, OVR_CODE, OVR_DATA, DISPATCH, screenKey, type Ovr } from '../ovr.ts';
import { egaSetup as egaSetupPort, startUp as startUpPort } from '../screen.ts';
import { BACK_SEG, SHP_SEGS } from './video.ts';

export const IMG_HDR = 0x200, DS_IMG = 0x107b0;
export const ROSTER = 0x3cfa, ROSTER_SIZE = 0x900, INPARTY = 0x2395, PARTYTAB = 0x3ca8, NPARTY = 0x3bc0, PARTY_COPY = 0x45fc, PARTY_STRIDE = 0x80, REC = 0x7f;
export const MAZE0 = 0x3cfa, MAZE1 = 0x3dfa;
export const X = 0x3c38, Y = 0x3c39;

/** flat memory: DS segment + the code segment (both 64 KiB), little endian, every byte readable / writable */
export class Mm1Mem implements Mem {
  ds: Uint8Array;
  cs: Uint8Array;
  constructor(ds: Uint8Array, cs: Uint8Array) { this.ds = ds; this.cs = cs; }
  static fromImage(img: Uint8Array): Mm1Mem {
    const ds = new Uint8Array(0x10000), cs = new Uint8Array(0x10000);
    ds.set(img.subarray(DS_IMG, Math.min(img.length, DS_IMG + 0x10000)));
    cs.set(img.subarray(0, Math.min(img.length, 0x10000)));
    return new Mm1Mem(ds, cs);
  }
  r8(a: number): number { return a < 0x10000 ? this.ds[a] : this.cs[(a - 0x10000) & 0xffff]; }
  r16(a: number): number { return this.r8(a) | (this.r8(a + 1) << 8); }
  w8(a: number, v: number): void { if (a < 0x10000) this.ds[a] = v & 0xff; else this.cs[(a - 0x10000) & 0xffff] = v & 0xff; }
  w16(a: number, v: number): void { this.w8(a, v); this.w8(a + 1, v >> 8); }
  clone(): Mm1Mem { return new Mm1Mem(this.ds.slice(), this.cs.slice()); }
}

/** the user's files the engine needs (names as on the GOG / floppy install) */
export interface Mm1Files {
  exe: Uint8Array;          // MM.EXE
  maze: Uint8Array;         // MAZEDATA.DTA
  roster: Uint8Array;       // ROSTER.DTA
  slugs: string[];          // MAZEDATA order (= overlay names), parsed from MM.EXE
  ovr(name: string): Uint8Array | undefined;   // `SORPIGAL.OVR` ...
  /** round 3: the picture containers `readpix_` reads (optional: without them the view and the monster pictures stay blank) */
  wallpix?: Uint8Array;     // WALLPIX.DTA
  monpix?: Uint8Array;      // MONPIX.DTA
  /** the title's picture files SCREEN0..SCREEN9 by upper-case name (`mm1-remake-title-intro`; optional: without them a new game skips the title) */
  screens?(name: string): Uint8Array | undefined;
}

/** the EGA configuration the game's start-up sets (X5, retired 2026-12-08 for the port tools/mm1/screen.ts `egaSetup`): adapter byte 3 and `adapter6` = 6 x
 *  adapter as `scrnset_` CODE+0x451 leaves them, the EGA branch CODE+0x4D0 (`egainit` halves the EGA position tables, scr_seg = A000, `setegabl` builds the
 *  line tables `baseline` DS:0x4F16 / `bufbasel` DS:0x50A6, grmovax / grmovsw; its `int 10h` mode set has no effect here), and the four segments
 *  `getseg_` would allocate (the engine's values, video.ts). Rounds 3-6 ran the branch from the image; the port equals that run byte for byte on the
 *  user's MM.EXE (tools/mm1/__tests__/screen-port.test.ts), and units_screen.py `ega_setup` is the same sequence under every `rtscreen` vector. */
export function egaSetup(m: Mm1Mem): void { egaSetupPort(m, { back: BACK_SEG, shp: SHP_SEGS }); }

/** the game's own start-up state after the title (X5, retired 2026-12-08 for the port tools/mm1/screen.ts `startUp`; `start_` CODE+0x19C2..0x1A66 up to
 *  `getdisk2`): zero page DS:0x3BB8..0x3BD7 and 0x3C0E..0x3CB6 cleared, the RNG state 0xAAAA... with DS:0x3BD2 = 0xFF and the retry count DS:0x3BD3 = 4
 *  (`random` CODE+0x451B re-runs its shift loop that many times on a retry: with the image's 0 it would shift 65,536 times), the facing masks for north,
 *  the start-up party table and DS:0x3C81 = 5. Rounds 1-2 ran on the bare image (DS:0x3BD3 = 0); a new game sets the RNG state from its seed after this. */
export function startUp(m: Mm1Mem): void { startUpPort(m); }

export const image = (exe: Uint8Array): Uint8Array => exe.subarray(IMG_HDR);

/** `readrost_` CODE+0x188 */
export function loadRoster(m: Mm1Mem, roster: Uint8Array): void {
  for (let i = 0; i < ROSTER_SIZE; i++) m.w8(ROSTER + i, i < roster.length ? roster[i] : 0);
}

/** the inn exit CODE+0x6368..0x63F5 (code): the party = roster slots `slots` (at most 6) in order */
export function formParty(m: Mm1Mem, slots: number[]): void {
  for (let i = 0; i < 6; i++) m.w8(INPARTY + i, i < slots.length ? slots[i] : 0xff);
  for (let i = 0; i < 6; i++) m.w16(PARTYTAB + 2 * i, PARTY_COPY + PARTY_STRIDE * i);
  m.w8(NPARTY, 0);
  for (let i = 0; i < 6; i++) {
    const s = m.r8(INPARTY + i);
    if (s & 0x80) continue;
    const src = ROSTER + REC * s, dst = m.r16(PARTYTAB + 2 * m.r8(NPARTY));
    for (let b = 0; b < REC; b++) m.w8(dst + b, m.r8(src + b));
    m.w8(NPARTY, m.r8(NPARTY) + 1);
  }
}

/** facing masks DS:3C3D..3C44 as the town-start helpers CODE+0x64B1 (N) / 0x64DA (E) / 0x6503 (S) / 0x652C (W) write them */
export const FACING_MASKS: readonly (readonly number[])[] = [
  [0xc0, 0x03, 0x30, 0x0c, 0x10, 0xff, 0x01, 0xf0],
  [0x30, 0xc0, 0x0c, 0x03, 0x01, 0x10, 0xf0, 0xff],
  [0x0c, 0x30, 0x03, 0xc0, 0xf0, 0x01, 0xff, 0x10],
  [0x03, 0x0c, 0xc0, 0x30, 0xff, 0xf0, 0x10, 0x01],
];
export function setFacing(m: Mm1Mem, f: number): void { FACING_MASKS[f & 3].forEach((v, i) => m.w8(0x3c3d + i, v)); }
export function facingOf(m: Mem): number { const i = FACING_MASKS.findIndex(t => t[0] === m.r8(0x3c3d)); return i < 0 ? 0 : i; }

/** the five town starts of the inn exit CODE+0x63F5..0x649A (code): loadnext keys (AL, BL; area class 1), square and facing */
export const TOWN_STARTS: readonly { al: number; bl: number; x: number; y: number; facing: number }[] = [
  { al: 0x04, bl: 0x06, x: 8, y: 3, facing: 0 },
  { al: 0x03, bl: 0x0c, x: 3, y: 12, facing: 3 },
  { al: 0x03, bl: 0x02, x: 14, y: 13, facing: 3 },
  { al: 0x02, bl: 0x08, x: 11, y: 8, facing: 1 },
  { al: 0x1a, bl: 0x0b, x: 4, y: 4, facing: 0 },
];

/** `loadmaze` CODE+0xD35 for a MAZEDATA screen index: maze record, overlay code / data / bss, the overlay's own start-up writes, and
 *  the 0x20-word clear of DS:0x3CB8 (code). Returns the parsed overlay. */
export function loadScreen(m: Mm1Mem, files: Mm1Files, screen: number): Ovr {
  m.w16(0x138, (screen << 9) & 0xffff);
  const rec = files.maze.subarray(screen * 512, screen * 512 + 512);
  for (let i = 0; i < 512; i++) m.w8(MAZE0 + i, rec[i]);
  const name = files.slugs[screen].toUpperCase() + '.OVR';
  const raw = files.ovr(name);
  if (!raw) throw new Error(`MM1: missing overlay ${name}`);
  const o = parseOvr(name, raw);
  for (let i = 0; i < o.code.length; i++) m.cs[OVR_CODE + i] = o.code[i];
  for (let i = 0; i < o.data.length; i++) m.w8(OVR_DATA + i, o.data[i]);
  for (let i = 0; i < o.bss; i++) m.w8(OVR_DATA + o.data.length + i, 0);
  m.w16(0x132, OVR_DATA); m.w16(0x134, DISPATCH);
  for (let si = 0x3cb8; si < 0x3cb8 + 0x20; si++) m.w16(si, 0);
  return o;
}

/** `loadnext` keys -> MAZEDATA screen index (`loadmaze`'s key search, harness-verified `screenKey`) */
export function screenFor(m: Mm1Mem, al: number, bl: number, bp: number): number { return screenKey(m, al, bl, bp).screen; }

/** party member i's record address */
export const member = (m: Mem, i: number): number => m.r16(PARTYTAB + 2 * i);

// ---- save support: the image as runs of bytes that differ from the pristine base (the base is all of MM.EXE, so a full dump would be large) ----
export type Runs = [number, string][];
const b64 = (u: Uint8Array): string => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));
/** [address, base64 bytes] runs of the 128 KiB (DS then CS at 0x10000) where `m` differs from `base` */
export function diffRuns(m: Mm1Mem, base: Mm1Mem): Runs {
  const out: Runs = [];
  const cmp = (a: Uint8Array, b: Uint8Array, off: number) => {
    let i = 0;
    while (i < a.length) {
      if (a[i] === b[i]) { i++; continue; }
      let j = i;
      while (j < a.length && (a[j] !== b[j] || (j + 1 < a.length && a[j + 1] !== b[j + 1]))) j++;
      out.push([off + i, b64(a.subarray(i, j))]);
      i = j;
    }
  };
  cmp(m.ds, base.ds, 0); cmp(m.cs, base.cs, 0x10000);
  return out;
}
export function applyRuns(base: Mm1Mem, runs: Runs): Mm1Mem {
  const m = base.clone();
  for (const [a, s] of runs) { const u = unb64(s); for (let i = 0; i < u.length; i++) m.w8(a + i, u[i]); }
  return m;
}
