#!/usr/bin/env python3
"""AGA version: make ready-to-run folders from the user's own Amiga files (and, for the pictures, DOS files).

    python3 scripts/mm3_aga/install.py            # with the DOS version's 256-colour pictures
    python3 scripts/mm3_aga/install.py --amiga    # the Amiga pictures, as in round 1

  build/mm3-aga/install/            patched program, converted archives, everything else copied
  build/mm3-aga/compare-original/   an untouched copy, to run the original in the same set-up
Both get a start script, 'start-mm3'.  The originals in data/mm3/amiga are only read.  Files the game has written into
those folders (saved games, mm3.cur) are left alone when this is run again.  See docs/mm3/amiga/aga-test.md."""
import argparse, os, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import convert_cc                                                  # noqa: E402
import dos_pictures                                                # noqa: E402
import patch_game                                                  # noqa: E402

SOURCE = convert_cc.AMIGA
BUILD = os.path.join(convert_cc.REPO, 'build', 'mm3-aga')
INSTALL, ORIGINAL = os.path.join(BUILD, 'install'), os.path.join(BUILD, 'compare-original')
PROGRAM = 'Might&MagicIII'
LEFT_OUT = {'dis', 'Docs'}                 # our listings and the manuals: the game does not need them
START = ('; Might and Magic III: go to this folder in a Shell, then  execute start-mm3\n' +
         ''.join('assign MM3-%s: ""\n' % n for n in ('PLAY', 'GAMES', '00', '01', '02', '03', '04', '05')) +
         'assign FONTS: fonts ADD\n'
         'stack 40000\n'
         '"Might&MagicIII"\n')


def copy_game(target):
    os.makedirs(target, exist_ok=True)
    for name in sorted(os.listdir(SOURCE)):
        if name in LEFT_OUT:
            continue
        a, b = os.path.join(SOURCE, name), os.path.join(target, name)
        if os.path.isdir(a):
            shutil.copytree(a, b, dirs_exist_ok=True)
        else:
            shutil.copyfile(a, b)
    with open(os.path.join(target, 'start-mm3'), 'w', newline='\n') as f:
        f.write(START)


def dos_cells():
    """the DOS pictures laid into the Amiga cells (needs npm run mm3:extract and mm3:extract:vga)"""
    repo = convert_cc.REPO
    os.makedirs(os.path.join(BUILD, 'dos'), exist_ok=True)
    cells = os.path.join('build', 'mm3-aga', 'dos', 'cells.json')
    subprocess.run(['npx', 'tsx', 'tools/mm3/dos/aga_cells.ts', cells], cwd=repo, check=True)
    return cells


def dos_art():
    """... and their palette"""
    repo, cells = convert_cc.REPO, dos_cells()
    p = dos_pictures.load(os.path.join(repo, cells), repo)
    print('DOS colours: %d in use, in %d of the 224 entries; the furthest moved by %d of 255' % (p.used, p.entries, p.moved))
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--amiga', action='store_true', help='keep the Amiga pictures')
    pictures = None if ap.parse_args().amiga else dos_art()
    program, facts = patch_game.build(pictures.table if pictures else None)     # stops here on an unknown executable
    staging = os.path.join(BUILD, 'cc')
    convert_cc.convert_all(staging, pictures)                      # reads every archive back before we go on
    # the program goes in last: a folder that stopped half way still holds only the original program
    copy_game(INSTALL)
    for name in convert_cc.ARCHIVES:
        shutil.copyfile(os.path.join(staging, name), os.path.join(INSTALL, name))
    with open(os.path.join(INSTALL, PROGRAM), 'wb') as f:
        f.write(program)
    assert open(os.path.join(INSTALL, PROGRAM), 'rb').read() == program
    copy_game(ORIGINAL)
    print('ready: %s (AGA) and %s (untouched)' %
          (os.path.relpath(INSTALL, convert_cc.REPO), os.path.relpath(ORIGINAL, convert_cc.REPO)))
    print('tried in Amiberry only, never on a real Amiga: see docs/mm3/amiga/aga-test.md')


if __name__ == '__main__':
    main()
