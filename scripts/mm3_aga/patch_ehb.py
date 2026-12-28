#!/usr/bin/env python3
"""64 colours (extra half-bright) for any Amiga that has the mode, with the DOS version's pictures: the faster 68000
build (patch_68000.py) on 6 colour planes in place of 5, as a patch of the user's own copy.

    python3 scripts/mm3_aga/patch_ehb.py        # writes build/mm3-aga/install-ehb (needs mm3:extract, mm3:extract:vga)

Changed besides what patch_68000.py does: every place that counts planes (patch_painter.py, patch_game.wide_screens),
the screen's depth and mode, the program's 32 colours (ehb_pictures.py), the archives (convert_cc.py), a clear the old
blitter can do, and a fault of the 3/4 shrinker on narrow pictures.  OV3 is not touched.  Checks: verify_ehb.py."""
import hashlib, os, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(HERE)
import patch_game as G                                              # noqa: E402
import patch_painter                                                # noqa: E402
import patch_68000                                                  # noqa: E402
from patch_game import w                                            # noqa: E402

# the store of prepared pictures: its size, the free chip memory it is taken from, and what must be left
ROOM = 192 * 1024, 304 * 1024, 64 * 1024
PLANES, UNPACK_BYTES, HALF_BRIGHT, GAME_PALETTE = 6, 7 * 8000, 0x80, 0x4a62


def patch(b, colours, store=True, room=ROOM):
    changed = {'root': [], 'ov1': [], 'data': []}

    def widen(b, L):
        out = bytearray(patch_painter.patch(b, PLANES))

        def put(area, base, at, old, new):
            assert bytes(out[base + at:base + at + len(old)]) == old, 'unexpected bytes at %s+%X' % (area, at)
            out[base + at:base + at + len(new)] = new
            changed[area].append((at, len(new)))
        G.wide_screens(put, out, L, PLANES, UNPACK_BYTES)
        d = L['root'][1]['data']
        put('data', d, 0x7ffe + G.NEWSCREEN + 8, w(5), w(PLANES))
        put('data', d, 0x7ffe + G.NEWSCREEN + 12, w(0), w(HALF_BRIGHT))
        assert len(colours) == 64
        put('data', d, GAME_PALETTE, bytes(out[d + GAME_PALETTE:d + GAME_PALETTE + 64]), colours)
        return out

    program, facts = patch_68000.patch(b, store, PLANES, widen, room)
    facts['areas'] = changed
    return program, facts


def build(colours, store=True, room=ROOM):
    b = open(G.EXE, 'rb').read()
    if hashlib.sha256(b).hexdigest() != patch_painter.SHA256:
        sys.exit('not the executable these offsets were worked out on; nothing written')
    return patch(b, colours, store, room)


def main():
    import convert_cc
    import ehb_pictures
    import install
    install.dos_cells()
    pictures = ehb_pictures.load()
    program, facts = build(pictures.table)
    staging = os.path.join(install.BUILD, 'cc-ehb')
    convert_cc.convert_all(staging, pictures)
    target = os.path.join(install.BUILD, 'install-ehb')
    install.copy_game(target)                       # the program goes in last
    for name in convert_cc.ARCHIVES:
        shutil.copyfile(os.path.join(staging, name), os.path.join(target, name))
    with open(os.path.join(target, install.PROGRAM), 'wb') as f:
        f.write(program)
    print('ready: %s (program +%d bytes)' % (os.path.relpath(target, G.REPO), facts['delta']))


if __name__ == '__main__':
    main()
