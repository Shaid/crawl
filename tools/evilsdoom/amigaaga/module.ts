/**
 * Evil's Doom (Amiga AGA): reads the walker-relevant tables out of an unpacked per-dungeon
 * program module `PRG/{BEL,CLL,IOW,MIN,MYT}.dat`.
 *
 * The modules are raw (no HUNK header; file offset = load offset). Globals are A6-relative and
 * A6 is set by `LEA d16(PC),A6 / RTS` (BEL.dat +0xFB8E -> A6 = file +0x12D26). Every table below
 * is located by an instruction pattern rather than a hardcoded offset, because the A6 layout
 * shifts between the five modules; the BEL.dat offsets are cited for each.
 * Spec: docs/evilsdoom/amigaaga/data-structure.md § "Dungeon state block" / "First-person view".
 */

export interface WallSlot {
  /** Byte offset into the concatenated `WAL/<dng>.DT0` + `.DT1` buffer (A6+$9DE; DT1 follows DT0). */
  src: number;
  /** Destination x/y in the 368-px-wide (46 B/row) view buffer, from the blit's dest byte offset. */
  x: number;
  y: number;
  /** Width in 16-px words, height in rows, source modulo in bytes (A modulo of the blit). */
  w: number;
  h: number;
  mod: number;
}

export interface ModuleTables {
  a6: number;
  /** A6 offset of the per-dungeon state block saved as `SAVE/<slot>/.<DNG>` and its size. */
  stateBase: number;
  stateSize: number;
  /** 10 level slots: state-block offsets of each level's 30x30 grid (null = dummy slot). */
  gridOffsets: (number | null)[];
  /** The same levels' door lists (third of the five per-level pointers, A6+$4516 in BEL). */
  doorOffsets: (number | null)[];
  /** second (A6+$4512, 6-byte face records) and fourth (A6+$451A, 18-byte) lists */
  eveListOffsets: (number | null)[];
  faceOffsets: (number | null)[];
  /** fifth list (38-byte monster records) */
  monsterOffsets: (number | null)[];
  /** State-block offset of the dungeon's passage list (A6+$791A in BEL). */
  linkOffset: number;
  /** State-block offset of the party pose words (level, facing, x, y). */
  poseOffset: number;
  /** 25 wall slots (A6+$15DE, 16 B each). */
  slots: WallSlot[];
  /** View palette (A6+$77E in BEL.dat), 16 x 12-bit $0RGB words. */
  palette: number[];
}

const VIEW_ROW_BYTES = 46; // 0x2E: the blit dest modulo base in the cmd-3 handler (BEL +0xCCE6)

function u16(d: Uint8Array, o: number): number { return (d[o] << 8) | d[o + 1]; }
function s16(d: Uint8Array, o: number): number { const v = u16(d, o); return v >= 0x8000 ? v - 0x10000 : v; }
function u32(d: Uint8Array, o: number): number { return ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0; }

function find(d: Uint8Array, pat: (number | null)[], from = 0): number {
  outer: for (let i = from; i + pat.length <= d.length; i++) {
    for (let k = 0; k < pat.length; k++) if (pat[k] !== null && d[i + k] !== pat[k]) continue outer;
    return i;
  }
  return -1;
}

/** `LEA d16(PC),A6 / RTS` (BEL +0xFB8E): A6 = pc + 2 + d16. */
function findA6(d: Uint8Array): number {
  const i = find(d, [0x4d, 0xfa, null, null, 0x4e, 0x75]);
  if (i < 0) throw new Error('evilsdoom: A6 setup (LEA d16(PC),A6 / RTS) not found');
  return i + 2 + s16(d, i + 2);
}

/**
 * Save routine (BEL +0xF0D8): `LEA base(A6),A0 / MOVE.L #'.BEL',(A3) / MOVE.L #size,D0`.
 * `tag` is the 4-byte extension ('.BEL'); the second occurrence of `MOVE.L #tag,(A3)` is the one
 * preceded by the LEA (the first is in the filename table builder).
 */
