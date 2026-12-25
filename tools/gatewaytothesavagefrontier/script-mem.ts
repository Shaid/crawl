/**
 * Gateway to the Savage Frontier (Amiga): the script address space.
 *
 * Port of the game's read routine (image 0x1C1AC), write routine (0x1CB7A, with
 * the character part at 0x1C798) and string routines (0x1CD2C, 0x1B9F4), checked
 * against the routines themselves under Unicorn (oracle/script_mem.py,
 * vectors/script-mem.json). Names are ours. Evidence and the field list:
 * docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 7.
 */

/** The four memory blocks a script address can fall into. */
export const BLOCKS = {
  /** words; 0x4B00..0x4EFF */
  area: { first: 0x4b00, last: 0x4eff },
  /** words; 0x7C00..0x7FFF, read behind the current character's fields */
  party: { first: 0x7c00, last: 0x7fff },
  /** words; 0x7A00..0x7BFF */
  temp: { first: 0x7a00, last: 0x7bff },
  /** bytes; 0x8000..0x9DFF, the loaded script block */
  script: { first: 0x8000, last: 0x9dff },
} as const;
export type BlockName = keyof typeof BLOCKS;

export function blockOf(addr: number): BlockName | null {
  for (const name of Object.keys(BLOCKS) as BlockName[]) {
    if (addr >= BLOCKS[name].first && addr <= BLOCKS[name].last) return name;
  }
  return null;
}

export const RECORD_SIZE = 0x1b2;
/** link to the next party member in a character record */
export const RECORD_NEXT = 0x18e;

export interface ScriptGlobals {
  value00B1: number;
  value00FB: number;
  value00FC: number;
  value00B8: number;
  value00B9: number;
  value03DE: number;
  /** facing 0, 2, 4, 6 for north, east, south, west */
  facing: number;
  mapX: number;
  mapY: number;
  /** what the dungeon draw routine stored for 0xC04E / 0xC04F */
  valueC04E: number;
  valueC04F: number;
  value7F12: number;
  /** set by the read at 0x7D00: the next read gives 0 */
  once7D00: number;
  viewDirty: number;
  flagC059: number;
  flag4BFD: number;
  flag7C00: number;
  flag7D00: number;
}

export function newGlobals(): ScriptGlobals {
  return {
    value00B1: 0, value00FB: 0, value00FC: 0, value00B8: 0, value00B9: 0, value03DE: 0,
    facing: 0, mapX: 0, mapY: 0, valueC04E: 0, valueC04F: 0, value7F12: 0, once7D00: 0,
    viewDirty: 0, flagC059: 0, flag4BFD: 0, flag7C00: 0, flag7D00: 0,
  };
}

export interface ScriptMemory {
  area: Uint16Array;
  party: Uint16Array;
  temp: Uint16Array;
  script: Uint8Array;
  globals: ScriptGlobals;
  /** the current character */
  record: Uint8Array;
  /** party records in list order (the current one is found by identity) */
  members: Uint8Array[];
  /** two routines the writer calls (area number; load wall set into slot 1..3) */
  host: { setArea(value: number): void; loadWallSet(set: number, slot: 1 | 2 | 3): void };
}

const s8 = (v: number) => (v << 24) >> 24;
const be16 = (r: Uint8Array, o: number) => (r[o] << 8) | r[o + 1];

/** Charisma to the value the script reads at 0x7ECF (a percentage). */
const CHARISMA_PERCENT: Record<number, number> = {
  3: 0, 4: 5, 5: 10, 6: 15, 7: 20, 8: 25, 9: 25, 10: 25, 11: 25, 12: 25, 13: 30, 14: 35, 15: 40,
  16: 50, 17: 55, 18: 60, 19: 60, 20: 60, 21: 60, 22: 60, 23: 60, 24: 60, 25: 60,
};

/** 1 when a human's old class level is above the level at +0xE6 (the two classes both count). */
export function oldClassActive(r: Uint8Array): number {
  let level = 0;
  if (r[0x74] === 7) {
    let i = 0;
    while (i < 7 && r[0x10a + i] === 0) i++;
    level = r[0x10a + i];
  }
  return s8(level) > s8(r[0xe6]) ? 1 : 0;
}

