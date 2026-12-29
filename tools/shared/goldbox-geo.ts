/**
 * "GEO" — the SSI Gold Box engine's per-level 16x16 dungeon/city square grid.
 *
 * Present in all four sibling titles staged in this repo: Pool of Radiance's
 * `geo.dax` (Amiga `.dax` container, `tools/poolofradiance/amiga/dax.ts`) and
 * the three GLIB-based titles' `GEO.GLB` (a top-level, uncompressed "DATA"-
 * tagged container — see `docs/goldbox-glib-format.md` §0/§5: top-level GLIB
 * containers are always stored, never compressed, so `readBlock` gives the
 * real bytes directly with no decompression step).
 *
 * CONFIRMED structure (`docs/goldbox-glib-format.md` §7 / each title's
 * `data-structure.md` has the exact per-file counts):
 *
 * Every GEO entry/block is a **fixed 1024-byte record**, one per playable
 * map/level (PoR: 29 entries, all exactly `2 + 1024` bytes decompressed —
 * the leading 2 bytes are a CONSTANT `0x0004` tag on every single entry, not
 * per-level data, and are skipped by `decodeGeoRecord` below; the three GLIB
 * titles' `GEO.GLB` blocks are exactly 1024 bytes with no such prefix at
 * all). 1024 = 4 * 256 = four consecutive 256-byte PLANES over a 16x16 grid
 * (256 cells), NOT four interleaved bytes per cell — the planar reading was
 * confirmed empirically: interleaving produces spatially incoherent byte
 * grids, while the four-plane reading produces four clearly distinct,
 * spatially coherent data classes (see below). Cell index = `y*16 + x`,
 * row-major.
 *
 * ## Format
 *
 * What the bytes mean is what Gateway to the Savage Frontier's own code does with them: its map queries, view
 * drawer and forward step are ported in `tools/gatewaytothesavagefrontier/{view,rules}.ts`, compared with the
 * game's routines under Unicorn, and `__tests__/goldbox-geo-game.test.ts` holds this decoder to those ports.
 * For the other titles the layout rests on their own data: the two sides of a shared wall agree on whether there
 * is a wall 90-97 % of the time.
 *
 * - **Planes 0/1: wall type per side.** Plane 0 holds north (high nibble) and east (low), plane 1 south and
 *   west. 0 is no wall; 1-15 picks one of 5 slices in one of the 3 wall sets the level has loaded
 *   (`wallSlotSlice()`). Which sets those are is not in the map: the level's script loads them.
 * - **Plane 2: a byte per square.** Bit 7 set: under a roof (no sky is drawn). What the other bits mean is not
 *   established here; level scripts can read the byte.
 * - **Plane 3: two door bits per side**, north in bits 0-1, then east, south and west. Looked at only where that
 *   side has a wall: 0 solid, 1 open (an arch or an opened door), 2 locked, 3 locked with a lock that cannot be
 *   picked and is bashed differently. Opening a door writes 1 on both its sides.
 * - **Tiles:** a wall definition's bytes are tile numbers: 1-45 shared by all levels, then 70 for each of the
 *   three wall sets.
 *
 * ## Wallset-slot resolution (2026-09-01, `tools/shared/goldbox-script.ts`)
 *
 * The "which WALLDEF resource occupies each of the 3 slots" gap above is
 * now resolved for MOST of Curse of the Azure Bonds and Secret of the
 * Silver Blades' levels by decoding each level's own ECL "LOAD PIECES"
 * script (`docs/goldbox-scripts-and-dax.md`). `WallsetBinding` + `resolveWallFlatId` below
 * expose this: a level's `wallsetBinding` (attached by
 * `goldbox-glib-export.ts`'s GEO step) gives each slot's **flat** WALLDEF
 * piece id (`undefined` = not statically resolved for this level — a
 * dynamic/computed operand, or no ECL hit found at all); turning a flat id
 * into a real WALLDEF entry id + wallset-within-entry is
 * `resolveFlatWalldefId` in `goldbox-walltiles.ts` (needs that title's own
 * WALLDEF directory, not just the GEO/ECL data this module has). Pool of
 * Radiance and Pools of Darkness are NOT resolved this way (see
 * `goldbox-script.ts`'s doc and each title's own `data-structure.md`/
 * `TODO.md` for why) — their `wallsetBinding` fields are absent/all-
 * `undefined`, and `resolveWallFlatId` correctly returns `undefined` for
 * every cell in that case (the walker's existing one-texture-per-level
 * placeholder is the fallback).
 *
 * ## Variable-size records (Dark Queen of Krynn, 2026-09-01)
 *
 * Dark Queen of Krynn's `GEO.GLB` (the only one of the sibling titles staged
 * so far that does NOT use the fixed 1024-byte/16x16 shape) uses an 8-byte
 * header -- `u8 height`, `u8 width` (see the 2026-11-18 correction on `decodeVariableGeoRecord`), 6 bytes of unknown/reserved content --
 * followed by the SAME four consecutive `width*height`-byte planes in the
 * SAME order (wall-type N/E, wall-type S/W, `mapWallRoof`, door/passability)
 * with IDENTICAL bit-packing. Confirmed 20/20 zero deviation: every one of
 * this title's GEO.GLB entries' raw block length equals exactly
 * `8 + 4*raw[0]*raw[1]` (dimensions observed: 10x10 to 39x20, plus 22x34/27x29, never 16x16, so
 * genuinely variable per level, not a fixed-size format in disguise), and
 * the SAME adjacent-cell wall-presence self-consistency oracle used to
 * confirm the fixed-size format scores 98.8% horizontal / 82.4% vertical
 * agreement (11,462/11,468 and 11,468 edges) -- as strong a confirmation as
 * the other titles' own 90-97% ranges, so the N/E/S/W bit assignment and
 * 0-15 wall TYPE / 0-3 door CODE semantics transfer unchanged. The 6
 * reserved header bytes are NOT constant across records and their meaning
 * is undecoded (open item, low priority -- not consumed by anything the
 * walker needs). `decodeGeoLevel` below auto-detects this shape (tried
 * whenever the raw block length isn't exactly 1024) and is what
 * `goldbox-glib-export.ts` calls instead of the old fixed-only
 * `decodeGeoRecord` -- GEO records this short/large never coincide with
 * 1024 in this corpus, so there is no ambiguity between the two shapes.
 */

