# Gateway to the Savage Frontier (Amiga): remake engine plan

Shape: one `Engine` plug-in under `tools/gatewaytothesavagefrontier/remake/`
(`timing.mode === 'turn'`, contract `tools/remake/engine.ts`). The level
scripts are the game's own bytecode, run on our TypeScript VM (`vm.ts`);
they must be extracted from the user's files by the offline tooling before
play (`docs/remake-architecture.md`, "Engine script bytecode"). No machine
code of the game runs in play. Formats and rules:
`amiga/data-structure.md`.

## Ready

| Part | Module | Grade |
|---|---|---|
| Script memory and character record view | `script-mem.ts` | harness |
| Script commands | `vm.ts` | harness for 32, rest code |
| 3D view, wall sets | `view.ts`, `level-view.ts` | harness (draw list) |
| Forward step, doors, clock | `rules.ts` | harness |

## Modes

| Mode | Game routine | Wait |
|---|---|---|
| explore (3D or area map) | `0x388FC` | a movement or menu key |
| outdoor map | `0x43AA6` | the same loop |
| script text / menu / typed input | VM commands | key, choice or line |
| door menu | `0x38BD8` | bash / pick / knock / exit |
| camp (rest, spells, order) | `0x2EC96` | menu |
| character sheet | not traced | menu |
| shop, temple, vault, treasure | `0x3B512`, `0x437AC`, `0x46214`, `0x3AC34` | menu |
| combat | `0x1428C` | per combatant |
| title, party assembly, save and load | not traced | menu |

A script command that waits suspends the VM: `step` returns with the wait in
the engine state, and the answer resumes at the same command (the pattern
of the other turn-based engines here, so saves can be taken at any wait).

## VM host

`VmHost` supplies dice, the saving throw, attack and harm, item removal,
recalculation and `command(name, args)` for everything with a screen or a
subsystem: text (print, menus, typed input), pictures (show picture, show
encounter), load map / wall sets / block, monsters (load, clear), encounter,
treasure, combat, clock (passTime), program (game over and the like), sound.
The engine also needs `ScriptMemory.host.setArea` (disk letter) and
`loadWallSet` (`view.ts`).

Order around a step: forward key -> `leavesMap` -> run the step script ->
copy the position to words `0x4BF0` / `0x4BF1` -> `forward` -> run the look
script -> if a block was loaded: entry, step, look (data-structure 8.2, 10).

Answers that scripts compare with typed text, and the questions out of the
manual, stay in the user's extracted script data: never in a view model, a
log or a test. A save holds the script block only as what a game has changed
in it, and no string buffers. What the player types is put into script memory
by the game's own command, so it is in the save as it is in the game's.

## Sharing with the siblings

- Data containers, picture decoders, `goldbox-ecl-exe.ts`: already shared.
- Treasures of the Savage Frontier is the near relative (the view routines
  match about three quarters of their instructions): try the same ports
  there with its own harness; share a module only when both vector sets pass.
- Champions, Death Knights and Dark Queen have different code. Share the
  engine skeleton and UI, not rules or the VM semantics, until each is
  harnessed.

## Deliberate differences from the game

- **Wizard-locked door.** The game's bash loop never returns when the first
  member cannot succeed (data-structure 10.2). The remake treats that as a
  failed bash and asks the door question again (the offer stays withdrawn
  where the game withdrew it).
- **The vault** is kept in the remake's own save, not in a file beside the
  saved games; the user's files are never written.
- **Shop, vault and treasure menus** are ours (`remake/trade.ts`): taking
  coins takes as many of one kind as the member can carry, and no amount is
  typed. The money and item rules are the game's (data-structure 20).
- **Parts not ported** (most party menu actions) show a "not in the remake yet" wait; Return goes on as if it were
  over. Monsters are dropped, nobody is hurt, no words change.
- Our own random numbers; our own words on the character and camp pages.

## Where it stands (rounds 1 and 2, 2026-12-25)

`remake/`: `engine.ts` (contract, tasks and waits), `host.ts` (commands and
run order, harness), `party.ts` (saved games and characters), `data.ts`,
`screen.ts`, `view-factory.ts`, `shell-entry.ts`; own page `index.html` /
`dev.ts` (the real shell with this title added). Data:
`npx tsx tools/gatewaytothesavagefrontier/amiga/export-engine.ts`.
Checked: the first town (block 1) starts with the user's saved party, runs its
opening scripts and is walked (137 squares reached by a tour that answers
every question), loads another block, and saves and loads at any wait; a
headless browser run walked, saved and loaded with ordinary keys.
Not checked: nothing is compared with the running game.

