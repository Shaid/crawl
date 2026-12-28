// Pictures of the AESOP games: shape tables ("1.10", Eye of the Beholder III) and the older row format (Dungeon Hack).
// Layouts and evidence: docs/aesop-formats.md sections 2 and 3. The same reader in Python: scripts/aesoplib/bitmap.py.

export interface Shape {
  w: number
  h: number
  pixels: Uint8Array
  /** 1 = painted */
  mask: Uint8Array
}

const TABLE_ID = [0x31, 0x2e, 0x31, 0x30] // "1.10"
const SHAPE_HEADER = 24

/** Little-endian reads that throw past the end. */
class Bytes {
  readonly b: Uint8Array
  constructor(b: Uint8Array) {
    this.b = b
  }
  u8(p: number): number {
    const v = this.b[p]
    if (v === undefined) throw new Error('picture: cut short')
    return v
  }
  u16(p: number): number {
    return this.u8(p) | (this.u8(p + 1) << 8)
  }
  u32(p: number): number {
    return this.u16(p) + this.u16(p + 2) * 0x10000
  }
}

/** A picture being painted; a run that leaves its row throws. */
class Canvas implements Shape {
  readonly w: number
  readonly h: number
  readonly pixels: Uint8Array
  readonly mask: Uint8Array
  constructor(w: number, h: number) {
    this.w = w
    this.h = h
    this.pixels = new Uint8Array(w * h)
    this.mask = new Uint8Array(w * h)
  }
  private place(x: number, y: number, n: number): number {
    if (x + n > this.w) throw new Error(`picture: row ${y} too long`)
    const at = y * this.w + x
    this.mask.fill(1, at, at + n)
    return at
  }
  fill(x: number, y: number, n: number, colour: number): void {
    const at = this.place(x, y, n)
    this.pixels.fill(colour, at, at + n)
  }
  copy(x: number, y: number, n: number, src: Uint8Array, p: number): void {
    if (p + n > src.length) throw new Error('picture: cut short')
    this.pixels.set(src.subarray(p, p + n), this.place(x, y, n))
  }
  shape(): Shape {
    return { w: this.w, h: this.h, pixels: this.pixels, mask: this.mask }
  }
}

/** Shape `index` of a "1.10" table. */
export function decodeVfxShape(b: Uint8Array, index: number): Shape {
  const r = new Bytes(b)
  if (TABLE_ID.some((c, i) => b[i] !== c)) throw new Error('not a shape table')
  const count = r.u32(4)
  if (!Number.isInteger(index) || index < 0 || index >= count || 8 + 8 * count > b.length) {
    throw new Error(`no shape ${index}`)
  }
  const at = r.u32(8 + 8 * index)
  if (at + SHAPE_HEADER > b.length) throw new Error(`shape ${index}: bad offset`)
  const out = new Canvas(r.u16(at + 2) + 1, r.u16(at) + 1)
  let p = at + SHAPE_HEADER
  for (let y = 0; y < out.h; y++) {
    let x = 0
    for (let code = r.u8(p++); code !== 0; code = r.u8(p++)) {
      const n = code >> 1
      if (code === 1) {
        x += r.u8(p++) // left unpainted
      } else if (code & 1) {
        out.copy(x, y, n, b, p)
        p += n
        x += n
      } else {
        out.fill(x, y, n, r.u8(p++))
        x += n
      }
    }
  }
  return out.shape()
}

/** Where picture `index` of the list at 0 starts. */
function oldPictureStart(r: Bytes, index: number): number {
  const size = r.u32(0)
  const count = r.u16(4)
  const head = 6 + 4 * count
  if (!count || head > size || size > r.b.length) throw new Error('not a picture list')
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(`no picture ${index}`)
  for (let i = 0; i < count; i++) {
    const start = r.u32(6 + 4 * i)
    if (start < head || start + 4 >= size) throw new Error('not a picture list')
  }
  return r.u32(6 + 4 * index)
}

/** Picture `index` of the list at 0, older row format. Colour 0 can be painted: only the mask tells it from nothing. */
export function decodeOldShape(b: Uint8Array, index: number): Shape {
  const r = new Bytes(b)
  let p = oldPictureStart(r, index)
  const w = r.u16(p)
  const h = r.u16(p + 2)
  // rows are numbered in one byte, and 255 ends the picture
  if (!w || !h || w >= 0x8000 || h > 255) throw new Error('bad picture size')
  const out = new Canvas(w, h)
  p += 4
  for (let y = r.u8(p++); y !== 0xff; y = r.u8(p++)) {
    if (y >= h) throw new Error(`picture: row ${y} of ${h}`)
    for (let last = false; !last; ) {
      const word = r.u16(p)
      last = word >= 0x8000
      let x = word & 0x7fff
      const right = x + r.u8(p + 2)
      const end = p + 4 + r.u8(p + 3)
      p += 4
      if (right > w) throw new Error(`picture: row ${y} too long`)
      while (p < end) {
        const code = r.u8(p++)
        const n = (code >> 1) + 1
        if (code & 1) {
          out.fill(x, y, n, r.u8(p++))
        } else {
          out.copy(x, y, n, b, p)
          p += n
        }
        x += n
      }
      if (p !== end || x !== right) throw new Error(`picture: row ${y}: a part does not fit`)
    }
  }
  return out.shape()
}
