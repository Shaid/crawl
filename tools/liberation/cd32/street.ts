/**
 * Liberation (CD32): the street's vector objects (doors, signs, windows,
 * street furniture) as layers, like the indoor ones (objects.ts). Browser-safe:
 * which layer a view slot takes; the layers themselves are drawn offline by the
 * game's code (export-objects.ts street).
 */
import { MAP, type CityZone, type EngineTables } from './view-model.ts';
import type { Layer } from './objects.ts';

/** Slot types whose picture also depends on the cell's plane 1 and 2 bytes (sampled, then verified). */
const BY_PLANES = new Set([0x01, 0x02, 0x0d, 0x0e, 0x11, 0x12, 0x13, 0x15]);
/**
 * Object slot types that draw nothing in a generated, empty city: the items
 * handler +0x26DA4 (0x0f, 0x10) and type 0x0c draw only with the window's bits 6-7.
 */
const QUIET = new Set([0x0c, 0x0f, 0x10]);

export interface StreetSlot { idx: number; value: number; p1: number; p2: number; /** absolute height of the slot's cell */ layer: number }

/** The window entries of a view that can carry an object, with the planes of their cells. */
export function streetSlots(t: EngineTables, zone: CityZone, win: Uint8Array, x: number, y: number, z: number, facing: number): StreetSlot[] {
  const out: StreetSlot[] = [];
  const [sx, sy, ox, oy] = [[1, 5, -2, -4], [-5, 1, 0, -2], [-1, -5, -2, 0], [5, -1, -4, -2]][facing & 3]!;
  const base = [0, 20, 24, 4][facing & 3]!;
  const kinds = slotKinds(t);
  const here = zone.planes[y * MAP + x]! & 0x3f;
  const d7 = z + ((z === 0 && here === 0x1a) || (z === 1 && here === 0x1b) ? 1 : 0); // as fillWindow
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
    const cx = x + ox! + c, cy = y + oy! + r;
    if (cx < 0 || cy < 0 || cx >= MAP || cy >= MAP) continue;
    const p1 = zone.planes[4096 + cy * MAP + cx]!, p2 = zone.planes[8192 + cy * MAP + cx]!;
    for (let l = 0; l < 3; l++) {
      const idx = l * 25 + base + r * sy! + c * sx!, value = win[idx]!, type = value & 0x3f, layer = d7 - 1 + l;
      if (type <= 7) {
        if (kinds.wall.has(idx) && (type === 1 || type === 2) && (p1 & 0x0c)) out.push({ idx, value, p1, p2, layer });
      } else if (kinds.obj.has(idx) && value !== 8 && value !== 9 && !(QUIET.has(type) && !(value & 0xc0))) out.push({ idx, value, p1, p2, layer });
    }
  }
  return out;
}

const cache = new WeakMap<EngineTables, { obj: Set<number>; wall: Set<number> }>();
function slotKinds(t: EngineTables) {
  let k = cache.get(t);
  if (!k) cache.set(t, k = { obj: new Set(t.slots.filter((s) => s.obj).map((s) => s.idx)), wall: new Set(t.slots.filter((s) => !s.obj).map((s) => s.idx)) });
  return k;
}

export const streetKey = (s: StreetSlot, facing: number) => {
  const base = `${s.idx},${s.value & 0x7f},${facing & 3}`;
  if (!BY_PLANES.has(s.value & 0x3f)) return base;
  // a wall's door or sign also depends on the floor it is on (+0x27C5C)
  return (s.value & 0x3f) <= 7 ? `${base},${s.p1},${s.p2},${s.layer}` : `${base},${s.p1},${s.p2}`;
};

/** The layer of each window entry of one street view. */
export function streetLayers(t: EngineTables, zone: CityZone, win: Uint8Array, x: number, y: number, z: number, facing: number, layers: ReadonlyMap<string, Layer>): Map<number, Layer> {
  const out = new Map<number, Layer>();
  for (const s of streetSlots(t, zone, win, x, y, z, facing)) {
    const l = layers.get(streetKey(s, facing));
    if (l) out.set(s.idx, l);
  }
  return out;
}
