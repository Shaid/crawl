/**
 * The auto-map reveal: RevealAroundParty `+0x382A` and RevealWalls `+0x369E` (S_1), ported from the code and checked against the real routines
 * (`rules_oracle/make_vectors_automap.py` -> `vectors_automap.json.gz`, `rules-automap.test.ts`; game-rules 22). Pure: A4Mem only.
 *
 * The auto-map has no buffer of its own: a square's tile is cell bits 20-27 (0xFF on disk = not seen; the grid's clear `+0x1E4` writes 0x0FF00000). The only writers are
 * these two routines (a census of `ANDI.L #$F00FFFFF` in S_1: +0x370A / +0x37D6 in RevealWalls, +0x3B60 in RevealAroundParty). RevealAroundParty does nothing unless
 * Wizard Sight (A4+0x1E2A) is on; it is called after the party moves (`+0x1700C`, the end of MoveParty), from the square-enter test before a teleporter / stairs relocation
 * (`+0x27C52`), from the action executor's party relocations (`+0xCA7A`, `+0xCD32`), the pit drop `+0xC40A`, the door click `+0x114F6` and when the Wizard Sight item is
 * equipped (`+0x18556`). Turning does not call it, nor does casting the spell (the next step reveals).
 *
 * Tiles (the 8 bits are one index into the auto-map tile set, not flags; names as in `scripts/automap_tiles.py` TILE_NAMES, from the tile art): 0 wall, 1 / 2 stairs up / down
 * (type 0x12 with word +0x10 = 2 / 3), 3-6 doors (open / closed, by byte +4 bit 4 the orientation and byte +0xF bit 0), 7 pillar (type 0x17), 8 floor pit (type 0x14 with
 * +0x10 = 0), 9 teleport (type 0x12, +0x10 = 0 / 1), 0x0A / 0x0B magic field / glyph (type 0x10, +0xC = 2 / 3), 0x0C fountain / 0x17 special panel (type 0x1F by word +0xE),
 * 0x0D floor plate / 0x0E visible trap (type 0x1E), 0x0F floor, 0x10 darkness (cell bit 29), 0x15 illusionary wall (type 0x10, +0xC = 1), 0x16 spinner (type 0x12, +0x10 = 4);
 * 0x11-0x14 are the party's arrow, drawn by the overview only. Every one of these is written by the real routine in the committed vector set.
 */
import type { A4Mem } from './rules-spell';

const CELL = (x: number, y: number) => -0x37ca + ((y & 0xffff) << 8) + ((x & 0xffff) << 2);
const OBJ = (id: number) => -0x6e7a + 0x14 * id;
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const setL = (a: A4Mem, o: number, v: number) => { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); };
/** the step +0x2B4(&x, &y, dir): 0 = y + 1, 1 = x + 1, 2 = y - 1, 3 = x - 1, else nothing (16-bit words) */
const step = (x: number, y: number, d: number): [number, number] =>
  d === 0 ? [x, (y + 1) & 0xffff] : d === 1 ? [(x + 1) & 0xffff, y] : d === 2 ? [x, (y - 1) & 0xffff] : d === 3 ? [(x - 1) & 0xffff, y] : [x, y];
const setTile = (a: A4Mem, x: number, y: number, tile: number) => { const o = CELL(x, y); setL(a, o, ((getL(a, o) & 0xf00fffff) + (tile << 20)) >>> 0); };

/** RevealWalls `+0x369E(x, y)`: for d = 0..4 (4 = the square itself, tested with cell bit 16): a wall bit (12 + d) of (x, y) makes the square in direction d tile 0; else
 *  each live structure 0x10 of kind 1 there (gfx word & 0x7FFF, word +0xA = 0, word +0xC = 1) makes it 0x15. No range test (the game writes wherever the step lands). */
export function revealWalls(a: A4Mem, x: number, y: number): void {
  for (let d = 0; d <= 4; d++) {
    const [nx, ny] = step(x, y, d);
    if ((getL(a, CELL(x, y)) & ((0x1000 << d) >>> 0)) !== 0) { setTile(a, nx, ny, 0); continue; }
    for (let id = getL(a, CELL(nx, ny)) & 0xfff; id !== 0; id = a.w(OBJ(id) + 0x12)) {
      const o = OBJ(id);
      if ((a.w(o) & 0x7fff) && a.b(o + 5) === 0x10 && a.w(o + 0xa) === 0 && a.w(o + 0xc) === 1) setTile(a, nx, ny, 0x15);
    }
  }
}

/** RevealAroundParty `+0x382A`: with Wizard Sight on, the four neighbours (d = 0..3) and the party's square (d = 4) get a tile: 0x0F, 0 through the party square's wall
 *  bit d or for a rock square (bit 28), 0x10 for a dark one (bit 29); then the square's chain may override it (see the header) and some kinds also run RevealWalls there. */
export function revealAround(a: A4Mem): void {
  if (a.w(0x1e2a) === 0) return;
  for (let d = 0; d <= 4; d++) {
    let tile = 0x0f, x = a.w(0x1742), y = a.w(0x1740);
    if (d < 4) {
      if ((getL(a, CELL(x, y)) & ((0x1000 << d) >>> 0)) !== 0) tile = 0;
      [x, y] = step(x, y, d);
    }
    const inside = x < 0x40 && y < 0x40;
    if (inside) {
      const v = getL(a, CELL(x, y));
      if (v & 0x10000000) tile = 0;
      if (v & 0x20000000) tile = 0x10;
      if (tile !== 0) {
        for (let id = v & 0xfff; id !== 0; ) {
          const o = OBJ(id), live = a.w(o + 0xa) === 0;
          if (a.w(o) & 0x7fff) {
            const walls = () => revealWalls(a, x, y);
            switch (a.b(o + 5)) {
              case 0x10: if (live) { const k = a.w(o + 0xc); if (k === 1) tile = 0x15; else if (k === 2) { tile = 0x0a; walls(); } else if (k === 3) { tile = 0x0b; walls(); } } break;
              case 0x11: if (tile === 0x0f) { const open = a.b(o + 0xf) & 1; tile = a.b(o + 4) & 0x10 ? (open ? 5 : 6) : (open ? 3 : 4); walls(); } break;
              case 0x12: if (live) { const k = a.w(o + 0x10); const t = [9, 9, 1, 2, 0x16][k]; if (t !== undefined) { tile = t; walls(); } } break;
              case 0x14: if (a.w(o + 0x10) === 0 && live) tile = 8; walls(); break;
              case 0x17: if (live) tile = 7; walls(); break;
              case 0x1e: if (a.b(o + 7) === 0 && live) { if (a.w(o + 0xe) === 0) tile = 0x0d; else if (a.w(o + 0xc) !== 0) tile = 0x0e; } break;
              case 0x1f: tile = a.w(o + 0xe) === 0 ? 0x0c : 0x17; walls(); break;
              default: break;
            }
          }
          id = a.w(o + 0x12);
        }
      }
      setTile(a, x, y, tile);
    }
  }
}
