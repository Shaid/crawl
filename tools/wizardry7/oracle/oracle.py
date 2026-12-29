#!/usr/bin/env python3
"""Ground truth for verify.ts: the game's own routines on the user's files.

  <venv>/bin/python tools/wizardry7/oracle/oracle.py OUT.json [views-per-level]

views: the whole view routine with the game's own drawing (the BMP path switched off so
       the .VGA art is drawn), as the SHA-1 of its 640x400 buffer.
walls: the game's edge-value routine (0x416137) for every square and direction.
Only hashes and small integers are written."""

import hashlib
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from w7 import (DATA, DRAW_PIECE_BMP, DRAW_VIEW, ENV_TYPE, SCREEN_AT, SCREEN_PTR,  # noqa: E402
                SILENT, SLOT_NUMBERS, WALL_VALUE, Game)
from walk_oracle import situation  # noqa: E402

HEAP = 0x4B7680


def load_art(game, sets, pics):
    """Put sets and pictures into the game's own slot tables, as its loaders would."""
    used, handle = 0, 0

    def add(data):
        nonlocal used, handle
        handle += 1
        at, used = used, used + len(data)
        game.mu.mem_write(HEAP + at, data)
        game.w32(0x6AB6EF + 38 * (handle - 1), at)
        return HEAP + at

    for slot, name in sets.items():
        data = bytearray((DATA / name).read_bytes())
        count = int.from_bytes(data[0:2], 'little')
        base = HEAP + used
        for i in range(count):
            r = 4 + 6 * i
            para = int.from_bytes(data[r:r + 2], 'little')
            off = int.from_bytes(data[r + 2:r + 4], 'little')
            data[r:r + 4] = (base + para * 16 + off).to_bytes(4, 'little')
        add(bytes(data))
        game.w16(0x4B75F0 + 2 * slot, handle)
        game.w32(0x4B7610 + 4 * slot, 4 + 6 * count)
    for slot, number in pics.items():
        add((DATA / f'MON{number:02}.PIC').read_bytes())
        game.w16(0x6AB6B0 + 2 * slot, handle)


def draw(game):
    """One view with the game's drawing: the 640x400 buffer."""
    game.mu.mem_write(SCREEN_AT, bytes(640 * 400))
    game.w32(SCREEN_PTR, SCREEN_AT)
    game.call(DRAW_VIEW, count=60_000_000)
    return bytes(game.mu.mem_read(SCREEN_AT, 640 * 400))


def main():
    out, per_level = Path(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 12
    views, walls, failed = [], {}, 0

    def prepared(level):
        game = Game()
        kind, sets, pics = game.environment(level)
        load_art(game, sets, pics)
        game.stub(DRAW_PIECE_BMP)
        for a in SILENT:
            game.stub(a)
        return game, kind

    for level in range(32):
        game, kind = prepared(level)
        record = game.record(2, level)
        squares = sorted({(record[0x490 + b] + c % 8, record[0x4A0 + b] + c // 8)
                          for b in range(16) for c in range(64)})
        rng = random.Random(7000 + level)
        for x, y in rng.sample(squares, per_level):
            facing = rng.randrange(4)
            game.place(record, x, y, facing)
            time, phase, rand = situation(level, x, y, facing)
            game.clock(time, phase)
            game.fixed_random(rand)
            game.mu.mem_write(SLOT_NUMBERS + 13, b'\xff')  # no drifting sky objects
            try:
                views.append([level, x, y, facing, time, phase, rand, hashlib.sha1(draw(game)).hexdigest()])
            except Exception:  # noqa: BLE001 - counted
                failed += 1
                game, kind = prepared(level)

        # walls: block by block, so every stored square is asked about
        game.w16(ENV_TYPE, kind)
        values = []
        for block in range(16):
            for cell in range(64):
                col, row = cell % 8, cell // 8
                gx, gy = record[0x490 + block] + col, record[0x4A0 + block] + row
                for d in range(4):
                    v = game.call(WALL_VALUE, d, block, col, row, gx, gy)
                    values.append(v & 0xFF)
        walls[level] = {'type': kind, 'values': ''.join(format(v, 'x') for v in values)}
        print(f'level {level}', file=sys.stderr, flush=True)
    out.write_text(json.dumps({'views': views, 'viewsFailed': failed, 'walls': walls}))


if __name__ == '__main__':
    main()
