# Theron's Quest — what a remake needs

Formats: `pcecd/data-structure.md`. Open items: `TODO.md`.

Have: the seven dungeons' maps and object chains, exported to
`public/assets/theronsquest/pcecd/dungeons/` by
`npx tsx tools/theronsquest/pcecd/export.ts` (needs
`data/theronsquest/pcecd/tq.cue`, made with `chdman extractcd`); top-down
pictures in `build/theronsquest/maps/`.

Missing, in the order that unblocks the most:

1. The program (`tq-code`): the dungeon reader settles record fields, and the
   drawer leads to the wall pieces and any compression.
2. Map definitions and start position (`tq-map-defs`); with them a greyscale or
   flat-shaded walker is possible on the shared dungeon package.
3. Graphics and palettes (`tq-graphics`).
4. Rules. The data model is DM1's, so Dungeon Master rules work, when it
   exists in this repository, should be a starting point; whether the PC Engine
   program behaves like the Amiga one has to be checked, not assumed.
5. Audio: CD tracks can be taken from the user's disc by the same offline step.
