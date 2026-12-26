/**
 * Treasures of the Savage Frontier (Amiga): the script address space.
 *
 * Port of the game's classifier (image 0x1A4E4), read routine (0x1ADB4, with
 * the character part at 0x1AAB8), write routine (0x1B7FA, 0x1A82C) and string
 * routines (0x1B984, 0x1A56E), checked against the routines themselves under
 * Unicorn (oracle/script_mem.py, vectors/script-mem.json). Names are ours.
 * The numbering is this game's own, not Gateway's.
 */

export const BLOCKS = {
  /** words kept by the game; a few addresses read something else */
  words: { first: 0x0001, last: 0x0334 },
  /** fields of the current character; holds nothing of its own */
  character: { first: 0x0401, last: 0x0800 },
  /** bytes: the loaded script block */
  script: { first: 0x8000, last: 0xb6b0 },
} as const;
export type BlockName = keyof typeof BLOCKS;

export function blockOf(addr: number): BlockName | null {
  for (const name of Object.keys(BLOCKS) as BlockName[]) {
    if (addr >= BLOCKS[name].first && addr <= BLOCKS[name].last) return name;
  }
  return null;
}

export const RECORD_SIZE = 0x1b2;
/** link to the next party member, and the head of a character's effect list */
export const RECORD_NEXT = 0x18e;
export const RECORD_EFFECTS = 0xf2;

export interface ScriptGlobals {
  /** facing 0, 2, 4, 6 for north, east, south, west */
  facing: number;
  mapX: number;
  mapY: number;
  /** read at 0x2D and 0x32: what the game's redraw stores about the way ahead */
  value2D: number;
  value32: number;
  viewDirty: number;
  /** set by any write to 0x42 */
  flag42: number;
  /** a write to 0x1A other than 0 clears it */
  flag1A: number;
}

export function newGlobals(): ScriptGlobals {
  return { facing: 0, mapX: 0, mapY: 0, value2D: 0, value32: 0, viewDirty: 0, flag42: 0, flag1A: 0 };
}

export interface ScriptMemory {
  /** indexed by address; room for a string that starts near the end */
  words: Uint16Array;
  script: Uint8Array;
  globals: ScriptGlobals;
  /** the number of characters, read at 0x20 */
  partySize: number;
  /** the current character */
  record: Uint8Array;
  /** party records in list order (the current one is found by identity) */
  members: Uint8Array[];
  /** the effect numbers a character carries */
  effectsOf(record: Uint8Array): number[];
}

export const WORDS_LENGTH = 0x800;
export const SCRIPT_LENGTH = BLOCKS.script.last - BLOCKS.script.first + 1;

const s8 = (v: number) => ((v << 24) >> 24) & 0xffff;

/** How an offset into the character range maps onto the record. */
interface Field { at: number; size?: 2; signed?: true; readOnly?: true; status?: true }

function field(off: number): Field | 'nothing' | undefined {
  if ((off >= 0x10 && off <= 0x1b) || (off >= 0x1e && off <= 0x71)) return { at: off };
  if (off >= 0x72 && off <= 0xaa) return { at: off, readOnly: true };
  if (off === 0xac) return { at: 0x73 };
  if (off === 0xad || off === 0xae) return { at: off - 0x39, signed: true };
  if (off === 0xb0) return { at: 0x76, size: 2 };
  if (off === 0xb2) return { at: 0x78 };
  if (off === 0x137) return { at: 0xe4 };
  if (off >= 0x13b && off <= 0x142) return { at: 0xea + off - 0x13b };
  if (off === 0x14b || off === 0x14d || off === 0x14f) return { at: 0x104 + off - 0x14b, size: 2 };
  if (off >= 0x151 && off <= 0x157) return { at: 0x10a + off - 0x151, signed: true };
  if (off === 0x166) return { at: 0x11a, signed: true };
  if (off === 0x167) return { at: 0x11c, signed: true };
  if (off === 0x170) return { at: 0x125 };
  if (off === 0x1eb) return 'nothing';
  if (off === 0x1ed) return { at: 0x19a, signed: true, status: true };
  if (off === 0x1ef) return { at: 0x19c, signed: true };
  if (off === 0x1fc) return { at: 0x1a9 };
  return undefined;
}

