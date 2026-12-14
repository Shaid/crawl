/**
 * Wizardry 6 (Amiga): the sound player and the sample loaders, ported from the game's code and checked against it under Unicorn (oracle/sound.py,
 * __tests__/sound.test.ts; game-rules section 27). Pure: every OS call goes through `W6SoundOS`, so the same code drives the harness check (a
 * logging OS that answers as the vector did) and the shell's player (remake/sound.ts: the request becomes a voice on the shell's audio service).
 *
 * The game owns ONE audio.device request (IOAudio, 68 bytes) opened on channel map {1, 2, 4, 8} at priority 1, so one sound plays at a time.
 *  - `playSound` = the player JT -32634 (CODE+0xc86, LAB_0073) and its back end CODE+0x286e (LAB_0186);
 *  - `waitSound` = LAB_0174 (CODE+0x25a6, JT -32508): opens the device on the first call, later waits until the request in flight is done;
 *  - `loadSlot` = LAB_017E (CODE+0x27c6, JT -32502): a sample file into a slot (frees that slot and every later one first);
 *  - `loadTable` = LAB_02B9 (CODE+0x468a): records 0..count-1 of scenario.dbs section 9 and their SOUND<NN>.SND files (start-up: count 14);
 *  - `loadSample` = LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9 (four identical copies): record n into record 14, its file into slot 14.
 *
 * The 12-byte sound record (A4-29106 + 12 n; scenario.dbs section 9 record n):
 *   +0 word (unused) | +2 word: the slot to play when +4 is 0 | +4 long: the file's length (0 = no file of its own) | +8 word w: rate = 0x4000 - (w << 6) Hz
 *   | +10 byte: volume (0..255; above 63 plays as 63) | +11 byte: flags (bit 0: wait until it ends; bit 1: do not cut a sound in flight).
 * The setting byte A4-29902 (the options' sound line; 6 values) halves the volume and / or silences sounds 10..12 (`MODE_ARMS`).
 */

/** a pointer as the OS model names it (a number, or a symbol such as 'b0' / 'io' in the harness vectors); 0 = null */
export type Ptr = number | string;

/** the fields BeginIO starts (IOAudio: io_Command +28, io_Data +34, io_Length +38, ioa_Period +42, ioa_Volume +44, ioa_Cycles +46, io_Flags +30) */
export interface W6Request { io: Ptr; cmd: number; data: Ptr; len: number; period: number; vol: number; cycles: number; flags: number }

/** the exec / dos / device / file calls the routines make */
export interface W6SoundOS {
  abortIO(io: Ptr): void;
  waitIO(io: Ptr): void;
  /** CheckIO: true when the request is done */
  checkIO(io: Ptr): boolean;
  getMsg(port: Ptr): void;
  /** dos Delay(ticks) */
  delay(ticks: number): void;
  beginIO(r: W6Request): void;
  allocMem(size: number, flags: number): Ptr;
  freeMem(p: Ptr, size: number): void;
  createPort(name: number, pri: number): Ptr;
  deletePort(p: Ptr): void;
  /** OpenDevice(name, unit, io, flags) with the IOAudio's io_Data / io_Length / ln_Pri / mn_ReplyPort as set: the io_Error it leaves */
  openDevice(name: string, unit: number, io: Ptr, flags: number, data: Ptr, len: number, pri: number, reply: Ptr): number;
  /** ReadSection(9, idx): the 12-byte record */
  readRecord(idx: number): Uint8Array;
  /** Open(name, 0): a handle, or 0xffff when there is no such file */
  open(name: string, mode: number): number;
  seek(fh: number, off: number, mode: number): void;
  /** Read(fh, buf, n) into the buffer `buf` */
  read(fh: number, buf: Ptr, n: number): void;
  close(fh: number): void;
  /** the bytes of a buffer AllocMem gave (the loader's bias pass writes them) */
  buffer(p: Ptr): Uint8Array | undefined;
}

/** the player's state: the record table (A4-29106, 12 x 32 bytes), the setting A4-29902, the sample number A4-15098, the slot table LAB_017D,
 *  the port LAB_0182, the request LAB_0183 (its fields), the playing byte LAB_0173 */
export interface W6SoundDev {
  table: Uint8Array;
  mode: number;
  sample: number;
  slots: { ptr: Ptr; len: number }[];
  port: Ptr;
  io: Ptr;
  playing: number;
  /** the request's fields as the last BeginIO / OpenDevice left them: [cmd, data, len, period, vol, cycles, flags] */
  ioFields: [number, Ptr, number, number, number, number, number];
}