function findState(d: Uint8Array, tag: string): { base: number; size: number } {
  const t = Array.from(tag, (c) => c.charCodeAt(0));
  for (let i = 0; (i = find(d, [0x26, 0xbc, ...t], i)) >= 0; i++) {
    if (d[i - 4] === 0x41 && d[i - 3] === 0xee && d[i + 6] === 0x20 && d[i + 7] === 0x3c) {
      return { base: u16(d, i - 2), size: u32(d, i + 8) };
    }
  }
  throw new Error(`evilsdoom: state-block save for ${tag} not found`);
}

/**
 * Level setup routines (BEL +0xE3AA.. reached via the BRA table at +0x80A4..+0x80C8): five
 * pointers are stored per level, the first being the 30x30 grid (`MOVE.L A0,$450E(A6)` in BEL,
 * read by the grid accessor at +0x9CCA: `grid + y*30 + x`). Levels 0-6 use `LEA d16(A6),A0`,
 * levels 7-9 `LEA (A6),A0 / ADDA.L #d32,A0`. A level whose five pointers are all equal is a dummy.
 */
function findGridPointers(d: Uint8Array, stateBase: number, which = 0): (number | null)[] {
  const out: (number | null)[] = [];
  // short form: 5 x (41 EE d16 / 2D 48 g16)
  for (let i = 0; i + 40 <= d.length; i++) {
    let ok = true;
    for (let k = 0; k < 5 && ok; k++) ok = d[i + k * 8] === 0x41 && d[i + k * 8 + 1] === 0xee && d[i + k * 8 + 4] === 0x2d && d[i + k * 8 + 5] === 0x48;
    if (!ok) continue;
    const ptrs = Array.from({ length: 5 }, (_, k) => u16(d, i + k * 8 + 2));
    const regs = Array.from({ length: 5 }, (_, k) => u16(d, i + k * 8 + 6));
    if (!regs.every((r, k) => r === regs[0] + 4 * k)) continue;
    out.push(ptrs.every((p) => p === ptrs[0]) ? null : ptrs[which]! - stateBase);
    i += 39;
  }
  // long form: 5 x (41 D6 / D1 FC d32 / 2D 48 g16)
  for (let i = 0; i + 60 <= d.length; i++) {
    let ok = true;
    for (let k = 0; k < 5 && ok; k++) {
      const o = i + k * 12;
      ok = d[o] === 0x41 && d[o + 1] === 0xd6 && d[o + 2] === 0xd1 && d[o + 3] === 0xfc && d[o + 8] === 0x2d && d[o + 9] === 0x48;
    }
    if (!ok) continue;
    const ptrs = Array.from({ length: 5 }, (_, k) => u32(d, i + k * 12 + 4));
    out.push(ptrs.every((p) => p === ptrs[0]) ? null : ptrs[which]! - stateBase);
    i += 59;
  }
  if (out.length !== 10) throw new Error(`evilsdoom: expected 10 level setup blocks, found ${out.length}`);
  return out;
}

/** Passage lookup (BEL +0xBDAA): `MOVE.L D0,-(A7) / LEA (A6),A0 / ADDA.L #list,A0 / MOVE.W level(A6),D0 / TST.W (A0)`. */
function findLinks(d: Uint8Array, stateBase: number): number {
  const i = find(d, [0x2f, 0x00, 0x41, 0xd6, 0xd1, 0xfc, null, null, null, null, 0x30, 0x2e, null, null, 0x4a, 0x50]);
  if (i < 0) throw new Error('evilsdoom: passage lookup not found');
  return u32(d, i + 6) - stateBase;
}

