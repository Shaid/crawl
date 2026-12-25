/**
 * Eye of the Beholder level files `LEVELn.INF`: what the walker's export needs from them. Our own code, from the files
 * and from the game's own level entry as ported in `level.ts` (65e5:0a7c and 65e5:01c8 in `EOB.EXE`); the Amiga files
 * share the layout.
 *
 * Packed file: u16, u16 compression (4 = LCW), u32 unpacked size, u16 palette size, palette, stream.
 * Unpacked, little-endian: u16 offset of the trigger list; maze name (12), wall set name (12), 12 more bytes; 4 door
 * shape bytes; 5 bytes of level settings; two monster shape slots (u8, name of 12); monster timers as byte pairs up to
 * 0xFF; 30 monsters of 14 bytes; u16 record count; the records. A record that starts with 0xEC is a decoration load
 * (picture name and table name, 12 bytes each) and applies to the wall mappings behind it; any other first byte is
 * followed by five: wall, view map type, decoration (0xFF = none), special type, flags.
 */
import { decompressLCW } from './lcw.ts';

const WALL_SETS = ['BRICK', 'BLUE', 'DROW', 'GREEN', 'XANATHA'] as const;
export type WallSet = (typeof WALL_SETS)[number];

export function decompressInf(infData: Uint8Array): Uint8Array {
  const u16 = (o: number) => infData[o]! | (infData[o + 1]! << 8);
  const type = u16(2);
  if (type !== 4) throw new Error(`decompressInf: compression type ${type}, only 4 (LCW) is known`);
  const size = (u16(4) | (u16(6) << 16)) >>> 0;
  const out = decompressLCW(infData.subarray(10 + u16(8)), size);
  if (out.length !== size) throw new Error(`decompressInf: unpacked ${out.length} bytes, the header says ${size}`);
  return out;
}

export interface WallMappingOverride {
  wallIndex: number;
  vmpIndex: number;
  /** first record of the decoration table, -1 = none */
  decIndex: number;
  specialType: number;
  flags: number;
}
export interface DecorationLoadRecord {
  cpsFile: string;
  decFile: string;
}
export type InfRecord =
  | { kind: 'decoration-load'; record: DecorationLoadRecord }
  | { kind: 'wall-mapping'; record: WallMappingOverride };
export interface InfLevelData {
  mazeName: string;
  wallSetName: string;
  monsterShapes: Array<{ compressionOrType: number; name: string | null }>;
  wallMappings: WallMappingOverride[];
  decorationLoads: DecorationLoadRecord[];
  records: InfRecord[];
}

/** `buf` is the unpacked file */
export function parseInfLevelData(buf: Uint8Array): InfLevelData {
  let p = 2;
  const u8 = () => {
    if (p >= buf.length) throw new Error('parseInfLevelData: the file ends inside the level data');
    return buf[p++]!;
  };
  const name = () => {
    const field = buf.subarray(p, p + 12);
    p += 12;
    const nul = field.indexOf(0);
    return String.fromCharCode(...(nul < 0 ? field : field.subarray(0, nul)));
  };
  const mazeName = name();
  const wallSetName = name();
  p += 12 + 4 + 5;
  const monsterShapes = [0, 1].map(() => {
    const compressionOrType = u8();
    const shape = name();
    return { compressionOrType, name: compressionOrType === 0xff ? null : shape };
  });
  while (u8() !== 0xff) u8();
  p += 30 * 14;

  const wallMappings: WallMappingOverride[] = [];
  const decorationLoads: DecorationLoadRecord[] = [];
  const records: InfRecord[] = [];
  for (let n = u8() | (u8() << 8); n > 0; n--) {
    if (u8() === 0xec) {
      const record = { cpsFile: name(), decFile: name() };
      decorationLoads.push(record);
      records.push({ kind: 'decoration-load', record });
      continue;
    }
    const wallIndex = u8();
    const vmpIndex = u8();
    const dec = u8();
    const record = { wallIndex, vmpIndex, decIndex: (dec << 24) >> 24, specialType: u8(), flags: u8() };
    wallMappings.push(record);
    records.push({ kind: 'wall-mapping', record });
  }
  return { mazeName, wallSetName, monsterShapes, wallMappings, decorationLoads, records };
}

/** the same from the packed file */
export function parseInf(infData: Uint8Array): InfLevelData {
  return parseInfLevelData(decompressInf(infData));
}

/** wall byte of the maze -> view map type: the values before the level's records, then the records in order */
export function buildWallTypeMap(infData: Uint8Array): Uint8Array {
  const map = new Uint8Array(256);
  map.set([0, 1, 2]);
  map.fill(3, 3, 23);
  map[23] = 4;
  map[24] = 5;
  for (const m of parseInf(infData).wallMappings) map[m.wallIndex] = m.vmpIndex;
  return map;
}

export interface WallDecorationAssignment {
  cpsFile: string;
  decFile: string;
  decIndex: number;
}

/**
 * Wall byte -> its decoration and the files loaded last before the record. A record without a decoration adds nothing
 * and leaves an earlier entry in place (the game clears it there; no level file of the two releases does that).
 */
export function resolveWallDecorationAssignments(infData: Uint8Array): Map<number, WallDecorationAssignment> {
  const out = new Map<number, WallDecorationAssignment>();
  let files: DecorationLoadRecord | undefined;
  for (const r of parseInf(infData).records) {
    if (r.kind === 'decoration-load') files = r.record;
    else if (files && r.record.decIndex !== -1) out.set(r.record.wallIndex, { ...files, decIndex: r.record.decIndex });
  }
  return out;
}

export function findWallSet(infData: Uint8Array): WallSet {
  const { wallSetName } = parseInf(infData);
  const upper = wallSetName.toUpperCase();
  const found = WALL_SETS.find(s => s === upper);
  if (!found) throw new Error(`findWallSet: "${wallSetName}" is not one of ${WALL_SETS.join('/')}`);
  return found;
}
