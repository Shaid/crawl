/**
 * The `.mx` sound files (magic `MXTX`), as the program's loader `R+0x52C4` reads them. Big-endian; counts are exact.
 * Header: tempo word, flags word (bit 0 = the audio filter word, bit 1 = `looped`, bit 15 = a 256-byte note follows),
 * track count, then each track as a long count of 6-byte events and the events; then the instrument count and each
 * instrument: ten header words, two envelopes of 4-byte points, and one sample for each octave (the lengths double).
 */
export interface MxSample { oneShot: number; repeat: number; data: Uint8Array }
export interface MxInstrument { slot: number; w1: number; w2: number; envA: Uint8Array; envB: Uint8Array; octaves: MxSample[] }
export interface MxFile { tempo: number; flags: number; tracks: Uint8Array[]; instruments: MxInstrument[] }

export function parseMx(b: Uint8Array): MxFile {
  let p = 0;
  const take = (n: number) => {
    if (p + n > b.length) throw new Error('MXTX file ends early');
    p += n;
    return b.subarray(p - n, p);
  };
  const u16 = () => { const x = take(2); return (x[0]! << 8) | x[1]!; };
  const u32 = () => ((u16() << 16) | u16()) >>> 0;
  if (String.fromCharCode(...take(4)) !== 'MXTX') throw new Error('not an MXTX file');
  const tempo = u16(), flags = u16();
  if (flags & 0x8000) take(0x100);
  const tracks: Uint8Array[] = [];
  for (let n = u16(); n > 0; n--) tracks.push(take(6 * u32()));
  const instruments: MxInstrument[] = [];
  for (let n = u16(); n > 0; n--) {
    const slot = u16(), w1 = u16(), w2 = u16(), octaveCount = u16();
    let oneShot = u32(), repeat = u32();
    const a = u16(), c = u16();
    const envA = take(4 * a), envB = take(4 * c), octaves: MxSample[] = [];
    for (let i = 0; i < octaveCount; i++) {
      octaves.push({ oneShot, repeat, data: take(oneShot + repeat) });
      oneShot *= 2; repeat *= 2;
    }
    instruments.push({ slot, w1, w2, envA, envB, octaves });
  }
  if (p !== b.length) throw new Error(`MXTX: ${b.length - p} bytes left over`);
  return { tempo, flags, tracks, instruments };
}
