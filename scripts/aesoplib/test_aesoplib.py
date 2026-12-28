"""python3 scripts/aesoplib/test_aesoplib.py: made-up data; the user's files too where data/ has them."""
import struct
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from aesoplib import bitmap, cps, font, gffi, itemdat, palette, res  # noqa: E402

EOB3 = ROOT / 'data' / 'eotb3' / 'dosvga'
HACK = ROOT / 'data' / 'dungeonhack' / 'dosvga'


def saved(data):
    f = tempfile.NamedTemporaryFile(delete=False)
    f.write(data)
    f.close()
    return Path(f.name)


def dictionary(pairs, buckets=4):
    chains = [b''] * buckets
    for k, v in pairs.items():
        for s in (k, v):
            chains[sum(k.encode()) % buckets] += struct.pack('<H', len(s) + 1) + s.encode() + b'\0'
    head, body, starts = 2 + 4 * buckets, b'', []
    for c in chains:
        starts.append(head + len(body) if c else 0)
        body += c + b'\0\0' if c else b''
    return struct.pack(f'<H{buckets}I', buckets, *starts) + body + b'\0\0'


def picture_list(*pictures):
    head, body, starts = 6 + 4 * len(pictures), b'', []
    for p in pictures:
        starts.append(head + len(body))
        body += p
    return struct.pack(f'<IH{len(pictures)}I', head + len(body), len(pictures), *starts) + body


# 6x3: row 0 empty; row 1 = . 7 7 7 . 5; row 2 = 1 2 . . . .
OLD = struct.pack('<2H', 6, 3) + bytes([1, 1, 0, 3, 2, 5, 7, 5, 0x80, 1, 2, 0, 5, 2, 0, 0x80, 2, 3, 2, 1, 2, 0xff])
OLD_PIXELS = bytes([0, 0, 0, 0, 0, 0, 0, 7, 7, 7, 0, 5, 1, 2, 0, 0, 0, 0])


class Res(unittest.TestCase):
    def file(self):
        blobs = {0: dictionary({'first': '2', 'second': '130'}), 2: b'abc', 130: b'defgh'}
        body, starts, at = b'', {}, res.GLOBAL_HEADER_SIZE + 2 * res.DIR_BLOCK_SIZE
        for slot, b in blobs.items():
            starts[slot] = at + len(body)
            body += struct.pack('<3I', 11, 16, len(b)) + b
        blocks = b''
        for k in range(2):
            offsets = [starts.get(128 * k + i, 0) for i in range(128)]
            following = res.GLOBAL_HEADER_SIZE + res.DIR_BLOCK_SIZE if k == 0 else 0
            blocks += struct.pack('<I', following) + bytes(0 if o else 1 for o in offsets) + struct.pack('<128I', *offsets)
        size = res.GLOBAL_HEADER_SIZE + len(blocks) + len(body)
        return res.AESOP_ID + b'x' + struct.pack('<5I', size, 9, res.GLOBAL_HEADER_SIZE, 5, 6) + blocks + body

    def test_load(self):
        path = saved(self.file())
        try:
            r = res.load(path)
        finally:
            path.unlink()
        self.assertEqual((r.lost_space, r.create_time, r.modify_time, len(r.dir_blocks)), (9, 5, 6, 2))
        self.assertEqual(sorted(r.entries), [0, 2, 130])
        self.assertEqual(r.resource_bytes(130), b'defgh')
        e = r.find('second')
        self.assertEqual((e.slot, e.name, e.offset - e.start), (130, 'second', res.ENTRY_HEADER_SIZE))
        self.assertIsNone(r.find('third'))

    def test_bad(self):
        for data in (b'', b'x' * 100, self.file()[:-1]):
            path = saved(data)
            try:
                self.assertRaises(ValueError, res.load, path)
            finally:
                path.unlink()
        d = dictionary({'a': 'b'})
        self.assertEqual(res.parse_dictionary(d), {'a': 'b'})
        for bad in (b'', d[:-6], b'\0\0'):
            self.assertRaises(ValueError, res.parse_dictionary, bad)


