/**
 * The monsters in the indoor view: which are seen and how many are engaged (`OV4+0x8AEE`) and their part of the four
 * draw layers, with the splats of a hit or a miss. Verified under Unicorn (rules_oracle/rules10.py,
 * __tests__/objects.test.ts). The spot constants are read off the four layer routines.
 */
import { g, type Mem } from './rules-mem';
import { MONSTER_PLACES, type MonsterPlace } from './monster-tables';
import type { Writer } from './objects';

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const word = (m: Mem, base: number, i: number) => m.r16(g(base) + 2 * i);

/** the flags `OV4+0x8AEE` clears: every slot, then the three engaged ones (`A4+0x1F73` first, `A4-0x1BA`, `A4-0x1B9`) */
const SLOTS = [...Array.from({ length: 0x3264 - 0x324e + 1 }, (_, i) => 0x324e + i), -0x1b9, -0x1ba, 0x1f73];

function slotFor(m: Mem, p: MonsterPlace, seen: () => void): number | null {
  for (let n = p.root; n >= 0;) {
    const node = p.nodes[n]!;
    if ('set' in node) return node.set;
    if ('mark' in node) { seen(); n = node.mark; continue; }
    n = node.f.reduce((all, f) => all & u8(m, f), 0xff) ? node.t : node.e;
  }
  return null;
}

/** `OV4+0x8AEE`: mark every monster in a cell of the view as seen and give it a slot (flag = index + 1) */
export function monstersSeen(m: Mem): void {
  for (const d of SLOTS) m.w8(g(d), 0);
  const x = u8(m, -0x1667), y = u8(m, -0x1666), f = u8(m, -0x1668) * 0x2e;
  for (let i = 0; i < u8(m, 0x1f72); i++) {
    for (const p of MONSTER_PLACES) {
      if (((y + s8(u8(m, -0x252c + f + p.at))) >>> 0) !== word(m, 0xdee, i)) continue;
      if (((x + s8(u8(m, -0x25e4 + f + p.at))) >>> 0) !== word(m, 0xf42, i)) continue;
      const flag = slotFor(m, p, () => m.w16(g(0x133e) + 2 * i, 1));
      if (flag !== null) m.w8(g(flag), i + 1);
    }
  }
}

/** a column: `x`, or `x2` when flag `set` (0 = no condition) is on and flag `clear` is off */
type Column = readonly [x: number, x2: number, set: number, clear: number];
const at = (x: number): Column => [x, x, 0, 0];
const unless = (clear: number, x2: number, x: number): Column => [x, x2, 0, clear];
const when = (set: number, clear: number, x2: number, x: number): Column => [x, x2, set, clear];

export interface MonsterSpot {
  flag: number; counter: number; x: Column; y: number; bits: number;
  /** splat number (counter `A4+0x1E8C + n`), its own column base, and the offsets of the miss and hit pictures from it */
  splat?: { n: number; base: Column; miss: readonly [dx: number, y: number]; hit: readonly [dx: number, y: number]; bits: number; table?: { pick: number; hitBits: number } };
}

const A = -0x332b, B = -0x332a, C = -0x3329;
const spot = (flag: number, counter: number, x: Column, y: number, bits: number, splat?: MonsterSpot['splat']): MonsterSpot => ({ flag, counter, x, y, bits, ...(splat ? { splat } : {}) });
/** a splat at its column's base: the miss picture `dx` right of it, the hit picture `hitDx` */
const plain = (n: number, base: Column, dx: number, hitDx: number, y: number, hitY: number, bits: number): MonsterSpot['splat'] => ({ n, base, miss: [dx, y], hit: [hitDx, hitY], bits });
const thrown = (n: number, base: Column, dx: number, hitDx: number, pick: number, hitBits: number): MonsterSpot['splat'] => ({ n, base, miss: [dx, 0x2b], hit: [hitDx, 0x35], bits: 0, table: { pick, hitBits } });

const c3264 = when(0x3259, 0x3252, 0x55, 0x32), c3259 = unless(0x3252, 0x0c, 0x05), c325e = when(0x3255, 0x3250, 0x6b, 0x5e), c3255 = unless(0x3250, 0x52, 0x4f);
const c3261 = when(0x3258, 0x3251, 0x60, 0x47), c3258 = unless(0x3251, 0x30, 0x2e), c1f73 = when(-0x1ba, -0x1b9, 0x48, 0x1c);

