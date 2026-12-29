"""Views with floor items from the game's own renderer (+0x1DFE0, item drawer +0x1FAA0), monster
drawers and alcove items patched out. Poses: cells whose own, next or second-next cell holds items.
Output: [level, number of poses, hash of their views] per level; the test enumerates the same poses.

    python items_oracle.py LO HI OUT.json [per_level]      (split the levels over processes, then
    python items_oracle.py --merge OUT.json PART.json...)
"""
import hashlib, json, struct, sys

GRID = 0x313E
MONSTERS = (0x20720, 0x207C8, 0x208C8, 0x208FC, 0x2092C, 0x20956, 0x20A1A, 0x20A40, 0x20A6C,
            0x20A92, 0x20ABE, 0x20AE4, 0x20B1C, 0x2109C)
PATCH = [(a, b'\x4e\x75') for a in MONSTERS + (0x2018E,)]
FWD = [(0, 1), (0, -1), (1, 0), (-1, 0)]


def heads(lv, at):
    w = struct.unpack_from('>3H', lv, at + 2)
    return (((w[0] << 6) | (((w[1] << 6) | (w[1] >> 10)) & 0x30)) & 0x3FF0, w[1] & 0x3FF0,
            (((w[1] >> 6) | (w[1] << 10)) & 0x3C00 | (w[2] >> 6)) & 0x3FF0, (w[2] << 4) & 0x3FF0)


def item_cells(lv):
    out = set()
    for k in range(1, struct.unpack_from('>H', lv, GRID)[0] + 2):
        off, h, w, y0, x0, aid = struct.unpack_from('>3H2hH', lv, GRID - 12 * k)
        for cy in range(h):
            for cx in range(w):
                at = GRID + off + 8 * (cx + cy * w)
                w0 = struct.unpack_from('>H', lv, at)[0]
                if w0 != 5 and w0 & 7 in (0, 2, 4, 6) and any(heads(lv, at)):
                    out.add((aid, x0 + cx, y0 + cy))
    return out


def main():
    if sys.argv[1] == '--merge':
        rows = sorted(r for p in sys.argv[3:] for r in json.load(open(p)))
        with open(sys.argv[2], 'w') as f:
            json.dump(rows, f, indent=1)
            f.write('\n')
        print(sum(r[1] for r in rows), 'views')
        return
    from view_oracle import Game, chunky, unsf, read, file_name, WORLD
    from move_oracle import walkable
    lo, hi, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
    per = int(sys.argv[4]) if len(sys.argv) > 4 else 25
    g = Game()
    objects = g.new_game()['objects']
    rows = []
    for level in range(lo, hi):
        g.load_level(level, objects=objects)
        pristine = bytes(g.mu.mem_read(WORLD + 0x8000, 0xADE0))
        lv = unsf(read(file_name(level * 9 + 0xCC)))[0]
        have = item_cells(lv)
        poses = [(a, x, y, f) for a, x, y, _ in walkable(lv) for f in range(4)
                 if any((a, x + FWD[f][0] * d, y + FWD[f][1] * d) in have for d in (0, 1, 2))]
        step = max(1, len(poses) // per)
        h, picked = hashlib.sha256(), poses[level % step::step][:per]
        for area, x, y, f in picked:
            g.mu.mem_write(WORLD + 0x8000, pristine)  # the view routine writes to the level
            h.update(chunky(g.render(area, x & 0xFFFF, y & 0xFFFF, f, patches=PATCH)))
        rows.append([level, len(picked), h.hexdigest()])
    with open(out, 'w') as fh:
        json.dump(rows, fh)
    print(sum(r[1] for r in rows), 'views')


if __name__ == '__main__':
    main()