class Pictures(unittest.TestCase):
    def test_old(self):
        blob = picture_list(OLD, OLD)
        a, b = bitmap.decode_all_subbitmaps(blob)
        self.assertEqual((a['width'], a['height'], bytes(a['pixels'])), (6, 3, OLD_PIXELS))
        self.assertEqual(b['next_pos'], len(blob))
        self.assertEqual(bitmap.decode_old_format_bitmap(blob), a)
        self.assertEqual(bitmap.decode_old_format_scanlines(OLD, 4, 6, 3), (bytearray(OLD_PIXELS), len(OLD)))
        self.assertEqual(bitmap.picture_lists(blob + picture_list(OLD)), [0, len(blob)])
        self.assertEqual(bitmap.decode_all_subbitmaps(blob + picture_list(OLD), len(blob))[0]['pixels'], a['pixels'])

    def test_old_bad(self):
        blob = picture_list(OLD)
        for bad in (b'', blob[:-1], blob[:-1] + b'\x03'):
            self.assertRaises(ValueError, bitmap.decode_all_subbitmaps, bad)
        wide = bytearray(blob)
        wide[10] = 5
        self.assertRaises(ValueError, bitmap.decode_all_subbitmaps, wide)

    def test_vfx(self):
        rows = bytes([1, 1, 6, 9, 0]) + bytes([7, 1, 0, 3, 0])       # . 9 9 9 / 1 0 3 .
        shape = struct.pack('<2H5I', 1, 3, 0, 0, 0, 3, 1) + rows
        blob = b'1.10' + struct.pack('<3I', 1, 16, 0) + shape
        self.assertEqual(bitmap.vfx_shape_count(blob), 1)
        s = bitmap.decode_vfx_shape(blob, 8, 0)
        self.assertEqual((s['width'], s['height'], s['count']), (4, 2, 1))
        self.assertEqual(bytes(s['pixels']), bytes([0, 9, 9, 9, 1, 0, 3, 0]))
        self.assertEqual(bytes(s['mask']), bytes([0, 1, 1, 1, 1, 1, 1, 0]))
        self.assertEqual(bitmap.decode_vfx_shape(blob, 0, 0), s)
        self.assertRaises(ValueError, bitmap.decode_vfx_shape, blob, 8, 1)
        self.assertRaises(ValueError, bitmap.decode_vfx_shape, blob[:-1], 8, 0)
        self.assertRaises(ValueError, bitmap.vfx_shape_count, b'1.11' + blob[4:])

    def test_faces(self):
        face = struct.pack('<2H', 31, 32)
        for y in range(32):
            face += bytes([y, 0, 0x80, 31, 4, 59, 3, 1, y + 40])      # 30 of colour 3, then one of y + 40
        blob = picture_list(face + b'\xff')
        self.assertTrue(bitmap.looks_like_charpics_dir(blob))
        f = bitmap.decode_charpics(blob)[0]
        self.assertEqual((f['width'], f['height']), (32, 32))
        self.assertEqual(bytes(f['pixels'][5 * 32:6 * 32]), bytes([3] * 30 + [45, 40]))
        self.assertFalse(bitmap.looks_like_charpics_dir(picture_list(OLD)))
        self.assertRaises(ValueError, bitmap.decode_charpics, picture_list(OLD))