export const FAR_MONSTERS: readonly MonsterSpot[] = [
  spot(0x325d, B, when(0x3254, 0x324f, 0x35, 0x29), 0x3a, 0x300),
  spot(0x3254, A, unless(0x324f, 0x1c, 0x17), 0x3a, 0x300),
  spot(0x324f, C, at(0x35), 0x3a, 0x300),
  spot(0x325c, A, when(0x3253, 0x324e, 0x86, 0x92), 0x3a, 0x300),
  spot(0x3253, B, unless(0x324e, 0x9f, 0x86), 0x3a, 0x300),
  spot(0x324e, C, at(0xa4), 0x3a, 0x300),
  spot(0x325b, C, at(0x05), 0x3a, 0x302),
  spot(0x325a, A, at(0xb7), 0x3a, 0x302),
  spot(0x325e, B, c325e, 0x3a, 0x300, plain(9, c325e, 0x12, 0x0f, 0x42, 0x4a, 0x300)),
  spot(0x3255, A, c3255, 0x3a, 0x300, plain(10, c3255, 0x12, 0x0f, 0x42, 0x4a, 0x300)),
  spot(0x3250, C, at(0x6d), 0x3a, 0x300, plain(11, at(0x6d), 0x1a, 0x1a, 0x42, 0x46, 0x300)),
];
export const MID_MONSTERS: readonly MonsterSpot[] = [
  spot(0x3260, C, at(0x14), 0x30, 0x200),
  spot(0x3257, A, at(-0x0a), 0x30, 0x202),
  spot(0x325f, A, at(0x7a), 0x30, 0x200),
  spot(0x3256, C, at(0xa0), 0x30, 0x202),
  spot(0x3261, B, c3261, 0x30, 0x200, plain(6, c3261, 0x23, 0x23, 0x3f, 0x4e, 0x200)),
  spot(0x3258, A, c3258, 0x30, 0x200, plain(7, c3258, 0x23, 0x23, 0x3f, 0x4e, 0x200)),
  spot(0x3251, C, at(0x61), 0x30, 0x202, plain(8, at(0x61), 0x35, 0x35, 0x3f, 0x4e, 0x200)),
];
export const NEAR_MONSTERS: readonly MonsterSpot[] = [
  spot(0x3263, C, at(-0x1f), 0x2b, 0x102),
  spot(0x3262, A, at(0x83), 0x2b, 0x102),
  spot(0x3264, B, c3264, 0x2b, 0x100, plain(3, c3264, 0x32, 0x32, 0x3f, 0x4c, 0x100)),
  spot(0x3259, A, c3259, 0x2b, 0x100, plain(4, c3259, 0x32, 0x32, 0x3f, 0x4c, 0x100)),
  spot(0x3252, C, at(0x5c), 0x2b, 0x100, plain(5, at(0x5c), 0x48, 0x52, 0x3f, 0x4c, 0x100)),
];
export const HERE_MONSTERS: readonly MonsterSpot[] = [
  spot(-0x1ba, A, unless(-0x1b9, -0x11, -0x24), 0x2b, 2, thrown(1, unless(-0x1b9, -0x0d, -0x20), 0, 0x0a, 0x7126, 0x710e)),
  spot(-0x1b9, C, at(0x5c), 0x2b, 2, thrown(2, at(0), 0x58, 0x62, 0x7128, 0x7110)),
  spot(0x1f73, B, c1f73, 0x2b, 0, thrown(0, c1f73, 0, 0x0a, 0x7124, 0x710c)),
];

const column = (m: Mem, [x, x2, set, clear]: Column) => ((!set || u8(m, set)) && clear && !u8(m, clear) ? x2 : x);

/** the monsters of one layer, appended after its objects; ends the layer */
export function monsterLayer(m: Mem, list: Writer, spots: readonly MonsterSpot[]): void {
  const put = (x: number, y: number, flags: number, frame: number) => { list.word(x); list.word(y); list.word(flags); list.word(frame); };
  for (const s of spots) {
    const n = u8(m, s.flag);
    if (!n) continue;
    const i = n - 1, moves = u8(m, -0x3d93 + word(m, 0x173a, i)) !== 0;
    const ox = moves ? s8(u8(m, -0x334f + s8(u8(m, s.counter)))) : 0, oy = moves ? s8(u8(m, -0x333d + s8(u8(m, s.counter)))) : 0;
    list.word(0xffff);
    list.long(m.r32(g(0xc5e) + 4 * word(m, 0x11ea, i)));
    put(ox + column(m, s.x), oy + s.y, m.r16(g(-0x35a8)) | s.bits, u8(m, -0x3328 + word(m, 0x1096, i)));
    const k = s.splat;
    if (k && u8(m, 0x1e8c + k.n)) {
      m.w8(g(0x1e8c + k.n), u8(m, 0x1e8c + k.n) - 1);
      list.word(0xffff);
      list.long(m.r32(g(0xcaa)));
      const base = column(m, k.base), miss = u8(m, 0x713c + k.n), hit = u8(m, 0x1e98 + k.n);
      if (k.table) {
        const t = () => m.r16(g(k.table!.pick)), dx = () => s8(u8(m, -0x21a4 + t())), dy = () => s8(u8(m, -0x21a0 + t()));
        const bits = (i: number) => m.r16(g(-0x21ac) + 2 * i);
        if (miss) put(base + k.miss[0] + dx(), k.miss[1] + dy(), bits(t()), miss - 1);
        if (hit) put(base + k.hit[0] + dx(), k.hit[1] + dy(), bits(m.r16(g(k.table.hitBits))), hit);
      } else {
        if (miss) put(base + k.miss[0], k.miss[1], k.bits, miss - 1);
        if (hit) put(base + k.hit[0], k.hit[1], k.bits, hit);
      }
    }
    m.w16(g(-0x35a8), 0x80);
  }
  m.w16(g(-0x35a8), 0);
}
