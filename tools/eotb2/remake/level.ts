/**
 * A fresh entry of an EOB2 level's first sub-level, as `START.EXE`'s loader (file-image 0x6B0E5) leaves it: walls,
 * square flags, script offsets and the wall tables, from the unpacked `.INF` and the `.MAZ`. Compared with the
 * loader's own result for every level (`../rules_oracle/level.py`). Not loaded: monsters (the loader also counts them
 * into the low three bits of the square flags), items, decorations, door pictures, timers, later sub-levels.
 */
import { parseInfLevelData, type InfLevelData } from '../decode-inf.ts';
import { B, type Game2 } from './rules.ts';

/** how many sub-levels a level's `.INF` chains: the word at 2 leads to the next, measured from byte 2 */
export function subLevels(inf: Uint8Array): number[] {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const at = [2];
  while (at.length < 4) {
    const next = 2 + u16(at[at.length - 1]!);
    if (next >= u16(0) || inf[next + 2] !== 0xec) break;
    at.push(next);
  }
  return at;
}

/** the part of the file the program keeps as the level's script data (0x6B0E5): behind the monsters, to the square list */
export function scriptData(inf: Uint8Array): Uint8Array {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const s = u16(0);
  let p = s + 3;
  if (inf[s + 2] === 0xec) {
    while (p < inf.length && inf[p] !== 0xff) p += 2;
    p += 1 + 30 * 14;
  }
  return inf.subarray(p, u16(s));
}

export function loadLevel2(g: Game2, level: number, inf: Uint8Array, maz: Uint8Array, sub = 0, walls?: Uint8Array): InfLevelData {
  const u16 = (o: number) => inf[o]! | (inf[o + 1]! << 8);
  const at = subLevels(inf)[sub];
  if (at === undefined) throw new Error(`level ${level} has no sub-level ${sub}`);
  const own = inf.subarray(at - 2);                              // the sub-level's header at the place of the first
  const head = parseInfLevelData(own);
  g.w16(B.level, level);
  g.w16(B.sub, sub);
  g.script = scriptData(inf);
  // the maze's six header bytes land in block 0 first; its walls then replace the first four
  g.d.fill(0, B.blocks, B.blocks + 0x2800);
  g.d.set(maz.subarray(0, 6), B.blocks);
  for (let b = 0; b < 1024; b++) g.d.set(walls ? walls.subarray(4 * b, 4 * b + 4) : maz.subarray(6 + 4 * b, 10 + 4 * b), g.block(b));
  doorWalls(g, own);
  for (const m of head.wallMappings) {                            // 0x69AB8
    const w = m.wallIndex;
    g.w8(B.wallVmp + w, m.vmpIndex);
    g.w8(B.wallSpecial + w, m.specialType);
    g.w8(B.wallFlags + w, m.flags ^ 4);
  }
  g.d.fill(0, B.doors, B.doors + 9);
  g.d.fill(0, B.force, B.force + 30);
  // the square list that closes the script: block, flags (ORed), script offset
  let p = u16(u16(0));
  const count = u16(p);
  p += 2;
  for (let i = 0; i < count; i++, p += 6) {
    const at = g.block(u16(p));
    g.w16(at + 4, g.u16(at + 4) | u16(p + 2));
    g.w16(at + 8, u16(p + 4));
  }
  return head;
}

/**
 * The level's two door entries, behind the three or four names of the header. Each sets (tag 0xEA) or clears (0xEC)
 * bit 1 of the flags of its door's eight walls (0x6AB09), before the wall mappings are applied.
 */
function doorWalls(g: Game2, inf: Uint8Array): void {
  let p = 5 + 13 + 13;                                            // behind the maze and wall set names
  if (inf[p++] !== 0xff) p += 13;                                 // a palette of its own
  p += 13;                                                        // the sound set
  for (let i = 0; i < 2; i++) {
    const tag = inf[p]!;
    if (tag !== 0xec && tag !== 0xea) { p += 1; continue; }
    const first = 10 * ((inf[p + 14]! << 24) >> 24) + 3;
    for (let k = 0; k < 9; k++) {
      if (k === 4) continue;
      const a = B.wallFlags + first + k;
      g.w8(a, tag === 0xea ? g.u8(a) | 2 : g.u8(a) & 0xfd);
    }
    p += 1 + 0x10 + 3 * 8 + 2 * 12;                               // name, number, three shapes, two buttons
  }
}

/** what `rules_oracle/level.py` hashes, from the data segment */
export function regions(g: Game2): Record<string, Uint8Array> {
  const each = (f: (at: number) => number[]) => Uint8Array.from(Array.from({ length: 1024 }, (_, b) => f(g.block(b))).flat());
  return {
    walls: each(at => [g.u8(at), g.u8(at + 1), g.u8(at + 2), g.u8(at + 3)]),
    flags: each(at => [g.u8(at + 4) & 0xf8, g.u8(at + 5)]),
    script: each(at => [g.u8(at + 8), g.u8(at + 9)]),
    wallVmp: g.d.slice(B.wallVmp, B.wallVmp + 80),
    wallSpecial: g.d.slice(B.wallSpecial, B.wallSpecial + 80),
    wallFlags: g.d.slice(B.wallFlags, B.wallFlags + 80),
  };
}
