# Theron's Quest — what a remake needs

Formats: `pcecd/data-structure.md`. Open items: `TODO.md`.

Have: the seven dungeons' maps, object chains and start position
(`npm run theronsquest:data`, needs `data/theronsquest/pcecd/tq.cue` made with
`chdman extractcd`); the project's own renderer of the first-person view, checked
against the program's drawer (`view.ts`, `verify-view.ts`); a walker that draws
with it. `export-views.ts` (about 15 minutes) is only needed for that check.

The party's actions (`play.ts`) work as in the program, generators included;
creatures are drawn where the dungeon puts them and block the way.

Missing, in the order that unblocks the most:

1. Thing fields and the champion record (`tq-thing-fields`): needed for held
   objects, keyholes, alcoves, the inventory and combat.
2. Creature movement and attacks (timeline event types 29-41).
3. Projectiles and explosions in flight.
4. Rules. The data model is DM1's; whether this program computes like the Amiga
   one has to be checked, not assumed.
5. Audio: CD tracks can be taken from the user's disc by an offline step.

## The remake, rounds 1 and 2 (built)

`tools/theronsquest/remake/` on the contract of `tools/remake/engine.ts`:
choose one of the seven dungeons; six commands (keys and on-screen arrows);
a click on the door button or wall switch, inside the box the game uses
(data-structure.md § 3c); save and load. One hand takes and puts things on the
floor and in alcoves (click the thing, the floor or the alcove; keys Z X C V
B), and keyholes, stores and object plates react (§ 3a, Objects). `Play` and `ViewRenderer` do the
work; no code of the program runs. Data: `npm run theronsquest:data` writes
`public/assets/theronsquest/pcecd/remake/`. Until the registry line exists,
`/tools/theronsquest/remake/index.html` on the dev server runs the shell with
this title added.

Choices of ours: the screen layout; one click point where the game tries six;
166 ms a loop pass (hypothesis, the game's rate is not measured); keyboard
Space presses what is straight ahead.

Missing: creature movement and combat (creatures stand still), champions and
their packs, throwing and projectiles, sound, the letters of writing straight ahead. Which
dungeons can be finished like this has not been measured.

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
| `$A49D`, `$A32F` | creature choice and drawing | confirmed |

The interpreter and `machine.ts` are tooling: they produce files and tests, and
nothing in the browser path imports them.

## Leads for champions (not decoded)

A click on a mirror (wall sensor 127, seven mirrors in dungeon 1, bank 2
`$CBAD`) raises the count at `$20DA` and writes the champion into work RAM
(`$2000` page, changes from offset `$54` up to `$FF5`), and sets bit 14 of one
carried item's word. The champion's data comes from the mirror's text, which
has not been decoded.
