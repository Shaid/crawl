/**
 * Pool of Radiance (Amiga): `.dax` archives.
 *
 * Written from the game's program (`program`; image addresses with the first
 * hunk at 0x10000): the directory reader 0x23B80 / 0x23BF4 and the unpacker
 * 0x51256. Format page: docs/goldbox-scripts-and-dax.md. All numbers are
 * big-endian.
 */

export interface DaxEntry {
  indexID: number;
  /** from the end of the directory */
  dataOffset: number;
  compressedLength: number;
  decompressedLength: number;
}

const ENTRY_SIZE = 10;

const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

/** `headerSize` is the file's first word: the entries' bytes, without the word itself. */
export function readDaxDirectory(data: Uint8Array): { headerSize: number; entries: DaxEntry[] } {
  if (data.length < 2) throw new Error('dax: no directory');
  const v = view(data);
  const headerSize = v.getUint16(0);
  if (headerSize + 2 > data.length || headerSize % ENTRY_SIZE) throw new Error(`dax: bad directory size ${headerSize}`);
  const entries: DaxEntry[] = [];
  for (let at = 2; at < headerSize + 2; at += ENTRY_SIZE) {
    entries.push({
      indexID: v.getUint16(at),
      dataOffset: v.getUint32(at + 2),
      compressedLength: v.getUint16(at + 6),
      decompressedLength: v.getUint16(at + 8),
    });
  }
  return { headerSize, entries };
}

/**
 * The unpacker. It works from the end to the start on both sides: the last long
 * is the unpacked size, the one before it the checksum, then come longs of bits,
 * lowest bit first. The first of them is only partly filled: its highest set
 * bit ends it.
 */
function unpack(src: Uint8Array): Uint8Array {
  const v = view(src);
  let at = src.length;
  const long = () => {
    at -= 4;
    if (at < 0) throw new Error('dax: packed data ends too early');
    return v.getUint32(at);
  };
  const size = long();
  if (size > 0xffff) throw new Error(`dax: bad unpacked size ${size}`);
  let check = long();
  let bits = long();
  check ^= bits;

  const bit = () => {
    let out = bits & 1;
    bits >>>= 1;
    if (bits === 0) {
      // what went out was the end mark
      bits = long();
      check ^= bits;
      out = bits & 1;
      bits = ((bits >>> 1) | 0x80000000) >>> 0;
    }
    return out;
  };
  const number = (n: number) => {
    let x = 0;
    while (n--) x = (x << 1) | bit();
    return x;
  };

  const out = new Uint8Array(size);
  let to = size;
  const put = (b: number) => {
    if (to === 0) throw new Error('dax: unpacked data is too long');
    out[--to] = b;
  };
  const literals = (n: number) => { while (n--) put(number(8)); };
  /** copy from bytes already written, which lie behind the write position */
  const copy = (n: number, offsetBits: number) => {
    const offset = number(offsetBits);
    while (n--) {
      const from = to - 1 + offset;
      if (offset === 0 || from >= size) throw new Error('dax: copy from outside the data');
      put(out[from]);
    }
  };

  while (to > 0) {
    if (!bit()) {
      if (bit()) copy(2, 8);
      else literals(number(3) + 1);
      continue;
    }
    const kind = number(2);
    if (kind < 2) copy(kind + 3, kind + 9);
    else if (kind === 2) copy(number(8) + 1, 12);
    else literals(number(8) + 9);
  }
  if (check !== 0) throw new Error('dax: bad checksum');
  return out;
}

/** Unpack one entry; throws on a bad checksum or size. */
export function decompressDaxEntry(fileData: Uint8Array, entry: DaxEntry): Uint8Array {
  const { headerSize } = readDaxDirectory(fileData);
  const start = 2 + headerSize + entry.dataOffset;
  const end = start + entry.compressedLength;
  if (end > fileData.length) throw new Error(`dax: entry ${entry.indexID} runs past the file`);
  const data = unpack(fileData.subarray(start, end));
  if (data.length !== entry.decompressedLength) {
    throw new Error(`dax: entry ${entry.indexID} has ${data.length} bytes, the directory says ${entry.decompressedLength}`);
  }
  return data;
}

export function decodeDaxFile(fileData: Uint8Array): Array<{ entry: DaxEntry; data: Uint8Array }> {
  return readDaxDirectory(fileData).entries.map((entry) => ({ entry, data: decompressDaxEntry(fileData, entry) }));
}
