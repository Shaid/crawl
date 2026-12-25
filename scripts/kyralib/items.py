"""`ITEM.DAT` and `ITEMTYPE.DAT` (our own code, from the files; both end exactly at the last record).

ITEM.DAT: u16 count, 14-byte item records, u16 count, 35-byte NUL-padded names.
ITEMTYPE.DAT: u16 count, 16-byte records.
The names of the fields are this project's; the same record is read by tools/eotb/items.ts from `EOB.EXE`'s side.
"""
from __future__ import annotations

import struct
from dataclasses import asdict, dataclass

_ITEM = struct.Struct('<BBBbbBhhhBb')
_TYPE = struct.Struct('<HH9bBH')
_NAME = 35


@dataclass
class EobItem:
    name_unid: int
    name_id: int
    flags: int
    icon: int
    type: int
    pos: int
    block: int
    next: int
    prev: int
    level: int
    value: int


@dataclass
class EobItemType:
    inv_flags: int
    hand_flags: int
    armor_class: int
    allowed_classes: int
    required_hands: int
    dmg_num_dice_s: int
    dmg_num_pips_s: int
    dmg_inc_s: int
    dmg_num_dice_l: int
    dmg_num_pips_l: int
    dmg_inc_l: int
    unk1: int
    extra_properties: int


def parse_item_dat(data: bytes) -> tuple[list[EobItem], list[str]]:
    (count,) = struct.unpack_from('<H', data, 0)
    items = [EobItem(*_ITEM.unpack_from(data, 2 + i * _ITEM.size)) for i in range(count)]
    at = 2 + count * _ITEM.size
    (names,) = struct.unpack_from('<H', data, at)
    at += 2
    end = at + names * _NAME
    if end != len(data):
        raise ValueError(f'ITEM.DAT: expected to land exactly on EOF ({len(data)}), stopped at {end}')
    return items, [data[o:o + _NAME].split(b'\0')[0].decode('latin-1') for o in range(at, end, _NAME)]


def item_dat_to_json(item_dat: tuple[list[EobItem], list[str]]) -> dict:
    items, names = item_dat
    return {'items': [asdict(i) for i in items], 'names': list(names)}


def parse_itemtype_dat(data: bytes) -> list[EobItemType]:
    (count,) = struct.unpack_from('<H', data, 0)
    types = [EobItemType(*_TYPE.unpack_from(data, 2 + i * _TYPE.size)) for i in range(count)]
    end = 2 + count * _TYPE.size
    if end != len(data):
        raise ValueError(f'ITEMTYPE.DAT: expected to land exactly on EOF ({len(data)}), stopped at {end}')
    return types


def itemtype_dat_to_json(types: list[EobItemType]) -> dict:
    return {'types': [asdict(t) for t in types]}
