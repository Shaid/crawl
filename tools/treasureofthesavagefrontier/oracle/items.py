"""The character's derived values (0x24700) on made-up characters, items and item
types, with Gateway's case generator. Writes vectors/items.json.gz (synthetic).

    tools/mm2/rules_oracle/.venv/bin/python tools/treasureofthesavagefrontier/oracle/items.py [--saved]

--saved runs the routine on the user's saved characters instead and only counts
the bytes it changes (nothing is written).
"""
import gzip
import importlib.util
import json
import sys
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
GSF_ORACLE = ROOT / 'tools/gatewaytothesavagefrontier/oracle'
sys.path.insert(0, str(HERE))
from harness import SYN, Tsf  # noqa: E402

OUT = HERE.parent / 'vectors/items.json.gz'
REC, ITEMS, STEP = SYN, SYN + 0x1000, 0x60
RECALC, TABLE, COIN_WEIGHT = 0x24700, 0x19A8, 0xF38


def gateway_generator():
    """Gateway's gen_case and generator, loaded without its harness."""
    sys.path.append(str(GSF_ORACLE))
    saved = sys.modules.get('gsf')
    sys.modules['gsf'] = types.SimpleNamespace(SYN=SYN, Gsf=Tsf, STACK_TOP=0)
    spec = importlib.util.spec_from_file_location('gsf_items', GSF_ORACLE / 'items.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    if saved:
        sys.modules['gsf'] = saved
    return m


gw = gateway_generator()


class World:
    def __init__(self):
        g = self.g = Tsf()
        self.data = g.hunks[1][0]
        self.base = g.r(self.data, len(g.hunks[1][1]))

    def run(self, record, items, types_):
        g = self.g
        g.w(self.data, self.base)
        g.w(SYN, bytes(0x8000))
        rec = bytearray(record)
        rec[0x152:0x156] = (ITEMS if items else 0).to_bytes(4, "big")
        rec[0xF2:0xF6] = rec[0x18E:0x192] = bytes(4)
        rec[0x156:0x18A] = bytes(0x34)
        g.w(REC, rec)
        for i, item in enumerate(items):
            cell = bytearray(item)
            cell[0x2A:0x2E] = (ITEMS + STEP * (i + 1) if i + 1 < len(items) else 0).to_bytes(4, 'big')
            g.w(ITEMS + STEP * i, cell)
        for at, row in types_:
            g.w(g.a4 - TABLE + at, bytes(row))
        before = g.r(REC, 0x1B2)
        g.call(RECALC, ('l', REC), count=400000)
        return before, g.r(REC, 0x1B2)


def main():
    w, r, out = World(), gw.Rng(5), []
    for _ in range(600):
        case = gw.gen_case(r)
        rec = bytearray(0x1B2)
        for off, v in case['record']:
            rec[off] = v
        items = []
        for fields in case['items']:
            cell = bytearray(0x42)
            for off, v in fields:
                cell[off] = v
            items.append(cell)
        before, after = w.run(rec, items, [(16 * int(t), row) for t, row in case['types'].items()])
        case['out'] = [[i, after[i]] for i in range(0x1B2) if after[i] != before[i] and not 0x156 <= i < 0x18A]
        case['slots'] = [(p - ITEMS) // STEP if p else -1 for p in (w.g.r32(REC + 0x156 + 4 * i) for i in range(13))]
        case['coinWeight'] = w.g.r16(w.g.a4 - COIN_WEIGHT)
        out.append(case)
    OUT.write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
    print(len(out), 'cases ->', OUT)


def saved():
    import struct
    data = ROOT / 'data/ssi/TreasureSavageFrontNTSC/data'
    table = (data / 'diska/ITEMS.DAT').read_bytes()
    w, counts = World(), []
    for f in sorted((data / 'save').glob('*.guy')):
        d = f.read_bytes()
        rec, o, items = d[:0x1B2], 0x1B2, []
        if struct.unpack_from('>I', rec, 0x152)[0]:
            while True:
                items.append(d[o:o + 0x42])
                o += 0x42
                if not struct.unpack_from('>I', items[-1], 0x2A)[0]:
                    break
        out = []
        for type_rows, carried in ((table, items), (table, [])):
            before, after = w.run(rec, carried, [(0, type_rows)])
            out.append([hex(i) for i in range(0x1B2) if before[i] != after[i] and not 0x152 <= i < 0x18A])
        counts.append(out)
    print('table bytes', len(table), '; changed bytes (with items, control without):', counts)


if __name__ == '__main__':
    saved() if '--saved' in sys.argv else main()
