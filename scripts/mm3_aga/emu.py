#!/usr/bin/env python3
"""Run a copy of a game folder on an emulated A1200 (Amiberry, no window) and collect screenshots and files.

    python3 scripts/mm3_aga/emu.py FOLDER OUT --rom KICK31.rom --workbench WB31.adf --amiberry BINARY --do SCRIPT

FOLDER  build/mm3-aga/install or compare-original; it is copied to OUT/game, only the copy is written to.
SCRIPT  steps separated by commas: a number waits that many seconds, `k:TEXT` types (\\n Return, \\e Esc, \\t Tab,
        \\u \\d \\l \\r the arrows), `m:DX:DY` moves the mouse, `c` clicks, `h:KEY:SECONDS` holds a key and
        counts how often the picture changes, `w::SECONDS` only watches, `s:NAME` takes a screenshot,
        `a:NAME` prints free memory and, for a profiling copy, where the program's parts lie,
        `p:NAME` prints the totals of a profiling copy (timing.py) and keeps them in NAME.json.
--fast N adds N MB of 32-bit fast memory (4 or 8; none without it), as an expansion card without a faster processor.
--model A500 --set chipset=ecs_agnus --set chipmem_size=2 --set bogomem_size=2 is a 68000 with 1 MB chip and 512 KB slow
memory (chipset=ecs_agnus matters: the oldest blitter reaches only 512 KB); it needs a ROM without 68020 code (A600).
--window opens it for a person to play instead, until the window is closed.

Only what the user approved to be run: short runs. The emulator gets its own home folder and socket and is stopped by
its own process group. Nothing here proves how a real A1200 behaves."""
import argparse, os, pathlib, shutil, signal, socket, struct, subprocess, sys, tempfile, time

KEYS = {c: b + i for b, row in ((0x00, '`1234567890-=\\'), (0x10, 'qwertyuiop[]'), (0x20, "asdfghjkl;'"), (0x31, 'zxcvbnm,./'))
        for i, c in enumerate(row)}
KEYS |= {' ': 0x40, '\n': 0x44, '\x1b': 0x45, '\t': 0x42, '\x01': 0x4c, '\x02': 0x4d, '\x03': 0x4f, '\x04': 0x4e}
ESCAPES = {'\\n': '\n', '\\e': '\x1b', '\\t': '\t', '\\u': '\x01', '\\d': '\x02', '\\l': '\x03', '\\r': '\x04'}


def adf_files(image, top):
    """the files of directory `top` on an OFS or FFS floppy image (880 KB)"""
    ffs = image[3] & 1
    block = lambda n: image[512 * n:512 * n + 512]
    long = lambda b, o: struct.unpack('>I', b[o:o + 4])[0]
    name = lambda b: b[433:433 + b[432]].decode('latin-1')

    def entries(b):
        for i in range(72):
            n = long(b, 24 + 4 * i)
            while n:
                e = block(n)
                yield e
                n = long(e, 496)
    found = {}
    for d in entries(block(880)):
        if name(d).lower() != top.lower():
            continue
        for f in entries(d):
            if struct.unpack('>i', f[508:512])[0] != -3:
                continue
            size, data, b = long(f, 324), b'', f
            while True:
                for i in range(long(b, 8)):
                    d1 = block(long(b, 308 - 4 * i))
                    data += d1 if ffs else d1[24:]
                if not long(b, 504):
                    break
                b = block(long(b, 504))
            found[name(f)] = data[:size]
    return found


