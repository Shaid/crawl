/**
 * Eye of the Beholder II (Amiga) `ITEM.DAT` and `ITEMTYPE.DAT`: the records of the DOS files (see
 * scripts/kyralib/items.py) with their words stored big-endian.
 *
 * Our own code, from the files: both end exactly at the last record.
 *   ITEM.DAT      u16 count, 14-byte item records, u16 count, 35-byte NUL-padded names
 *   ITEMTYPE.DAT  u16 count, 16-byte records
 * The field names are this project's.
 */

export interface EobItem {
  nameUnid: number;
  nameId: number;
  flags: number;
  icon: number;
  type: number;
  pos: number;
  block: number;
  next: number;
  prev: number;
  level: number;
  value: number;
}

export interface EobItemType {
  invFlags: number;
  handFlags: number;
  armorClass: number;
  allowedClasses: number;
  requiredHands: number;
  dmgNumDiceS: number;
  dmgNumPipsS: number;
  dmgIncS: number;
  dmgNumDiceL: number;
  dmgNumPipsL: number;
  dmgIncL: number;
  unk1: number;
  extraProperties: number;
}

const ITEM_BYTES = 14;
const TYPE_BYTES = 16;
const NAME_BYTES = 35;

const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

function mustEndAt(file: string, data: Uint8Array, end: number): void {
  if (end !== data.length) throw new Error(`${file}: expected to land exactly on EOF (${data.length}), stopped at ${end}`);
}

export function decodeItemDat(data: Uint8Array): { items: EobItem[]; names: string[] } {
  const view = viewOf(data);
  const count = view.getUint16(0);
  const items: EobItem[] = [];
  for (let at = 2; items.length < count; at += ITEM_BYTES) {
    items.push({
      nameUnid: view.getUint8(at),
      nameId: view.getUint8(at + 1),
      flags: view.getUint8(at + 2),
      icon: view.getInt8(at + 3),
      type: view.getInt8(at + 4),
      pos: view.getInt8(at + 5),
      block: view.getInt16(at + 6),
      next: view.getInt16(at + 8),
      prev: view.getInt16(at + 10),
      level: view.getUint8(at + 12),
      value: view.getInt8(at + 13),
    });
  }
  let at = 2 + count * ITEM_BYTES;
  const nameCount = view.getUint16(at);
  at += 2;
  mustEndAt('ITEM.DAT', data, at + nameCount * NAME_BYTES);
  const names: string[] = [];
  for (; names.length < nameCount; at += NAME_BYTES) {
    const field = data.subarray(at, at + NAME_BYTES);
    const nul = field.indexOf(0);
    names.push(String.fromCharCode(...(nul < 0 ? field : field.subarray(0, nul))));
  }
  return { items, names };
}

export function decodeItemTypeDat(data: Uint8Array): EobItemType[] {
  const view = viewOf(data);
  const count = view.getUint16(0);
  mustEndAt('ITEMTYPE.DAT', data, 2 + count * TYPE_BYTES);
  return Array.from({ length: count }, (_, i) => {
    const at = 2 + i * TYPE_BYTES;
    const byte = (offset: number) => view.getInt8(at + offset);
    return {
      invFlags: view.getUint16(at),
      handFlags: view.getUint16(at + 2),
      armorClass: byte(4),
      allowedClasses: byte(5),
      requiredHands: byte(6),
      dmgNumDiceS: byte(7),
      dmgNumPipsS: byte(8),
      dmgIncS: byte(9),
      dmgNumDiceL: byte(10),
      dmgNumPipsL: byte(11),
      dmgIncL: byte(12),
      unk1: view.getUint8(at + 13),
      extraProperties: view.getUint16(at + 14),
    };
  });
}