Rounds 3 and 4 (2026-12-25): `items.ts` with `remake/sheet.ts` (character
screen, ready, drop, halve, join, trade), `camp.ts` with
`remake/camp-screen.ts` (rest, memorise, cast, the script's camp command; the
block's before-camp and broken-off routines run around a camp the player
makes). Routines: data-structure 12 and 13. The screens are ours (grade code).
Not there: items' own magic, what effects do as they start and end, scrolls,
spells with their own routine.

The screen (2026-12-25) is the game's own: frames and font at 320 x 200
(`frame.ts`, `remake/game-screen.ts`, data-structure 14). The words on the
character and camp pages and on the gold bar are ours, as are the key letters
and their colour; the frame's random pieces are fixed. Escape leaves those
pages (the drop question: No).

## Rounds

1. Data: extract scripts, maps, strings, monsters, items into
   `public/assets`; engine skeleton; new game from a saved party file;
   explore with the own view, step, doors, clock.
2. Scripts: block loading, the five vectors, text, menus, typed input,
   pictures. Ends when the first town can be walked with its events.
3. Character record, sheet, equipment, `recalculate` (`0x29300`), items.
4. Camp: rest, memorise, cast outside combat, effect expiry (`0x12702`).
5. Shop, temple, vault, treasure.
6. Combat (own harness campaign; list below).
7. Outdoor map, save and load, title and party assembly, the game's screen
   frame and fonts, sound.

## Fights (2026-12-25)

`remake/fight.ts` runs a dungeon fight on the verified modules (data-structure
15-18) in the round order of `0x1428C`; it is plain data between key presses,
so a save works mid-fight. The script continues afterwards with the game's
words set (17).

Ours, not the game's: the menu wording and letters, the list of targets when
aiming an attack (enemies nearest first), Return takes the target, Escape, the side panel
and message log, the after-fight treasure page (share the coins evenly, take
things one at a time), "Quick" lasting one round, a stop after 4,000 turns.

Spells (data-structure 19): the level 1 and 2 ones listed there can be cast
from the Cast choice and by monsters and Quick. Who and what a spell goes to is
the game's target picker (data-structure 31.1): the eight directions move the
aim, `Next` / `Prev` jump between the fighters it allows. Ours: the spell list,
that stepping and the cursor's start.
Effects are heard at every moment of an ordinary attack and of script damage
(data-structure 34); the earlier note that only blow and save moments were
wired is superseded.

Since data-structure 25 also: the level 1 to 3 spells listed there, effect
handlers at every moment the ported rules raise, and turning undead. Not there:
the other spells, using items, clouds, the View
and Speed commands, attack poses and missile art, sound, outdoor fights.

Browser check: the first town's tavern fight was played from the saved game to
its end with ordinary keys (question, move, aim, guard, won, coins shared), and
the script went on. The lost fight and a save mid-fight are tests only
(`__tests__/remake.test.ts`, `remake-fight.test.ts`). Nothing is compared with
the running game.

## Combat routines

Located and ported: data-structure 15, 16, 17, 19. Open: the other spell
routines, the remaining effect handlers, turning undead, item use, the
wilderness field `0x152E4`.

## Play bot (2026-12-25)

`remake/longplay.ts` plays from the saved party with ordinary commands and
never gives a right answer. 60 seeds of 12,000 steps: 362 fights (350 won, 12
party deaths, no error, no save that loads differently), 164 squares, script
blocks 1 and 21 only. What stops it, most often first: the vault, fights
outside a dungeon map (and the outdoor map itself), treasure from scripts, the
party menu, shop, temple, a companion joining. The saved party has no spell
memorised, so the bot casts none.

Re-run with rest and memorising added, and the vault, shop and treasures in
(40 seeds of 6,000 steps): 248 fights (236 won), 84 spells aimed, no error, no
save that loads differently. It now stops at: the temple, fights outside a
dungeon map, the party menu, a companion joining, engine routine 0x80F.
A browser run (saves made by the bot, put into a shell slot) cast a spell in
a fight and opened a shop and the vault; refused a purchase for want of money
and stored a member's coins. Return now also takes a spell's target.