export const GEO_GRID_SIZE = 16;
export const GEO_PLANE_SIZE = GEO_GRID_SIZE * GEO_GRID_SIZE; // 256
export const GEO_RECORD_SIZE = GEO_PLANE_SIZE * 4; // 1024
/** Constant 2-byte tag PoR's `geo.dax` prepends to every entry (not per-level data) — see module doc. */
export const POR_GEO_PREFIX_LENGTH = 2;

/**
 * Plane-3 door/passability code, CONFIRMED semantics (see module doc):
 * 0=solid/blocked, 1=passable (open arch / unlocked door), 2=locked door,
 * 3=locked door (unpickable). Only meaningful where the matching direction's
 * wall TYPE (planes 0/1, 0-15) is non-zero — see `isBlocked`/`isDoor`.
 */
export type DoorCode = 0 | 1 | 2 | 3;

export interface GeoCell {
  /** Wall-art type per direction (planes 0/1, 0-15): 0 = no wall drawn (passable); 1-15 = slice index into a level-scoped, ECL-loaded 3-slot x 5-slice wallset table — see `wallSlotSlice()` and the module doc. Not a static WALLDEF id by itself. */
  wallN: number;
  wallE: number;
  wallS: number;
  wallW: number;
  /** Door code per direction (plane 3, see module doc). Only consulted where the matching wall type above is non-zero. */
  doorN: DoorCode;
  doorE: DoorCode;
  doorS: DoorCode;
  doorW: DoorCode;
  /** Plane 2 raw byte: bit 7 = under a roof; the rest is not established. Not used by the walker. */
  special: number;
}

