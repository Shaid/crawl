#!/usr/bin/env python3
"""Give Black Crypt's Windows demo its ending after the last blow (plan
Phase 8, `docs/blackcrypt/dos/full-game-restoration-plan.md`; TODO
`blackcrypt-dos-ending`).

The Windows FORCEHAMMER removes the boss, sets stage 5 (`word[0x46f84a]`) and
returns: the write that leaves the dungeon for the epilogue on the Amiga is
not there. The party-dead ending IS there: the tick routine sets the leave
word `word[0x4738b4] = 2` (`0x4247c9`), the dungeon loop returns on any
non-zero value (`0x41be96`), and `0x41bbd5` shows menu page 6, four centred
lines built by `0x402a50`, which any click leaves. This patch reuses that
whole route:

* `0x41ab9f` (the stage-5 write, 9 B) jumps to a cave that makes the same
  write and also sets the leave word to 2;
* `0x402a50` (page 6's builder) jumps to a cave that, at stage 5 only, prints
  the closing lines below through the game's own centred-line routine
  `0x402800(str, row)` and returns the builder's own value 0xa ("any click");
  at every other stage it goes on with the party-dead text as before.

Stage 5 is written nowhere else and a new game resets it (`0x41b98a`), so the
page cannot stand in for a real defeat. The text is this project's own, not
the game's. As after a defeat, what follows the page is the menu routine's
return (`0x402764`), which ends the program.

**The Amiga epilogue.** A new section `.bcend` holds `scripts/crypt_ending/ending.c`
(the C port of the epilogue overlay, checked against the overlay's recorded
traces by `scripts/crypt_ending/verify.py`), compiled here with the host's gcc.
`0x41bbd5`, where the page is asked for, jumps to a stub there: at stage 5 it
plays the epilogue from the user's own `bcdfu` / `bcdfv` (and `ending-*.pcm`)
beside the program and returns past the page; when those files are missing, or
at a real defeat, it goes on to the page. So the page above is the fallback.

Same rules as the other patchers: never patches in place, refuses unknown
input, never writes under `data/`; no patched binary is committed.
"""
import argparse
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bclib import x86patch  # noqa: E402

BASE = 0x400000
STAGE_HOOK = 0x41AB9F      # mov word ptr [0x46f84a], 5
PAGE_HOOK = 0x402A50       # push 0xa / push 0x430668
CAVE = 0x42DF70            # after Phase 4's tail (ends 0x42df69)
TEXT = 0x42F640            # after Phase 7's credit (ends 0x42f623)

# (screen row 0..24, line). "Font" glyphs run 0x20..0x5A; the frame leaves 32 columns.
LINES = [
    (6, 'THE LAST BLOW HAS FALLEN.'),
    (8, 'ESTOROTH IS NO MORE,'),
    (10, 'AND THE BLACK CRYPT IS STILL.'),
    (13, 'YOUR PARTY CLIMBS TOWARD'),
    (15, 'THE DAYLIGHT, ITS WORK DONE.'),
    (18, 'THANK YOU FOR PLAYING.'),
]
for _row, _s in LINES:
    assert 0 < _row < 25 and len(_s) <= 32 and all(0x20 <= ord(c) <= 0x5A for c in _s)
# {row byte, text, 0} repeated, then a 0 row
TEXT_BYTES = b''.join(bytes([r]) + s.encode('ascii') + b'\0' for r, s in LINES) + b'\0'

CAVE_SOURCE = f"""
    mov word ptr [0x46f84a], 5
    mov word ptr [0x4738b4], 2
    jmp 0x41aba8
page:
    cmp word ptr [0x46f84a], 5
    je won
    push 0xa
    push 0x430668
    jmp 0x402a57
won:
    push esi
    mov esi, {TEXT:#x}
next:
    movzx eax, byte ptr [esi]
    inc esi
    test eax, eax
    je done
    push eax
    push esi
    call 0x402800
    add esp, 8
skip:
    mov al, byte ptr [esi]
    inc esi
    test al, al
    jne skip
    jmp next
done:
    pop esi
    mov ax, 0xa
    ret
"""
# x86patch.assemble(CAVE_SOURCE, CAVE)
CAVE_BYTES = bytes.fromhex(
    '66c7054af84600050066c705b43847000200e921ccfeff66833d4af846000574'
    '0c6a0a6868064300e9ba4afdff56be40f642000fb6064685c074135056e84e48'
    'fdff83c4088a064684c075f9ebe55e66b80a00c3'
)
PAGE_ENTRY = CAVE + 23     # `page:`


