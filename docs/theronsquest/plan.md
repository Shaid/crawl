# Theron's Quest — what a remake needs

Formats: `pcecd/data-structure.md`. Open items: `TODO.md`.

Have: the seven dungeons' maps, object chains and start position
(`npm run theronsquest:data`, needs `data/theronsquest/pcecd/tq.cue` made with
`chdman extractcd`); first-person pictures for every open square and direction
from the program's own drawer
(`npx tsx tools/theronsquest/pcecd/export-views.ts`, about 15 minutes for all
seven, one dungeon per argument); a walker view
(`tools/walker/games-theronsquest.ts`, not yet registered).

Missing, in the order that unblocks the most:

1. A view a remake can change: the pictures are fixed, so opening a door, taking
   an object or showing a creature needs the drawer's pieces and layout tables
   (`tq-pieces`), or a port of the drawer.
2. Thing fields and sensors (`tq-thing-fields`); without them no puzzle works.
3. Rules. The data model is DM1's; whether this program behaves like the Amiga
   one has to be checked, not assumed.
4. Audio: CD tracks can be taken from the user's disc by an offline step.

The interpreter and `machine.ts` are tooling: they produce files and tests, and
nothing in the browser path imports them.
