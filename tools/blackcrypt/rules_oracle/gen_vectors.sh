#!/usr/bin/env bash
# Builds the three musashi oracles and regenerates the FULL movement and spell vector sets (about 7 MB compressed) into
# ./generated/ (gitignored). The tests use ./generated/ when it exists and fall back to the small committed
# subsets (vectors_move.small.json.gz, vectors_spell.small.json.gz), so a fresh checkout still has a fast regression check.
# Needs: tools/bcdft_decompress built and run (build/cache/blackcrypt/bcdft_decompressed.bin, bcdft_s2_data.bin).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cache="$here/../../../build/cache/blackcrypt"
[ -f "$cache/bcdft_decompressed.bin" ] || { echo "run tools/bcdft_decompress/build.sh run first"; exit 1; }
"$here/build.sh"; "$here/build_move.sh"; "$here/build_spell.sh"; "$here/build_input.sh"; "$here/build_sound.sh"
mkdir -p "$here/generated"
python3 "$here/make_vectors_move.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_move.json.gz"
python3 "$here/make_vectors_spell.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_spell.json.gz"
python3 "$here/make_vectors_events.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_events.json.gz"
python3 "$here/make_vectors_boss.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_boss.json.gz"
python3 "$here/make_vectors_spells9.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_spells9.json.gz" 70
python3 "$here/make_vectors_spells10.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_spells10.json.gz" 70
python3 "$here/make_vectors_pass7.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_pass7.json.gz" 150
python3 "$here/make_vectors_pass7.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_pass7.json.gz" 60
python3 "$here/make_vectors_pass8.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_pass8.json.gz" 60
python3 "$here/make_vectors_pass8.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_pass8.json.gz" 2
python3 "$here/make_vectors_light.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_light.json.gz" 40
python3 "$here/make_vectors_hold.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_hold.json.gz" 60
python3 "$here/make_vectors_input.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_input.json.gz" 2400
python3 "$here/make_vectors_regions.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_regions.json.gz"
python3 "$here/make_vectors_inv.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_inv.json.gz" 700
python3 "$here/make_vectors_inv.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_inv.json.gz" 4000
python3 "$here/make_vectors_floor.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_floor.json.gz" 500
python3 "$here/make_vectors_book.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_book.json.gz" 500
python3 "$here/make_vectors_equip.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_equip.json.gz" 1500
python3 "$here/make_vectors_panel.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_panel.json.gz" 600
python3 "$here/make_vectors_plate.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_plate.json.gz"
python3 "$here/make_vectors_reorder.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_reorder.json.gz" 400
python3 "$here/make_vectors_learn.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_learn.json.gz" 500
python3 "$here/make_vectors_sound.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_sound.json.gz" 1600
python3 "$here/make_vectors_missile.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_missile.json.gz" 150
python3 "$here/make_vectors_missile.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_missile.json.gz" 900
python3 "$here/make_vectors_picker.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_picker.json.gz" 50
python3 "$here/make_vectors_picker.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_picker.json.gz" 300
python3 "$here/make_vectors_automap.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_automap.json.gz" 300
python3 "$here/make_vectors_automap.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_automap.json.gz" 2000
python3 "$here/make_vectors_spellsfx.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_spellsfx.json.gz" 40
python3 "$here/make_vectors_mapstore.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_mapstore.json.gz" 60 0.12
python3 "$here/make_vectors_mapstore.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_mapstore.json.gz" 600 0.3
# the combat-feedback draw routines (game-rules 25): 300 strip cases committed, 3,000 in generated/
python3 "$here/make_vectors_feedback.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_feedback.json.gz" 300
python3 "$here/make_vectors_feedback.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/generated/vectors_feedback.json.gz" 3000
echo "generated vectors in $here/generated (events, boss and spells9 fixtures rewritten in place: they are small and committed)"
# the epilogue overlay (game-rules 24): needs the user's bcdfu / bcdfv
bcdata="$here/../../../data/blackcrypt/amiga"
if [ -f "$bcdata/bcdfu" ] && [ -f "$bcdata/bcdfv" ]; then "$here/build_ending.sh"; python3 "$here/make_vectors_ending.py" "$bcdata/bcdfu" "$bcdata/bcdfv" "$here/vectors_ending.json.gz"; fi
# the MED player (game-rules 30): needs the user's bcdfu / bcdfq (the synthetic modules are generated)
if [ -f "$bcdata/bcdfu" ] && [ -f "$bcdata/bcdfq" ]; then "$here/build_ending.sh"; python3 "$here/make_vectors_music.py" "$bcdata/bcdfu" "$bcdata/bcdfq" "$here/vectors_music.json.gz"; fi
# the BlackCrypt main task's menu screen (game-rules 26): needs the user's BlackCrypt executable
if [ -f "$bcdata/BlackCrypt" ]; then "$here/build_menu.sh"; python3 "$here/make_vectors_menu.py" "$bcdata/BlackCrypt" "$here/vectors_menu.json.gz"; fi
# the glyph's busy word and rune (game-rules 27): needs the user's bcdfa (BCSPEED.EFF)
if [ -f "$bcdata/bcdfa" ]; then python3 "$here/make_vectors_rune.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$bcdata/bcdfa" "$here/vectors_rune.json.gz"; fi
# the magic field / teleporter drawer and its piece blitter (game-rules 29; oracle_spell token Q captures the blitter registers)
python3 "$here/make_vectors_field.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_field.json.gz"
# the floor-item drawers, the alcove item, the corner enqueue and the dark-square view clear (game-rules 33)
python3 "$here/make_vectors_flooritem.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_flooritem.json.gz"
python3 "$here/make_vectors_wallpiece.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_wallpiece.json.gz"
# the view wipe +0x237E0 / +0x237CE: the darkness transition and the teleporter dissolve (game-rules 33.6; token Q)
python3 "$here/make_vectors_wipe.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_wipe.json.gz"
# bcdfp's character creation screen (game-rules 32): needs the user's bcdfp / bcdfo
if [ -f "$bcdata/bcdfp" ] && [ -f "$bcdata/bcdfo" ]; then "$here/build_chargen.sh"; python3 "$here/make_vectors_chargen.py" "$bcdata/bcdfp" "$bcdata/bcdfo" "$here/vectors_chargen.json.gz"; fi
# the monster effects (game-rules 35): DISMISS's shrink, Estoroth's stage-4 backdrop / vortex tick / roar, the VM's relocations (token Q, synthetic tables)
python3 "$here/make_vectors_monsterfx.py" "$cache/bcdft_decompressed.bin" "$cache/bcdft_s2_data.bin" "$here/vectors_monsterfx.json.gz"
