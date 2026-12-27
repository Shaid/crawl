"""`npm run mm3:extract:vga`: the pictures of the user's DOS copy, for showing the (Amiga-rules) engine in VGA.

Reads data/mm3/dosvga/MM3.CC and writes the gitignored public/assets/mm3/dosvga/engine/sheets.json: the palette (from the
driver), the driver's four shrink patterns and, under the names the engine asks for, the picture files' own bytes
(painted by tools/mm3/dos/paint.ts) and the raw screens. Only files the Amiga engine's assets name are taken, plus the
DOS frame art; nothing else in the archive is read, its text entries included. Run `npm run mm3:extract` first.
"""
import base64, json, os, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
from mm3lib.dos_cc import parse, extract_entry, hash_filename  # noqa: E402

DATA = os.path.join(REPO, 'data', 'mm3', 'dosvga')
AMIGA = os.path.join(REPO, 'public', 'assets', 'mm3', 'amiga', 'engine')
OUT = os.path.join(REPO, 'public', 'assets', 'mm3', 'dosvga', 'engine')

# names that differ between the two versions: what the engine asks for -> the file in the DOS archive
RENAMED = {'snowtree.vga': 'snotree.vga', 'firelizrd.mon': 'firelzrd.mon'}
# one Amiga picture file whose frames the DOS version holds in several; stored as name, name#1, name#2 ...
PARTS = {'guild.out': ['guild1.out', 'guild2.out'], 'train.out': ['train%d.out' % i for i in range(1, 5)]}
PICTURES = ('vga', 'mon', 'fac', 'icn', 'pic', 'out', 'til', 'brd', 'sky', 'raw')


def archive():
    """name -> payload of one entry of the user's MM3.CC, or None"""
    data = open(os.path.join(DATA, 'MM3.CC'), 'rb').read()
    entries = {e.hash: e for e in parse(data)[0]}

    def get(name):
        e = entries.get(hash_filename(name))
        return None if e is None else extract_entry(data, e)[0]
    return get


def main():
    get = archive()
    driver = get('vga')
    wanted = set()
    for f in ('sheets.json', 'film.json'):
        with open(os.path.join(AMIGA, f)) as fh:
            wanted |= {n for n in json.load(fh)['files'] if n.rsplit('.', 1)[-1] in PICTURES}
    wanted.add('back.raw')
    files, missing = {}, []
    for name in sorted(wanted):
        for part, dos_name in enumerate(PARTS.get(name, [RENAMED.get(name, name)])):
            raw = get(dos_name)
            if raw is None:
                missing.append(dos_name)
            else:
                files['%s#%d' % (name, part) if part else name] = base64.b64encode(raw).decode()
    pal = driver[0x39c:0x39c + 768]
    assert len(pal) == 768 and max(pal) < 64, 'not the palette'
    patterns = list(struct.unpack_from('<4H', driver, 0xb6a))
    assert patterns[0] == 0xffff, 'not the shrink patterns'
    os.makedirs(OUT, exist_ok=True)
    json.dump({'version': 1, 'patterns': patterns, 'files': files, 'missing': missing,
               'palette': [[(v << 2) | (v >> 4) for v in pal[i:i + 3]] for i in range(0, 768, 3)]},
              open(os.path.join(OUT, 'sheets.json'), 'w'), separators=(',', ':'))
    print('mm3 vga assets: %d files -> %s' % (len(files), os.path.relpath(OUT, REPO)))
    print('  no DOS file (the Amiga picture stays): %d: %s' % (len(missing), ' '.join(missing)))


if __name__ == '__main__':
    main()
