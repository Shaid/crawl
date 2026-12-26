"""Run Gateway's oracles on Treasures' routines and compare the vectors.

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/run.py NAME

The synthetic inputs are Gateway's own (same generators, same seeds), so equal
output means the routine behaves the same on them. Output goes to
build/tsf/vectors/; the last line printed is the verdict.
"""
import gzip
import json
import runpy
import sys
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
GSF = ROOT / 'tools/gatewaytothesavagefrontier'
OUT = ROOT / 'build/tsf/vectors'
sys.path.insert(0, str(HERE / 'shim'))
import gsf as shim  # noqa: E402

sys.modules['gsf'] = shim
OUT.mkdir(parents=True, exist_ok=True)
written = []


def redirect(path):
    path = Path(path)
    if 'gatewaytothesavagefrontier' in str(path) or path.suffix in ('.json', '.gz'):
        written.append(path)
        return OUT / path.name
    return path


_wb, _wt, _gz = Path.write_bytes, Path.write_text, gzip.open
Path.write_bytes = lambda self, data: _wb(redirect(self), data)
Path.write_text = lambda self, data, *a, **k: _wt(redirect(self), data, *a, **k)
gzip.open = lambda f, mode='rb', *a, **k: _gz(redirect(f) if 'w' in mode else f, mode, *a, **k)


def load(p):
    b = p.read_bytes()
    return json.loads(gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b)


def cases(v, path=''):
    """The vectors as (place, case) pairs: the items of the outermost lists."""
    if isinstance(v, list):
        return [(f'{path}[{i}]', x) for i, x in enumerate(v)]
    if isinstance(v, dict):
        return [c for k, x in v.items() for c in cases(x, f'{path}.{k}')]
    return [(path, v)]


def main(name):
    sys.argv = [str(GSF / 'oracle' / f'{name}.py')]
    sys.path.insert(1, str(GSF / 'oracle'))
    try:
        runpy.run_path(sys.argv[0], run_name='__main__')
    except shim.Unmapped as e:
        print(f'VERDICT {name}: unmapped {e}')
        return
    except Exception as e:  # noqa: BLE001
        where = traceback.extract_tb(e.__traceback__)[-1]
        print(f'VERDICT {name}: failed {type(e).__name__} {str(e)[:180]} ({Path(where.filename).name}:{where.lineno})')
        return
    for p in written:
        ref = GSF / 'vectors' / p.name
        if not ref.exists():
            continue
        a, b = dict(cases(load(ref))), dict(cases(load(OUT / p.name)))
        diff = [k for k in a if a[k] != b.get(k)]
        print(f'VERDICT {name}: {p.name} {len(a) - len(diff)}/{len(a)} equal {"SAME" if not diff else "DIFFERS first " + ", ".join(diff[:4])}')


main(sys.argv[1])
