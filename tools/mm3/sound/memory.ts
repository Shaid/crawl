/**
 * The memory the ported player works on, laid out as the program's: its DATA hunk variables at their offsets (player
 * state `0x1488..0x1E6E`), the two round-robin bytes it keeps inside its own code (`R+0x34B0`), and a heap for what
 * the loader allocates. Addresses are those of the test harness (`rules_oracle/emu.py`), so a state can be compared
 * byte for byte with the program's.
 */
export const CODE_BASE = 0x100000, DATA_BASE = 0x200000, HEAP_BASE = 0x600000;
export const DATA_FROM = 0x1400, DATA_TO = 0x1f00, SIDE_AT = CODE_BASE + 0x34b0;

/** an absolute address of a DATA hunk offset */
export const D = (off: number) => DATA_BASE + off;

export class SoundMemory {
  readonly data = new Uint8Array(DATA_TO - DATA_FROM);
  readonly side = new Uint8Array(2);
  heap = new Uint8Array(1 << 16);
  private top = HEAP_BASE;

  private at(a: number, n: number): [Uint8Array, number] {
    if (a >= DATA_BASE + DATA_FROM && a + n <= DATA_BASE + DATA_TO) return [this.data, a - DATA_BASE - DATA_FROM];
    if (a >= HEAP_BASE && a + n <= this.top) return [this.heap, a - HEAP_BASE];
    if (a >= SIDE_AT && a + n <= SIDE_AT + 2) return [this.side, a - SIDE_AT];
    throw new Error(`mm3 sound: address ${a.toString(16)} is outside the player's memory`);
  }
  r8(a: number) { const [b, o] = this.at(a, 1); return b[o]!; }
  r16(a: number) { const [b, o] = this.at(a, 2); return (b[o]! << 8) | b[o + 1]!; }
  r32(a: number) { const [b, o] = this.at(a, 4); return ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0; }
  w8(a: number, v: number) { const [b, o] = this.at(a, 1); b[o] = v; }
  w16(a: number, v: number) { const [b, o] = this.at(a, 2); b[o] = v >>> 8; b[o + 1] = v; }
  w32(a: number, v: number) { const [b, o] = this.at(a, 4); b[o] = v >>> 24; b[o + 1] = v >>> 16; b[o + 2] = v >>> 8; b[o + 3] = v; }
  /** the program's `AllocMem` as the harness hands it out: cleared, 16-byte aligned; 0 bytes gives 0 */
  alloc(n: number): number {
    if (n === 0) return 0;
    const a = (this.top + 15) & ~15;
    this.top = a + n;
    if (this.top - HEAP_BASE > this.heap.length) {
      const next = new Uint8Array(Math.max(this.heap.length * 2, this.top - HEAP_BASE));
      next.set(this.heap);
      this.heap = next;
    }
    return a;
  }
  /** everything allocated is given back (the program frees it all before it loads the next file) */
  release(to: number) { this.heap.fill(0, to - HEAP_BASE, this.top - HEAP_BASE); this.top = to; }
  get mark() { return this.top; }
  put(a: number, bytes: Uint8Array) { if (bytes.length) { const [b, o] = this.at(a, bytes.length); b.set(bytes, o); } }
  /** the bytes of a sample, for playing */
  bytes(a: number, n: number) { const [b, o] = this.at(a, n); return b.subarray(o, o + n); }
  /** what a comparison looks at: the player's variables, the sample table, the heap above the device's own requests
   * (the first 0x440 bytes) and the two side bytes */
  state(): Uint8Array {
    const parts = [this.data.subarray(0x1488 - DATA_FROM, 0x1cea - DATA_FROM), this.data.subarray(0x1d6e - DATA_FROM, 0x1e6e - DATA_FROM),
      this.heap.subarray(0x440, this.top - HEAP_BASE), this.side];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
}