def _jmp(at: int, to: int, size: int) -> bytes:
    return b'\xe9' + (to - at - 5).to_bytes(4, 'little', signed=True) + b'\x90' * (size - 5)


# (name, vaddr, bytes expected before, bytes after)
WINDOWS = [
    ('stage hook', STAGE_HOOK, bytes.fromhex('66c7054af846000500'), _jmp(STAGE_HOOK, CAVE, 9)),
    ('page hook', PAGE_HOOK, bytes.fromhex('6a0a6868064300'), _jmp(PAGE_HOOK, PAGE_ENTRY, 7)),
    ('cave', CAVE, bytes(len(CAVE_BYTES)), CAVE_BYTES),
    ('text', TEXT, bytes(len(TEXT_BYTES)), TEXT_BYTES),
]
assert CAVE + len(CAVE_BYTES) <= 0x42E000 and TEXT + len(TEXT_BYTES) <= 0x430000


# --- the epilogue's section ------------------------------------------------------
SECTION = b'.bcend\0\0'
SECTION_VA = 0x47A000        # SizeOfImage of the stock file; its four sections end there
SECTION_FILE = 0x3E000       # end of the stock file
SECTION_HDR = 0x1D8 + 4 * 40
LEAVE_HOOK = 0x41BBD5        # push 6 / call 0x402b40 (page 6)
ENDING_C = Path(__file__).resolve().parent / 'crypt_ending' / 'ending.c'
STUB = """
    .intel_syntax noprefix
    .section .stub,"ax"
    cmp word ptr [0x46f84a], 5
    jne 1f
    call ending
    test eax, eax
    jne 2f
1:  push 6
    mov eax, 0x402b40
    call eax
    mov ecx, 0x41bbdc
    jmp ecx
2:  mov eax, 0x41bbdf
    jmp eax
    .section .note.GNU-stack,"",@progbits
"""
LDS = """SECTIONS { . = %#x; .all : { *(.stub) *(.text*) *(.rodata*) *(.data*) . = ALIGN(16); _raw_end = .; }
  .bss : { *(.bss*) *(COMMON) _end = .; } /DISCARD/ : { *(.note*) *(.comment*) *(.eh_frame*) } }""" % SECTION_VA


def build_section() -> tuple[bytes, int]:
    """(raw bytes, virtual size) of the epilogue's code, linked at SECTION_VA."""
    with tempfile.TemporaryDirectory() as td:
        t = Path(td)
        (t / 's.S').write_text(STUB)
        (t / 'l.ld').write_text(LDS)
        cc = ['gcc', '-m32', '-march=i586', '-O2', '-ffreestanding', '-fno-pic', '-fno-pie', '-fno-stack-protector', '-fno-asynchronous-unwind-tables',
              '-fno-tree-loop-distribute-patterns', '-fcf-protection=none', '-mpreferred-stack-boundary=2', '-Wall', '-Werror', '-c']
        run = lambda *a: subprocess.run(a, check=True, capture_output=True, text=True).stdout  # noqa: E731
        run(*cc, str(ENDING_C), '-o', str(t / 'e.o'))
        run(*cc, str(t / 's.S'), '-o', str(t / 's.o'))
        run('ld', '-m', 'elf_i386', '-T', str(t / 'l.ld'), str(t / 's.o'), str(t / 'e.o'), '-o', str(t / 'x.elf'))
        run('objcopy', '-O', 'binary', '-j', '.all', str(t / 'x.elf'), str(t / 'x.bin'))
        end = next(int(line.split()[0], 16) for line in run('nm', str(t / 'x.elf')).splitlines() if line.endswith(' _end'))
        return (t / 'x.bin').read_bytes(), end - SECTION_VA


