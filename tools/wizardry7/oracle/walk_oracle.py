#!/usr/bin/env python3
"""Ground truth for walk.ts: the game's view routine (CODE 0x480523) on every square and
facing of the given level records, with its fill, piece and picture routines recorded.

  <venv>/bin/python tools/wizardry7/oracle/walk_oracle.py OUT.json [level ...]
  <venv>/bin/python tools/wizardry7/oracle/walk_oracle.py --doors OUT.json

Each pose also gets a clock time, an animation phase and an answer for random(2), so the
sun, the moon, the sky colours and both halves of the animated fittings are exercised.
Only hashes and small integers are written. `--dump level,x,y,facing` prints one list."""

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from w7 import BLOCK, COL, ROW, WALL_VALUE, Game  # noqa: E402

DOOR = 0x4A1210


def squares(record):
    seen = {(record[0x490 + b] + c % 8, record[0x4A0 + b] + c // 8) for b in range(16) for c in range(64)}
    return sorted(seen, key=lambda p: (p[1], p[0]))


def situation(level, x, y, facing):
    time = (x * 61 + y * 1009 + facing * 367 + level * 4001) % 20000
    return time, (x + y) & 1, (x ^ y ^ facing) & 1


def one(game, record, level, x, y, facing):
    time, phase, rand = situation(level, x, y, facing)
    game.place(record, x, y, facing)
    game.clock(time, phase)
    game.fixed_random(rand)
    return json.dumps(game.capture_view(), separators=(',', ':')), [x, y, facing, time, phase, rand]


def prepared(level):
    game = Game()
    kind, sets, pics = game.environment(level)
    return game, kind, sets, pics


def doors(out):
    """Every pose facing a door (edge value 3), with each of the two opening frames."""
    result = []
    for level in range(32):
        game, kind, sets, pics = prepared(level)
        record = game.record(2, level)
        poses, failed = [], 0
        for x, y in squares(record):
            for facing in range(4):
                if not game.place(record, x, y, facing):
                    continue
                here = [game.r16(a) for a in (BLOCK, COL, ROW)]
                if game.call(WALL_VALUE, facing, *here, x, y) & 0xFFFF != 3:
                    continue
                for frame in (1, 2):
                    game.w16(DOOR, frame)
                    try:
                        ops, pose = one(game, record, level, x, y, facing)
                    except Exception:  # noqa: BLE001 - counted and reported
                        failed += 1
                        game = prepared(level)[0]
                        continue
                    poses.append(pose + [frame, hashlib.sha1(ops.encode()).hexdigest()[:20]])
                game.w16(DOOR, 0)
        result.append({'level': level, 'failed': failed, 'poses': poses})
        print(f'level {level}: {len(poses)} door views, {failed} without verdict', file=sys.stderr, flush=True)
    Path(out).write_text(json.dumps(result, separators=(',', ':')))


def main():
    if sys.argv[1] == '--doors':
        doors(sys.argv[2])
        return
    if sys.argv[1] == '--dump':
        level, x, y, facing = map(int, sys.argv[2].split(','))
        game = prepared(level)[0]
        print(one(game, game.record(2, level), level, x, y, facing)[0])
        return
    out = Path(sys.argv[1])
    levels = [int(a) for a in sys.argv[2:]] or list(range(32))
    result = []
    for level in levels:
        game, kind, sets, pics = prepared(level)
        record = game.record(2, level)
        poses, failed = [], 0
        for x, y in squares(record):
            for facing in range(4):
                try:
                    ops, pose = one(game, record, level, x, y, facing)
                except Exception:  # noqa: BLE001 - counted and reported
                    failed += 1
                    game = prepared(level)[0]
                    continue
                poses.append(pose + [hashlib.sha1(ops.encode()).hexdigest()[:20]])
        result.append({'level': level, 'type': kind, 'sets': sets, 'pics': pics, 'failed': failed, 'poses': poses})
        out.write_text(json.dumps(result, separators=(',', ':')))
        print(f'level {level}: {len(poses)} poses, {failed} without verdict', file=sys.stderr, flush=True)


if __name__ == '__main__':
    main()
