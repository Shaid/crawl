"""scripts/kyralib/format80.py against the vectors of lcw.py (the routine of EOB.EXE). Run: python3 test_py.py"""
import gzip, hashlib, json, os, sys
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from kyralib import format80, pak


def load(name):
    with open(os.path.join(HERE, 'vectors', name), 'rb') as f:
        return json.loads(gzip.decompress(f.read()))


synth = load('lcw-synth.json.gz')
for src, size, out in synth:
    want = bytes.fromhex(out).ljust(size, b'\0')
    assert format80.decode_frame4(bytes.fromhex(src) + bytes(0x10000), size) == want, src
print('synthetic:', len(synth), 'equal')
for name in ('eotb', 'eotb2', 'lol'):
    n = 0
    for v in load(f'lcw-files-{name}.json.gz'):
        path = os.path.join(ROOT, v['file'])
        if not os.path.exists(path):
            continue
        data = open(path, 'rb').read()
        if v['entry']:
            data = pak.read_entry(data, {e.name.upper(): e for e in pak.parse_pak(data)}[v['entry']])
        out = format80.decode_frame4(data[v['body']:], v['size'])
        # the routine reports how much it wrote; the Python buffer is always `size` long
        assert hashlib.sha256(out[:v['length']]).hexdigest() == v['sha'], (v['file'], v['entry'])
        n += 1
    print(name + ':', n, 'files equal')
