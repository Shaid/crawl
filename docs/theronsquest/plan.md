# Theron's Quest — what a remake needs

Formats: `pcecd/data-structure.md`. Open items: `TODO.md`.

Have: the seven dungeons' maps, object chains and start position
(`npm run theronsquest:data`, needs `data/theronsquest/pcecd/tq.cue` made with
`chdman extractcd`); the project's own renderer of the first-person view, checked
against the program's drawer (`view.ts`, `verify-view.ts`); a walker that draws
with it. `export-views.ts` (about 15 minutes) is only needed for that check.

The party's actions (`play.ts`) work as in the program: steps, stairs, pits,
teleporters, doors, wall switches, floor plates; the walker uses them.

Missing, in the order that unblocks the most:

1. Creatures: drawing (`$A32F`), group records, then their behaviour (events of
   types 32 and 37 in the timeline). They are every floor case `play.ts` cannot
   follow except projectiles.
2. Thing fields and the character record (`tq-thing-fields`): needed for held
   objects, keyholes, alcoves, the inventory and combat.
3. Projectiles and explosions (also launchers).
4. Rules. The data model is DM1's; whether this program computes like the Amiga
   one has to be checked, not assumed.
5. Audio: CD tracks can be taken from the user's disc by an offline step.

## A first playable round in the shell

An exploring game without fights or objects, one entry in `tools/remake/`:

- choose one of the seven dungeons; the state is `Play`'s maps, pose, queued
  effects and held object, saved and loaded as JSON;
- the view from `view.ts`, the loop pass at a fixed rate (the game's own rate is
  not measured), a click on the button or switch itself instead of anywhere;
- keys and on-screen arrows for the six commands;
- an engine `tools/theronsquest/remake/` on the contract of
  `tools/remake/engine.ts`; a shell registry line (a shared file);
- labelled as missing: creatures, objects, champions, projectiles, sound.

Some puzzles need objects or creatures, so not every dungeon can be finished in
this round. Which can has not been measured.

## Main routines (dungeon 1; the other six have the same code, other operands)

Bank 0 is at `$4000`, bank 8 (view) at `$A000`, bank 1 (drawers) at `$C000`.

| Address | Role | Grade |
|---|---|---|
| `$4050` | main loop | code |
| `$411F` | set the party's map | confirmed (harness uses it) |
| `$4190` | new game | code |
| `$42BF` | frame interrupt | confirmed (harness runs it) |
| `$4F73` | load a map's size and column pointers | confirmed |
| `$5040`, `$517E`, `$5147` | first thing of a square, next thing, record address | confirmed (equal to the parser) |
| `$50B4` | coordinates one step in a direction | confirmed |
| bank 5 `$CD30`, `$CD87` | turn and move commands | confirmed (`verify-play.ts`) |
| bank 6 `$C141` (`$5D87`) | move a thing: teleporters, pits, sensors | confirmed |
| bank 5 `$C23E`, `$C4EC` | floor sensors, wall click | confirmed for the party |
| `$5374`-`$53B2` | teleporter fields | confirmed |
| `$5529` | what a square looks like from the party | confirmed (by the view result) |
| `$570F`, `$5766` | random ornament; the seed is an operand | confirmed |
| `$59A5`, `$5983` | arguments inline after a call | confirmed |
| `$A097` | compose the view | confirmed |
| `$A62B` | things of a square by cell order | confirmed for lying things |
| `$ABxx`-`$ADxx` | floor ornament, door leaf, button | confirmed |
| `$ADBF` | wall ornament, writing, mirror | confirmed except the letters |
| `$C188` | teleporter field | confirmed |
| `$C1DF` | piece drawer | confirmed |
| `$CDF4` | scaled drawer | confirmed |
| `$A32F` | creature drawing | code, not ported |

The interpreter and `machine.ts` are tooling: they produce files and tests, and
nothing in the browser path imports them.
