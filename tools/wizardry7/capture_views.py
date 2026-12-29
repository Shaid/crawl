#!/usr/bin/env python3
"""Offline export of the first-person view: for every square and facing of the chosen
levels, run the game's own view routine (CODE 0x480523) under Unicorn and keep the list
of draw calls. The walker replays the lists with view.ts; no machine code runs in play.

  <venv>/bin/python tools/wizardry7/capture_views.py [level ...]     (default: all 32)

Output: public/assets/wizardry7/pc/views/level<NN>.json (gitignored).
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / 'oracle'))
from w7 import ASSETS, SHADE_LIMIT, Game  # noqa: E402


def squares(record):
    seen = set()
    for b in range(16):
        ox, oy = record[0x490 + b], record[0x4A0 + b]
        for c in range(64):
            seen.add((ox + c % 8, oy + c // 8))
    return sorted(seen, key=lambda p: (p[1], p[0]))


def main():
    levels = [int(a) for a in sys.argv[1:]] or list(range(32))
    out = ASSETS / 'views'
    out.mkdir(parents=True, exist_ok=True)
    (ASSETS / 'shade-limit.bin').write_bytes(Game().bytes_at(SHADE_LIMIT, 256))
    for level in levels:
        game = Game()  # a fresh image: nothing carries from one level to the next
        kind, sets, pics = game.environment(level)
        record = game.record(2, level)
        lists, index, poses, failed = [], {}, {}, 0
        for x, y in squares(record):
            row = []
            for facing in range(4):
                game.place(record, x, y, facing)
                try:
                    ops = game.capture_view()
                except Exception:  # noqa: BLE001 - counted and reported
                    failed += 1
                    game = Game()
                    game.environment(level)
                    row.append(-1)
                    continue
                key = json.dumps(ops, separators=(',', ':'))
                if key not in index:
                    index[key] = len(lists)
                    lists.append(ops)
                row.append(index[key])
            poses[f'{x},{y}'] = row
        (out / f'level{level:02}.json').write_text(json.dumps(
            {'level': level, 'type': kind, 'sets': sets, 'pics': pics, 'poses': poses, 'lists': lists},
            separators=(',', ':')))
        print(f'level {level}: type {kind}, {len(poses)} squares, {len(lists)} distinct views, '
              f'{failed} of {len(poses) * 4} poses failed', flush=True)


if __name__ == '__main__':
    main()
