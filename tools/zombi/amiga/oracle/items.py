#!/usr/bin/env python3
"""Zombi item overlay oracle: the room redraw (hunk 0 + $36F4) and the value -> frame map ($2918).

The two blitters are stubbed: $93C4 (background) does nothing, $951C records its frame and
destination. $2AD6 (the per-object draw) runs as the game's code and is only observed, over a
frame table at A4+$606 (objet.seq headers, $84 B each) whose bitmap pointers are markers.

  oracle/items.py synth   item-vectors.json  (made-up slot grids, committed)
  oracle/items.py retail  item-retail.json   (SHA-256 over the user's i-lieux)
"""
import hashlib
import json
import random
import struct
import sys
from pathlib import Path
from unicorn import UC_HOOK_CODE
from unicorn.m68k_const import UC_M68K_REG_A4, UC_M68K_REG_A7, UC_M68K_REG_D0

from hunk import ROOT
from move import CODE, DATA, RECORDS, SENTINEL, STACK, M

HERE = Path(__file__).resolve().parent


class Items(M):
    def __init__(self):
        super().__init__()
        self.drawn = []
        self.blits = []
        for off in (0x93C4, 0x951C):
            self.u.mem_write(CODE + off, b'\x4e\x75')
        for off, fn in ((0x2AD6, self._draw), (0x951C, self._blit)):
            self.u.hook_add(UC_HOOK_CODE, fn, begin=CODE + off, end=CODE + off)

    def frames(self, headers):
        """headers: 67 x (x, y, width, height), written where the game loads objet.seq"""
        for i, (x, y, w, h) in enumerate(headers):
            at = DATA + 0x606 + i * 0x84
            self.u.mem_write(at + 0x36, struct.pack('>HHHH', x, y, w, h))
            self.u.mem_write(at + 0x80, struct.pack('>I', 0x200000 + i))

    def _blit(self, u, addr, size, _):
        sp = u.reg_read(UC_M68K_REG_A7)
        a = struct.unpack('>12I', u.mem_read(sp + 4, 48))
        # frame number, destination x / y, width, height
        self.blits.append([a[0] - 0x200000, a[8], a[9], a[10], a[11]])

    def _draw(self, u, addr, size, _):
        sp = u.reg_read(UC_M68K_REG_A7)
        v, x, y = struct.unpack('>III', u.mem_read(sp + 4, 12))
        self.drawn.append([v & 0xFF, x, y])

    def call(self, off, arg=None):
        u = self.u
        u.mem_write(DATA + 0x6794, struct.pack('>I', 0))
        u.mem_write(STACK, struct.pack('>II', SENTINEL, arg or 0))
        u.reg_write(UC_M68K_REG_A7, STACK)
        u.reg_write(UC_M68K_REG_A4, DATA)
        u.emu_start(CODE + off, SENTINEL, count=40000)

    def room(self, loc):
        self.u.mem_write(RECORDS, bytes(self.records))
        self.u.mem_write(DATA + 0x61FC, bytes([loc]))
        self.drawn, self.blits = [], []
        self.call(0x36F4)
        return self.drawn, self.blits

    def frame(self, value):
        self.call(0x2918, value)
        return self.u.reg_read(UC_M68K_REG_D0) & 0xFF


def synth(seed=11):
    rng = random.Random(seed)
    m = Items()
    headers = [[rng.randrange(8), rng.randrange(16), rng.randrange(5, 33), rng.randrange(3, 33)] for _ in range(67)]
    m.frames(headers)
    rooms = []
    for _ in range(200):
        slots = [rng.choice([0, 0, 0xFF, rng.randrange(1, 76), 48, 122 + rng.randrange(5), 7]) for _ in range(40)]
        recs = bytearray(90 * 50)
        recs[10:50] = bytes(slots)
        m.world(bytes(336), recs)
        rooms.append([slots, *m.room(1)])
    return dict(note='made-up slot grids; outputs of the game routines', headers=headers, rooms=rooms,
                frames=[m.frame(v) for v in range(256)])


def retail():
    m = Items()
    data = ROOT / 'data/zombi/amiga/data'
    m.world((data / 'plan').read_bytes(), (data / 'i-lieux').read_bytes())
    seq = (data / 'objet.seq').read_bytes()
    offs = struct.unpack('>67I', seq[128:128 + 4 * 67])
    m.frames([struct.unpack('>HHHH', seq[o + 0x36:o + 0x3E]) for o in offs])
    h = hashlib.sha256()
    n = 0
    for loc in range(1, 90):
        drawn, blits = m.room(loc)
        n += len(drawn)
        h.update(json.dumps([drawn, blits], separators=(',', ':')).encode())
    return dict(rooms=89, draws=n, sha256=h.hexdigest())


if __name__ == '__main__':
    if sys.argv[1] == 'synth':
        (HERE / 'item-vectors.json').write_text(json.dumps(synth(), separators=(',', ':')) + '\n')
    else:
        (HERE / 'item-retail.json').write_text(json.dumps(retail(), indent=1) + '\n')