With the temple, selling and appraising in (same 40 seeds): 277 fights (260
won, 17 parties destroyed), no error, no save that loads differently. It stops
at: fights outside a dungeon map 79, the party menu 51, a companion joining 34,
engine routine 0x80F 29. A browser run showed the treasure page (share, the
item list) and the temple's services on states made from bot saves.

### Outdoors (2026-12-26)

The overhead map, moving on it and outdoor fights are in (data-structure 22).
From the first town the party crosses to the outdoor map and from there
reaches other script blocks with ordinary commands.

Play bot, 40 seeds of 6,000 steps: 305 fights (265 won, 40 parties destroyed)
in script blocks 1 and 21. With `--heal` (not play: the party is made whole
before every command, to see how far it gets): 1,266 fights, 1,244 won, blocks
1 3 5 6 7 14 15 18 19 21, no error. Stops then: the party menu 101, engine
routine 0x80F 57, a companion joining 41. A browser run showed the outdoor map
and turning on it.

The monsters' set-up equals the game's (data-structure 23.1): outdoor fights
are as hard as the data makes them. A script's party menu now offers "Go on",
and "Train" where the game would. Training is the game's (data-structure 23.3),
with our pages: who pays, yes or no, the spell. Outdoor fights draw the game's
outdoor ground tiles in the combat palette (brown ground; before: the dungeon's
tiles on blue).

Companions join and leave and routine 0x80F works (data-structure 23.4); the
play bot (`--heal`, 20 seeds of 5,000 steps) meets nothing unported.

### The company

"New game" asks who sets out: the saved party, or a party of one's own. The
second opens create, add, remove, drop, next and set out; a script's party menu
opens the same pages as "Company". Creation and the add test are the game's
(data-structure 24); the pages and words are ours. The figure editor offers
head and body only, not size or colours. Made and removed characters wait on a
roster that the save holds and the shell's store for the title keeps as well, so
a new game finds them. Adding one leaves the roster entry, dropping deletes it,
the same name overwrites (our choices).

Modify and "Switch class" are in the party menu (data-structure 31.3-31.4).
Rename asks for a typed name, where the game edits it in place. The shop
identifies for 200 gold, and `program 8` shows the ending's six pages
(data-structure 33). No level 4 or 5 spell can be trained (data-structure 32.1).

**Next:** a play of the opening
against the running game.

**Items and made parties (2026-12-26).** Potions, wands and scrolls can be used
in a fight (turn menu) and from the character page (data-structure 26). The
bot's `--new` runs now make a party, shop, ready what was bought, rest a day at
a time (the Day button on the rest page is ours) and walk back to the start
square to rest when hurt. Made parties still lose some runs: they start at
level 1 with 35 coins of the one kind, a rest on most town squares is broken
off by guards (the game's own interval and chance), so wounds carry from fight
to fight, and some fights are far beyond them (two creatures of 8 hit dice).
A browser run made three characters, rested, shopped from empty packs, readied,
cast Sleep, won, and kept the roster for a new game. No undead were met.

## Sound (survey 2026-12-26, not built)

Grade: code (read, not harnessed, nothing played).

- **One call**, `0x3B82E(n)`, asked from 36 places: 0 / 1 switch sound, 2..12
  play sample n-2, 13 stops the song, 14 a short tune written in the code as
  tones (`0x4FDA0(voice, period, volume)` with waits), 16 / 17 start songs 1 and
  2, 18 waits until a sound is done, 255 stops all.
- **Files**: `Sounds.glb` (GLIB, type `DIG8`, 11 entries, the samples of
  calls 2..12; each entry starts with a small header whose first word looks like
  a rate, hyp) and `GateWay.slb` (magic `SLBR`, three songs: offsets after a
  count of 3). Songs are note tracks over `0x47D14`'s 14-byte voice table,
  stepped by a task of the game's own (`Music.task`, timer.device) on Paula and
  `audio.device`.
- **Fit with the run-time rule**: a TypeScript port of the sample player and the
  song sequencer, both checked against the original in the harness as request
  streams (as `tools/ishar/vm/sound.ts`, `tools/mm2/rules14.ts`), samples and
  songs extracted offline by `gsf:extract` into gitignored assets, played on the
  shell's `ShellAudio.stream`. The 36 call sites then go into the ported rules as
  events, checked against the calls the combat harnesses can record.
- **Order**: 1 samples and their rate; 2 the call sites in fights and doors;
  3 the song sequencer and the title; 4 the tone tune.

