"""CHARGEN/ITEM.DAT and ITEMTYPE.DAT, read as CHGEN.EXE does (0x635d3 and 0x6368b).
What is known of each byte: docs/aesop-formats.md section 8."""
import struct

ITEM = struct.Struct('<BBBBbBhhhBb')
ITEM_FIELDS = ('unid', 'id', 'bits', 'pic', 'type', 'subpos', 'pos', 'next', 'prev', 'level', 'value')
NAME_SIZE = 35
TYPE = struct.Struct('<HHbBbbbbbbbBH')
TYPE_FIELDS = ('invFlags', 'handFlags', 'armorClass', 'allowedClasses', 'requiredHands', 'dmgNumDiceS', 'dmgNumPipsS',
               'dmgIncS', 'dmgNumDiceL', 'dmgNumPipsL', 'dmgIncL', 'unk1', 'extraProperties')


def load_item_dat(blob: bytes) -> dict:
    """`index` counts from 1; the program's own number for a record is one less (record 0 is "no item")."""
    if len(blob) < 4:
        raise ValueError('ITEM.DAT: too short')
    count = struct.unpack_from('<H', blob)[0]
    names_at = 2 + ITEM.size * count
    if names_at + 2 > len(blob):
        raise ValueError('ITEM.DAT: cut short')
    items = [{'index': i + 1, **dict(zip(ITEM_FIELDS, ITEM.unpack_from(blob, 2 + ITEM.size * i)))}
             for i in range(count)]
    num_names = struct.unpack_from('<H', blob, names_at)[0]
    end = names_at + 2 + NAME_SIZE * num_names
    if end != len(blob):
        raise ValueError('ITEM.DAT: wrong size')
    names = [blob[p:p + NAME_SIZE].split(b'\0')[0].decode('latin1') for p in range(names_at + 2, end, NAME_SIZE)]
    return {'numItems': count, 'items': items, 'numNames': num_names, 'names': names,
            'consumedBytes': end, 'totalBytes': len(blob)}


def load_itemtype_dat(blob: bytes) -> dict:
    if len(blob) < 2:
        raise ValueError('ITEMTYPE.DAT: too short')
    count = struct.unpack_from('<H', blob)[0]
    if 2 + TYPE.size * count != len(blob):
        raise ValueError('ITEMTYPE.DAT: wrong size')
    return {'count': count, 'types': [{'index': i, **dict(zip(TYPE_FIELDS, TYPE.unpack_from(blob, 2 + TYPE.size * i)))}
                                      for i in range(count)]}