class Cps(unittest.TestCase):
    def test_lcw(self):
        src = bytes([0x83, 1, 2, 3, 0x10, 2, 0xc0, 0, 0, 0xfe, 3, 0, 9, 0xff, 2, 0, 1, 0, 0x80])
        want = bytes([1, 2, 3, 2, 3, 2, 3, 1, 2, 3, 9, 9, 9, 2, 3])
        self.assertEqual(bytes(cps.decompress_lcw(src, 100)), want)
        self.assertEqual(bytes(cps.decompress_lcw(src, 6)), want[:6])
        self.assertRaises(ValueError, cps.decompress_lcw, src[:-1], 100)
        self.assertRaises(ValueError, cps.decompress_lcw, bytes([0x00, 1]), 9)

    def file(self, method, body, pal=b''):
        data = struct.pack('<HIH', method, 64000, len(pal)) + pal + body
        return struct.pack('<H', len(data) & 0xffff) + data

    def test_files(self):
        c = cps.load_cps(self.file(4, bytes([0xfe, 0, 0xfa, 7, 0x80]), b'abc'))
        self.assertEqual((c['pixels'], c['palette'], c['width'], c['height']), (b'\7' * 64000, b'abc', 320, 200))
        c = cps.load_cps(self.file(3, bytes([2, 1, 2, 0xfe, 5, 0, 0xf9, 0xfc, 6])))
        self.assertEqual(c['pixels'], bytes([1, 2, 5, 5]) + b'\6' * 63996)
        for bad in (b'', self.file(4, b'\x80'), self.file(1, b''), self.file(4, b'\x80')[:-1]):
            self.assertRaises(ValueError, cps.load_cps, bad)


class Fonts(unittest.TestCase):
    def test_fnt(self):
        body = struct.pack('<128H', *[260 + 2 * i for i in range(128)]) + bytes([2, 3]) + bytes([0xa0, 0x40]) * 128
        blob = struct.pack('<H', len(body)) + body
        g = font.load_font(blob)['glyphs']
        self.assertEqual((len(g), g[65]), (128, {'width': 3, 'height': 2, 'rows': [0xa0, 0x40]}))
        self.assertEqual(font.glyph_to_bitmap(g[65]), [[1, 0, 1], [0, 1, 0]])
        self.assertRaises(ValueError, font.load_font, blob[:-1])

    def test_resource(self):
        blob = struct.pack('<4H', 2, 2, 0, 0) + bytes(range(256)) + struct.pack('<4H', 268, 270, 0, 3) + bytes(6)
        f = font.load_resource_font(blob)
        self.assertEqual((f['count'], f['row_height'], f['remap'], list(f['glyphs'])), (2, 2, list(range(256)), [1]))
        self.assertEqual(f['glyphs'][1], {'width': 3, 'height': 2, 'pixels': bytearray(6)})
        self.assertTrue(font.looks_like_resource_font(blob))
        self.assertFalse(font.looks_like_resource_font(blob[:-1]))


class Others(unittest.TestCase):
    def test_gff(self):
        directory = struct.pack('<IIH', 8, 38, 2) + struct.pack('<4s4I', b'BMP ', 1, 7, 28, 3)
        directory += struct.pack('<4sI', b'PAL ', 0)
        head = b'GFFI' + struct.pack('<6I', 0x30000, 28, 31, len(directory), 0, 1)
        path = saved(head + b'abc' + directory)
        try:
            g = gffi.load(path)
        finally:
            path.unlink()
        self.assertEqual((g.directory_offset, g.directory_size, g.number_of_tags), (31, 38, 2))
        self.assertEqual([(a.unique, g.read(a)) for a in g.by_tag('BMP')], [(7, b'abc')])
        self.assertEqual(g.by_tag('PAL'), [])
        path = saved(head + b'abc')
        try:
            self.assertRaises(ValueError, gffi.load, path)
        finally:
            path.unlink()

    def test_palettes(self):
        p = palette.load_raw_palette(bytes([1, 2, 63]) * 256)
        self.assertEqual((len(p), p[0]), (256, {'r': 4, 'g': 8, 'b': 252}))
        self.assertRaises(ValueError, palette.load_raw_palette, bytes(767))
        self.assertRaises(ValueError, palette.load_raw_palette, bytes([64]) * 768)
        r = struct.pack('<13H', 2, 26, *[32 + 2 * i for i in range(11)]) + bytes([1, 2, 3, 4, 5, 6]) + bytes(range(22))
        self.assertEqual(palette.load_resource_palette(r)[1], {'r': 16, 'g': 20, 'b': 24})
        fades = palette.resource_palette_fade_tables(r)
        self.assertEqual((len(fades), fades[10]), (11, [20, 21]))
        self.assertRaises(ValueError, palette.load_resource_palette, r[:-1])

    def test_items(self):
        item = bytes([1, 2, 3, 4, 0xff, 5]) + struct.pack('<3h', -1, 6, 7) + bytes([8, 0xfe])
        blob = struct.pack('<H', 1) + item + struct.pack('<H', 1) + b'made up'.ljust(35, b'\0')
        d = itemdat.load_item_dat(blob)
        self.assertEqual(d['items'], [{'index': 1, 'unid': 1, 'id': 2, 'bits': 3, 'pic': 4, 'type': -1, 'subpos': 5,
                                       'pos': -1, 'next': 6, 'prev': 7, 'level': 8, 'value': -2}])
        self.assertEqual((d['numItems'], d['numNames'], d['names'], d['consumedBytes']), (1, 1, ['made up'], len(blob)))
        self.assertRaises(ValueError, itemdat.load_item_dat, blob + b'\0')
        types = struct.pack('<H', 1) + struct.pack('<2H', 1, 2) + bytes([0xfd]) + bytes(range(3, 12)) + struct.pack('<H', 9)
        t = itemdat.load_itemtype_dat(types)['types'][0]
        self.assertEqual((t['index'], t['handFlags'], t['armorClass'], t['unk1'], t['extraProperties']), (0, 2, -3, 11, 9))
        self.assertRaises(ValueError, itemdat.load_itemtype_dat, types[:-1])


