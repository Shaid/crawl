#!/bin/bash
# play.sh aga|orig [MB] : opens that version of Might and Magic III in an Amiberry window, on a fresh copy;
# with a number (4 or 8) the machine gets that much fast memory, without it none.
# Needs AMIBERRY (the program), KICKSTART (3.1 for the A1200) and WORKBENCH (a 3.1 floppy image); the defaults are this machine's.
cd "$(dirname "$0")/../.." || exit 1
case "${1:-aga}" in aga) f=install ;; orig) f=compare-original ;; *) echo "play.sh aga|orig [MB of fast memory]"; exit 1 ;; esac
[ -d build/mm3-aga/$f ] || python3 scripts/mm3_aga/install.py || exit 1
out=build/mm3-aga/emu/play-${1:-aga}-$(date +%Y%m%d-%H%M%S)
python3 scripts/mm3_aga/emu.py build/mm3-aga/$f "$out" --window --fast "${2:-0}" \
  --rom "${KICKSTART:-$HOME/Development/consolas/data/amiga/amiga/amiga-os-310-a1200.rom}" \
  --workbench "${WORKBENCH:-build/mm3-aga/emu/wb.adf}" \
  --amiberry "${AMIBERRY:-$HOME/Development/tools/amiberry/Amiberry-8.6.0-x86_64.AppImage}"
echo "files of this run: $out"
