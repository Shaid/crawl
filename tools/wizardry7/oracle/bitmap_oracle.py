#!/usr/bin/env python3
"""Ground truth for bitmaps.ts: the game's piece drawer (CODE 0x4271BB) with its bitmap
path on, over the user's res/bits, painted on a patterned screen.

  <venv>/bin/python tools/wizardry7/oracle/bitmap_oracle.py OUT.json

Every (set, piece, mode, placement) the views use (build/wizardry7/used-pieces.json, written
by verify.ts) and every piece alone in the two modes they use; then whole views. Only hashes
and small integers are written."""

import hashlib
import json
import random
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from w7 import DATA, DRAW_PIECE, DRAW_VIEW, SCREEN_AT, SCREEN_PTR, SILENT, SLOT_NUMBERS, Game  # noqa: E402
from oracle import load_art  # noqa: E402
from walk_oracle import situation  # noqa: E402

BITMAPS = 0xA00000
TABLES = 0x4A84E0
# the table the program's loader (CODE 0x40D0F6) fills from each directory
TABLE = {'BASEDATA': 0, 'CAVEDATA': 1, 'MAZEDATA': 2, 'TILEDATA': 3, 'TOWNDATA': 4,
         'TREEDATA': 5, 'WATRDATA': 6, 'OTWNDATA': 7, 'OCAVDATA': 8}
PATTERN = bytes((i * 7) & 0xFF for i in range(640 * 400))


def load_bitmaps(game):
    game.mu.mem_map(BITMAPS, 0x2000000)
    at = BITMAPS
    for folder in (DATA / 'res/bits').iterdir():
        name = next((n for n in TABLE if n == folder.name.upper()), None)
        if name is None:
            continue
        for f in folder.iterdir():
            if not f.stem.isdigit() or f.suffix.lower() != '.bmp':
                continue
            dib = bytearray(f.read_bytes()[14:])
            if struct.unpack_from('<I', dib, 32)[0] == 0:  # the loader writes the count in
                struct.pack_into('<I', dib, 32, 256)
            game.mu.mem_write(at, bytes(dib))
            game.w32(TABLES + 440 * TABLE[name] + 4 * int(f.stem), at)
            at += (len(dib) + 0xFFF) & ~0xFFF


def screen_hash(game, run):
    game.mu.mem_write(SCREEN_AT, PATTERN)
    game.w32(SCREEN_PTR, SCREEN_AT)
    run()
    return hashlib.sha1(bytes(game.mu.mem_read(SCREEN_AT, 640 * 400))).hexdigest()[:20]


def prepared(level):
    game = Game()
    kind, sets, pics = game.environment(level)
    load_art(game, sets, pics)
    load_bitmaps(game)
    for a in SILENT:
        game.stub(a)
    return game, sets


def main():
    out = Path(sys.argv[1])
    used = json.loads((out.parent / 'used-pieces.json').read_text())
    pieces, views, failed, done = [], [], 0, set()
    for level in range(32):
        game, sets = prepared(level)
        for slot, file in sorted(sets.items()):
            if (slot, file) in done:
                continue
            done.add((slot, file))
            count = int.from_bytes((DATA / file).read_bytes()[2:4], 'little')
            cases = {(src, mode, -1) for src in range(count) for mode in (0, 2)}
            cases |= {(src, mode, placement) for name, _slot, src, mode, placement in used
                      if f'{name}.VGA' == file}
            cases = sorted(cases)
            for src, mode, placement in cases:
                try:
                    h = screen_hash(game, lambda: game.call(DRAW_PIECE, slot, src, mode, placement, count=20_000_000))
                except Exception:  # noqa: BLE001 - counted
                    failed += 1
                    game = prepared(level)[0]
                    continue
                pieces.append([level, slot, src, mode, placement, h])
            print(f'level {level} slot {slot} {file}: {len(cases)} cases', file=sys.stderr, flush=True)
        record = game.record(2, level)
        squares = sorted({(record[0x490 + b] + c % 8, record[0x4A0 + b] + c // 8)
                          for b in range(16) for c in range(64)})
        rng = random.Random(7000 + level)
        for x, y in rng.sample(squares, 12):
            facing = rng.randrange(4)
            game.place(record, x, y, facing)
            time, phase, rand = situation(level, x, y, facing)
            game.clock(time, phase)
            game.fixed_random(rand)
            game.mu.mem_write(SLOT_NUMBERS + 13, b'\xff')
            try:
                h = screen_hash(game, lambda: game.call(DRAW_VIEW, count=60_000_000))
            except Exception:  # noqa: BLE001
                failed += 1
                game = prepared(level)[0]
                continue
            views.append([level, x, y, facing, time, phase, rand, h])
    out.write_text(json.dumps({'pieces': pieces, 'views': views, 'failed': failed}))


if __name__ == '__main__':
    main()