/**
 * A level's resolved wallset-slot bindings — each slot's flat WALLDEF piece
 * id (see `goldbox-script.ts`'s `findWallsetBindings` and this module's
 * "Wallset-slot resolution" doc section above). `undefined` = not
 * statically resolved for this level.
 */
export interface WallsetBinding {
  slot1?: number;
  slot2?: number;
  slot3?: number;
  /**
   * Death Knights of Krynn only (2026-11-18 audit, "rendered", not
   * oracle-confirmed): the real WALLDEF directory id of the ONE 15-slice
   * entry that supplies all three slot ranges (wall type t -> slice t-1);
   * `LOAD PIECES {W,127,127}` means "don't touch slots 2/3". When set, use
   * `resolveDirectWall` instead of the flat-id/slot arithmetic.
   */
  directWalldefId?: number;
}

export interface GeoLevel {
  id: number;
  width: number;
  height: number;
  /** Row-major, index = y*width+x. */
  cells: GeoCell[];
  /** This level's own ECL-resolved wallset bindings, when statically resolvable — see `WallsetBinding`. Absent for titles/levels where resolution isn't done (Pool of Radiance, Pools of Darkness) or didn't statically resolve. */
  wallsetBinding?: WallsetBinding;
}

/** Decode four `planeSize`-byte planes (wall N/E, wall S/W, special, door) into `GeoCell`s -- shared by the fixed 16x16 and Dark Queen of Krynn's variable-size record shapes (see module doc). */
function decodeGeoPlanes(p0: Uint8Array, p1: Uint8Array, p2: Uint8Array, p3: Uint8Array, planeSize: number): GeoCell[] {
  const cells: GeoCell[] = [];
  for (let i = 0; i < planeSize; i++) {
    const b3 = p3[i];
    const b0 = p0[i];
    const b1 = p1[i];
    cells.push({
      wallN: (b0 >> 4) & 0xf,
      wallE: b0 & 0xf,
      wallS: (b1 >> 4) & 0xf,
      wallW: b1 & 0xf,
      doorN: (b3 & 3) as DoorCode,
      doorE: ((b3 >> 2) & 3) as DoorCode,
      doorS: ((b3 >> 4) & 3) as DoorCode,
      doorW: ((b3 >> 6) & 3) as DoorCode,
      special: p2[i],
    });
  }
  return cells;
}

/** Decode one already-isolated 1024-byte GEO payload (GLIB titles: the raw block bytes; PoR: `decompressed.subarray(2)`). */
export function decodeGeoRecord(payload: Uint8Array, id: number): GeoLevel {
  if (payload.length !== GEO_RECORD_SIZE) {
    throw new Error(`geo record: expected ${GEO_RECORD_SIZE} bytes, got ${payload.length}`);
  }
  const p0 = payload.subarray(0, GEO_PLANE_SIZE);
  const p1 = payload.subarray(GEO_PLANE_SIZE, GEO_PLANE_SIZE * 2);
  const p2 = payload.subarray(GEO_PLANE_SIZE * 2, GEO_PLANE_SIZE * 3);
  const p3 = payload.subarray(GEO_PLANE_SIZE * 3, GEO_PLANE_SIZE * 4);
  const cells = decodeGeoPlanes(p0, p1, p2, p3, GEO_PLANE_SIZE);
  return { id, width: GEO_GRID_SIZE, height: GEO_GRID_SIZE, cells };
}

/** Header size of Dark Queen of Krynn's variable-size GEO record shape -- see module doc's "Variable-size records" section. */
export const GEO_VARIABLE_HEADER_SIZE = 8;