/** Grid accessor `MOVEQ #$1E,D0 / MULU.W y(A6),D0 / ADD.W x(A6),D0` (BEL +0x2BB2): x at $47D8, y at $47DA. */
function findPose(d: Uint8Array, stateBase: number): number {
  const i = find(d, [0x70, 0x1e, 0xc0, 0xee, null, null, 0xd0, 0x6e, null, null]);
  if (i < 0) throw new Error('evilsdoom: grid accessor not found');
  const y = u16(d, i + 4), x = u16(d, i + 8);
  if (y !== x + 2) throw new Error('evilsdoom: x/y globals not adjacent');
  // level index at x-4 (`CMPI.W #n,$47D4(A6)`, BEL +0x171A..), facing at x-2 (turns at BEL +0x91B4/+0x91CA)
  return x - 4 - stateBase;
}

/** cmd-3 (wall piece) handler `LSL.W #4,D0 / LEA d16(A6),A4` (BEL +0xCCC2): the 16-B slot table. */
function findSlots(d: Uint8Array, a6: number): WallSlot[] {
  const i = find(d, [0xe9, 0x48, 0x49, 0xee]);
  if (i < 0) throw new Error('evilsdoom: wall-slot handler not found');
  const base = a6 + u16(d, i + 4);
  return Array.from({ length: 25 }, (_, s) => {
    const o = base + s * 16;
    const dst = u16(d, o + 4);
    return { src: u32(d, o), x: (dst % VIEW_ROW_BYTES) * 8, y: Math.floor(dst / VIEW_ROW_BYTES), w: u16(d, o + 6), h: u16(d, o + 8), mod: u16(d, o + 10) };
  });
}

/**
 * View palette. Per frame the renderer points the fade source (BEL A6+$946) at A6+$77E
 * (`LEA $77E(A6),A0 / MOVE.L A0,$946(A6)`, BEL +0x721A) unless a timed spell (A6+$4644, set at
 * +0x5D0E) is running, which selects $7A0/$8B0 instead (+0xA9EA). Found here as the `LEA`
 * immediately following the routine that calls the frame's draw-list interpreter
 * (`MOVEA.L list(A6),A0 / BSR / BSR / LEA pal(A6),A0 / MOVE.L A0,ptr(A6)`), which is the same in
 * all five modules. The table is $0RGB words terminated by $7890.
 */
function findPalette(d: Uint8Array, a6: number): number[] {
  // MOVEA.L $1588(A6),A0 / BSR 0xC528 (list run) / BSR 0xc4a6 / LEA pal(A6),A0 / MOVE.L A0,ptr(A6) / MOVE.W #$FFFF,...
  const i = find(d, [0x20, 0x6e, null, null, 0x61, 0x00, null, null, 0x61, 0x00, null, null, 0x41, 0xee, null, null, 0x2d, 0x48, null, null, 0x3d, 0x7c, 0xff, 0xff]);
  if (i < 0) throw new Error('evilsdoom: view palette select not found');
  let o = a6 + u16(d, i + 14);
  const pal: number[] = [];
  while (u16(d, o) !== 0x7890 && pal.length < 32) { pal.push(u16(d, o)); o += 2; }
  if (pal.length !== 16) throw new Error(`evilsdoom: palette length ${pal.length}`);
  return pal;
}

export function readModule(d: Uint8Array, tag: string): ModuleTables {
  const a6 = findA6(d);
  const st = findState(d, tag);
  return {
    a6,
    stateBase: st.base,
    stateSize: st.size,
    gridOffsets: findGridPointers(d, st.base),
    doorOffsets: findGridPointers(d, st.base, 2),
    eveListOffsets: findGridPointers(d, st.base, 1),
    faceOffsets: findGridPointers(d, st.base, 3),
    monsterOffsets: findGridPointers(d, st.base, 4),
    linkOffset: findLinks(d, st.base),
    poseOffset: findPose(d, st.base),
    slots: findSlots(d, a6),
    palette: findPalette(d, a6),
  };
}

