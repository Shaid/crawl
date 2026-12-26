/**
 * The party file the game reads through its own natives (open_transfer_file 0x13ba0, player_attrib 0x13e30,
 * item_attrib 0x13e80, arrow_count 0x13f30): a saved party in the Eye of the Beholder II layout, which is also what
 * the character maker writes (CREATE.SAV). Compared with INTERP.EXE by vm_oracle/transfer.py. The six names the
 * program looks for and its slot table come from the user's program at export.
 */
export const PARTY = { header: 0x14, record: 0x159, items: 0x886, itemCount: 600, itemSize: 14 } as const;
export interface TransferTables { names: string[]; slots: number[] }
const LETTERS = 'RUVQST';
const alpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const at = (p: number): number => PARTY.header + PARTY.record * p;

/** as the file is opened: the four members' portrait byte and the capitals of their names */
export function prepareParty(file: Uint8Array, t: TransferTables): void {
  for (let p = 0; p < 4; p++) {
    const o = at(p), name: number[] = [];
    for (let i = o + 2; file[i]; i++) name.push(file[i]!);
    const typed = String.fromCharCode(...name).toLowerCase(), found = t.names.findIndex(n => n.toLowerCase() === typed);
    // 0x38 from the file's start, not from the record's: byte 0x24 of the record (as the program counts it)
    const face = PARTY.record * p + 0x38;
    if (found >= 0) file[face] = LETTERS.charCodeAt(found);
    if (file[face]! > 0x56) file[face] = 0x56;
    for (let i = 1; i < name.length; i++) {
      if (alpha(name[i]!) && alpha(name[i - 1]!)) name[i] = name[i]! | 32;
      file[o + 2 + i] = name[i]!;
    }
  }
}

const view = (f: Uint8Array): DataView => new DataView(f.buffer, f.byteOffset, f.byteLength);

export function playerAttrib(file: Uint8Array, p: number, offset: number, size: number): number {
  const d = view(file), a = at(p) + offset;
  return size === 1 ? d.getInt8(a) : size === 2 ? d.getInt16(a, true) : d.getInt32(a, true);
}

export function itemAttrib(file: Uint8Array, t: TransferTables, p: number, slot: number, which: number): number {
  const d = view(file), item = d.getInt16(at(p) + 0xdd + 2 * t.slots[slot]!, true);
  if (item <= 0 || which < 0 || which > 2) return -1;
  const o = PARTY.items + PARTY.itemSize * item;
  return which === 0 ? d.getUint8(o + 2) : d.getInt8(o + (which === 1 ? 4 : 13));
}

export function arrowCount(file: Uint8Array, p: number): number {
  const d = view(file), head = d.getInt16(at(p) + 0xfd, true);
  let count = 0, item = head;
  // the program walks until the ring closes; a broken file must not hang the remake
  while (item > 0 && count < PARTY.itemCount) {
    item = d.getInt16(PARTY.items + PARTY.itemSize * item + 10, true);
    count++;
    if (item === head) break;
  }
  return count;
}