/** A character field, or undefined when the address is not one. */
function readField(m: ScriptMemory, off: number): number | undefined {
  const r = m.record;
  if (off >= 0x20 && off <= 0x73) return r[0x1e + off - 0x20];
  if (off >= 0x14 && off <= 0x19) return r[0x11 + (off - 0x14) * 2];
  if (off >= 0xa5 && off <= 0xac) return r[0xea + off - 0xa5];
  switch (off) {
    case 0x77: return s8(r[0x74]) & 0xffff;
    case 0x78: return s8(r[0x75]) & 0xffff;
    case 0x9b: return r[0xe0];
    case 0xa0: return s8(r[0xe5]) & 0xffff;
    case 0xb8: return r[0xf7];
    case 0xbb: return be16(r, 0xfc);
    case 0xbd: return be16(r, 0xfe);
    case 0xbf: return be16(r, 0x100);
    case 0xc1: return be16(r, 0x102);
    case 0xc3: return be16(r, 0x104);
    case 0xc9: return (oldClassActive(r) * s8(r[0x117]) + s8(r[0x10f])) & 0xffff;
    case 0xcb: return (oldClassActive(r) * s8(r[0x118]) + s8(r[0x110])) & 0xffff;
    case 0xd6: return s8(r[0x11a]) & 0xffff;
    case 0xd8: return s8(r[0x11c]) & 0xffff;
    case 0xe4: return r[0x197] & 1;
    case 0xf7: return be16(r, 0x140);
    case 0xf9: return r[0x142];
    case 0x100: {
      let v = r[0x19b] ? 1 : 0x80;
      if (m.globals.once7D00 === 1) v = 0;
      m.globals.once7D00 = 0;
      return v;
    }
    case 0x10c:
      if (!r[0x19c] && r[0x19d]) return 0x80;
      return r[0x19c] === 1 ? 0x81 : 0;
    case 0x11b: return r[0x1aa];
    case 0x2b1:
    case 0x2b4: {
      const i = m.members.indexOf(r);
      return (i < 0 ? m.members.length : i) & 0xff;
    }
    case 0x2cf: return CHARISMA_PERCENT[r[0x1b]];
    case 0x312: return m.globals.value7F12;
    default: return undefined;
  }
}

/** Value of a script address; undefined where the routine returns nothing defined. */
export function scriptRead(m: ScriptMemory, addr: number): number | undefined {
  const block = blockOf(addr);
  const g = m.globals;
  if (block === 'party') {
    const field = readField(m, addr - 0x7c00);
    // 0x7ECF with a charisma outside 3..25 returns nothing defined, not the word
    if (field !== undefined || addr === 0x7ecf) return field;
    return m.party[addr - BLOCKS.party.first];
  }
  if (block === 'script') return m.script[addr - BLOCKS.script.first];
  if (block) return m[block][addr - BLOCKS[block].first];
  switch (addr) {
    case 0x00b1: return g.value00B1;
    case 0x00fb: return g.value00FB;
    case 0x00fc: return g.value00FC;
    case 0x033d: return g.facing;
    case 0x03b2: return g.facing >> 1;
    case 0xc04b: return g.mapX;
    case 0xc04c: return g.mapY;
    case 0xc04d: return g.facing >> 1;
    case 0xc04e: return g.valueC04E;
    case 0xc04f: return g.valueC04F;
    default: return undefined;
  }
}

