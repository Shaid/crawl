# Wizardry 6 remake: play audit (2026-12-24)

An end-to-end pass of the browser remake in the shell (`/tools/remake/index.html?launch=wizardry6`), original mode, from an empty roster, in headless
Chromium with real key and mouse events, plus a seeded random player at the engine level. Retail text and names are described, never quoted. No
answer to any question of the game was typed: talk, puzzles and typed lines got made-up letters. Screenshots: `build/w6-audit/` (gitignored).

## Verdict

A person can start a new game and play it: make characters, form a party, walk in, equip, fight, rest, save, reload and go on. Before this round they could
not have played the real game: it began on the wrong level. What was played naturally covers the first two levels. A new party is weak, dies easily, and has no
equipment on (the original does not equip it either), so the first thing to do is to open the sheet and equip everybody.

## Reached naturally and by force

| Reached by playing | Forced |
|---|---|
| Launcher, party menu, roster, six characters by the game's screens (keys and mouse) | Template party with 300 hit points in most fuzzer games; warps between levels in the fuzzer |
| The opening walk-in, turns, bumps, doors, zone lines, level change 0 to 1 and back | Pits, a hazard and the fountain first by warp (the fountain and a deadly fall were then also reached by walking) |
| Fountain by keys, a deadly fall, the graveyard and the party menu after it | The chest screen with a trap (`chest` command) |
| Wandering fights started by walking: orders by keys and mouse, misses, hits, a kill, thrown weapons, victory | The fights for the equip-order, save and level-up checks (`encounter`); monsters at 1 hit point and raised experience for the level-up |
| Options menu: all nine entries; sheet: every one of the twelve commands opened; EQUIP completed for six members; rest | The NPC meeting (`meet`): menu, talk with a made-up word, trade, spell, use, pool, steal, fight, leave |
| The game's save, page reload, resume; shell slots; saves in a fight, a chest, a meeting and the sheet, each reloaded from a fresh page to the same state | |

Not covered: play past the first two levels without warps; the hand-out of found items and buying from an NPC to the end in this pass; spells cast to the end
in a browser fight (the fuzzer and the round vectors cast them); a spinner in the browser; how it sounds (only that sounds are queued and mute is taken).

## Findings, by how much a player notices them

| # | Severity | Finding | State |
|---|---|---|---|
| 1 | critical | A new game started on the wrong level (the place the ending leaves the party) | fixed: NEWGAME.DBS's own start |
| 2 | critical | A keyboard player saw no cursor in the options menu, sheet, picks, combat menu, meetings, chests and level-up, so Return chose unseen entries (leave, none) | fixed: the game's input mode follows the last input |
| 3 | high | An equip order in a fight opened no sheet and dropped every action still due in the round, the monsters' too | fixed; the second half of the round equals the game step by step |
| 4 | high | A fight on a treasure square came after the treasure, and slots after a meeting or a treasure were skipped | fixed: the game's loop order (code) |
| 5 | high | A wiped party had nowhere to go | fixed: the graveyard, then the party menu |
| 6 | high | Characters were lost with New game or a reload | fixed: the roster is kept in the shell's store |
| 7 | high | Fast typing lost letters; a held key went on walking or was lost | fixed in the shell loop, for every title |
| 8 | medium | What a square does (pushes, texts, pauses) was shown at once, in its end state | fixed: played in order, input held, Return or a click ends a pause |
| 9 | medium | Portraits missing in creation; the fountain asked in text only; damage lines of hazards not drawn | fixed |
| 10 | medium | Debug keys (free fights, healing, warps) worked in normal play | fixed: `?debug=1` only |
| 11 | low | Turns and refused steps took no game time | fixed (code) |
| 12 | low | Resume without a saved game said nothing; the log showed control characters; the help named Esc as a way out of pickers that have none | fixed |

Open: `w6-remake-combat-view-after-sheet`, `w6-remake-roster-free`, `w6-remake-long-play`; `w6-menu-idle-frames`, `w6-rng-seed`, `w6-skills-use` are not
noticed in play; `w6-move-runtime-state` (crossing water) will be noticed late in the game.

