"""Retail scrub of committed MM1 vector files (`mm1-vector-word-byte`, docs/mm1/dosega/game-rules.md section 15.5).

Pass 7's `rscrub` (units_gates.py) applied to the files of every earlier pass, in place, without re-running a generator:

- every `init` byte equal to the user's file byte at that address (MM.EXE's data segment image and code segment, the vector's overlay data and code,
  and, for a vector with an overlay, that screen's MAZEDATA record at DS:0x3CFA..0x3EF9) leaves the vector: its address goes into the runs `ri`, the
  SHA-1 of the values (ascending address order) into `rih`, and the source into `rs` = [overlay name or null, MAZEDATA screen index or null]. The
  replay (`__tests__/retail.ts` `refill`) puts the user's bytes back and checks the hash. An address with no file byte behind it (the overlay's bss,
  DS beyond MM.EXE's image) is not a retail byte and stays.
- `wpre` entries of the file layer's addresses (`fl`, set-6 runs): always 0 by construction (units_explore.py `scrub`) and read by no check; dropped,
  the replay supplies the 0 (`__tests__/rt-replay.ts`).
- the executed code snippets of the older overlay / town units (`code`, keyed by instruction start): an instruction equal to the user's code
  segment (MM.EXE, the overlay's code at CS:0xF48F) leaves as `rc` [start, length] with the SHA-1 `rch` of its bytes.
- vectors that ran DEMON's table-less handler (the typed-word gate, which section 5.1 keeps unrecorded) are dropped.

Vectors that already carry `ri` (pass 7's rtgate / rttrap) keep theirs. Idempotent. Prints only file names, counts and sizes.
usage: scrub_vectors.py [VECTOR_FILE.json.gz ...]   (default: every file in vectors/)"""
import gzip, hashlib, json, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', '..', '..', 'data', 'mm1', 'dosega')
IMG = open(os.path.join(DATA, 'MM.EXE'), 'rb').read()[0x200:]
MAZE = open(os.path.join(DATA, 'MAZEDATA.DTA'), 'rb').read()
DS_IMG = 0x107b0                     # DS = image offset 0x107B0
CB, DB = 0xf48f, 0xc940              # overlay code / data load offsets


def screen_names():
    """MAZEDATA screen order (the name pointer table DS:0x1E9, ovr.py `screen_key_tables`)"""
    out = []
    for i in range(55):
        p = struct.unpack_from('<H', IMG, DS_IMG + 0x1e9 + 2 * i)[0]
        out.append(IMG[DS_IMG + p: DS_IMG + p + 12].split(b'\0')[0].decode().upper())
    return out


NAMES = screen_names()
_ovr = {}


def ovr(name):
    if name not in _ovr:
        d = open(os.path.join(DATA, name + '.OVR'), 'rb').read()
        magic, cbase, csz, dbase, dsz, bss, entry = struct.unpack_from('<7H', d, 0)
        assert magic == 0xf2 and cbase == CB and dbase == DB
        _ovr[name] = (d[14:14 + csz], d[14 + csz:14 + csz + dsz])
    return _ovr[name]


def source(ov, screen):
    """the user's file byte behind a footprint key, or None (same mapping as __tests__/retail.ts `retailByte`, minus the bss / beyond-image zeros)"""
    code, data = ovr(ov) if ov else (b'', b'')
    rec = MAZE[screen * 512: screen * 512 + 512] if screen is not None else None

    def src(a):
        if a >= 0x10000:
            n = a - 0x10000
            if code and CB <= n < CB + len(code): return code[n - CB]
            return IMG[n] if n < len(IMG) else None
        if data and DB <= a < DB + len(data): return data[a - DB]
        if rec is not None and 0x3cfa <= a < 0x3efa: return rec[a - 0x3cfa]
        i = DS_IMG + a
        return IMG[i] if i < len(IMG) else None
    return src