export const SLOT_COUNT = 32;
export const REC_SIZE = 12;
/** the NTSC colour clock the period is computed from (MOVE.L #$369ecb: 3,579,595; the game uses it on PAL machines too) */
export const PERIOD_CLOCK = 0x369ecb;
/** IOAudio flags at BeginIO: IOF_QUICK | ADIOF_PERVOL */
export const IO_FLAGS = 0x11;
/** the sample sounds: 14 and up are files loaded into slot 14 on demand */
export const SAMPLE_SLOT = 14;
/** the setting byte's six values (message 0x92e + value): [halve all volumes, halve sounds 10..12, skip sounds 10..12, silent]; 6 and up play as 0 */
export const MODE_ARMS: readonly { half: boolean; halfAmb: boolean; skipAmb: boolean; off: boolean }[] = [
  { half: false, halfAmb: false, skipAmb: false, off: false },
  { half: false, halfAmb: true, skipAmb: false, off: false },
  { half: false, halfAmb: false, skipAmb: true, off: false },
  { half: true, halfAmb: false, skipAmb: false, off: false },
  { half: true, halfAmb: false, skipAmb: true, off: false },
  { half: false, halfAmb: false, skipAmb: false, off: true },
];

const nz = (p: Ptr): boolean => p !== 0;
const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const s32 = (b: Uint8Array, o: number) => u32(b, o) | 0;

export function newDev(): W6SoundDev {
  return { table: new Uint8Array(REC_SIZE * SLOT_COUNT), mode: 0, sample: 0, slots: Array.from({ length: SLOT_COUNT }, () => ({ ptr: 0, len: 0 })), port: 0, io: 0, playing: 0, ioFields: [0, 0, 0, 0, 0, 0, 0] };
}

/** what record n asks for, before the device: null when the setting silences it */
export interface W6SoundChoice { slot: number; rate: number; vol: number; flags: number }
/** LAB_0073's front half: the setting arms (sounds 10..12 are the second half of the option), the slot, rate, volume and flags */
export function soundChoice(dev: W6SoundDev, n: number): W6SoundChoice | null {
  const r = REC_SIZE * n, t = dev.table;
  let vol = t[r + 10]!;
  const amb = n >= 10 && n <= 12;
  const arm = MODE_ARMS[dev.mode & 0xff] ?? MODE_ARMS[0]!;   // 6 and up: no arm taken (CMP.L #6 / BCC)
  if (arm.off) return null;
  if (arm.half) vol = vol >> 1;
  if (arm.halfAmb && amb) vol = vol >> 1;
  if (arm.skipAmb && amb) return null;
  const slot = u32(t, r + 4) === 0 ? u16(t, r + 2) : n;
  if (vol > 63) vol = 63;
  const rate = (0x4000 - (u16(t, r + 8) << 6)) & 0xffff;
  return { slot, rate, vol, flags: t[r + 11]! };
}

/** the period ioa_Period for a rate (DIVU: the quotient's low word; rate 0 is a divide-by-zero trap in the game) */
export function periodOf(rate: number): number {
  if (rate === 0) throw new Error('wizardry6: sound rate 0 (the game traps on DIVU by zero)');
  return Math.floor(PERIOD_CLOCK / rate) & 0xffff;
}

/** JT -32634 = CODE+0xc86 (LAB_0073) with LAB_0186: play sound n */
export function playSound(dev: W6SoundDev, n: number, os: W6SoundOS): void {
  const c = soundChoice(dev, n);
  if (!c) return;
  startRequest(dev, c.slot, c.rate, c.vol, c.flags, os);
}

/** CODE+0x286e (LAB_0186)(slot, rate, vol, flags): the request in flight is aborted (or, with flags bit 1, left alone while busy), the new one started */
export function startRequest(dev: W6SoundDev, slot: number, rate: number, vol: number, flags: number, os: W6SoundOS): void {
  if (!nz(dev.port) && !nz(dev.io)) return;   // OR of the two: either set counts as open
  if ((dev.playing & 0xff) !== 0) {
    if (flags & 2) { if (!os.checkIO(dev.io)) return; }
    else { os.abortIO(dev.io); os.waitIO(dev.io); }
  }
  const s = dev.slots[slot] ?? { ptr: 0, len: 0 };
  const period = periodOf(rate);
  const req: W6Request = { io: dev.io, cmd: 3, data: s.ptr, len: s.len >>> 0, period, vol: vol & 0xffff, cycles: 1, flags: IO_FLAGS };
  dev.ioFields = [3, s.ptr, s.len >>> 0, period, vol & 0xffff, 1, IO_FLAGS];
  os.beginIO(req);
  dev.playing = 0xff;
  if (flags & 1) waitSound(dev, os);
}

