#!/bin/bash
# Regenerate the EOB1 rules vectors from the user's EOB.EXE. Needs a venv with unicorn (reuse ../../mm2/rules_oracle/.venv).
set -e
cd "$(dirname "$0")"
PY=${EOB_PY:-$(pwd)/../../mm2/rules_oracle/.venv/bin/python}
for spec in rand:100 roll:300 pass_:400 move:400 turn:40 door:600 click:600 vm:1040 force:400; do
  IFS=: read -r unit n <<<"$spec"
  $PY oracle.py $unit vectors/$unit.json.gz $n
done
# level load on the retail levels (needs the extracted levels.json): hashes only
$PY level.py
$PY items.py
$PY scene.py
$PY monsters.py
$PY chars.py
$PY missiles.py
$PY revisit.py
$PY spells.py
$PY camp.py
$PY chargen.py
$PY create_screen.py
$PY meetings.py
$PY deco.py
