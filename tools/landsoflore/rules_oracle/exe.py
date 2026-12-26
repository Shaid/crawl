"""Loader for Lands of Lore's `MAIN.EXE`: a Borland C++ large-model program with VROOMM overlays, no DOS extender and
no packing (the `FBOV` block behind the load module holds 77 overlay units; the segment table has 295 records).

The file has the same build shape as `EOB.EXE`, so the loader is the one of `tools/eotb/rules_oracle/exe.py` pointed
at this file: overlay units are placed at fixed segments and each stub entry becomes a far jump. Nothing of the
program is stored in the repository; everything is read from the user's file."""
import importlib.util
import os
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXE_PATH = os.environ.get('LOL_EXE', str(HERE / '../../../data/landsoflore/dosvga/MAIN.EXE'))

_spec = importlib.util.spec_from_file_location('_borland_exe', HERE / '../../eotb/rules_oracle/exe.py')
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)


class Exe(_mod.Exe):
    def __init__(self, path=EXE_PATH):
        super().__init__(path)
        with open(path, 'rb') as f:
            self.raw = f.read()
        self.dgroup = struct.unpack_from('<H', self.image, 1)[0]      # absolute segment, as loaded
