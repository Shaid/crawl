#!/usr/bin/env python3
"""Add a cheat menu to Black Crypt's Windows demo (plan Phase 9).

The game menu (Esc) gets a last line, CHEATS, that opens a page of switches:
infinite health, no food or rest, endless spells, one hit kills; and two
actions: heal the party, gain a level. All switches start off and are not
saved. With all of them off every hook does what the original code did.

The code is `scripts/crypt_cheats/cheats.c` in a section of its own,
`.bccht` (`bclib/pesection.py`), and these hooks:

  0x402947  end of the game menu's text: one more line, 7 entries
  0x41ba6e  the game menu's call: entry 7 opens the cheat page, then the menu again
  0x424360  DamageCharacter: nothing happens (as with the game's own invulnerable byte +0x8C)
  0x415382, 0x415431  possession and stone: the exit an immune character takes
  0x424bf0  AdjustVitals: losses of energy, food and water count as 0
  0x411ad0  every 16 ticks: health / food / water / energy topped up
  0x417e00, 0x419661  a cast's memorised spell stays in its slot
  0x419f34, 0x42196b, 0x421bd3  the three places a monster loses hit points:
            the hit leaves 0. Immunities and the last boss's own rules still hold.

Never patches in place, refuses unknown input; no patched binary is committed.
"""
import argparse
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bclib import pesection  # noqa: E402

BASE = 0x400000
CHEATS_C = Path(__file__).resolve().parent / 'crypt_cheats' / 'cheats.c'
# address, bytes there, what they are, 'jmp' or 'call', symbol
HOOKS = [
    (0x402947, '66b80600c3', 'jmp', 'h_line'),
    (0x41BA6E, 'e8cd70feff', 'call', 'cheat_game_menu'),
    (0x424360, '83ec0c8b4c2410', 'jmp', 'h_damage'),
    (0x415382, '52e878ef0000', 'jmp', 'h_possess'),
    (0x415431, '668b8076484700', 'jmp', 'h_stone'),
    (0x424BF0, '8b44240453', 'jmp', 'h_vitals'),
    (0x411AD0, 'e85b540000', 'call', 'cheat_tick'),
    (0x417E00, '660fb60dfd4a4700', 'jmp', 'h_cast'),
    (0x419661, '660fb60dfd4a4700', 'jmp', 'h_cast2'),
    (0x419F34, '6629048d70bd4600', 'call', 'h_hit_spell'),
    (0x42196B, '6629348570bd4600', 'call', 'h_hit_a'),
    (0x421BD3, '6629b770bd4600', 'call', 'h_hit_b'),
]


def _go(va: int) -> str:
    return f'push {va:#x}\n ret\n'          # keeps every register


def _hit(name: str, where: str, reg: str) -> str:
    return f"""{name}: cmp byte ptr [cheat_blows], 0
 jne 1f
 sub word ptr [{where}], {reg}
 ret
1: mov word ptr [{where}], 0
 ret
"""


STUB = f"""
h_line: call cheat_menu_line
 mov eax, 7
 ret
h_damage: cmp byte ptr [cheat_health], 0
 jne 1f
 sub esp, 0xc
 mov ecx, dword ptr [esp+0x10]
 {_go(0x424367)}
1: mov eax, 1
 ret
h_possess: cmp byte ptr [cheat_health], 0
 jne 1f
 push edx
 mov eax, 0x424300
 call eax
 {_go(0x415388)}
1: {_go(0x41558C)}
h_stone: cmp byte ptr [cheat_health], 0
 jne 1b
 mov ax, word ptr [eax+0x474876]
 {_go(0x415438)}
h_vitals: cmp byte ptr [cheat_food], 0
 je 2f
 cmp word ptr [esp+8], 0
 jge 1f
 mov dword ptr [esp+8], 0
1: cmp word ptr [esp+12], 0
 jge 1f
 mov dword ptr [esp+12], 0
1: cmp word ptr [esp+16], 0
 jge 2f
 mov dword ptr [esp+16], 0
2: mov eax, dword ptr [esp+4]
 push ebx
 {_go(0x424BF5)}
h_cast: cmp byte ptr [cheat_spells], 0
 jne 1f
 movzx cx, byte ptr [0x474afd]
 {_go(0x417E08)}
1: cmp word ptr [0x474ace], 1
 {_go(0x417E66)}
h_cast2: cmp byte ptr [cheat_spells], 0
 jne 1f
 movzx cx, byte ptr [0x474afd]
 {_go(0x419669)}
1: add esp, 4
 pop esi
 xor eax, eax
 ret
{_hit('h_hit_spell', 'ecx*4+0x46bd70', 'ax')}
{_hit('h_hit_a', 'eax*4+0x46bd70', 'si')}
{_hit('h_hit_b', 'edi+0x46bd70', 'si')}
"""


def patch(data: bytes) -> bytes:
    out = bytearray(data)
    for va, old, _kind, name in HOOKS:
        got = out[va - BASE:va - BASE + len(old) // 2]
        if got != bytes.fromhex(old):
            raise ValueError(f'{name}: {va:#x} holds {got.hex()}, not the known code (already patched?)')
    syms = pesection.append(out, b'.bccht', STUB, CHEATS_C)
    for va, old, kind, name in HOOKS:
        n = len(old) // 2
        out[va - BASE:va - BASE + n] = bytes([0xE9 if kind == 'jmp' else 0xE8]) + struct.pack('<i', syms[name] - va - 5) + b'\x90' * (n - 5)
    return bytes(out)


def _self_check(original: bytes, patched: bytes) -> list[str]:
    owned = pesection.header_bytes(struct.unpack_from('<H', original, pesection.N_SECTIONS)[0])
    for va, old, _kind, _name in HOOKS:
        owned.update(range(va - BASE, va - BASE + len(old) // 2))
    stray = [i for i, (a, b) in enumerate(zip(original, patched)) if a != b and i not in owned]
    assert not stray, f'bytes changed outside the hooks: {stray[:4]}'
    return [f'{len(HOOKS)} hooks, section of {len(patched) - len(original):,} B']


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('input', type=Path)
    ap.add_argument('output', type=Path)
    ap.add_argument('--force', action='store_true', help='overwrite an existing output')
    args = ap.parse_args()
    src, dst = args.input.resolve(), args.output.resolve()
    data_root = (Path(__file__).resolve().parent.parent / 'data').resolve()
    if src == dst or data_root in dst.parents:
        print('error: refusing to patch in place or write under data/', file=sys.stderr)
        return 1
    if dst.exists() and not args.force:
        print(f'error: {dst} exists (pass --force)', file=sys.stderr)
        return 1
    original = src.read_bytes()
    try:
        patched = patch(original)
    except ValueError as e:
        print(f'error: {e}', file=sys.stderr)
        return 1
    notes = _self_check(original, patched)
    dst.write_bytes(patched)
    print(f'patched {src} -> {dst}')
    for n in notes:
        print(f'  {n}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