A talk with someone can only be ended by words of leave (the original's loop, harness-verified): neither Return on an empty line nor Escape gets out. A person who
does not think of that is stuck there and has to load a save. The shell's help now says so; an extra way out is the owner's decision (`w6-remake-talk-exit`).

In the original, Escape does not leave the combat spell picker: its crossed circle does (Right twice, Return). That is kept.

## Pace

Rounds with two monsters played for 6 to 16 s when a quarter of the pauses were cut by Return; one round of the fuller fights has 1,000 to 3,600 scene
steps of 20 ms (hyp), so an uncut one can take a minute. Return or a click ends one pause each. The configuration screen's delay setting shortens them.

## Shell checks

Window sizes 420 to 1900 px (clicks land right at 700 px), focus loss with a held key (stops), typing a slot name (the party stays), pause (holds), mute
(taken). No page errors; one Canvas2D performance warning (many `getImageData` calls).

## Random player

`npx tsx tools/wizardry6/remake/fuzz.ts --seed N --steps N [--create]`: 22 runs of 2,500 steps (seeds 1-4 from the party menu, 10-15, 20-25, 30-34), 11 to 46 s
each: no exception, no dead wait, no difference between a restored save and the running game. After the equip-order and input-mode changes seeds 5 (party menu),
40 and 41 ran again: only seed 41 reported something, the talk that made-up words cannot leave (above); the fuzzer now gives such a game up. It also
showed that a meeting slows down with its length (40 to 50 ms per key after 500 keys, `w6-remake-npc-replay`). Three 500-step runs are part of the test suite (`remake/audit.test.ts`) and pass after them. The save-drive line editor is not ported (no use here) and is excluded.

---

# Earlier audit (2026-12-14)

Kept as written then. Its missing screens and entity kinds have been done since, and its start square (level 12) was wrong (finding 1 above).

Headless Chromium over the shell (`/tools/remake/index.html?launch=wizardry6`, dev server), after passes 8-9 (creation, equipment).
State hook for checks: `window.__w6Shell` (`state()`, `view()`, `command`; view only, commands go through the shell), added in
`tools/wizardry6/remake/view-factory.ts` like MM1's `__mm1Shell`. Screenshots went to gitignored `build/w6-audit-1214/` only.

## What was played

- New game -> the roster screen (text HUD). Three characters made with the keys only (name, race, gender, class gate, the bonus pool
  spent on attributes, karma, portrait, skill points, spells for a caster, the save question); each joined the roster, then the party.
- B begins: the party enters at the game's start square (level 12), the walker's 3D view draws it; a step into the wall ahead is refused
  ("the way is barred"), turns and steps work.
- M (debug wandering fight): the encounter is picked by the verified pick for the region, Space plays verified rounds; the new
  level-1 party was killed in the first round by the monsters' breath, and the game-over path ran.
- No console errors or page errors in any run.

## Findings

1. **The picture is only the 3D view** (`w6-remake-view`, `w6-remake-screen`): the 176x112 viewport from the walker renderer, centred in an
   otherwise empty frame. The game's own play screen (frame, party panel with portraits and bars, message window, command icons),
   monsters in the view, the combat picture and the roster / creation screens are not drawn; everything else is the text HUD.
2. **The keyboard is a shell policy** (`keys.ts`): the game's screens are mouse menus and icons; the remake's keys are its own until those
   screens are ported (game-rules 13.1).
3. A debug encounter (M) at the start can wipe a fresh level-1 party in one round of breath: the pick and the round are the game's
   verified rules, and M is debug only (it ignores the wandering roll); noted, not a bug. A real wandering roll (0.5 percent a step) and
   camp interruptions are the normal path.
4. Creation by keys works but is slow to drive (one key per skill point); the game's own screen is a mouse screen.

## Next round (plan)

- `w6-remake-screen`: the game's play screen drawn by ported routines checked against the Bane code under Unicorn (the oracle already
  renders the viewport, `oracle.py frames`): the screen frame and party panel first, then the message window, then monsters in the view and
  the combat picture, then the roster and creation screens; mouse regions from the same routines.
- Then the stubbed entity kinds (messages, NPC talk, shops: `w6-stubbed-entity-kinds`, `w6-remake-entities`).

## Browser check after pass 11 (2026-12-14)

Headless Chromium over the shell (`?launch=wizardry6&w6start=stub`, one run): the top strip is drawn above the view from the user's `mazedata.ega` and changes when an effect word is set; walking into a wall shows the bump line on the row-18 divider and the divider comes back after the pause; a message shown through the box (`window.__w6Shell.showBox(id)`) covers rows 19-23, goes to its next page on a click and on Return, and after the last page the screen is the one before it. No console errors. Screenshots in gitignored `build/w6-screen2/` only. Not checked in the browser: that movement keys are held under a box (the run pressed W facing a wall; the surface takes every key while a box is up, code), an entity's own box (no such square was walked to), sounds (not played).
