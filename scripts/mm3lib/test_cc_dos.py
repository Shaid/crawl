#!/usr/bin/env python3
"""Tests for cc_dos.py: made-up archives from the small packer below, and the user's MM3.CC when it is there.

Run: python3 scripts/mm3lib/test_cc_dos.py
"""
import os
import random
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cc_dos as cc                                                             # noqa: E402

USER_FILE = os.path.join(HERE, '..', '..', 'data', 'mm3', 'dosvga', 'MM3.CC')


class Tree:
    """A slow, plain model of the adaptive code: a list of nodes in rising order of their counts."""

    def __init__(self, halve_at=0x8000):
        self.halve_at = halve_at
        self.halved = 0
        self.order = [{'n': 1, 'sym': s, 'kids': None, 'up': None} for s in range(cc.SYMBOLS)]
        self.leaf = list(self.order)
        for k in range(cc.SYMBOLS - 1):
            self._join(k, len(self.order))

    def _join(self, k, at):
        a, b = self.order[2 * k:2 * k + 2]
        node = {'n': a['n'] + b['n'], 'sym': None, 'kids': (a, b), 'up': None}
        a['up'] = b['up'] = node
        self.order.insert(at, node)

    def _halve(self):
        self.halved += 1
        self.order = [n for n in self.order if n['kids'] is None]
        for n in self.order:
            n['n'] = (n['n'] + 1) // 2
        for k in range(cc.SYMBOLS - 1):
            total = self.order[2 * k]['n'] + self.order[2 * k + 1]['n']
            self._join(k, max(i for i, n in enumerate(self.order) if n['n'] <= total) + 1)

    def code(self, symbol):
        """The bits of a symbol; the symbol is then counted."""
        bits, node = [], self.leaf[symbol]
        while node['up']:
            bits.append(int(node['up']['kids'][1] is node))
            node = node['up']
        if self.order[-1]['n'] == self.halve_at:
            self._halve()
        node = self.leaf[symbol]
        while node:
            i = next(k for k, n in enumerate(self.order) if n is node)
            j = i
            while j + 1 < len(self.order) and self.order[j + 1]['n'] <= node['n']:
                j += 1
            if j != i:
                other = self.order[j]
                self.order[i], self.order[j] = other, node
                one, two = node['up'], other['up']
                if one is two:
                    one['kids'] = one['kids'][::-1]
                else:
                    one['kids'] = tuple(other if n is node else n for n in one['kids'])
                    two['kids'] = tuple(node if n is other else n for n in two['kids'])
                    node['up'], other['up'] = two, one
            node['n'] += 1
            node = node['up']
        return bits[::-1]


def distance_code(distance):
    """9 to 14 bits for a distance of 1 to 4096."""
    high, low = divmod(distance - 1, 64)
    code = first = 0
    for length, how_many in zip(range(3, 9), (1, 3, 8, 12, 24, 16)):
        if high < first + how_many:
            code += high - first
            return f'{code:0{length}b}{low:06b}'
        first += how_many
        code = (code + how_many) << 1
    raise ValueError(distance)


