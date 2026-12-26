"""The decoration records the program's loader (2d2c:0130) keeps of each wall set of the user's, by hash.

  <python with unicorn> decoset.py      -> vectors/decoset.json.gz (needs public/assets/landsoflore, npm run lol:extract)
"""
import base64
import hashlib
import json
import struct
from pathlib import Path

from unicorn.x86_const import UC_X86_REG_CS

from oracle import SEGS, Emu, save, unit

DECO = Path(__file__).resolve().parents[3] / 'public/assets/landsoflore/dosvga/engine/deco.json'
KEPT, PAGE = 0x2000, 0x9000     # made-up places for the program's two buffers, inside the scratch segment


def main():
    e = Emu()
    buf = SEGS['buf']
    out = []
    for name, b in sorted(json.loads(DECO.read_text())['dats'].items()):
        dat = base64.b64decode(b)
        e.reset()
        e.unstub()
        files = [struct.pack('<HI', 1, 0), dat]     # the picture file is a stand-in of one entry
        state = dict(opened=-1, at=0, reads=[])

        def open_(emu, a):
            state['opened'] += 1
            state['at'] = 0
            return 5

        def read(emu, a):
            data, n = files[state['opened']], a[3]
            piece = data[state['at']:state['at'] + n]
            state['at'] += n
            emu.uc.mem_write(a[2] * 16 + a[1], piece)
            if state['opened'] == 1:
                state['reads'].append((n, a[2], a[1]))
            return len(piece)

        for where, nargs, effect in (('0000:3d12', 0, None), ('1809:0000', 3, open_), ('1809:084d', 4, read),
                                     ('1809:058d', 1, None), ('215f:0003', 1, lambda emu, a: (buf << 16) | PAGE),
                                     ('2037:0002', 4, lambda emu, a: (buf << 16) | KEPT)):
            e.stub(where, None, nargs, effect)
        assert e.run(unit(0x2d2c, 0x130), [0, buf, 0, buf, 0], count=100000) is not None, name
        n, seg, ofs = state['reads'][-1]
        kept = bytes(e.uc.mem_read(seg * 16 + ofs, n))
        out.append(dict(name=name, size=n, sha1=hashlib.sha1(kept).hexdigest()))
        print(name, len(dat), 'kept', n, 'from', dat.find(kept))
    save('decoset', out, 0)


main()
