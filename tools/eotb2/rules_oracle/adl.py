"""The second game's AdLib driver (first code segment of START.EXE) under Unicorn, with the first game's oracle
(tools/eotb/rules_oracle/adl.py): the same made-up programs, its jumps counted from where they stand, and every program
a sound number of the user's *.ADL files names (hashes only).
  python -I adl.py [ticks]"""
import glob, gzip, importlib.util, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('adl1', os.path.join(HERE, '..', '..', 'eotb', 'rules_oracle', 'adl.py'))
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)
A.P.update(exe=('eotb2', 'dosvga', 'START.EXE'), shift=0x87a, data=0x2c6, programs=250, fixup=0x2aa, relative=True, silent=250)
FILES = os.path.join(HERE, '..', '..', '..', 'data', 'eotb2', 'dosvga', '*.ADL')

def main():
    ticks = int(sys.argv[1]) if len(sys.argv) > 1 else 2400
    out, t0 = {'made': A.made_runs(), 'user': [], 'userTicks': ticks, 'failed': []}, time.time()
    for path in sorted(glob.glob(FILES)):
        f = open(path, 'rb').read()
        table, data, done = f[:120], f[120:120 + 0x41d4 - 0x2c6], set()
        for n in range(120):
            p = table[n]
            if p >= A.P['silent'] or p in done:
                continue
            done.add(p)
            try:
                hashes, writes = A.run(data, [[0, p]], ticks)
            except Exception as e:
                out['failed'].append([os.path.basename(path), n, str(e)])
                continue
            out['user'].append(dict(file=os.path.basename(path), sound=n, hashes=[hashes[-1]], writes=writes))
        print(os.path.basename(path), len(done), int(time.time() - t0), 's', flush=True)
    path = os.path.join(HERE, 'vectors', 'adl.json.gz')
    with gzip.GzipFile(path, 'wb', mtime=0) as g:
        g.write(json.dumps(out, separators=(',', ':')).encode())
    print('made', len(out['made']), sum(x['writes'] for x in out['made']), 'user', len(out['user']), sum(x['writes'] for x in out['user']), 'failed', out['failed'][:8])
    print(os.path.getsize(path), 'bytes')

if __name__ == '__main__':
    main()