/**
 * Decode a Dark Queen of Krynn-style variable-size GEO record: `u8 height`,
 * `u8 width`, 6 reserved bytes, then four `width*height`-byte row-major
 * planes in the same order/packing as the fixed 16x16 shape. Returns
 * `undefined` if `payload.length` doesn't exactly equal `8 + 4*width*height`.
 *
 * > **Correction (2026-11-18):** the header was previously read as
 * > (width, height). It is (HEIGHT, WIDTH): with the old order every
 * > non-square level came out scrambled (vertical wall adjacency 0.06-0.51
 * > on L14/18/22/38/47/54/66); swapped, the same levels score 0.92-1.0.
 * > Square levels are unaffected. Pinned by `__tests__/goldbox-geo.test.ts`
 * > (per-level seam test with a null control).
 */
export function decodeVariableGeoRecord(payload: Uint8Array, id: number): GeoLevel | undefined {
  if (payload.length < GEO_VARIABLE_HEADER_SIZE) return undefined;
  const height = payload[0];
  const width = payload[1];
  const planeSize = width * height;
  if (width === 0 || height === 0 || GEO_VARIABLE_HEADER_SIZE + 4 * planeSize !== payload.length) return undefined;
  const base = GEO_VARIABLE_HEADER_SIZE;
  const p0 = payload.subarray(base, base + planeSize);
  const p1 = payload.subarray(base + planeSize, base + 2 * planeSize);
  const p2 = payload.subarray(base + 2 * planeSize, base + 3 * planeSize);
  const p3 = payload.subarray(base + 3 * planeSize, base + 4 * planeSize);
  const cells = decodeGeoPlanes(p0, p1, p2, p3, planeSize);
  return { id, width, height, cells };
}

/**
 * Decode a GEO block of unknown shape: tries the fixed 1024-byte/16x16
 * record first (`decodeGeoRecord`), then Dark Queen of Krynn's variable-size
 * shape (`decodeVariableGeoRecord`). Returns `undefined` if neither matches
 * -- the caller should skip that block (matches the existing per-title
 * extractors' "levels.length < index.length is OK, not every block is a
 * playable level" convention). No corpus sampled so far produces a record
 * that satisfies both shapes (fixed records are always exactly 1024 bytes;
 * Dark Queen of Krynn's own records are never 1024), so there's no
 * ambiguity in trying fixed first.
 */
export function decodeGeoLevel(payload: Uint8Array, id: number): GeoLevel | undefined {
  if (payload.length === GEO_RECORD_SIZE) return decodeGeoRecord(payload, id);
  return decodeVariableGeoRecord(payload, id);
}

/** Decode a PoR `geo.dax` entry's decompressed bytes (2-byte constant prefix + 1024-byte record). */
export function decodePorGeoEntry(decompressed: Uint8Array, id: number): GeoLevel {
  return decodeGeoRecord(decompressed.subarray(POR_GEO_PREFIX_LENGTH), id);
}

export function cellAt(level: GeoLevel, x: number, y: number): GeoCell | undefined {
  if (x < 0 || y < 0 || x >= level.width || y >= level.height) return undefined;
  return level.cells[y * level.width + x];
}

/** 0=N, 1=E, 2=S, 3=W — matches the order of the planes' sides. */
export type Direction = 0 | 1 | 2 | 3;

export function wallTypeFor(cell: GeoCell, dir: Direction): number {
  return dir === 0 ? cell.wallN : dir === 1 ? cell.wallE : dir === 2 ? cell.wallS : cell.wallW;
}

export function doorCodeFor(cell: GeoCell, dir: Direction): DoorCode {
  return dir === 0 ? cell.doorN : dir === 1 ? cell.doorE : dir === 2 ? cell.doorS : cell.doorW;
}

/**
 * Collision rule (module doc, plane 3): a
 * direction is blocked only if it has a wall drawn (type != 0) AND that
 * wall's door code is 0 (solid). A locked door (2/3) is a real obstacle
 * for gameplay (needs a key/bash/pick) but the walker treats any non-solid
 * code as passable — see `isDoor` to distinguish for rendering.
 */
