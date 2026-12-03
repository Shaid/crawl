#!/usr/bin/env python3
"""Generate vectors_music.json.gz: the game's MED player (bcdfu hunk 0 +0x1284..+0x1EC2; bcdfq carries the same code) run for real in oracle_ending's `paula` mode, every
Paula / DMACON / CIA write it makes recorded in order, per tick (game-rules section 30).
  retail  the user's modules: songs A, B, C of bcdfu alone (a full loop each, PAL and NTSC), the epilogue's chain (A with the music fade and stop, C and stop, B with the fade),
          and bcdfq's title song. Committed as one FNV-1a 32 hash per tag (tick, start, fade frame, stop): no notes, periods or sample data. The full traces go to generated/.
  synth   synthetic MMD0 modules written here (random notes, every effect command, hold / decay, tempo changes, jumps, breaks, more than four tracks), loaded over song C's
          place in the chip hunk and played by the same code. No retail bytes: the modules and the full traces are committed, and the test runs without data/.
Usage: make_vectors_music.py <bcdfu> <bcdfq> [out]. Deterministic. Evidence: harness."""
import base64, gzip, json, random, struct, subprocess, sys, pathlib, tempfile, os
here = pathlib.Path(__file__).resolve().parent
U, Q = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else str(here / 'vectors_music.json.gz')
GEN = here / 'generated'
ORACLE = str(here / 'oracle_ending')
SLOT_C = 0x1A1A0

def fnv(s):
    h = 2166136261
    for b in s.encode(): h = ((h ^ b) * 16777619) & 0xffffffff
    return h

def run(file, lines):
    out = subprocess.run([ORACLE, file, U], input='\n'.join(lines) + '\n', capture_output=True, text=True, check=True).stdout
    return out.rstrip('\n').split('\n')

def hashes(trace):
    return ' '.join(f"{t.split(':', 1)[0]}:{fnv(t):08x}" for t in trace.split(' '))

