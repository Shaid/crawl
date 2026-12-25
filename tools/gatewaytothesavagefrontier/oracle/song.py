"""The songs: the call 0x3B82E(13 / 16 / 17) and the sequencer 0x47E3C stepped
as the game's Music.task steps it, with the registers' writes recorded. Songs
made up (vectors in full) and the user's GateWay.slb (hashes only). Writes
vectors/song.json.

    tools/mm2/rules_oracle/.venv/bin/python tools/gatewaytothesavagefrontier/oracle/song.py
"""
import hashlib
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import sound as base  # noqa: E402
from gsf import ROOT, SYN  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / 'vectors/song.json'
LIB = SYN + 0x20000
STEPS_LIMIT = 40000


class Songs(base.Sound):
    def __init__(self):
        super().__init__()
        g = self.g
        self.now = 1
        g.stub_at(0x4D24C, 'time', ret=lambda: (g.calls.pop(), self.now)[1])

    def load(self, songs, on=True):
        """what 0x47BE0 leaves: the songs in one block, their offsets and the count"""
        g = self.g
        at, offsets = 0, [0]
        for s in songs:
            at += len(s)
            offsets.append(at)
        g.w(LIB, b''.join(songs) + bytes(16))
        g.w32(g.a4 - 0x2FC4, LIB)
        g.w(g.a4 - 0x3018, b''.join(struct.pack('>H', o) for o in offsets))
        g.w8(g.a4 - 0x2FC6, len(songs))
        g.w(g.a4 + 0x13C, bytes(14 * 5))
        g.w16(g.a4 + 0x182, 0xFFFF)
        g.w8(g.a4 + 0x184, 1)
        g.w8(g.a4 - 0x4CAC, 2)
        g.w8(g.a4 - 0x2A4C, on)
        g.w8(g.a4 - 0x459E, 0)
        for off, wave in zip((0x2A3E, 0x2A42, 0x2A46), base.WAVES):
            g.w32(g.a4 - off, wave)
        self.regs = {}

    def playing(self):
        return any(self.g.r32(self.g.a4 + 0x13C + 14 * i) for i in range(5))

    def run(self, call, then=None, limit=STEPS_LIMIT):
        """call the song, then step to its end; `then` = {step: call number}"""
        g = self.g
        rows = []
        self.out, self.now = [], 1
        g.call(0x3B82E, ('w', call), count=5_000_000)
        rows.append([-1, self.out])
        k = 0
        while self.playing() and k < limit:
            self.out, self.now = [], 1 + 2 * k
            if then and k in then:
                g.call(0x3B82E, ('w', then[k]), count=5_000_000)
            g.call(0x47E3C, ('l', self.now), count=5_000_000)
            if self.out:
                rows.append([k, self.out])
            k += 1
        return {'call': call, 'then': then or {}, 'steps': k, 'rows': rows}


def song(r):
    voices = r.randrange(1, 6)
    tracks = []
    for _ in range(voices):
        t = b''
        previous = 60
        for _ in range(r.randrange(0, 14)):
            what = r.random()
            if what < 0.1:
                t += bytes([0x84, r.choice([0, 1, 9, 64, 127, 255, r.randrange(256)])])
            elif what < 0.15:
                t += bytes([0x81, r.randrange(256)])
            elif what < 0.2:
                t += bytes([r.choice([0x82, 0x83, 0x90, 0xFE]), r.randrange(256)])
            else:
                note = r.choice([0x80, previous, previous, r.randrange(0, 0x80), r.randrange(30, 90)])
                previous = note if note != 0x80 else previous
                length = r.choice([2, 3, 4, 5, 6, 7, r.randrange(64), r.randrange(256)])
                if r.random() < 0.15:
                    length |= 0x40
                t += bytes([note, length])
        tracks.append(t + bytes([0xFF, 0]))
    # offsets are from the fifteenth byte
    head = 0xE
    offsets, body = [], b''
    for t in tracks:
        offsets.append(len(body))
        body += t
    words = offsets + [0] * (5 - voices)
    tempo = r.choice([230, 1000, 3000, 9000, 24000, 65535, r.randrange(229, 65536)])
    return struct.pack('>HBB5H', tempo, r.choice([0, 30, 127, 255, r.randrange(256)]), voices, *words) + body


def main():
    s = Songs()
    r = random.Random(11)
    out = {'synthetic': [], 'retail': None}
    periods = [s.g.r16(s.g.a4 - 0x468C + 2 * i) for i in range(12)]
    slb = ROOT / 'data/ssi/GatewayToSavageFrontier/data/DiskA/GateWay.slb'
    if slb.exists():
        d = slb.read_bytes()
        count = d[8]
        offs = struct.unpack_from(f'>{count + 1}H', d, 10)
        base_at = 10 + 2 * (count + 1)
        songs = [d[base_at + offs[i]:base_at + offs[i + 1]] for i in range(count)]
        out['retail'] = []
        for call in (13, 16, 17):
            s.load(songs)
            run = s.run(call)
            out['retail'].append({'call': call, 'steps': run['steps'],
                                  'hash': hashlib.sha1(json.dumps(run['rows'], separators=(',', ':')).encode()).hexdigest()})
            print('song', call, run['steps'], 'steps', len(run['rows']), 'with requests')
    for case in range(120):
        songs = [song(r) for _ in range(3)]
        on = case % 17 != 5
        s.load(songs, on)
        then = None
        if case % 6 == 1:
            then = {r.randrange(1, 60): r.choice([0, 255, 13, 16])}
            if case % 12 == 1:
                then = {3: 0, r.randrange(4, 60): 1}
        run = s.run(r.choice([13, 16, 17]), then, limit=1500)
        run['on'] = on
        run['songs'] = [x.hex() for x in songs]
        out['synthetic'].append(run)
    out['periods'] = len(periods)
    OUT.write_text(json.dumps(out, separators=(',', ':')))
    print(len(out['synthetic']), 'made-up runs; retail', bool(out['retail']), OUT.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