class Machine:
    def __init__(self, a, out):
        self.out = out
        self.home = tempfile.mkdtemp(prefix='amiberry-', dir=out)
        self.sock = pathlib.Path(self.home) / 'amiberry.sock'
        env = dict(os.environ, HOME=self.home, AMIBERRY_HOME_DIR=self.home, XDG_CONFIG_HOME=self.home + '/.config',
                   XDG_DATA_HOME=self.home + '/.local/share')
        if not a.window:
            env.update(XDG_RUNTIME_DIR=self.home, SDL_VIDEODRIVER='offscreen', SDL_VIDEO_DRIVER='offscreen', SDL_AUDIODRIVER='dummy')
        settings = [*([] if a.window else ['sound_output=none']), 'filesystem2=rw,DH0:Boot:%s,1' % (out / 'boot'),
                    'filesystem2=rw,DH1:Game:%s,0' % (out / 'game'), 'nr_floppies=0', 'fastmem_size=%d' % a.fast, 'bogomem_size=0'] + a.set
        command = [a.amiberry, '--log', '--model', a.model, '-r', a.rom, *[w for s in settings for w in ('-s', s)], '-G']
        self.log = open(out / 'amiberry.log', 'w')
        self.p = subprocess.Popen(command, env=env, stdout=self.log, stderr=self.log, start_new_session=True, cwd=self.home)
        self.began = time.monotonic()
        if a.window:
            return
        for _ in range(80):
            time.sleep(0.25)
            if self.p.poll() is not None:
                sys.exit('Amiberry stopped at once: see %s' % (out / 'amiberry.log'))
            if self.sock.exists():
                break
        else:
            self.stop()
            sys.exit('no socket')
        self.began = time.monotonic()

    def ask(self, *words):
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(10)
            s.connect(str(self.sock))
            s.sendall(('\t'.join(map(str, words)) + '\n').encode())
            reply = s.recv(65536).decode().strip()
        if not reply.startswith('OK'):
            raise RuntimeError('%s: %s' % (words, reply))
        return reply

    def key(self, c):
        for down in (1, 0):
            self.ask('SEND_KEY', KEYS[c], down)
            time.sleep(0.04)

    def shot(self, name):
        path = self.out / (name + '.png')
        path.unlink(missing_ok=True)
        self.ask('SCREENSHOT', path)
        for _ in range(80):
            if path.exists() and path.stat().st_size:
                time.sleep(0.05)
                return path
            time.sleep(0.05)
        raise RuntimeError('no screenshot')

    def read32(self, address):
        return int(self.ask('READ_MEM', '0x%x' % address, 4).split('\t')[1], 0)

    def profile(self, name):
        import json
        import timing as P
        block = self.read32(P.POINTER)
        if self.read32(block) != P.MAGIC:
            raise RuntimeError('no profiling block (not a profiling copy, or no picture shown yet)')
        self.ask('WRITE_MEM', '0x%x' % (block + 4), 4, 1)          # hold the snapshot still while it is read
        now = self.read32(block + 8)
        v = [self.read32(block + 12 + 4 * i) for i in range(P.SLOTS)]
        self.ask('WRITE_MEM', '0x%x' % (block + 4), 4, 0)
        got = {'time': now, 'wall': time.monotonic() - self.began,
               **{r[0]: [v[2 * i], v[2 * i + 1]] for i, r in enumerate(P.ROUTINES)}}
        (self.out / (name + '.json')).write_text(json.dumps(got))
        return got

    def memory(self, program):
        """free memory of each region (exec's own list), and the addresses of the program's code, data, unpack buffer,
        some of its picture sheets (longs of its variables) and of every task's stack"""
        import patch_game as G
        import timing as P
        r = self.read32
        exec_base, out = r(4), []
        node = r(exec_base + 322)
        while r(node):
            kind = 'chip' if r(node + 12) & 2 else 'fast'          # mh_Attributes
            out.append('%s %x-%x: %d free' % (kind, r(node + 20), r(node + 24), r(node + 28)))
            node = r(node)
        block = r(P.POINTER)
        if r(block) == P.MAGIC:
            b = program.read_bytes()
            c = G.layout(b)['root'][0]
            at = b.index(struct.pack('>I', P.MAGIC) + bytes(8), c['data'], c['data'] + c['size']) - c['data']
            code = block - at
            data = r(code + 0x204e) - G.R_BUFFER                    # an address in one of its instructions
            a4 = data + 0x7ffe
            out.append('code %x, data %x, unpack buffer %x' % (code, data, r(data + G.R_BUFFER)))
            out.append('sheets: ' + ' '.join('%x' % r(a4 + v) for v in (-0x1682, -0x1a98, 0xc26, 0xc5e, 0xc92, 0xc96, 0xd40)))
        for name, at in (('ready', 406), ('wait', 420)):
            node = r(exec_base + at)
            while r(node):
                low, high = r(node + 58), r(node + 62)
                if high - low > 30000:
                    out.append('stack of %d bytes at %x (%s)' % (high - low, low, name))
                node = r(node)
        return out

    def stop(self):
        if self.p.poll() is None and self.sock.exists():
            try:
                self.ask('QUIT')
                self.p.wait(10)
            except (OSError, RuntimeError, subprocess.TimeoutExpired):
                pass
        if self.p.poll() is None:
            os.killpg(self.p.pid, signal.SIGTERM)
        self.log.close()
        shutil.rmtree(self.home, ignore_errors=True)


