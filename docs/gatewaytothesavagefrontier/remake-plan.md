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
- **Parts not ported** (combat, camp, shop, temple, vault, treasure, party
  menu) show a "not in the remake yet" wait; Return goes on as if it were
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

## Combat routines

Ported and compared with the game (data-structure 15, 16; `combat.ts`,
`battlefield.ts`; not yet used by the engine): set-up, preparation, turn order,
to hit, harm, save, damage, one attack. The rest is located only (grade code).

| Address | Role |
|---|---|
| `0x1428C` | combat driver (mode byte 5) |
| `0x15ED6` | set-up of the battlefield and combatants (calls `0x15AE8`, `0x1531C`) |
| `0x1766E` | per-member preparation |
| `0x13440` | pick the next to act (rolls dice) |
| `0x14050` | one combatant's turn (`0x174A2` or `0x13DFC` by record byte `+0x19D`) |
| `0x14144` | end of round: a minute on the clock, effects, continue or end |
| `0x1339E` | clean-up after the fight |
| `0x1E6D4`, `0x1D76E`, `0x1E81C` | attack, harm, saving throw (also used by scripts) |
| `0x1888C`, `0x18C90` | the attacks on a target (ported); the wrapper around it |