export function isBlocked(cell: GeoCell, dir: Direction): boolean {
  return wallTypeFor(cell, dir) !== 0 && doorCodeFor(cell, dir) === 0;
}

/** True if this direction has a wall present (type != 0) with a non-solid door code (1/2/3) — an arch or a door, not a plain wall. */
export function isDoor(cell: GeoCell, dir: Direction): boolean {
  return wallTypeFor(cell, dir) !== 0 && doorCodeFor(cell, dir) !== 0;
}

/** True if this direction has a wall drawn at all (regardless of passability). */
export function hasWall(cell: GeoCell, dir: Direction): boolean {
  return wallTypeFor(cell, dir) !== 0;
}

/** True if the square at (x,y) has at least one side with a wall drawn (any direction, type != 0). */
export function hasAnyWall(cell: GeoCell): boolean {
  return cell.wallN !== 0 || cell.wallE !== 0 || cell.wallS !== 0 || cell.wallW !== 0;
}

/**
 * Decompose a 1-15 wall-art type into its level-scoped (slot, slice)
 * coordinates: `wallsetSlot = floor((n-1)/5)` (0-2, which of up to 3
 * ECL-loaded WALLDEF resources), `slice = (n-1)%5` (which of that
 * wallset's 5 slices, i.e. WALLDEF entries per wallset — see module doc).
 * Returns `undefined` for type 0 (no wall). Resolving `slot` to an actual
 * WALLDEF resource id requires each level's ECL script (not decoded by
 * this project) — this only narrows the search space.
 */
export function wallSlotSlice(wallType: number): { slot: 0 | 1 | 2; slice: 0 | 1 | 2 | 3 | 4 } | undefined {
  if (wallType <= 0) return undefined;
  const n = wallType - 1;
  return { slot: Math.floor(n / 5) as 0 | 1 | 2, slice: (n % 5) as 0 | 1 | 2 | 3 | 4 };
}

/**
 * Direct-slice model (see `WallsetBinding.directWalldefId`): wall type t of a
 * cell side -> `{walldefId, wallNumber: t-1}`. `undefined` if no wall or the
 * binding has no `directWalldefId`.
 */
export function resolveDirectWall(
  cell: GeoCell,
  dir: Direction,
  binding: WallsetBinding | undefined,
): { walldefId: number; wallNumber: number } | undefined {
  if (binding?.directWalldefId === undefined) return undefined;
  const t = wallTypeFor(cell, dir);
  if (t <= 0) return undefined;
  return { walldefId: binding.directWalldefId, wallNumber: t - 1 };
}

/**
 * Resolve a cell's wall in direction `dir` to `{flatId, slice}` — the flat
 * WALLDEF piece id (still needs `resolveFlatWalldefId` in
 * `goldbox-walltiles.ts` to become a real WALLDEF entry id + wallset
 * index) and which of that wallset's 5 slices to use. Returns `undefined`
 * if there's no wall in that direction, or if this level's own
 * `wallsetBinding` doesn't statically name the relevant slot (see
 * `WallsetBinding`'s doc) — callers should fall back to a placeholder
 * texture in that case, exactly as the walker already did before any
 * binding was known.
 */
export function resolveWallFlatId(
  cell: GeoCell,
  dir: Direction,
  binding: WallsetBinding | undefined,
): { flatId: number; slice: 0 | 1 | 2 | 3 | 4 } | undefined {
  const wallType = wallTypeFor(cell, dir);
  const ss = wallSlotSlice(wallType);
  if (!ss || !binding) return undefined;
  const flatId = ss.slot === 0 ? binding.slot1 : ss.slot === 1 ? binding.slot2 : binding.slot3;
  if (flatId === undefined) return undefined;
  return { flatId, slice: ss.slice };
}
