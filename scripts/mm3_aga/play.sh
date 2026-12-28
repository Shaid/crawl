#!/bin/bash
# play.sh aga|orig|68000|68000-orig|ehb [MB] : opens that version of Might and Magic III in an Amiberry window, on a fresh copy;
# with a number (4 or 8) the machine gets that much fast memory, without it none.  aga and orig run on an A1200, the others
# on a 68000 with 1 MB chip and 512 KB slow memory.
# Needs AMIBERRY (the program), KICKSTART (3.1 for the A1200), KICKSTART_68000 (3.1 for the A600) and WORKBENCH (a 3.1
# floppy image); the defaults are this machine's.
cd "$(dirname "$0")/../.." || exit 1
roms=$HOME/Development/consolas/data/amiga/amiga
rom=${KICKSTART:-$roms/amiga-os-310-a1200.rom} machine=()
old=(--model A500 --set chipset=ecs_agnus --set chipmem_size=2 --set bogomem_size=2)
case "${1:-aga}" in
  aga) f=install ;;
  orig) f=compare-original ;;
  68000) f=install-68000 machine=("${old[@]}") rom=${KICKSTART_68000:-$roms/amiga-os-310-a600.rom} ;;
  68000-orig) f=compare-original machine=("${old[@]}") rom=${KICKSTART_68000:-$roms/amiga-os-310-a600.rom} ;;
  ehb) f=install-ehb machine=("${old[@]}") rom=${KICKSTART_68000:-$roms/amiga-os-310-a600.rom} ;;
  *) echo "play.sh aga|orig|68000|68000-orig|ehb [MB of fast memory]"; exit 1 ;;
esac
if [ ! -d build/mm3-aga/$f ]; then
  if [ $f = install-68000 ]; then python3 scripts/mm3_aga/patch_68000.py
  elif [ $f = install-ehb ]; then python3 scripts/mm3_aga/patch_ehb.py; else python3 scripts/mm3_aga/install.py; fi || exit 1
fi
out=build/mm3-aga/emu/play-${1:-aga}-$(date +%Y%m%d-%H%M%S)
python3 scripts/mm3_aga/emu.py build/mm3-aga/$f "$out" --window --fast "${2:-0}" "${machine[@]}" --rom "$rom" \
  --workbench "${WORKBENCH:-build/mm3-aga/emu/wb.adf}" \
  --amiberry "${AMIBERRY:-$HOME/Development/tools/amiberry/Amiberry-8.6.0-x86_64.AppImage}"
echo "files of this run: $out"
