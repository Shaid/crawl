"""Per-level hashes of the game's own view and move results over a fixed sample of poses
(no game data in the output). The TypeScript test enumerates the same sample.

    python make_vectors.py view LO HI     # merges into ../vectors/view.json
    python make_vectors.py move LO HI     # merges into ../vectors/move.json
(about a minute for 6 levels of `view`; items and monsters are patched out of the view)
"""
import hashlib, json, os, struct, sys
from view_oracle import Game, WORLD, chunky, unsf, read, file_name
from move_oracle import Move, walkable

OUT = os.path.join(os.path.dirname(__file__), '../vectors')
PATCH = [(0x1FAA0, b'\x4e\x75'), (0x2018E, b'\x4e\x75')]  # floor items / monsters, alcove items
VIEW_N, MOVE_N = 40, 120
VIEW_PHASES = [None, 0, 8, 12, 16, 20, 30, 36, 48]
MOVE_PHASES = [None, 0, 8, 10, 12, 30]
DOORS = 0x1400  # door records, relative to the copied level block


def sample(cells, n):
    k = max(1, len(cells) // n)
    return list(enumerate(cells[::k][:n]))


def set_phase(g, base, phase):
    g.mu.mem_write(WORLD + 0x8000, base)
    if phase is not None:
        for k in range(32):
            g.mu.mem_write(WORLD + 0x8000 + DOORS + 32 * k + 4, bytes([phase]))


def view_level(g, level, cells, objects):
    g.load_level(level, objects=objects)
    base = bytes(g.mu.mem_read(WORLD + 0x8000, 0xADE0))
    h = hashlib.sha256()
    picked = sample(cells, VIEW_N)
    for i, (area, x, y, _) in picked:
        set_phase(g, base, VIEW_PHASES[i % 9])
        h.update(chunky(g.render(area, x & 0xFFFF, y & 0xFFFF, (i + level) % 4, patches=PATCH)))
    return {'n': len(picked), 'sha256': h.hexdigest()}


DIRS = [(0, 1), (0, -1), (1, 0), (-1, 0)]


def move_level(g, level, cells, lv):
    g.load_level(level)
    base = bytes(g.mu.mem_read(WORLD + 0x8000, 0xADE0))
    by = {(a, x, y) for a, x, y, _ in cells}
    # cells with something other than floor or wall around them first
    lines = []
    picked = sample(cells, MOVE_N)
    for i, (area, x, y, _) in picked:
        d = (i >> 2) % 4
        facing = i % 4
        tx, ty = x + DIRS[d][0], y + DIRS[d][1]
        if (area, tx, ty) not in by and not solid(lv, area, tx, ty):
            lines.append('skip')  # outside the area or plain rock: the game has no rule for it
            continue
        set_phase(g, base, MOVE_PHASES[i % 6])
        r = g.step(area, x, y, facing, d)
        if r['kind'] == 'blocked':
            lines.append('blocked')
        elif r['kind'] == 'level':
            lines.append('level %d %d %d %d' % (r['delta'], r['area'], r['x'], r['y']))
        else:
            lines.append('moved %d %d %d %d %d' % (r['area'], r['x'], r['y'], r['facing'], r['teleport']))
    return {'n': len(picked), 'sha256': hashlib.sha256('\n'.join(lines).encode()).hexdigest()}


def solid(lv, area, x, y):
    """A wall cell (odd type, not plain rock) at (x, y)."""
    g = 0x313E
    for k in range(1, struct.unpack_from('>H', lv, g)[0] + 2):
        off, h, w, y0, x0, aid = struct.unpack_from('>3H2hH', lv, g - 12 * k)
        if aid == area and 0 <= x - x0 < w and 0 <= y - y0 < h:
            w0 = struct.unpack_from('>H', lv, g + off + 8 * ((x - x0) + w * (y - y0)))[0]
            return w0 != 5
    return False


def main():
    kind, lo, hi = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    path = os.path.join(OUT, kind + '.json')
    out = json.load(open(path)) if os.path.exists(path) else {}
    g = Game() if kind == 'view' else Move()
    objects = g.new_game()['objects']
    for level in range(lo, hi):
        lv = unsf(read(file_name(level * 9 + 0xCC)))[0]
        cells = walkable(lv)
        out[str(level)] = view_level(g, level, cells, objects) if kind == 'view' else move_level(g, level, cells, lv)
        with open(path, 'w') as f:
            json.dump(dict(sorted(out.items(), key=lambda kv: int(kv[0]))), f, indent=1)
            f.write('\n')


if __name__ == '__main__':
    main()
