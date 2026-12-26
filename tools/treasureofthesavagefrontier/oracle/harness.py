"""Treasures' executable ready to call: Gateway's harness class over tsf.load()."""
import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import tsf  # noqa: E402

_spec = importlib.util.spec_from_file_location('gsf_harness', ROOT / 'tools/gatewaytothesavagefrontier/oracle/gsf.py')
gsf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gsf)
SYN, STOP, STACK_TOP = gsf.SYN, gsf.STOP, gsf.STACK_TOP


class Tsf(gsf.Gsf):
    def __init__(self):
        hunks, self.overlay_stubs, d = tsf.load()
        data = hunks[d]
        self.hunks = [hunks[0], data, hunks[d + 1]]
        self.a4 = data[0] + 0x7FFE
        self.uc = uc = gsf.Uc(gsf.UC_ARCH_M68K, gsf.UC_MODE_BIG_ENDIAN)
        uc.ctl_set_cpu_model(gsf.UC_CPU_M68K_M68000)
        end = max(a + len(h) for a, h in hunks)
        uc.mem_map(gsf.BASE, (end - gsf.BASE + 0xFFFF) & ~0xFFFF)
        for a, h in hunks:
            if h:
                uc.mem_write(a, bytes(h))
        uc.mem_map(STACK_TOP - 0x10000, 0x10000)
        uc.mem_map(STOP & ~0xFFF, 0x1000)
        uc.mem_map(SYN, 0x40000)
        self.stubs = {}
        self.calls = []
