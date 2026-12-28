# Harness for Elvira, Elvira II and Waxworks (Amiga)

Runs the games' own routines (`runit`) under Unicorn and compares them with
`tools/shared/horrorsoft-world.ts` and `horrorsoft-picture-script.ts`. Only the C library, Exec and
graphics calls are stubbed. Needs the user's files in `data/<game>/amiga/data/` and Python with Unicorn
(`tools/mm3/rules_oracle/.venv`). What it writes comes from the user's files: use a scratch folder
under `build/` and never commit it. The scripts print counts, never text.

```sh
PY=tools/mm3/rules_oracle/.venv/bin/python; O=tools/shared/horrorsoft_oracle; S=build/horrorsoft
npx tsx $O/ours.ts elvira2 $S/elvira2.json
$PY $O/world.py elvira2 load $S/elvira2.json             # database and script files
$PY $O/world.py elvira2 views $S/elvira2.json 0 6        # rooms, part 0 of 6
$PY $O/world.py elvira2 views $S/elvira2.json 0 40 maze  # maze squares
npx tsx $O/made-up-scripts.ts elvira2 $S/trials.json 1500 11
$PY $O/world.py elvira2 trials $S/trials.json
npx tsx $O/pictures.ts elvira2 $S/pics
$PY $O/picture.py elvira2 $S/pics 0 2                    # the user's pictures, part 0 of 2
npx tsx $O/made-up-pictures.ts elvira2 $S/pics 1500 5
$PY $O/picture.py elvira2 $S/pics 0 1 made-up
```

`control` at the end changes one thing on the program's side; nearly everything must then differ.
A part should stay under a minute or two: Waxworks' rooms need 50.

- `hunk.py`: a program file as one image from 0x100000.
- Random numbers, the clock and click boxes are not run: both sides take such a test as failed.
- `picture.py` stops the program where a script draws a piece whose number is in a variable nobody has
  set (some Waxworks scripts that only make sense inside another one).