def unpack(x):
    if isinstance(x, dict): return {int(k): v for k, v in x.items()}
    o = {}
    for a, h in x:
        for i in range(len(h) // 2): o[a + i] = int(h[2 * i:2 * i + 2], 16)
    return o


def pack_like(orig, m):
    """back to the field's own format: a dict with string keys, or runs [start, hex] (units_battle.py `pack`)"""
    if isinstance(orig, dict): return {str(k): m[k] for k in sorted(m)}
    out = []
    for k in sorted(m):
        if out and out[-1][0] + len(out[-1][1]) // 2 == k: out[-1][1] += '%02x' % m[k]
        else: out.append([k, '%02x' % m[k]])
    return out


def runs(addrs):
    out = []
    for a in sorted(addrs):
        if out and out[-1][0] + out[-1][1] == a: out[-1][1] += 1
        else: out.append([a, 1])
    return out


def expand(rs):
    return {a + i for a, n in rs or [] for i in range(n)}


def overlays(v):
    a = v.get('args')
    if not isinstance(a, dict): return []
    return [o for o in [a.get('ov')] + list(a.get('loads') or []) if o]


def scrub_vector(v):
    """returns (refilled byte count, dropped wpre count)"""
    nri = nfl = 0
    fl = expand(v.get('fl'))
    if fl:
        w = unpack(v['wpre'])
        drop = [a for a in w if a in fl]
        assert all(w[a] == 0 for a in drop)
        for a in drop: del w[a]
        nfl = len(drop)
        if drop: v['wpre'] = pack_like(v['wpre'], w)
    a = v.get('args') if isinstance(v.get('args'), dict) else {}
    ov = a.get('ov') or None
    screen = a.get('screen', NAMES.index(ov.upper()) if ov and ov.upper() in NAMES else None) if ov else None
    src = source(ov, screen)
    if v.get('code') and 'rc' not in v:
        # executed code snippets (keyed by instruction start): an instruction equal to the user's code goes to `rc` [start, length] + `rch`
        rc, vals, keep = [], [], {}
        for st in sorted(v['code'], key=int):
            h = v['code'][st]; b = bytes.fromhex(h); s0 = int(st)
            if all(src(0x10000 + s0 + i) == b[i] for i in range(len(b))): rc.append([s0, len(b)]); vals.extend(b)
            else: keep[st] = h
        if rc:
            v['code'] = keep; v['rc'] = rc; v['rch'] = hashlib.sha1(bytes(vals)).hexdigest(); v['rs'] = [ov, screen]
            nri += len(vals)
    if 'ri' in v: return nri, nfl
    init = unpack(v['init'])
    out = sorted(k for k, b in init.items() if src(k) == b)
    if not out: return nri, nfl
    v['rih'] = hashlib.sha1(bytes(init[k] for k in out)).hexdigest()
    for k in out: del init[k]
    v['init'] = pack_like(v['init'], init)
    v['ri'] = runs(out)
    v['rs'] = [ov, screen]
    return nri + len(out), nfl


def demon_gate(v):
    return 'DEMON' in overlays(v) and any(c[0] == 'wait_' for c in v.get('calls', []))


def scrub_file(path):
    before = os.path.getsize(path)
    d = json.load(gzip.open(path))
    if not d or not isinstance(d[0], dict) or 'init' not in d[0]:
        return None
    n0 = len(d)
    d = [v for v in d if not demon_gate(v)]
    nri = nfl = nv = 0
    for v in d:
        r, f = scrub_vector(v)
        nri += r; nfl += f; nv += r > 0
    gzip.GzipFile(path, 'wb', mtime=0).write(json.dumps(d, separators=(',', ':')).encode())
    return dict(file=os.path.basename(path), before=before, after=os.path.getsize(path), vectors=len(d), dropped=n0 - len(d),
                scrubbed_vectors=nv, refill_bytes=nri, fl_wpre_dropped=nfl)


def main(argv):
    files = argv or sorted(os.path.join(HERE, 'vectors', f) for f in os.listdir(os.path.join(HERE, 'vectors')) if f.endswith('.json.gz'))
    for p in files:
        r = scrub_file(p)
        print(json.dumps(r) if r else json.dumps(dict(file=os.path.basename(p), skipped='no init sets')))


if __name__ == '__main__':
    main(sys.argv[1:])
