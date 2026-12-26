"""The game's own starting state: the `current game` directory (mm3.cur) stored inside global.cc."""
import os, struct, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'scripts'))
from mm3lib.amiga_cc import amiga_hash, read_directory, extract_entry   # noqa: E402

KEY = 0x27e1

def current_files(data=os.path.join(REPO, 'data', 'mm3', 'amiga')):
    """name -> bytes (or None) for the members of mm3.cur"""
    gdata = open(os.path.join(data, 'global.cc'), 'rb').read()
    blob = next(extract_entry(gdata, e)[0] for e in read_directory(gdata, 'global.cc') if e.key == KEY)
    assert struct.unpack_from('>H', blob, 0)[0] == 241, 'not the current-game directory'
    files = {e.key: e for e in read_directory(blob, 'cur')}
    def member(name):
        e = files.get(amiga_hash(name))
        return blob[e.offset:e.offset + e.size] if e else None
    return member
