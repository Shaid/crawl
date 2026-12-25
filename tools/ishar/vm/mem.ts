/**
 * The VM's memory: one flat big-endian byte space, like the original's 68000 address space.
 * `Mem` is the minimal byte interface so vector replay can substitute a strict sparse memory.
 */
export interface ByteStore { get(a: number): number; set(a: number, v: number): void }

export const s8 = (v: number): number => (v << 24) >> 24;
export const s16 = (v: number): number => (v << 16) >> 16;

export class Mem implements ByteStore {
  readonly bytes: Uint8Array;
  /** while set, every write records [address, old value] so the writes can be undone */
  journal: number[] | null = null;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  rollback(): void {
    const j = this.journal!;
    for (let i = j.length - 2; i >= 0; i -= 2) this.bytes[j[i]!] = j[i + 1]!;
    this.journal = null;
  }
  get(a: number): number {
    if (a < 0 || a >= this.bytes.length) throw new Error(`read outside memory: ${a.toString(16)}`);
    return this.bytes[a]!;
  }
  set(a: number, v: number): void {
    if (a < 0 || a >= this.bytes.length) throw new Error(`write outside memory: ${a.toString(16)}`);
    this.journal?.push(a, this.bytes[a]!);
    this.bytes[a] = v;
  }
}

/** Sized accessors over a `ByteStore`. */
export class Ram {
  readonly store: ByteStore;
  constructor(store: ByteStore) { this.store = store; }
  r8(a: number): number { return this.store.get(a); }
  r8s(a: number): number { return s8(this.store.get(a)); }
  r16(a: number): number { return (this.store.get(a) << 8) | this.store.get(a + 1); }
  r16s(a: number): number { return s16(this.r16(a)); }
  r32(a: number): number { return (this.r16(a) * 0x10000 + this.r16(a + 2)) >>> 0; }
  r32s(a: number): number { return this.r32(a) | 0; }
  w8(a: number, v: number): void { this.store.set(a, v & 0xff); }
  w16(a: number, v: number): void { this.store.set(a, (v >> 8) & 0xff); this.store.set(a + 1, v & 0xff); }
  w32(a: number, v: number): void { this.w16(a, (v >>> 16) & 0xffff); this.w16(a + 2, v & 0xffff); }
}
