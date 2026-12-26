"""What our loaders build from the user's files, against the program's own loaders, by hash: the grid and wall tables of
every level (`2d2c:14a0`, `2d2c:057c`) and the unpacker every picture, tile set and shape goes through (`2ded:0214`).

  <python with unicorn> loadset.py      -> vectors/loadset.json.gz (needs build/cache/landsoflore, npm run lol:extract)
"""
import hashlib
import struct
from pathlib import Path

from oracle import DS, SEGS, Emu, X, save, unit

PAKS = Path(__file__).resolve().parents[3] / 'build/cache/landsoflore/iso/DATA'
SRC, PAGE = 0x9000, 0xb000      # free segments for the packed file and the program's page
sha = lambda b: hashlib.sha1(b).hexdigest()


def pak(path):
    data, p, entries = path.read_bytes(), 0, []
    while p + 4 <= len(data):
        at = struct.unpack_from('<I', data, p)[0]
        p += 4
        if not at or at > len(data):
            break
        end = data.index(b'\0', p)
        entries.append((data[p:end].decode('latin1').upper(), at))
        p = end + 1
    ends = [a for _, a in entries[1:]] + [len(data)]
    return {n: data[a:b] for (n, a), b in zip(entries, ends)}


def main():
    e = Emu()
    out, lost = [], 0
    state = dict(data=b'', at=0)

    def open_(emu, a):
        state['at'] = 0
        return 5

    def read(emu, a):
        n = a[3] | a[4] << 16
        piece = state['data'][state['at']:state['at'] + n]
        state['at'] += len(piece)
        emu.uc.mem_write(a[2] * 16 + a[1], piece)
        return len(piece)

    def seek(emu, a):
        state['at'] += a[1] | a[2] << 16

    def stubs():
        e.unstub()
        for where, nargs, effect in (('0000:4b99', 0, None), ('1809:0000', 0, open_), ('1809:084d', 5, read),
                                     ('1809:0e76', 4, seek), ('1809:058d', 0, None),
                                     ('215f:001d', 1, lambda emu, a: PAGE << 16),
                                     ('215f:0003', 1, lambda emu, a: PAGE << 16)):
            e.stub(where, None, nargs, effect)
        for at in (0x130, 0x35c):
            e.stub(unit(0x2d2c, at), None, 0)
        e.stub(unit(0x2d2c, 0x21a), 'decoration', 1, lambda emu, a: 0)

    for n in range(1, 30):
        path = PAKS / f'L{n:02}.PAK'
        if not path.exists():
            continue
        files = pak(path)
        wll, cmz = files.get(f'LEVEL{n}.WLL'), files.get(f'LEVEL{n}.CMZ')
        if not wll or not cmz:
            continue
        e.reset()
        stubs()
        e.uc.mem_write(DS * 16 + 0x368b + 8, struct.pack('<I', 0x10000))
        for start, size in ((0x531e, 80), (0x53be, 80), (0x8203, 0x2800)):
            e.uc.mem_write(DS * 16 + start, bytes(size))
        for start in (0x56, 0x3835):
            e.uc.mem_write(SEGS['fs'] * 16 + start, bytes(80))
        state['data'] = wll
        ok = e.run(unit(0x2d2c, 0x14a0), [n, 0], count=300000) is not None
        state['data'] = cmz
        ok = ok and e.run(unit(0x2d2c, 0x57c), [0, SRC], count=20000000) is not None
        if not ok:
            lost += 1
            continue
        ds, fs = DS * 16, SEGS['fs'] * 16
        out.append(dict(kind='level', name=n,
                        blocks=sha(bytes(e.uc.mem_read(ds + 0x8203, 0x2800))),
                        walls=sha(b''.join(bytes(e.uc.mem_read(a, 80)) for a in (ds + 0x531e, ds + 0x53be, fs + 0x56, fs + 0x3835)))))
    seen = {}
    for path in sorted(PAKS.glob('*.PAK')):
        for name, data in sorted(pak(path).items()):
            ext = name.rsplit('.', 1)[-1]
            if ext not in ('VCN', 'VMP', 'CPS', 'CMZ', 'SHP') or len(data) < 10:
                continue
            kind, size, pal = struct.unpack_from('<HIH', data, 2)
            if kind not in (0, 4) or not 0 < size < 0x10000 or seen.get(ext, 0) >= {'CMZ': 4}.get(ext, 12):
                continue
            seen[ext] = seen.get(ext, 0) + 1
            e.reset()
            stubs()
            packed = data[2:8] + bytes(2) + data[10 + pal:]
            e.uc.mem_write(SRC * 16, packed)
            e.uc.mem_write(PAGE * 16, bytes(0x10000))
            if e.run(unit(0x2ded, 0x214), [0, SRC, 0, PAGE], count=20000000) is None:
                lost += 1
                continue
            out.append(dict(kind=ext, name=f'{path.name}/{name}', size=size, sha=sha(bytes(e.uc.mem_read(PAGE * 16, size)))))
    print('files', seen)
    save('loadset', out, lost)


main()
