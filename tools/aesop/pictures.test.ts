import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeOldShape, decodeVfxShape, type Shape } from './pictures'

const u16 = (v: number) => [v & 255, v >> 8]
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)]

/** A shape table of made-up shapes: [width, height, row codes]. */
function table(...shapes: [number, number, number[]][]): Uint8Array {
  const dir: number[] = []
  const body: number[] = []
  for (const [w, h, codes] of shapes) {
    dir.push(...u32(8 + 8 * shapes.length + body.length), ...u32(0))
    body.push(...u16(h - 1), ...u16(w - 1), ...new Array<number>(20).fill(0), ...codes)
  }
  return Uint8Array.from([0x31, 0x2e, 0x31, 0x30, ...u32(shapes.length), ...dir, ...body])
}

/** A picture list of made-up pictures: [width, height, rows]. */
function list(...pictures: [number, number, number[]][]): Uint8Array {
  const head = 6 + 4 * pictures.length
  const dir: number[] = []
  const body: number[] = []
  for (const [w, h, rows] of pictures) {
    dir.push(...u32(head + body.length))
    body.push(...u16(w), ...u16(h), ...rows)
  }
  return Uint8Array.from([...u32(head + body.length), ...u16(pictures.length), ...dir, ...body])
}

const plain = (s: Shape) => [s.w, s.h, [...s.pixels], [...s.mask]]

describe('shape tables', () => {
  it('reads every code', () => {
    const b = table([1, 1, [2, 9, 0]], [5, 3, [1, 2, 4, 7, 0, 0, 7, 1, 0, 3, 1, 1, 3, 8, 0]])
    expect(plain(decodeVfxShape(b, 0))).toEqual([1, 1, [9], [1]])
    expect(plain(decodeVfxShape(b, 1))).toEqual([
      5, 3,
      [0, 0, 7, 7, 0, 0, 0, 0, 0, 0, 1, 0, 3, 0, 8],
      [0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 1],
    ])
  })
  it('reads a view that does not start at its buffer', () => {
    const b = table([1, 1, [2, 9, 0]])
    const big = new Uint8Array(b.length + 3)
    big.set(b, 3)
    expect(plain(decodeVfxShape(big.subarray(3), 0))).toEqual([1, 1, [9], [1]])
  })
  it('refuses bad data', () => {
    const good = table([2, 1, [4, 7, 0]])
    expect(() => decodeVfxShape(good, 1)).toThrow()
    expect(() => decodeVfxShape(good, -1)).toThrow()
    expect(() => decodeVfxShape(good.subarray(0, good.length - 1), 0)).toThrow()
    expect(() => decodeVfxShape(table([2, 1, [6, 7, 0]]), 0)).toThrow()
    expect(() => decodeVfxShape(table([2, 1, [5, 7]]), 0)).toThrow()
    expect(() => decodeVfxShape(Uint8Array.from([0, ...good.subarray(1)]), 0)).toThrow()
  })
})

describe('older row format', () => {
  it('reads every code, left-out rows and several parts', () => {
    const rows = [
      0, ...u16(0), 2, 3, 2, 5, 0, ...u16(0x8003), 2, 2, 3, 6, // as they follow; repeated
      2, ...u16(0x8001), 3, 4, 0, 4, 3, 9, // both in one part
      255,
    ]
    const b = list([1, 1, [0, ...u16(0x8000), 1, 2, 1, 8, 255]], [5, 3, rows])
    expect(plain(decodeOldShape(b, 0))).toEqual([1, 1, [8], [1]])
    expect(plain(decodeOldShape(b, 1))).toEqual([
      5, 3,
      [5, 0, 0, 6, 6, 0, 0, 0, 0, 0, 0, 4, 9, 9, 0],
      [1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0],
    ])
  })
  it('refuses bad data', () => {
    const one = (rows: number[], w = 2, h = 1) => () => decodeOldShape(list([w, h, rows]), 0)
    const part = [...u16(0x8000), 2, 2, 3, 7]
    expect(one([0, ...part, 255])).not.toThrow()
    expect(one([0, ...part])).toThrow() // no end
    expect(one([1, ...part, 255])).toThrow() // no such row
    expect(one([0, ...part, 255], 1)).toThrow() // too wide
    expect(one([0, ...u16(0x8000), 1, 2, 3, 7, 255])).toThrow() // count of pixels wrong
    expect(one([0, ...u16(0x8000), 2, 1, 3, 7, 255])).toThrow() // count of bytes wrong
    expect(one([255], 0)).toThrow()
    expect(() => decodeOldShape(list([2, 1, [255]]), 1)).toThrow()
    expect(() => decodeOldShape(new Uint8Array(20), 0)).toThrow()
    expect(() => decodeOldShape(new Uint8Array(3), 0)).toThrow()
  })
})