def pack(payload, fill=b'\x20\x20', matches=True, tree=None):
    """Head and stream for `payload`. Greedy, with a window that starts with the fill bytes, as the reader has it."""
    tree = tree or Tree()
    text = fill * (cc.WINDOW // 2) + payload
    at, bits = cc.WINDOW, []
    while at < len(text):
        best = (0, 0)
        if matches:
            # The first 60 bytes of the window are not filled by the program: keep away from them.
            low = max(at - cc.WINDOW, cc.MAX_LEN)
            for n in range(cc.MIN_LEN, min(cc.MAX_LEN, len(text) - at) + 1):
                p = text.rfind(text[at:at + n], low, at + n - 1)
                if p < 0:
                    break
                best = (n, at - p)
        n, distance = best
        if n:
            bits.append(''.join(map(str, tree.code(256 + n - cc.MIN_LEN))) + distance_code(distance))
            at += n
        else:
            bits.append(''.join(map(str, tree.code(text[at]))))
            at += 1
    s = ''.join(bits)
    s += '0' * (-len(s) % 8)
    stream = int(s, 2).to_bytes(len(s) // 8, 'big') if s else b''
    return fill + len(payload).to_bytes(2, 'big') + stream


def archive(entries):
    """`entries`: (name, bytes as they lie in the file)."""
    head, at = b'', 2 + cc.ENTRY_SIZE * len(entries)
    for name, body in entries:
        head += (cc.hash_filename(name).to_bytes(2, 'little') + at.to_bytes(3, 'little')
                 + len(body).to_bytes(2, 'little') + b'\0')
        at += len(body)
    out = bytearray()
    for i, b in enumerate(head):
        b = (b - 0xAC - 0x67 * i) & 0xFF
        out.append(((b >> 2) | (b << 6)) & 0xFF)
    return len(entries).to_bytes(2, 'little') + bytes(out) + b''.join(body for _, body in entries)


def samples():
    rng = random.Random(3)
    words = [bytes(rng.randrange(256) for _ in range(rng.randrange(2, 90))) for _ in range(40)]
    return {
        'one byte': b'\x07',
        'run': b'\x20' * 500 + b'\x11' * 300,
        'noise': rng.randbytes(3000),
        'words': b''.join(rng.choice(words) for _ in range(300)),
        'far': (block := rng.randbytes(4090)) + block[:200],
    }


class MadeUp(unittest.TestCase):
    def test_packed_and_stored(self):
        plain = samples()
        fills = [b'\x20\x20', b'\x00\x00', b'\x01\x02', b'\xff\xff', b'\x1f\x1f']
        entries = [(k, pack(v, f)) for (k, v), f in zip(plain.items(), fills)]
        entries += [('stored', b'made-up stored bytes ' * 9), ('short', b'abc'), ('empty', b'')]
        data = archive(entries)
        files, same = cc.parse(data)
        self.assertIs(same, data)
        self.assertEqual([f.hash for f in files], [cc.hash_filename(n) for n, _ in entries])
        for f, (name, body) in zip(files, entries):
            want = (plain[name], 'lzhuf') if name in plain else (body, 'raw')
            self.assertEqual(cc.extract_entry(data, f), want, name)

    def test_halving(self):
        # Enough symbols for the counts to be halved twice.
        rng = random.Random(4)
        plain = bytes(min(rng.randrange(64), rng.randrange(64)) for _ in range(50000))
        tree = Tree()
        packed = pack(plain, matches=False, tree=tree)
        self.assertEqual(tree.halved, 2)
        self.assertEqual(cc.lzhuf_decompress(packed[4:], len(plain), 0x20), plain)

    def test_end_of_stream(self):
        plain = samples()['noise']
        packed = pack(plain)[4:]
        for cut in (1, 2, 500):
            with self.assertRaises(EOFError):
                cc.lzhuf_decompress(packed[:-cut], len(plain), 0x20)
        self.assertEqual(cc.lzhuf_decompress(packed, 0, 0x20), b'')

    def test_fill(self):
        packed = pack(b'\x01\x02' * 40, b'\x01\x02')
        self.assertEqual(cc.lzhuf_decompress(packed[4:], 80, 0x0201), b'\x01\x02' * 40)
        packed = pack(b'\x05' * 80, b'\x05\x05')
        self.assertEqual(cc.lzhuf_decompress(packed[4:], 80, 5), b'\x05' * 80)
        self.assertNotEqual(cc.lzhuf_decompress(packed[4:], 80, 6), b'\x05' * 80)

    def test_outside_the_file(self):
        data = archive([('a', b'12345678')])
        self.assertEqual(cc.extract_entry(data[:-1], cc.parse(data)[0][0]), (None, 'invalid'))
        with self.assertRaises(ValueError):
            cc.parse(data[:6])

    def test_hash(self):
        self.assertEqual(cc.hash_filename(''), 0)
        self.assertEqual(cc.hash_filename('A'), 0x41)
        self.assertEqual(cc.hash_filename('ab.c'), cc.hash_filename('AB.C'))
        # 0x41 rotated left by 9 is 0x8200
        self.assertEqual(cc.hash_filename('AB'), 0x8242)


@unittest.skipUnless(os.path.exists(USER_FILE), 'no MM3.CC')
class UserFile(unittest.TestCase):
    def test_archive(self):
        with open(USER_FILE, 'rb') as f:
            data = f.read()
        files, _ = cc.parse(data)
        self.assertEqual(files[0].offset, 2 + cc.ENTRY_SIZE * len(files))
        for a, b in zip(files, files[1:]):
            self.assertEqual(a.offset + a.comp_size, b.offset)
        self.assertEqual(files[-1].offset + files[-1].comp_size, len(data))
        kinds = [cc.extract_entry(data, f)[1] for f in files]
        self.assertEqual((kinds.count('lzhuf'), kinds.count('raw')), (len(files) - 2, 2))
        self.assertIn(cc.hash_filename('mouse.icn'), {f.hash for f in files})


if __name__ == '__main__':
    unittest.main()
