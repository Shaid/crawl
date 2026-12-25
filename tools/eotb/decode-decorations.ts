/**
 * Wall decoration tables of Eye of the Beholder and its sequel, `<set>.DAT` / `.DEC` (our own code, from the files and
 * from the game's own reader of them, `level.ts` `assignDecoration` / `loadDecorations`, 65e5:01c8 in `EOB.EXE`).
 *
 * All little-endian, on the Amiga too: u16 count; that many records of 52 bytes (ten shape numbers, one per view slot,
 * 0xFF = none; next record, 0 = none; flags; ten x and ten y as s16); u16 count; that many rectangles of four u16:
 * x and width in 8-pixel columns, y and height in rows (the height is
 * returned cut to the 200 rows of the page). The files end with the last rectangle.
 */

export interface DecorationProperty {
  /** 0xffff = no shape in this slot */
  shapeIndex: number[];
  next: number;
  flags: number;
  shapeX: number[];
  shapeY: number[];
}

/** in pixels */
export interface DecorationRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DecorationData {
  properties: DecorationProperty[];
  rects: DecorationRect[];
}

const RECORD = 52;
const RECT = 8;
const SLOTS = 10;
const PAGE_ROWS = 200;

export function decodeDecorations(data: Uint8Array): DecorationData {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let p = 0;
  const count = () => {
    const n = view.getUint16(p, true);
    p += 2;
    return n;
  };
  const properties = Array.from({ length: count() }, () => {
    const at = p;
    p += RECORD;
    const words = (from: number) => Array.from({ length: SLOTS }, (_, i) => view.getInt16(at + from + 2 * i, true));
    return {
      shapeIndex: Array.from({ length: SLOTS }, (_, i) => {
        const n = view.getUint8(at + i);
        return n === 0xff ? 0xffff : n;
      }),
      next: view.getUint8(at + 10),
      flags: view.getUint8(at + 11),
      shapeX: words(12),
      shapeY: words(32),
    };
  });
  const rects = Array.from({ length: count() }, () => {
    const at = p;
    p += RECT;
    const u16 = (o: number) => view.getUint16(at + o, true);
    const y = u16(2);
    // cut at the foot of the 200-row picture page (one rectangle of CRIMSON.DEC runs past it)
    return { x: u16(0) * 8, y, w: u16(4) * 8, h: Math.max(0, Math.min(u16(6), PAGE_ROWS - y)) };
  });
  if (p !== data.length) throw new Error(`decodeDecorations: the tables end at ${p}, the file at ${data.length}`);
  return { properties, rects };
}

/** the record and the ones it links to; a link of 0, out of range or back into the chain ends it */
export function decorationChain(dec: DecorationData, startDecIndex: number): DecorationProperty[] {
  const chain: DecorationProperty[] = [];
  for (let i = startDecIndex; ;) {
    const record = dec.properties[i];
    if (!record || chain.includes(record)) break;
    chain.push(record);
    if (record.next === 0) break;
    i = record.next;
  }
  return chain;
}