def pixels(path):
    from PIL import Image
    return Image.open(path).convert('RGB').tobytes()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('folder'); p.add_argument('out')
    for o in ('rom', 'workbench', 'amiberry', 'do'):
        p.add_argument('--' + o, required=o != 'do', default='')
    p.add_argument('--window', action='store_true')
    p.add_argument('--model', default='A1200')
    p.add_argument('--fast', type=int, default=0, choices=(0, 1, 2, 4, 8), metavar='MB')
    p.add_argument('--set', action='append', default=[])
    a = p.parse_args()
    out = pathlib.Path(a.out).resolve()
    out.mkdir(parents=True)                                       # a new folder for every run
    shutil.copytree(a.folder, out / 'game')
    for d in ('C', 'S', 'Libs', 'Devs', 'L', 'Fonts', 'T'):
        (out / 'boot' / d).mkdir(parents=True)
    disk = pathlib.Path(a.workbench).read_bytes()
    for d in ('C', 'Libs', 'L'):
        for name, data in adf_files(disk, d).items():
            (out / 'boot' / d / name).write_bytes(data)
    (out / 'boot/S/Startup-Sequence').write_text(
        'C:MakeDir RAM:ENV RAM:T\nC:Assign ENV: RAM:ENV\nC:Assign T: RAM:T\nC:SetPatch QUIET\nEcho "start" >SYS:began\nCD DH1:\nC:Execute start-mm3\nEcho "back" >SYS:ended\n', newline='\n')
    m = Machine(a, out)
    try:
        if a.window:
            m.p.wait()
        for step in a.do.split(',') if a.do else ():
            kind, _, rest = step.partition(':')
            if kind == 'k':
                for e, c in ESCAPES.items():
                    rest = rest.replace(e, c)
                for c in rest:
                    m.key(c)
                    time.sleep(0.15)
            elif kind == 'm':
                m.ask('SEND_MOUSE', *rest.split(':'), 0)
            elif kind == 'c':
                m.ask('SEND_MOUSE', 0, 0, 1); time.sleep(0.12); m.ask('SEND_MOUSE', 0, 0, 0)
            elif kind == 'p':
                print(rest, m.profile(rest), flush=True)
            elif kind == 'a':
                print(rest, *m.memory(next((out / 'game').glob('Might*'))), sep='\n   ', flush=True)
            elif kind == 's':
                m.shot(rest)
                print('%6.1f s  %s' % (time.monotonic() - m.began, rest), flush=True)
            elif kind in 'hw':
                # hold a key (h:KEY:SECONDS) or only watch (w::SECONDS): how often the picture changes; w ends a load
                key, seconds = rest.split(':')
                key = ESCAPES.get(key, key)
                if key:
                    m.ask('SEND_KEY', KEYS[key], 1)
                t0, last, changes, shots, times = time.monotonic(), None, 0, 0, []
                while time.monotonic() - t0 < float(seconds):
                    now = pixels(m.shot('_watch'))
                    shots += 1
                    if now != last:
                        changes += last is not None
                        times.append(round(time.monotonic() - t0, 1))
                    last = now
                if key:
                    m.ask('SEND_KEY', KEYS[key], 0)
                print('%s: %d changes in %s s, %d looks; at %s' % (step, changes, seconds, shots, times if changes < 12 else '...'), flush=True)
            else:
                time.sleep(float(kind))
            if m.p.poll() is not None:
                print('the emulator stopped by itself')
                break
    finally:
        m.stop()
    print('began', (out / 'boot/began').exists(), 'came back to the shell', (out / 'boot/ended').exists())
    for f in sorted((out / 'game').glob('mm3aga.txt')):
        print(f.read_text('latin-1'))


if __name__ == '__main__':
    main()