@unittest.skipUnless((EOB3 / 'EYE.RES').exists(), 'no Eye of the Beholder III files')
class EyeFiles(unittest.TestCase):
    def test_res(self):
        r = res.load(EOB3 / 'EYE.RES')
        self.assertEqual(r.file_size, len(r.data))
        self.assertEqual(sum(bool(e.name) for e in r.entries.values()), len(r.table0))
        for slot in r.entries:
            blob = r.resource_bytes(slot)
            if blob[:4] == bitmap.VFX_ID:
                for i in range(bitmap.vfx_shape_count(blob)):
                    bitmap.decode_vfx_shape(blob, 8, i)

    def test_films(self):
        for path in EOB3.glob('*.GFF'):
            g = gffi.load(path)
            for a in g.by_tag('BMP') + g.by_tag('BMA'):
                blob = g.read(a)
                for off in bitmap.picture_lists(blob):
                    for p in bitmap.decode_all_subbitmaps(blob, off):
                        self.assertEqual((p['width'], p['height']), (320, 200))
            for a in g.by_tag('PAL'):
                palette.load_raw_palette(g.read(a))

    def test_chargen(self):
        d = EOB3 / 'CHARGEN'
        for name in ('CHARGEN', 'CHARGENB', 'ITEMICN'):
            cps.load_cps(d / f'{name}.CPS')
        for name in ('FONT6', 'FONT8'):
            font.load_font((d / f'{name}.FNT').read_bytes())
        self.assertEqual(len(bitmap.decode_charpics((d / 'CHARPICS.BMP').read_bytes())), 90)
        palette.load_raw_palette((d / 'PALETTE.COL').read_bytes())
        itemdat.load_item_dat((d / 'ITEM.DAT').read_bytes())
        itemdat.load_itemtype_dat((d / 'ITEMTYPE.DAT').read_bytes())


@unittest.skipUnless((HACK / 'HACK.RES').exists(), 'no Dungeon Hack files')
class HackFiles(unittest.TestCase):
    def test_res(self):
        """every resource that reads as a picture list is one to its last byte, without a gap between the pictures"""
        for name, count in (('HACK.RES', 632), ('OPEN.RES', 15)):
            r, lists = res.load(HACK / name), 0
            for slot in r.entries:
                blob = r.resource_bytes(slot)
                try:
                    pictures = bitmap.decode_all_subbitmaps(blob)
                except ValueError:
                    continue
                lists += 1
                starts = struct.unpack_from(f'<{len(pictures)}I', blob, 6)
                spans = sorted(set(zip(starts, (p['next_pos'] for p in pictures))))
                self.assertEqual([6 + 4 * len(pictures)] + [b for _, b in spans], [a for a, _ in spans] + [len(blob)])
            self.assertEqual(lists, count)


if __name__ == '__main__':
    unittest.main()
