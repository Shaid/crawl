"""`TEXT.DAT` (our own code, from the file): a table of u16 offsets, one per string, then NUL-terminated strings.
The first offset is therefore twice the number of strings."""
from __future__ import annotations

import struct


def parse_text_dat(data: bytes) -> list[str]:
    (first,) = struct.unpack_from('<H', data, 0)
    offsets = struct.unpack_from(f'<{first // 2}H', data, 0)
    if any(b < a for a, b in zip(offsets, offsets[1:])):
        raise ValueError('TEXT.DAT: offsets not monotonically increasing')
    return [data[o:data.index(0, o)].decode('latin-1') for o in offsets]
