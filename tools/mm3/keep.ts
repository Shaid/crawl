/**
 * What the program writes of a map before it loads another one, and at its save: `OV4+0x14992`, with the block writer
 * `R+0x7EDC` it calls (also the first thing the block loader does). Equal to the program on made-up state
 * (`rules_oracle/rules25.py`). The files are those of the game's working directory: the square events as scripts have
 * left them, the maze blocks, and the placement file with the monsters' and objects' places written over it. A
 * monster's hit points are not written.
 */
import { g, type Mem } from './rules-mem.ts';

export interface MapFiles {
  /** `maze<map>.evt`: the events as they stand */
  events(map: number, bytes: Uint8Array): void;
  /** `maze<id>.dat`: a block of 0x340 bytes */
  block(id: number, bytes: Uint8Array): void;
  /** `maze<map>.bin` as it lies now, to be written over */
  placement(map: number): Uint8Array;
  setPlacement(map: number, bytes: Uint8Array): void;
}

const read = (m: Mem, at: number, n: number) => Uint8Array.from({ length: n }, (_, i) => m.r8(at + i));

/** `R+0x7EDC`: the loaded blocks go back to their files */
export function keepBlocks(m: Mem, files: Pick<MapFiles, 'block'>): void {
  for (let i = 0; i < 4; i++) {
    const id = m.r8(g(-0x3f2f) + i);
    if (id !== 0xff) files.block(id, read(m, g(-0xde) + i * 0x340, 0x340));
  }
}

/** `OV4+0x14992`: nothing without a loaded map */
export function keepMap(m: Mem, files: MapFiles, map = m.r8(g(0xdb8))): void {
  const events = m.r32(g(0xcb6));
  if (!events || !m.r8(g(-0x3398))) return;
  // the file keeps its own length; the word holds the length it was loaded with
  files.events(map, read(m, events, m.r16(g(0x334c))));
  keepBlocks(m, files);
  const bin = files.placement(map).slice();
  let at = 0;
  const put = (x: number, y: number) => {
    if (at < bin.length) bin[at] = x;
    if (at + 1 < bin.length) bin[at + 1] = y;
    at += 3;
  };
  for (let i = 0; i < m.r8(g(0x1f72)); i++) put(m.r8(g(0xf42) + 2 * i + 1), m.r8(g(0xdee) + 2 * i + 1));
  at += 6;                                      // the end mark and the five picture numbers
  for (let i = 0; i < m.r8(g(0x3344)); i++) put(m.r8(g(-0x1042) + 12 * i + 3), m.r8(g(-0x1042) + 12 * i + 1));
  files.setPlacement(map, bin);
}
