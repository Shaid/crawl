"""The picture difference routine `1e76:0029` on made-up streams, for `../wsa.ts`.

  <python with unicorn> wsa.py            -> vectors/wsa.json.gz
"""
import gzip
import json
import random

from oracle import BUF, HERE, Emu

rnd = random.Random('lol wsa')


def stream():
    out, at = [], 0
    for _ in range(rnd.randrange(1, 30)):
        kind = rnd.randrange(6)
        n = rnd.randrange(1, 60) if rnd.random() < 0.9 else rnd.randrange(200, 250)
        if kind == 0:
            out += [0, n, rnd.randrange(256)]
        elif kind == 1:
            n = min(n, 127)
            out += [n] + [rnd.randrange(256) for _ in range(n)]
        elif kind == 2:
            n = min(n, 127)
            out += [0x80 + n]
        else:
            w = n if kind == 3 else 0xc000 + n if kind == 4 else 0x8000 + n
            out += [0x80, w & 255, w >> 8]
            if kind == 4:
                out.append(rnd.randrange(256))
            if kind == 5:
                out += [rnd.randrange(256) for _ in range(n)]
        at += n
        if at > 1500:
            break
    return out + [0x80, 0, 0]


def main():
    e, out = Emu(), []
    for _ in range(300):
        e.reset()
        d, seed = stream(), rnd.randrange(1, 256)
        before = bytes((i * seed) & 255 for i in range(2048))
        e.uc.mem_write(BUF * 16, before)
        e.uc.mem_write(BUF * 16 + 0x1000, bytes(d))
        if e.run('1e76:0029', [0, BUF, 0x1000, BUF], count=200000) is None:
            continue
        after = bytes(e.uc.mem_read(BUF * 16, 2048))
        out.append({'d': bytes(d).hex(), 'seed': seed, 'changed': [[i, after[i]] for i in range(2048) if after[i] != before[i]]})
    path = HERE / 'vectors' / 'wsa.json.gz'
    path.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(f'{len(out)} streams, {path.stat().st_size} bytes, {sum(len(v["changed"]) for v in out)} changed bytes')


if __name__ == '__main__':
    main()
