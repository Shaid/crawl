"""Numbers that live in the data segment of the user's MM.EXE (our own code).

The segment starts at image offset 0x107B0 behind a 0x200-byte header (`tools/mm1/remake/image.ts`); the offsets
used here are the ones the verified ports in `tools/mm1/{screen,ovr}.ts` read. Nothing from the executable is kept
in the source: it is read when asked for.
"""
from __future__ import annotations

import struct
from functools import lru_cache
from pathlib import Path

DEFAULT_DIR = Path(__file__).resolve().parents[2] / 'data' / 'mm1' / 'dosega'
DS_FILE_OFFSET = 0x200 + 0x107B0


@lru_cache(maxsize=4)
def _image(path: str) -> bytes:
    return Path(path).read_bytes()


def ds_bytes(offset: int, count: int, data_dir: str | Path = DEFAULT_DIR) -> bytes:
    exe = _image(str(Path(data_dir) / 'MM.EXE'))
    out = exe[DS_FILE_OFFSET + offset:DS_FILE_OFFSET + offset + count]
    if len(out) != count:
        raise ValueError('MM.EXE is too small: not the expected build')
    return out


def ds_words(offset: int, count: int, data_dir: str | Path = DEFAULT_DIR) -> list[int]:
    return list(struct.unpack(f'<{count}H', ds_bytes(offset, 2 * count, data_dir)))