// One line a resource that holds pictures: offset, size, count, digest over size, pixels and mask of each picture.
const PYTHON = `
import sys, struct, hashlib
sys.path.insert(0, sys.argv[1])
from aesoplib import res, bitmap
r = res.load(sys.argv[2])
for slot, e in r.entries.items():
    b = r.resource_bytes(slot)
    h = hashlib.sha256()
    if b[:4] == bitmap.VFX_ID:
        kind, n = 'vfx', bitmap.vfx_shape_count(b)
        for i in range(n):
            s = bitmap.decode_vfx_shape(b, 8, i)
            h.update(struct.pack('<2I', s['width'], s['height']) + s['pixels'] + s['mask'])
    else:
        try:
            starts = bitmap._picture_offsets(b, 0)
            sizes = [struct.unpack_from('<2H', b, s) for s in starts]
            bitmap.decode_all_subbitmaps(b)
        except ValueError:
            print(e.offset, e.size, 'none', 0, '-')
            continue
        kind, n = 'old', len(starts)
        for s, (w, height) in zip(starts, sizes):
            pixels, mask, _ = bitmap._rows(b, s + 4, w, height)
            h.update(struct.pack('<2I', w, height) + pixels + mask)
    print(e.offset, e.size, kind, n, h.hexdigest())
`

const ROOT = join(import.meta.dirname, '../..')
const FILES: [string, string, number, number][] = [
  ['data/eotb3/dosvga/EYE.RES', 'vfx', 312, 3528],
  ['data/dungeonhack/dosvga/HACK.RES', 'old', 632, 0],
]

describe('the same pictures as scripts/aesoplib', () => {
  for (const [name, kind, resources, pictures] of FILES) {
    const path = join(ROOT, name)
    it.skipIf(!existsSync(path))(name, { timeout: 60_000 }, () => {
      const out = execFileSync('python3', ['-B', '-c', PYTHON, join(ROOT, 'scripts'), path], {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      })
      const file = new Uint8Array(readFileSync(path))
      const wrong: string[] = []
      let holding = 0
      let compared = 0
      for (const line of out.trim().split('\n')) {
        const [offset, size, what, count, digest] = line.split(' ')
        const b = file.subarray(Number(offset), Number(offset) + Number(size))
        if (what === 'none') {
          // Python finds no picture list here, so neither may we
          let read = true
          try {
            for (let i = 0; i < (b[4] ?? 0) + (b[5] ?? 0) * 256 || i === 0; i++) decodeOldShape(b, i)
          } catch {
            read = false
          }
          if (read) wrong.push(line)
          continue
        }
        const h = createHash('sha256')
        for (let i = 0; i < Number(count); i++) {
          const s = what === 'vfx' ? decodeVfxShape(b, i) : decodeOldShape(b, i)
          h.update(Uint8Array.from([...u32(s.w), ...u32(s.h)])).update(s.pixels).update(s.mask)
          compared++
        }
        if (what === kind) holding++
        if (h.digest('hex') !== digest) wrong.push(line)
      }
      expect(wrong).toEqual([])
      expect(holding).toBe(resources)
      if (pictures) expect(compared).toBe(pictures)
      else expect(compared).toBeGreaterThan(resources)
      console.log(`${name}: ${holding} resources, ${compared} pictures`)
    })
  }
})