/** LAB_0174 (CODE+0x25a6, JT -32508): open audio.device when neither the port nor the request exists; else wait until the request in flight is done */
export function waitSound(dev: W6SoundDev, os: W6SoundOS): void {
  if (!nz(dev.port) && !nz(dev.io)) {
    const port = os.createPort(0, 0);
    if (!nz(port)) return;
    dev.port = port;
    const io = os.allocMem(68, 0x10002);
    if (!nz(io)) { os.deletePort(dev.port); dev.port = 0; return; }
    dev.io = io;
    dev.ioFields = [0, 'map', 4, 0, 0, 0, 0];
    const err = os.openDevice('audio.device', 0, io, 0, 'map', 4, 1, port);
    if (err !== 0) { os.freeMem(dev.io, 68); dev.io = 0; os.deletePort(dev.port); dev.port = 0; }
    return;
  }
  if ((dev.playing & 0xff) === 0) return;
  while (!os.checkIO(dev.io)) os.delay(1);
  os.getMsg(dev.port);
  dev.playing = 0;
}

/** LAB_017E (CODE+0x27c6, JT -32502)(fh, off, len, slot): frees slots slot..31, then AllocMem(len, CHIP), Seek(fh, 0), Read(len), the bias pass
 *  (subtract 0x80: the files are unsigned 8-bit PCM); 1 when AllocMem failed (the callers then take the fatal exit) */
export function loadSlot(dev: W6SoundDev, fh: number, off: number, len: number, slot: number, os: W6SoundOS): number {
  for (let k = slot; k < SLOT_COUNT; k++) {   // LAB_0121: up to the 0xffffffff marker after slot 31
    const s = dev.slots[k]!;
    if (nz(s.ptr) && s.len !== 0) { os.freeMem(s.ptr, s.len); s.ptr = 0; s.len = 0; }
  }
  const p = os.allocMem(len, 2);
  if (!nz(p)) return 1;
  dev.slots[slot] = { ptr: p, len };
  os.seek(fh, off, 0);
  os.read(fh, p, len & 0xffff);
  const b = os.buffer(p);
  const count = ((len - 1) & 0xffff) + 1;   // DBF on the low word of len - 1
  if (b) for (let i = 0; i < count && i < b.length; i++) b[i] = (b[i]! - 0x80) & 0xff;
  return 0;
}

/** "SOUND<NN>.SND" (the digit pair as the game writes it: n / 10 and n % 10 + '0') */
export const soundFile = (n: number): string => `SOUND${String.fromCharCode(0x30 + Math.trunc(n / 10))}${String.fromCharCode(0x30 + (n % 10))}.SND`;

/** LAB_02B9 (CODE+0x468a)(count): records 0..count-1 into the table; each with a length (signed, above 0) loads its file into its own slot */
export function loadTable(dev: W6SoundDev, count: number, os: W6SoundOS): void {
  waitSound(dev, os);
  for (let i = 0; i < count; i++) {
    dev.table.set(os.readRecord(i).subarray(0, REC_SIZE), REC_SIZE * i);
    const len = s32(dev.table, REC_SIZE * i + 4);
    if (len <= 0) continue;
    const fh = os.open(soundFile(i), 0);
    if (fh === 0xffff) throw new Error(`wizardry6: ${soundFile(i)} missing (the game's fatal exit 10)`);
    if (loadSlot(dev, fh, 0, len, i, os)) throw new Error('wizardry6: sound memory (the game\'s fatal exit 11)');
    os.close(fh);
  }
}

/** LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9 (n): A4-15098 = n; record n into record 14 (an alias, +4 = 0, takes the length of record +2's); its file into slot 14 */
export function loadSample(dev: W6SoundDev, n: number, os: W6SoundOS): void {
  dev.sample = n & 0xffff;
  waitSound(dev, os);
  const at = REC_SIZE * SAMPLE_SLOT;
  dev.table.set(os.readRecord(n).subarray(0, REC_SIZE), at);
  let file = n;
  if (u32(dev.table, at + 4) === 0) {
    file = u16(dev.table, at + 2);
    const alias = os.readRecord(file);
    dev.table.set(alias.subarray(4, 8), at + 4);
  }
  const fh = os.open(soundFile(file), 0);
  if (fh === 0xffff) throw new Error(`wizardry6: ${soundFile(file)} missing (the game's fatal exit 15)`);
  if (loadSlot(dev, fh, 0, u32(dev.table, at + 4), SAMPLE_SLOT, os)) throw new Error('wizardry6: sound memory (the game\'s fatal exit 16)');
  os.close(fh);
}