def add_section(out: bytearray) -> None:
    """Append `.bcend` and its section header, and send the page request there."""
    if len(out) != SECTION_FILE or struct.unpack_from('<H', out, 0xE6)[0] != 4 or struct.unpack_from('<I', out, 0x130)[0] != SECTION_VA - BASE \
            or any(out[SECTION_HDR:SECTION_HDR + 40]):
        raise ValueError('the section table is not the known demo build\'s, or already patched')
    raw, vsize = build_section()
    raw += bytes(-len(raw) % 0x1000)
    out[SECTION_HDR:SECTION_HDR + 40] = SECTION + struct.pack('<6I2HI', vsize, SECTION_VA - BASE, len(raw), SECTION_FILE, 0, 0, 0, 0, 0xE0000060)
    struct.pack_into('<H', out, 0xE6, 5)
    struct.pack_into('<I', out, 0x130, SECTION_VA - BASE + (vsize + 0xFFF & ~0xFFF))
    off = LEAVE_HOOK - BASE
    if out[off:off + 5] != bytes.fromhex('6a06e8646f'):
        raise ValueError(f'page request at {LEAVE_HOOK:#x} is {out[off:off + 5].hex()}')
    out[off:off + 5] = _jmp(LEAVE_HOOK, SECTION_VA, 5)
    out += raw


def patch(data: bytes) -> bytes:
    """A patched copy of `data`; ValueError if a window is not what it should be."""
    out = bytearray(data)
    for name, va, before, after in WINDOWS:
        off = va - BASE
        got = bytes(data[off:off + len(before)])
        if got != before:
            raise ValueError(f'{name} at {va:#x} is {got.hex()}, expected {before.hex()}: '
                             'not the known demo build, or already patched')
        out[off:off + len(after)] = after
    x86patch.fix_virtual_size(out, '.text')
    x86patch.fix_virtual_size(out, '.rdata')
    add_section(out)
    return bytes(out)


def preview(patched: bytes) -> bytes:
    """A copy for looking at the ending only: the dungeon loop `0x41bc00` returns at once as after the last blow, so New Game goes straight to it."""
    out = bytearray(patched)
    code = bytes.fromhex('66c7054af84600050066c705b438470002006631c0c3')     # stage = 5, leave word = 2, return
    off = 0x41BC00 - BASE
    if out[off:off + 2] != b'\x66\x83':
        raise ValueError('0x41bc00 is not the dungeon loop')
    out[off:off + len(code)] = code
    return bytes(out)


def _self_check(original: bytes, patched: bytes) -> list[str]:
    assert len(patched) > len(original) == SECTION_FILE and len(patched) % 0x1000 == 0
    owned = {*range(0xE6, 0xE8), *range(0x130, 0x134), *range(SECTION_HDR, SECTION_HDR + 40), *range(LEAVE_HOOK - BASE, LEAVE_HOOK - BASE + 5)}
    for name, va, _before, after in WINDOWS:
        off = va - BASE
        assert patched[off:off + len(after)] == after, name
        owned.update(range(off, off + len(after)))
    for sec in ('.text', '.rdata'):
        x86patch.check_virtual_size(patched, sec)
        off = x86patch.VIRTUAL_SIZE_FIX[sec][0]
        owned.update(range(off, off + 4))
    stray = [i for i, (a, b) in enumerate(zip(original, patched)) if a != b and i not in owned]
    assert not stray, f'bytes changed outside the windows: {stray[:4]}'
    if not x86patch.have_toolchain():
        return ['cave: re-assembly SKIPPED (binutils not on PATH)']
    assert x86patch.assemble(CAVE_SOURCE, CAVE) == CAVE_BYTES, 'cave bytes != source'
    assert x86patch.disassemble(CAVE_BYTES, CAVE)[3][0] == PAGE_ENTRY
    return [f'cave: re-assembled byte-exact ({len(CAVE_BYTES)} B)', f'epilogue section: {len(patched) - len(original):,} B at {SECTION_VA:#x}']


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('input', type=Path)
    ap.add_argument('output', type=Path)
    ap.add_argument('--force', action='store_true', help='overwrite an existing output')
    args = ap.parse_args()
    src, dst = args.input.resolve(), args.output.resolve()
    data_root = (Path(__file__).resolve().parent.parent / 'data').resolve()
    if src == dst or data_root in dst.parents:
        print('error: refusing to patch in place or write under data/', file=sys.stderr)
        return 1
    if dst.exists() and not args.force:
        print(f'error: {dst} exists (pass --force)', file=sys.stderr)
        return 1
    original = src.read_bytes()
    try:
        patched = patch(original)
    except ValueError as e:
        print(f'error: {e}', file=sys.stderr)
        return 1
    notes = _self_check(original, patched)
    dst.write_bytes(patched)
    print(f'patched {src} -> {dst}')
    for n in notes:
        print(f'  {n}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
