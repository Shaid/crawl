/**
 * Eye of the Beholder II level files `LEVELn.INF`: what the walker's export needs from them. Our own code, from the
 * files (DOS and Amiga share the layout); the wall record is the one the first game's level entry reads
 * (`tools/eotb/level.ts`).
 *
 * Packed file: u16, u16 compression (4 = LCW), u32 unpacked size, u16 palette size, palette, stream.
 * Unpacked, little-endian: u16, u16, then the first sub-level: a byte 0xEC, the maze file name (13 bytes), the wall
 * set name (13), one byte that is 0xFF or else followed by a second wall set name (13), the sound set name (13), door
 * and monster data, and the list of wall records: 0xEC, u16 count, records. A record that starts with 0xEC is a
 * decoration load (picture name and table name, 13 bytes each) and applies to the mappings behind it; any other first
 * byte (0xFB in the files) is followed by five: wall, view map type, decoration (0xFF = none), special type, flags.
 *
 * The door and monster data in front of the list are not walked. The list is found as the first 0xEC whose count is
 * followed by exactly that many well-formed records, the first of them a decoration load.
 */
import { decompressLCW } from '../eotb/lcw.ts';

const NAME = 13;
const MARK = 0xec;
const MAPPING = 0xfb;
const HEADER_AT = 4;

export interface InfHeader {
  mazStem: string;
  wallSetStem: string;
  secondWallSetStem?: string;
}

export function decompressInf(data: Uint8Array): Uint8Array {
  const u16 = (o: number) => data[o]! | (data[o + 1]! << 8);
  const type = u16(2);
  if (type !== 4) throw new Error(`decompressInf: compression type ${type}, only 4 (LCW) is known`);
  const size = (u16(4) | (u16(6) << 16)) >>> 0;
  const out = decompressLCW(data.subarray(10 + u16(8)), size);
  if (out.length !== size) throw new Error(`decompressInf: unpacked ${out.length} bytes, the header says ${size}`);
  return out;
}

/** a NUL-terminated name in a 13-byte field (the rest of the field is not cleared) */
function name(buf: Uint8Array, at: number): string {
  if (at + NAME > buf.length) throw new Error('INF: the file ends inside a name');
  const field = buf.subarray(at, at + NAME);
  const nul = field.indexOf(0);
  return String.fromCharCode(...(nul < 0 ? field : field.subarray(0, nul)));
}

/** the header of the unpacked file and the offset behind the sound set name */
function header(buf: Uint8Array): { header: InfHeader; soundFile: string; end: number } {
  if (buf[HEADER_AT] !== MARK) throw new Error('INF: no level header');
  let at = HEADER_AT + 1;
  const next = () => {
    const s = name(buf, at);
    at += NAME;
    return s;
  };
  const out: InfHeader = { mazStem: next(), wallSetStem: next() };
  if (buf[at++] !== 0xff) out.secondWallSetStem = next();
  const soundFile = next();
  if (!/\.maz$/i.test(out.mazStem) || !out.wallSetStem) throw new Error('INF: the header does not name a maze and a wall set');
  return { header: out, soundFile, end: at };
}

export function decodeInf(data: Uint8Array): InfHeader {
  return header(decompressInf(data)).header;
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
export interface InfLevelData extends InfHeader {
  soundFile: string;
  wallMappings: WallMappingOverride[];
  decorationLoads: DecorationLoadRecord[];
  records: InfRecord[];
}

/** the record list whose 0xEC is at `at`, or null if there is none there */
function recordsAt(buf: Uint8Array, at: number): InfRecord[] | null {
  if (buf[at] !== MARK || at + 3 > buf.length) return null;
  const count = buf[at + 1]! | (buf[at + 2]! << 8);
  let p = at + 3;
  if (!count || buf[p] !== MARK) return null;
  const records: InfRecord[] = [];
  while (records.length < count) {
    if (buf[p] === MARK) {
      if (p + 1 + 2 * NAME > buf.length) return null;
      const record = { cpsFile: name(buf, p + 1), decFile: name(buf, p + 1 + NAME) };
      if (!/\.(dec|dat)$/i.test(record.decFile)) return null;
      records.push({ kind: 'decoration-load', record });
      p += 1 + 2 * NAME;
    } else {
      if (buf[p] !== MAPPING || p + 6 > buf.length) return null;
      const record = {
        wallIndex: buf[p + 1]!, vmpIndex: buf[p + 2]!, decIndex: (buf[p + 3]! << 24) >> 24,
        specialType: buf[p + 4]!, flags: buf[p + 5]!,
      };
      records.push({ kind: 'wall-mapping', record });
      p += 6;
    }
  }
  return records;
}

export function parseInfLevelData(decompressed: Uint8Array): InfLevelData {
  const { header: head, soundFile, end } = header(decompressed);
  for (let at = end; at < decompressed.length; at++) {
    const records = recordsAt(decompressed, at);
    if (!records) continue;
    return {
      ...head,
      soundFile,
      wallMappings: records.flatMap(r => (r.kind === 'wall-mapping' ? [r.record] : [])),
      decorationLoads: records.flatMap(r => (r.kind === 'decoration-load' ? [r.record] : [])),
      records,
    };
  }
  throw new Error('parseInfLevelData: no wall record list found');
}

/** the same from the packed file */
export function parseInf(infData: Uint8Array): InfLevelData {
  return parseInfLevelData(decompressInf(infData));
}

/**
 * Wall byte of the maze -> view map type: the values `START.EXE` starts with (DS:2178, the same as the first game's),
 * then the level's records in order.
 */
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

/** wall byte -> its decoration and the files loaded last before the record; a record without one adds nothing */
export function resolveWallDecorationAssignments(infData: Uint8Array): Map<number, WallDecorationAssignment> {
  const out = new Map<number, WallDecorationAssignment>();
  let files: DecorationLoadRecord | undefined;
  for (const r of parseInf(infData).records) {
    if (r.kind === 'decoration-load') files = r.record;
    else if (files && r.record.decIndex !== -1) out.set(r.record.wallIndex, { ...files, decIndex: r.record.decIndex });
  }
  return out;
}