def synth(rnd, tracks, flags):
    """an MMD0 module: header, song, blocks, samples, expdata (offsets relative to the module start, as on disk)"""
    nsmp = rnd.randrange(2, 9)
    nblk = rnd.randrange(1, 4)
    blocks = []
    for b in range(nblk):
        lines = rnd.choice([8, 12, 16, 24])
        rows = []
        for ln in range(lines):
            for t in range(tracks):
                note = rnd.choice([0, 0, 0] + list(range(1, 64)))
                inst = rnd.choice([0, 0] + list(range(1, nsmp + 1)))
                cmd = rnd.choice([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xA, 0xB, 0xC, 0xD, 0xE, 0xF, 0xF, 0xC])
                arg = rnd.randrange(256)
                if cmd == 0xF: arg = rnd.choice([0, 1, 3, 6, 10, 0x21, 0x40, 0x7F, 0xF0, 0xF1, 0xF2, 0xF3, 0xF8, 0xF9, 0xFD, 0xFE, 0xFF, 0x19, 0x30])
                if cmd == 0xB: arg = rnd.randrange(8)
                if cmd == 0x9: arg = rnd.choice([0, 3, 4, 6, 0x25])
                if b == 0 and ln == 0: note, inst, cmd = rnd.randrange(13, 49), rnd.randrange(1, nsmp + 1), rnd.choice([0, 0xC])
                rows += [(note & 0x3f) | ((inst & 0x20) << 1) | ((inst & 0x10) << 3), ((inst & 0xf) << 4) | cmd, arg]
        blocks.append(bytes([tracks, lines - 1] + rows))
    songlen = rnd.randrange(2, 7)
    playseq = [rnd.randrange(nblk) for _ in range(songlen)]
    samples = []
    for s in range(nsmp):
        n = rnd.randrange(16, 600) * 2
        samples.append(struct.pack('>IH', n, 0) + bytes(rnd.randrange(256) for _ in range(n)))
    insts = []
    for s in range(63):
        if s < nsmp:
            words = (len(samples[s]) - 6) // 2
            kind = rnd.randrange(3)
            rep, replen = (0, 0) if kind == 0 else (0, words) if kind == 1 else (rnd.randrange(1, words // 2), rnd.randrange(2, words // 2))
            insts.append(struct.pack('>HHBBBb', rep, replen, 0, 0, rnd.randrange(0, 65), rnd.randrange(-12, 13)))
        else: insts.append(bytes(8))
    song = b''.join(insts) + struct.pack('>HH', nblk, songlen) + bytes(playseq + [0] * (256 - songlen)) + struct.pack('>H', rnd.choice([6, 9, 0x21, 0x40, 0x80])) + \
        struct.pack('>bBBB', rnd.randrange(-3, 4), flags, 0, rnd.choice([3, 4, 6])) + bytes(rnd.randrange(16, 65) for _ in range(16)) + bytes([rnd.choice([48, 64]), nsmp])
    assert len(song) == 0x314
    # layout
    off = 0x34 + len(song)
    blkarr = off; off += 4 * nblk
    bpos = []
    for b in blocks: bpos.append(off); off += len(b) + (len(b) & 1)
    smparr = off; off += 4 * nsmp
    spos = []
    for s in samples: spos.append(off); off += len(s)
    exp = off; off += 0x20
    ext = off; off += 4 * nsmp
    hdr = b'MMD0' + struct.pack('>IIIIIIIII', off, 0x34, 0, blkarr, 0, smparr, 0, exp, 0) + bytes(0x34 - 40)
    m = bytearray(hdr + song)
    m += b''.join(struct.pack('>I', p) for p in bpos)
    for b in blocks: m += b + (b'\0' if len(b) & 1 else b'')
    m += b''.join(struct.pack('>I', p) for p in spos)
    for s in samples: m += s
    m += struct.pack('>IIHH', 0, ext, nsmp, 4) + bytes(0x20 - 12)
    for s in range(nsmp): m += bytes([rnd.randrange(0, 6), rnd.randrange(0, 8), 0, 0])
    assert len(m) == off
    return bytes(m)

def main():
    GEN.mkdir(exist_ok=True)
    retail = [
        ('song A alone (PAL), one loop and a little', U, 'u 50 1:1600:s'),
        ('song B alone (PAL), one loop and a little', U, 'u 50 3:5100:s'),
        ('song C alone (PAL), two loops', U, 'u 50 4:700:s'),
        ('song A alone (NTSC)', U, 'u 60 1:400:s'),
        ('song C alone (NTSC)', U, 'u 60 4:400:s'),
        ('the epilogue chain: A, the fade, stop; C, stop; B, the fade, stop (PAL)', U, 'u 50 1:2900:fs 4:240:s 3:950:fs'),
        ('the epilogue chain (NTSC)', U, 'u 60 1:300:fs 4:240:s 3:300:fs'),
        ('bcdfq: the title song (PAL)', Q, 'q 50 1:5100:s'),
    ]
    res = dict(retail=[], synth=[])
    full = []
    for name, f, args in retail:
        tr = run(f, ['paula ' + args])[0]
        full.append(dict(name=name, args=args, trace=tr))
        res['retail'].append(dict(name=name, file='bcdfq' if f == Q else 'bcdfu', args=args, hashes=hashes(tr)))
    rnd = random.Random(0x3ED0)
    with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as td:
        for i in range(16):
            tracks = 4 if i < 12 else rnd.choice([5, 6])
            flags = rnd.choice([0x0B, 0x0A, 0x1A, 0x2B, 0x01])
            m = synth(rnd, tracks, flags)
            p = pathlib.Path(td) / f'm{i}.mmd'; p.write_bytes(m)
            hz = 50 if i % 4 else 60
            n = rnd.randrange(150, 500)
            fl = rnd.choice(['s', 'fs', 'f', ''])
            args = f'u {hz} 4@{p}:{n}:{fl}' if fl else f'u {hz} 4@{p}:{n}'
            tr = run(U, ['paula ' + args])[0]
            res['synth'].append(dict(name=f'synthetic {i}: {tracks} tracks, flags {flags:#x}', hz=hz, ticks=n, flags=fl, module=base64.b64encode(m).decode(), trace=tr))
    with open(OUT, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as f: f.write(json.dumps(res, separators=(',', ':')).encode())
    with gzip.open(GEN / 'vectors_music_full.json.gz', 'wt') as f: json.dump(full, f, separators=(',', ':'))
    print(OUT, len(res['retail']), 'retail cases', len(res['synth']), 'synthetic', os.path.getsize(OUT), 'bytes')

main()
