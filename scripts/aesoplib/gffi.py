"""GFF film files (INTRO, DARK, LICH, FINALE), written from CINE.EXE: opening 0x0f3c8, tag search 0x0fd8f, asset
search 0x0feec. Layout: docs/aesop-formats.md section 6."""
import struct
from dataclasses import dataclass, field

GFFI_ID = b'GFFI'
HEADER_SIZE = 0x1c
NEWEST = 0x30000                            # the program refuses files of a later version


@dataclass
class GffAsset:
    tag: str
    unique: int
    offset: int
    size: int


@dataclass
class Gffi:
    data: bytes
    directory_offset: int
    directory_size: int                     # the size the directory gives itself
    number_of_tags: int
    assets: list = field(default_factory=list)

    def by_tag(self, tag: str) -> list:
        return [a for a in self.assets if a.tag == tag.rstrip()]

    def read(self, asset: GffAsset) -> bytes:
        return self.data[asset.offset:asset.offset + asset.size]


def load(path) -> Gffi:
    with open(path, 'rb') as f:
        data = f.read()
    if len(data) < HEADER_SIZE or data[:4] != GFFI_ID:
        raise ValueError(f'{path}: not a GFF file')
    version, _, at, length = struct.unpack_from('<4I', data, 4)
    if version > NEWEST or length < 10 or at + length > len(data):
        raise ValueError(f'{path}: bad header')
    tags_at, size, tags = struct.unpack_from('<IIH', data, at)
    out = Gffi(data, at, size, tags)
    end, p = at + length, at + tags_at + 2
    if tags_at != 8 or size > length:
        raise ValueError(f'{path}: bad directory')
    for _ in range(tags):
        if p + 8 > end:
            raise ValueError(f'{path}: bad directory')
        tag, count = struct.unpack_from('<4sI', data, p)
        p += 8
        if count & 0x80000000:              # ranges of numbers with an index of their own; no known file has it
            raise ValueError(f'{path}: tag with an indexed list')
        if p + 12 * count > end:
            raise ValueError(f'{path}: bad directory')
        for _ in range(count):
            unique, offset, n = struct.unpack_from('<3I', data, p)
            p += 12
            if offset + n > len(data):
                raise ValueError(f'{path}: bad asset')
            out.assets.append(GffAsset(tag.decode('latin1').rstrip(), unique, offset, n))
    return out
