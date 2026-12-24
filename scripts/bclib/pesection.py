"""Add a section of compiled C to a copy of the Black Crypt demo's `crypt.exe`.

The demo's `.text` has almost no free space left, so bigger additions get a section of their own: C (32 bit, freestanding, the host's gcc) plus a
piece of assembly for the hooks, linked at the end of the image and appended to the file. Section and file alignment are both 0x1000 in this program.
"""
from __future__ import annotations

import struct
import subprocess
import tempfile
from pathlib import Path

BASE = 0x400000
N_SECTIONS, IMAGE_SIZE, TABLE = 0xE6, 0x130, 0x1D8
CC = ['gcc', '-m32', '-march=i586', '-O2', '-ffreestanding', '-fno-pic', '-fno-pie', '-fno-stack-protector', '-fno-asynchronous-unwind-tables',
      '-fno-tree-loop-distribute-patterns', '-fcf-protection=none', '-mpreferred-stack-boundary=2', '-Wall', '-Werror', '-c']


def _build(stub: str, c_file: Path, va: int) -> tuple[bytes, dict[str, int]]:
    lds = """SECTIONS { . = %#x; .all : { *(.stub) *(.text*) *(.rodata*) *(.data*) . = ALIGN(16); _raw_end = .; }
  .bss : { *(.bss*) *(COMMON) _end = .; } /DISCARD/ : { *(.note*) *(.comment*) *(.eh_frame*) } }""" % va
    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        (t / 's.S').write_text('.intel_syntax noprefix\n.section .stub,"ax"\n' + stub + '\n.section .note.GNU-stack,"",@progbits\n')
        (t / 'l.ld').write_text(lds)

        def run(*a: str) -> str:
            return subprocess.run(a, check=True, capture_output=True, text=True).stdout
        run(*CC, str(c_file), '-o', str(t / 'e.o'))
        run(*CC, str(t / 's.S'), '-o', str(t / 's.o'))
        run('ld', '-m', 'elf_i386', '-T', str(t / 'l.ld'), str(t / 's.o'), str(t / 'e.o'), '-o', str(t / 'x.elf'))
        run('objcopy', '-O', 'binary', '-j', '.all', str(t / 'x.elf'), str(t / 'x.bin'))
        syms = {p[2]: int(p[0], 16) for p in (line.split() for line in run('nm', str(t / 'x.elf')).splitlines()) if len(p) == 3}
        return (t / 'x.bin').read_bytes(), syms


def append(out: bytearray, name: bytes, stub: str, c_file: Path) -> dict[str, int]:
    """Append the section to `out` (its header, the section count and the image size too) and return its symbols."""
    n, image = struct.unpack_from('<H', out, N_SECTIONS)[0], struct.unpack_from('<I', out, IMAGE_SIZE)[0]
    hdr = TABLE + 40 * n
    names = [bytes(out[TABLE + 40 * i:TABLE + 40 * i + 8]) for i in range(n)]
    if len(out) % 0x1000 or image % 0x1000 or hdr + 40 > 0x1000 or any(out[hdr:hdr + 40]):
        raise ValueError('the section table is not the known demo build\'s')
    if name.ljust(8, b'\0') in names:
        raise ValueError(f'already patched: section {name.decode()} exists')
    raw, syms = _build(stub, c_file, BASE + image)
    vsize = syms['_end'] - (BASE + image)
    raw += bytes(-len(raw) % 0x1000)
    out[hdr:hdr + 40] = name.ljust(8, b'\0') + struct.pack('<6I2HI', vsize, image, len(raw), len(out), 0, 0, 0, 0, 0xE0000060)
    struct.pack_into('<H', out, N_SECTIONS, n + 1)
    struct.pack_into('<I', out, IMAGE_SIZE, image + (vsize + 0xFFF & ~0xFFF))
    out += raw
    return syms


def header_bytes(n: int) -> set[int]:
    """File offsets `append` changes in the headers when it adds section number `n` (0-based)."""
    return {*range(N_SECTIONS, N_SECTIONS + 2), *range(IMAGE_SIZE, IMAGE_SIZE + 4), *range(TABLE + 40 * n, TABLE + 40 * n + 40)}
