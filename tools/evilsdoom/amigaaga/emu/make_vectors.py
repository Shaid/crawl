"""Per-level hashes of the game's own static view over a fixed sample of poses (no game data in
the output): merged into ../vectors/view.json. The TypeScript test enumerates the same sample.

    python make_vectors.py TAG WAL LO HI     (about 30 s a level; TAG the module, WAL its wall set)
"""
import hashlib, json, os, sys
from view_oracle import Game, levels_of

N = 24
PHASES = [None, 0, 3, 6, 10]  # door phase byte: as shipped, or every door set to it
DIRS = [(0, -1), (1, 0), (0, 1), (-1, 0)]
OUT = os.path.join(os.path.dirname(__file__), '../vectors/view.json')


def sample(grid):
    cand = []
    for c in range(900):
        if grid[c] & 0x80:
            continue
        x, y = c % 30, c // 30
        for f in range(4):
            fx, fy = DIRS[f]
            near = [grid[(y + k * fy + r * fx) * 30 + x + k * fx - r * fy] for r in (-1, 0, 1) for k in range(3)
                    if 0 <= x + k * fx - r * fy < 30 and 0 <= y + k * fy + r * fx < 30]
            if any(v & 0x7C for v in near):
                cand.append((x, y, f))
    step = max(1, len(cand) // N)
    return cand[::step][:N]


def view_of(state, grid, k, mx, my):
    """(facing, x, y) of a party that sees cell (mx, my) 1 to 3 ahead, across open cells"""
    open_ = lambda x, y: 0 <= x < 30 and 0 <= y < 30 and not state[grid + y * 30 + x] & 0x80
    for j in range(4):
        f = (k + j) % 4
        fx, fy = DIRS[f]
        for dist in (1 + k % 3, 2, 1):
            for r in ((0, 1, -1)[(k // 3) % 3], 0):
                x, y = mx - dist * fx + r * fy, my - dist * fy - r * fx
                if open_(x, y) and all(open_(x + i * fx, y + i * fy) for i in range(1, dist + 1)):
                    return f, x, y
    return None


def monsters(g, level, lv, shipped):
    """every monster of the level with altered quadrant, facing, flags and slot, its cell marked, seen
    from 1 to 3 cells away; the module's files are reloaded per view (the game clears the rows it
    clips in the loaded picture)"""
    before = len(g.loads)
    g.mu.mem_write(g.d(2604), b'\0' * 12)
    g.setup(level)
    slots = len({n for _, n, _ in g.loads[before:] if n.startswith('MON/')})
    if not slots:
        return {}
    state = bytearray(shipped)
    a, recs = lv[4], []
    while state[a] < 128:
        k = len(recs)
        x, y = state[a], state[a + 1]
        state[a + 3], state[a + 5] = k % 5, (k // 5 + k) % 4
        state[a + 7], state[a + 12] = k % slots, [0, 1, 2, 4, 0, 3][k % 6]
        if x < 30 and y < 30 and not state[lv[0] + y * 30 + x] & 0x80:
            state[lv[0] + y * 30 + x] |= 2
        recs.append((x, y))
        a += 38
    h, n = hashlib.sha256(), 0
    for k, (mx, my) in enumerate(recs):
        if n >= N:
            break
        pose = view_of(state, lv[0], k, mx, my)
        if pose is None:
            continue
        g.setup(level)
        g.mu.mem_write(g.a6 + g.state, bytes(state))
        h.update(g.render(level, *pose))
        n += 1
    return {'monsterViews': n, 'monsters': h.hexdigest()}


def main():
    tag, wal, lo, hi = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    out = json.load(open(OUT)) if os.path.exists(OUT) else {}
    g = Game(tag, wal)
    shipped = g.shipped()
    levels = levels_of(g.module, g.state)
    done = out.setdefault(tag, {})
    for level in range(lo, hi):
        g.setup(level)
        lv = levels[level]
        h, hm = hashlib.sha256(), hashlib.sha256()
        picked = sample(shipped[lv[0]:lv[0] + 900])
        for i, (x, y, f) in enumerate(picked):
            state = bytearray(shipped)
            phase = PHASES[i % 5]
            if phase is not None:
                a = lv[2]
                while state[a] < 128:
                    state[a + 3] = phase
                    a += 12
            g.mu.mem_write(g.a6 + g.state, bytes(state))
            h.update(g.render(level, f, x, y))
            g.mirror()
            hm.update(g.render(level, f, x, y))
            g.mirror()
        extra = monsters(g, level, lv, shipped)
        done[str(level)] = {**extra, 'n': len(picked), 'sha256': h.hexdigest(), 'mirrored': hm.hexdigest()}
        with open(OUT, 'w') as fh:
            json.dump(out, fh, indent=1, sort_keys=True)
            fh.write('\n')


if __name__ == '__main__':
    main()