/** The character part of a write (the word in the party block is stored first). */
function writeField(m: ScriptMemory, off: number, value: number): void {
  const r = m.record;
  const g = m.globals;
  const put16 = (o: number) => { r[o] = value >> 8; r[o + 1] = value & 0xff; };
  if (off >= 0x20 && off <= 0x71 + 2) { r[0x1e + off - 0x20] = value & 0xff; return; }
  switch (off) {
    case 0x00: if (value === 0) g.flag7C00 = 1; return;
    case 0xb8: r[0xf7] = (value > 0xb2 ? value + 0xffce : value) & 0xff; return;
    case 0xbb: put16(0xfc); return;
    case 0xbd: put16(0xfe); return;
    case 0xbf: put16(0x100); return;
    case 0xc1: put16(0x102); return;
    case 0xc3: put16(0x104); return;
    case 0xf7: put16(0x140); return;
    case 0xf9: r[0x142] = value & 0xff; return;
    case 0x100:
      if (value >= 0x80) {
        r[0x19b] = 0;
        if (value === 0x87) r[0x19a] = 7;
      }
      if (value === 0) g.flag7D00 = 1;
      return;
    case 0x10c:
      if (value === 0) { r[0x19c] = 0; r[0x19d] = 0; }
      else if (value === 0x80) { r[0x19c] = 0; r[0x19d] = 1; }
      else if (value === 0x81) { r[0x19c] = 1; r[0x19d] = 1; }
      return;
    case 0x312: m.host.setArea(value & 0xff); return;
    case 0x322: if (value > 0x80) m.host.loadWallSet(value & 0x7f, 1); return;
    case 0x324: if (value > 0x80) m.host.loadWallSet(value & 0x7f, 2); return;
    case 0x326: if (value > 0x80) m.host.loadWallSet(value & 0x7f, 3); return;
  }
}

export function scriptWrite(m: ScriptMemory, addr: number, value: number): void {
  value &= 0xffff;
  const block = blockOf(addr);
  const g = m.globals;
  if (block === 'script') { m.script[addr - BLOCKS.script.first] = value & 0xff; return; }
  if (block) {
    m[block][addr - BLOCKS[block].first] = value;
    if (block === 'party') writeField(m, addr - 0x7c00, value);
    if (addr === 0x4bfd || addr === 0x4bfe) g.flag4BFD = 1;
    return;
  }
  switch (addr) {
    case 0x00b8: g.value00B8 = value; return;
    case 0x00b9: g.value00B9 = value; return;
    case 0x03de: g.value03DE = value; return;
    case 0x03b2:
    case 0xc04d: g.facing = (value % 4) * 2; g.viewDirty = 1; return;
    case 0xc04b: g.mapX = value & 0xff; g.viewDirty = 1; return;
    case 0xc04c: g.mapY = value & 0xff; g.viewDirty = 1; return;
    case 0xc059:
    case 0xc05f: g.flagC059 = 1; return;
  }
}

/** Store a zero-terminated string, one character per address. */
export function scriptWriteString(m: ScriptMemory, addr: number, text: Uint8Array): void {
  const block = blockOf(addr);
  const word = (c: number) => s8(c) & 0xffff;
  if (!block) return;
  if (block === 'party' && addr === 0x7c00) {
    m.record.set(text, 0);
    m.record[text.length] = 0;
    return;
  }
  if (block === 'script') {
    const off = addr - BLOCKS.script.first;
    for (let i = 0; i < text.length; i++) m.script[off + i] = text[i];
    m.script[off + text.length] = 0;
    return;
  }
  const off = addr - BLOCKS[block].first;
  text.forEach((c, i) => { m[block][off + i] = word(c); });
  m[block][off + text.length] = 0;
  // The game's 0x7A00 branch runs on into the script-block branch and writes
  // the same bytes 0x600 before that block; nothing there is modelled.
}

/** Read a zero-terminated string (the low byte of each word). */
export function scriptReadString(m: ScriptMemory, addr: number): number[] {
  const block = blockOf(addr);
  const out: number[] = [];
  if (!block) return out;
  if (block === 'party' && addr === 0x7c00) {
    for (let i = 0; m.record[i] !== 0; i++) out.push(m.record[i]);
    return out;
  }
  for (let a = addr - BLOCKS[block].first; a < m[block].length; a++) {
    // the loop tests the whole cell but copies its low byte
    if (m[block][a] === 0) break;
    out.push(m[block][a] & 0xff);
  }
  return out;
}