/** Value of a script address; undefined outside the three ranges. */
export function scriptRead(m: ScriptMemory, addr: number): number | undefined {
  const g = m.globals;
  switch (blockOf(addr)) {
    case 'script': return m.script[addr - BLOCKS.script.first];
    case 'character': {
      const f = field(addr - BLOCKS.character.first);
      if (!f || f === 'nothing') return 0;
      const r = m.record;
      if (f.size) return (r[f.at] << 8) | r[f.at + 1];
      return f.signed ? s8(r[f.at]) : r[f.at];
    }
    case 'words': break;
    default: return undefined;
  }
  switch (addr) {
    case 0x0d: {
      const i = m.members.indexOf(m.record);
      return (i < 0 ? m.members.length : i) & 0xff;
    }
    case 0x10: return m.members.some((r) => m.effectsOf(r).includes(5)) ? 1 : 0;
    case 0x11: return g.facing >> 1;
    case 0x20: return m.partySize;
    case 0x23: return g.facing;
    case 0x2d: return g.value2D;
    case 0x32: return g.value32;
    case 0x34: return g.mapX;
    case 0x35: return g.mapY;
    // the place, from 1, of the first character able to act who carries effect 0x13
    case 0x51: return (m.members.findIndex((r) => r[0x19b] !== 0 && m.effectsOf(r).includes(0x13)) + 1) & 0xff;
    default: return m.words[addr];
  }
}

export function scriptWrite(m: ScriptMemory, addr: number, value: number): void {
  value &= 0xffff;
  const g = m.globals;
  switch (blockOf(addr)) {
    case 'script': m.script[addr - BLOCKS.script.first] = value & 0xff; return;
    case 'character': {
      const f = field(addr - BLOCKS.character.first);
      if (!f || f === 'nothing' || f.readOnly) return;
      const r = m.record;
      if (f.size) { r[f.at] = value >> 8; r[f.at + 1] = value & 0xff; }
      else r[f.at] = value & 0xff;
      if (f.status) r[0x19b] = r[0x19a] ? 0 : 1;
      return;
    }
    case 'words': break;
    default: return;
  }
  switch (addr) {
    case 0x11: g.facing = (value & 3) * 2; g.viewDirty = 1; break;
    case 0x1a: if (value) g.flag1A = 0; break;
    case 0x34: g.mapX = value & 0xff; g.viewDirty = 1; break;
    case 0x35: g.mapY = value & 0xff; g.viewDirty = 1; break;
    case 0x42: g.flag42 = 1; break;
  }
  m.words[addr] = value;
}

/** Store a zero-terminated string, one character per address; address 0x401 is the name. */
export function scriptWriteString(m: ScriptMemory, addr: number, text: Uint8Array): void {
  const block = blockOf(addr);
  if (block === 'script') {
    const off = addr - BLOCKS.script.first;
    m.script.set(text, off);
    m.script[off + text.length] = 0;
  } else if (block === 'words') {
    text.forEach((c, i) => { m.words[addr + i] = s8(c); });
    m.words[addr + text.length] = 0;
  } else if (addr === BLOCKS.character.first) {
    m.record.set(text, 0);
    m.record[text.length] = 0;
  }
}

/** Read a zero-terminated string (the low byte of each word). */
export function scriptReadString(m: ScriptMemory, addr: number): number[] {
  const out: number[] = [];
  const block = blockOf(addr);
  if (block === 'script') {
    for (let i = addr - BLOCKS.script.first; i < m.script.length && m.script[i]; i++) out.push(m.script[i]);
  } else if (block === 'words') {
    for (let i = addr; i < m.words.length && m.words[i]; i++) out.push(m.words[i] & 0xff);
  } else if (addr === BLOCKS.character.first) {
    for (let i = 0; m.record[i]; i++) out.push(m.record[i]);
  }
  return out;
}