/** What the static view needs besides the wall slots (scene.ts), all from the module. */
export interface SceneModule {
  /** descriptor tables (scene.ts `EdSceneTables`) */
  banks: Uint8Array;
  doors: Uint8Array;
  frames: Uint8Array;
  slide: Uint8Array;
  eveOffsets: Uint8Array;
  /** per level slot: the door set and EVE file its set-up routine loads (null = dummy level) */
  /** `monsters`: by slot, a file name or the A6 offset of the state word holding the file number */
  levelFiles: Array<{ door: string; eve: number; monsters: Array<string | number> } | null>;
  /** file name by number */
  fileName: (id: number) => string;
  /** EVE file names by EVE index */
  eveNames: string[];
  /** the `.MAIN` bank's file name */
  mainName: string;
  /** the level whose monsters keep their own facing (CMPI.W #n,level / BEQ round the turn) */
  rawFacingLevel: number | null;
  /** levels whose monsters take their picture number from the state word at A6+`at` */
  frameOverride: { levels: number[]; at: number } | null;
}

export function readSceneTables(d: Uint8Array): SceneModule {
  const a6 = findA6(d);
  const need = (pat: (number | null)[], what: string, from = 0): number => {
    const i = find(d, pat, from);
    if (i < 0) throw new Error(`evilsdoom: ${what} not found`);
    return i;
  };
  const x = null;
  const at = (o: number, len: number) => d.slice(a6 + o, a6 + o + len);
  // MULU #$A4,D0 / LEA banks(A6),A3
  const banks = u16(d, need([0xc0, 0xfc, 0x00, 0xa4, 0x47, 0xee], 'bank table') + 6);
  // BCLR #2,21(A6) / LEA frames(A6),A3 / MOVEA.L screen(A6),A2
  const frames = u16(d, need([0x08, 0xae, 0x00, 0x02, 0x00, 0x15, 0x47, 0xee, x, x, 0x24, 0x6e], 'door frame table') + 8);
  // LEA doors(A6),A3 / MOVE.W 4(A3),D7
  const doors = u16(d, need([0x47, 0xee, x, x, 0x3e, 0x2b, 0x00, 0x04], 'door table') + 2);
  // LEA slide(PC,D5.W),A3
  const s = need([0x47, 0xfb, 0x50, x], 'door slide table');
  const slideAt = s + 2 + d[s + 3]!;
  // LEA eve(A6),A1 / MOVEM.L table(PC,D2.W),D0-D7
  const m = need([0x43, 0xee, x, x, 0x4c, 0xfb, 0x00, 0xff, 0x20, x], 'EVE offset table');
  const eveTableAt = m + 8 + d[m + 9]!;
  // MOVE.W ids(PC,D0.W),D0 / CMP.W current(A6),D0
  const n = need([0x30, 0x3b, 0x00, x, 0xb0, 0x6e], 'EVE file list');
  const idsAt = n + 2 + d[n + 3]!;
  // LEA names(A6),A0 / LSL.W #1,D0 / ADDA.W (0,A0,D0.W),A0
  const names = a6 + u16(d, need([0x41, 0xee, x, x, 0xe3, 0x48, 0xd0, 0xf0, 0x00, 0x00], 'file table') + 2);
  const name = (id: number): string => {
    let o = names + u16(d, names + 2 * id), out = '';
    while (d[o]) out += String.fromCharCode(d[o++]!);
    return out.replace(/^EVIL:/, '');
  };
  // Level set-up routines, by level, from the table of 10 BRA.W; each calls its loaders as
  // `MOVEQ #id,D0 / BSR.W`, in any order. The door loader adds the door table's first long to the
  // MAIN block's address (ADDA.L doors(A6),A0); the EVE loader reads a PC-relative id list.
  const word = (o: number) => (u16(d, o) << 16) >> 16;
  let targets: number[] = [];
  for (let r = 0; r + 40 <= d.length && !targets.length; r += 2) {
    if (!Array.from({ length: 10 }, (_, k) => k).every((k) => d[r + 4 * k] === 0x60 && d[r + 4 * k + 1] === 0)) continue;
    const t = Array.from({ length: 10 }, (_, k) => r + 4 * k + 2 + word(r + 4 * k + 2));
    if (t.filter((o) => d[o] === 0x41 && (d[o + 1] === 0xee || d[o + 1] === 0xd6)).length >= 8 && (d[t[0]!] === 0x41)) targets = t;
  }
  const doorAdda = [0xd1, 0xee, doors >> 8, doors & 0xff];
  const levelFiles: SceneModule['levelFiles'] = targets.map((start) => {
    const end = find(d, [0x4e, 0x75], start);
    let door: string | null = null, eveIndex = -1;
    const beasts: Array<[number, string | number]> = [];
    // monster loader: CMP.W last(A6),D0 / BEQ / MOVE.W D0,last(A6) / MOVEA.L slot(A6),A0 / BSR
    const beast = (head: Uint8Array, file: string | number): void => {
      const k = find(head.subarray(0, 20), [0x3d, 0x40, null, null, 0x20, 0x6e]);
      if (k >= 0) beasts.push([u16(head, k + 6), file]);
    };
    for (let o = start; o + 6 <= (end < 0 ? start : end); o += 2) {
      // MOVE.W var(A6),D0 / BSR.W: a monster chosen by the saved state
      if (d[o] === 0x30 && d[o + 1] === 0x2e && d[o + 4] === 0x61 && d[o + 5] === 0) {
        const to = o + 6 + word(o + 6);
        beast(d.subarray(to, to + 32), u16(d, o + 2));
      }
      if (d[o] !== 0x70 || d[o + 2] !== 0x61 || d[o + 3] !== 0) continue;
      const to = o + 4 + word(o + 4), head = d.subarray(to, to + 32);
      if (find(head, doorAdda) >= 0) door = name(d[o + 1]!);
      else if (find(head.subarray(0, 8), [0x34, 0x00, 0xe3, 0x48, 0x30, 0x3b]) === 0) eveIndex = d[o + 1]!;
      else beast(head, name(d[o + 1]!));
    }
    // the loader with the lower A6 slot fills monster slot 0
    beasts.sort((a, b) => a[0] - b[0]);
    return door && eveIndex >= 0 ? { door, eve: eveIndex, monsters: beasts.map((b) => b[1]) } : null;
  });
  const eveCount = Math.max(...levelFiles.map((l) => (l ? l.eve + 1 : 0)));
  const eveNames = Array.from({ length: eveCount }, (_, k) => name(u16(d, idsAt + 2 * k)));
  // file 32 is loaded to the MAIN block at module start (BEL +0x14F0)
  const mainName = name(32);
  // CMPI.W #a,level / BEQ / CMPI.W #b,level / BNE / MOVE.W var(A6),D3
  const ov = find(d, [0x0c, 0x6e, 0x00, null, null, null, 0x67, 0x08, 0x0c, 0x6e, 0x00, null, null, null, 0x66, 0x04, 0x36, 0x2e]);
  const raw = find(d, [0x0c, 0x6e, 0x00, null, null, null, 0x67, 0x04, 0x94, 0x2e]);
  return {
    banks: at(banks, 7 * 164), doors: at(doors, 10 + 14 * 11), frames: at(frames, 10 + 14 * 16),
    slide: d.slice(slideAt, slideAt + 54), eveOffsets: d.slice(eveTableAt, eveTableAt + 32 * eveCount),
    levelFiles, fileName: name, eveNames, mainName, rawFacingLevel: raw < 0 ? null : u16(d, raw + 2),
    frameOverride: ov < 0 ? null : { levels: [u16(d, ov + 2), u16(d, ov + 10)], at: u16(d, ov + 18) },
  };
}
