/**
 * Liberation (CD32): the vector objects of a view as layers. The layers are
 * drawn offline by the game's own code and libraries (buildings.ts,
 * `renderLayers`); this module only places them in the composer's slot order.
 * Browser-safe.
 */
import { PLANE_BYTES, VIEW_W } from './view-model.ts';

export interface Layer { x: number; y: number; w: number; h: number; pix: Uint8Array /* 0..63, 255 = not drawn */ }

export const EMPTY = 255;

/** View pixels drawn = those on which `mask(i)` says so, cut to their bounding box. */
export function layerFrom(view: Uint8Array, drawn: Uint8Array): Layer | null {
  let x0 = VIEW_W, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < drawn.length; i++) if (drawn[i]) {
    const x = i % VIEW_W, y = Math.floor(i / VIEW_W);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const pix = new Uint8Array(w * h).fill(EMPTY);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y0 + y) * VIEW_W + x0 + x;
    if (!drawn[i]) continue;
    let c = 0;
    for (let p = 0; p < 6; p++) c |= ((view[p * PLANE_BYTES + (i >> 3)]! >> (7 - (i & 7))) & 1) << p;
    pix[y * w + x] = c;
  }
  return { x: x0, y: y0, w, h, pix };
}

/** Put a layer into the 6-plane view. */
export function blitLayer(view: Uint8Array, l: Layer): void {
  for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
    const c = l.pix[y * l.w + x]!;
    if (c === EMPTY) continue;
    const i = (l.y + y) * VIEW_W + l.x + x, bit = 0x80 >> (i & 7);
    for (let p = 0; p < 6; p++) {
      const o = p * PLANE_BYTES + (i >> 3);
      view[o] = (c >> p) & 1 ? view[o]! | bit : view[o]! & ~bit;
    }
  }
}

/**
 * What an object is chosen by besides the cell byte: the cell's plane 1 and
 * plane 2 bytes and the building's object list (+0x26AFE, +0x27B46); for an
 * object slot also whether the party stands on a stair (the handlers compare
 * the cell's layer with the party's).
 */
export interface WallData {
  p1: number; p2: number; raise: number;
  /** the cell's entry in the building's object list */
  thing: number;
  /** the building's wall set: a fitting's picture is taken off that wall */
  set: number;
  /** the building's entry facing (7580,A5): the way out (type 0x13) is turned by it (+0x267FE) */
  exit: number;
}
/** Indoors the only wall with an object of its own is type 5 with a list entry (+0x27B46). */
export const hasWallObject = (cell: number, thing: number) => (cell & 0x3f) === 5 && thing !== 0;

export const layerKey = (idx: number, cell: number, facing: number, wall?: WallData) => {
  const base = `${idx},${cell & 0x7f},${facing & 3}`;
  if (!wall) return base;
  if ((cell & 0x3f) > 7) return `${base},${wall.p1},${wall.p2},${wall.raise},${wall.thing}${(cell & 0x3f) === 0x13 ? `,e${wall.exit}` : ''}`;
  return hasWallObject(cell, wall.thing) ? `${base},${wall.thing},w${wall.set}` : base;
};

/**
 * The layers of one (building type, room) pair as exported (export-objects.ts),
 * shared by every building of world 0 with that pair: distinct pictures, and
 * key -> picture (-1 = nothing drawn). Stored gzipped.
 */
export interface LayerFile { layers: Array<{ x: number; y: number; w: number; h: number; pix: string }>; keys: Record<string, number> }

export function decodeLayers(f: LayerFile): Map<string, Layer> {
  const pics = f.layers.map((l) => ({ ...l, pix: Uint8Array.from(atob(l.pix), (c) => c.charCodeAt(0)) }));
  const out = new Map<string, Layer>();
  for (const [k, i] of Object.entries(f.keys)) if (i >= 0) out.set(k, pics[i]!);
  return out;
}

/** The bytes of a layer file -> the file; a server may already have inflated them. */
export async function readLayerFile(bytes: Uint8Array): Promise<LayerFile> {
  let text: string;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const inflated = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(inflated).text();
  } else text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as LayerFile;
}

/** Add rendered requests to a layer file, sharing equal pictures. */
export function addLayers(f: LayerFile, keys: string[], rendered: ReadonlyMap<string, Layer>): void {
  const seen = new Map(f.layers.map((l, i) => [`${l.x},${l.y},${l.w},${l.pix}`, i]));
  for (const k of keys) {
    const l = rendered.get(k);
    if (!l) { f.keys[k] = -1; continue; }
    const pix = btoa(String.fromCharCode(...l.pix)), id = `${l.x},${l.y},${l.w},${pix}`;
    let i = seen.get(id);
    if (i === undefined) { i = f.layers.push({ x: l.x, y: l.y, w: l.w, h: l.h, pix }) - 1; seen.set(id, i); }
    f.keys[k] = i;
  }
}

export const layerSet = (b: { type: number; room: number }) => `${b.type}-${b.room}`;
export const layerFileName = (world: number, set: string) => `objects-w${world}-${set}.lay`;
