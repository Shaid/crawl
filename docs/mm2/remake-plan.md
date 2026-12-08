# Might & Magic II remake: engine core (milestone 1, 2026-11-27)

> **2026-12-04:** gap audit and the round plan to "playable start to finish": `docs/mm2/remake-audit-2026-12.md`. Round 1 (the event.dat interpreter,
> game-rules 16) is done; the rows below are updated.

The second implementation of the shell contract (`tools/remake/engine.ts`, `docs/remake-architecture.md`), written to settle that contract with a turn-based game after Black Crypt's real-time one.
Code: `tools/mm2/remake/`. It contains no rule logic and no UI: every rule is a harness-verified port in `tools/mm2/rules*.ts` (see `amiga/game-rules.md`, "MM2 rules status"). Retail data is read at runtime from the user's files (`data/mm2/amiga/data/`, gitignored) and is never committed; the retail-data tests skip cleanly when it is absent.

## Architecture

| File | Role |
|---|---|
| `image.ts` | The memory the rules run on. `dataImage()` parses the AmigaDOS hunks of the user's `mm2` and returns the relocated DATA hunk (the class / tier / hp tables the oracle used), mapped at the oracle's own addresses (DATA `0x160000`, `A4 = DATA + 0x7FFE`, BSS contiguous, 32 KB window). `FlatMem` = the mutable, bounds-checked counterpart of the harness's `StrictMem` (the rules take a `Mem`). A third address range holds the `monsters.dat` allocation (`A4-30658`). |
| `round.ts` | The battle round driver: `startBattle`, `beginRound`, `pickActor`, `battleRound(m, actors)`. The control flow of `rules2.ts roundLoop` cut at the round boundary with the two action routines as callbacks (the harness stubbed them, so `roundLoop` cannot interleave player orders). **Proven equal**: `round.test.ts` runs both on identical memory with identical scripted effects (30 fights over six screens, >100 actions, >30 rounds) and compares every byte of the A4 window and the action order; a null control (no status decay) diverges. |
| `engine.ts` | `Mm2Engine`: `detect`, `load`, `newGame(world, seed, opts)`, `step`, `view`, `save`, `restore`, `coverage`; `describeEvent`. Glue only: commands become sequences of verified rules. |
| `keys.ts`, `browser.ts`, `shell-entry.ts` | Key policy (pure, tested), walker-page hook (`?game=mm2&play=1`, optional `&seed=N&map=SCREEN`), and the registry entry for the generic shell (one line to add in `tools/remake/engines.ts`). |
| `node-files.ts` | Node-side `FileSet` over `data/mm2/amiga/data/` for tests and headless runs. |

**Optional item page (H6, 2026-12-05, MM1 on MM2 only).** `Mm2World.xitems = { raw, keys, names }` adds item records 256 + k selected by an item's
(id, instance flags) pair. Without it nothing changes (no region, no page, no hook; every MM2 vector unchanged). With it the engine maps the records
read only at `XIT_BASE` (`image.ts`) and sets `FlatMem.xitem` (rules-mem `ItemPage`); the rule ports read a record through rules-mem `itemRecAt(m, id,
flagsAt)` (rules3 equip / unequip / stat bonus, rules4 equip command, rules8 restock, rules9 item list, rules11 use; the flags byte is read only when a
page is installed, so strict footprints are unchanged), and routines on the 68000 interpreter get a pre-instruction hook (`M68k.hooks`, null by default)
at the 11 record-read sites that know the item's flags (cpu.ts `ITEM_SITES`). Census, gaps and tests: `docs/mm1-on-mm2/design.md` §8 R4b note.

Flow: `detect(files)` (file names and sizes of `mm2` 181,524, `map.dat`, `attrib.dat`, `monsters.dat`, `items.dat`, `spells.dat`, `roster.dat`, plus the hunk magic) -> `load(files, 'amiga')` (immutable: DATA image, the data files, decoded names) -> `newGame(world, seed)` -> `step(state, cmds)` -> `view(state)`.

**Turn based.** `timing = { tickMs: 100, mode: 'turn' }`: nothing happens without a command; `step(st, [])` returns `[]` and changes no byte (tested). One command is one step of play and one engine `tick`.

**Determinism.** `seedToRng(seed)` = the 32-bit LCG state `A4-24802` (`seed * 0x41C64E6D + 0x3039`, game-rules 2). The original seeds it with `srand(clock)`, a 16-bit value, so a seed below 65,536 is exactly the game's `srand(seed)`. Same seed and command stream give the same events and bytes (tested, with a different seed and a one-byte change as null controls).

**Save / restore.** JSON bytes (stable key order): the 32 KB A4 window and the 60 screens (doors opened in play persist) as base64, plus the engine's few fields (facing, mode, pending prompt, the chest screen waiting, the main loop's continuation after a fight; version 2, version 1 still loads). `restore(world, bytes)` re-runs the table loaders for the `monsters.dat` allocation. A restored mid-battle game continues byte-identically (tested).

**No UI knowledge.** `view()` is data (pose, wall field ahead, party sheets with known spells and carried item names, prompt, battle monsters, loot, clock). The party command menu (CODE+0x119C2) is UI and not harnessed (game-rules 14.7); the engine's commands stand in for it.

## Commands

`move forward|back`, `turn +-1`, `rest`, `unlock`, `bash`, `equip`, `cast`, `encounter` (forces one), `prompt attack|hide|run|bribe`, `round` (with per-member `attack | shoot | cast | run | wait` orders; in the event mode it answers Space), `takeLoot`, `shopBuy`, `shopSell`, `train`, `answer` (a key to a waiting event script), `answerLine` (a typed answer), `warp` and `trigger` (debug: run the cell's events).

## What is wired, and through which verified rule

| Area | Rules called (all harness-verified unless marked) |
|---|---|
| New game | `loadTable` (items / spells / monsters loaders, 14.1), roster file byte-swapped into the 48 resident records (the swap is `roster.ts`'s documented one, **code**), `rosterToggle` (party add, 15.6), `equipCommand` (each starter wields the first thing in the pack, 13.6). Party = the six starters of the retail roster, in Middlegate at the attrib entry cell. |
| Movement | The game's own step / turn / passability / border / view-cell routines (`rules10.ts`, **harness**, game-rules 20.3) through the dispatch CODE+0x1482, with `advance_time(1)` per step key (blocked or not). `enterScreen` sets what the map loader does (code, 20.6): pages, the neighbours' visual pages, attrib record, area type `A4-31203`, overland flag `A4-31202`, graphics set `A4-30304`, the facing letter `A4-31153`, its masks and the view cells. |
| Encounter | `encounter` (10.2: generation, budget, surprise, Hide, Run, Bribe, with the bribe payments through `payPool`, 15.2). The prompt shows the monster list **before** the choice: the engine previews the encounter on a copy of memory (the list and the surprise roll do not depend on the answer), then replays the chosen answer on the real memory, so the draws are identical. |
| Battle | `startBattle` / `battleRound` (10.3); the party action = `partyAttack` + `resolvePartyHit` (4.2, 11.4: melee, ranged), `characterFlee` (10.3), or a spell; the monster action = `monsterTurn` (11.1) followed by what it asks for: `pickTargetMelee` / `pickTargetRanged` (11.2), `monsterMelee` (4.1) -> `applyHit` (29.2: `damageChar` 4.3, `monsterSpecial` 11.3), `monsterAdvance` + `callForHelp` (15.1, 13.5), `monsterSpellVerb` (13.5) -> the four leaves (`monsterSpray`, `monsterHitOne`, `monsterCondAll`, `monsterCondOne`, 15.1), `partyEffect` for lingering effects. |
| Spells | Gates `spellSpCost` / `spellGemGate` / `spellSpGate` (6, 12.4), `castSpell` (13.1), `castCombat` (51 combat handlers) / `castNonCombat` + `castNonCombat2` (non-combat handlers), `chargeCast` (14.5). The spell engine's "does the hit kill" and "kill outright" are answered by the real `damageMonster` / `monsterDies` (11.4) instead of the harness's scripted answers (a `kills` oracle and a write hook on `A4-1310`). Spell book = `+0x51..0x56`, bit `n & 7` of byte `n >> 3` (5.3). |
| End of battle | `xpAward` (4.7), `treasure` / `lootItem` (12.3); the gold / gems from `killReward` and the items stay in the found buffer for Search (20.5). |
| Rest, doors | `rest` (5.5), `unlockDoor` / `bashDoor` (14.4). |
| Town services (opcode 0x0E) | `rules8.ts` `runService` (game-rules 17, harness: each routine whole with key scripts): inn, Hall of Training (`hallLoop` logic + the key after a training), temple (heal, alignment, donation and blessing, clerical spells, free care for hirelings), mage guild (membership, sorcerous spells), blacksmith (`restock`: four lists per town, list 2 by the calendar; `shopPrice` / `buyItem` / `sellItem` / `inspectItem`). The interpreter's 0x0E call runs the service at its call site; its keys wait in the `service` mode (`svcKey`, or `answer`) and replay from the event's snapshot like any event key; `visit` opens one without its cell (debug). The debug `shopBuy` / `shopSell` / `train` commands remain. |

## Stubs and open items (also in `coverage()`)

| Item | Grade | Note |
|---|---|---|
| Wandering encounters | **harness** | The loop head's roll (20.2); `encounter` (debug) still forces one. |
| Retreat after a successful Run or a fight a member ran from | **harness** (2026-12-05) | CODE+0x11646 (game-rules 29.1, unit `retreat`), the port `rules16` `retreat` (equal on every vector; since 2026-12-08 always, the interpreter is a test oracle): the attrib entry square, the found buffer cleared, members at condition 0x10 and above dead unless A4-1315. |
| Melee hit application | **harness** (2026-12-05) | `applyHit` CODE+0xFF42 (game-rules 29.2, unit `mhit`; `rules16` `applyHit`): the verb's rand(1,8) for melee only, damage 0 = no hit, A4-1270 cleared, the protection halvings A4-31130 / A4-31131, damage_char with save flags none (the routine's locals), the special attack. |
| Monster special `CODE+0x1042C` and spell verbs 9, 11-14, 29 | **harness** (2026-12-05) | The special leaf is a message, sound 9 and no state (unit `mspecial`, game-rules 29.5); the six verbs run their leaves (`rules16` `monsterVerbLeaf`, unit `mverb`, 29.4): self-destruct, SP drain, spell level drain, gold / gems lost, party juggle. |
| event.dat scripts (signs, shops, inns, quests, teleports, fixed monsters) | **harness** (2026-12-04) | The interpreter is `rules7.ts` (game-rules 16): after a step the engine runs the main loop's re-run (`eventLoop`); a key or typed answer puts the engine in the `event` mode (answer with `answer` / `answerLine`; the call is replayed from the memory before the events, so the draws are exact); a fight stops the routine (`BattleSuspend`), runs the harnessed encounter with the script's monsters and finishes with `resumeAfterBattle`; a map transition loads the screen. Without `event.dat` (optional file) cells are only reported. |
| Event host calls | harness / stub | Every screen change runs the map loader CODE+0x1B2A (rules13 `mapLoader`, game-rules 22.2); sign pictures are events; sounds play in the original-mode view (game-rules 23.5); opcode 0x1D is the timed wait CODE+0x6798 (`event-wait`). |
| Town services II | harness | Tavern (3), 7, 8, 100, 126..131, 201 / 202, 203..207, 226, 253 run in the 'service' mode (rules12, game-rules 21.7); a service's fight is the engine's battle, then the service's rest; the control room after 253 runs in the 'control' mode (rules13, game-rules 22.1) (`mm2-control-room`) |
| Control room and the win | harness | `controlRoom` (rules13, game-rules 22.1) in the 'control' mode: `ctlKey` / `ctlWait` (the clock runs by polls); the win's experience, roster save, home town and inn; the time out's game-over routine (code; the roster is not read back) |
| Party command menu (battle) | harness | CODE+0x119C2 (rules11, game-rules 21): `battleKey` replays the round from its start; `round` feeds the orders' keys (shortcut). A new round is played at once up to its first question (`openRound`, play audit 2026-12-04), so the monsters before that member have hit when the menu waits |
| Party death | **harness** (2026-12-05) | The loop head's CODE+0x5376 -> the game-over routine CODE+0x14106 (game-rules 29.3, unit `gameover`, with the picture at its key wait): death counter, the window (`gameOverGfx`, since 2026-12-08 the port `remake/lines.ts`, equal to the routine's picture cell for cell), sound 7, the 'over' mode waits for Enter (`answer` 0x0D; the game drops other keys), then the home town, the roster read back (`Mm2State.disk`, the copy of the last roster save; none = the user's roster.dat) and the inn's hand-over. The control room's time out goes the same way |
| Sound | **harness** (2026-12-04) | No sample bank: the player CODE+0x6FB8, the note routines and the title tune as audio.device request streams (rules14, game-rules 23); `remake/sound.ts` `Mm2Sound` runs them on a private memory, `Mm2Mixer` plays them on `ShellAudio.stream` (Paula semantics of the requests: hyp). The battle's own sound calls are emitted at the game's call points (game-rules 25.3, checked on the interpreter). |
| Battle character sheet and options | **harness** (2026-12-04) | CODE+0x907A and CODE+0x13CCE (rules15, game-rules 23.4) run on the round's keys (prompts `sheet`, `book`, `options`); the sheet outside battle: game-rules 24.3 (`mm2-remake-sheet-explore`). |
| Services' and explore commands' screens, message line | **harness** (2026-12-05) | The routines run at run time on the remake's own 68000 interpreter (`m68k.ts`, `cpu.ts`, `remake/screenrun.ts`) from the user's executable: each service wait's screen (`SvcWait.gfx`), the explore commands C D E Q / digit in a `command` mode (`cmdKey`), (game-rules 24); since 2026-12-08 C (options) and E (exchange) run as TypeScript ports over the memory-faithful text layer (`tools/mm2/explore.ts`, `tools/mm2/textlayer.ts`, `remake/explore-run.ts`; inventory M3 part 1, R9 retired); D (part 2) and the character sheet CODE+0x907A with trade, use, cast, equip, remove, drop, share, gather (part 3, `tools/mm2/sheet.ts`, waits named, `SHEET_SITES` retired) too; the sheet's non-combat spell dispatcher CODE+0xCD90 with its 41 handlers, prompts and messages is the port `tools/mm2/ncspells.ts` (2026-12-08, harness rules22 `expspell` / `expcast`), and M with Location's M screen is the port `tools/mm2/automap.ts` (inventory M5, R1 retired 2026-12-08; harness rules17 `expmkey`, rules23 `expmap`): no explore command runs on the interpreter; the service waits' screens are the TypeScript ports `tools/mm2/services.ts` / `svc-*.ts` since 2026-12-08 (inventory M4, R4 and R10 retired; harness rules17 `pic*`; the cleanup's view redraw is the port `viewdraw.ts`); the blocked step's, the water hazard's, search's and rest's message lines are the port `remake/lines.ts` (no interpreter; inventory R7, R8). The explore commands' map-loader calls are applied inside the run, search and rest draw their message line, M is the auto-map with its tiles (game-rules 25.1, 25.2, 25.5). |
| 3D view | **harness** (2026-12-05; port 2026-12-08) | The view redraw CODE+0x53A0 as the TypeScript port `tools/mm2/viewdraw.ts` (`viewPicture`; inventory M5, R5 retired: equal to the routine on `view3d`, `viewmap` and every square, facing, light and night of the user's 60 screens, rules23 `viewsweep`), each clip painted from the user's `.32` file its handle names (`tools/mm-classic/mm2/view3d.ts`), the night sky's stars too (before, a night view stopped on the interpreter and showed the walker). The engine imports no interpreter module; `m68k.ts` / `cpu.ts` / `screenrun.ts` are test oracles. Hyp: per-clip palettes. Open: monsters in the scene (game-rules 25.4). |
| Polish round (2026-12-05) | code / harness | Game-rules 26: the party line's number is the current HP (the game prints no maximum); M is the auto-map in the original mode (debug encounter on F6); the redraw draws no monster, the encounter picture is the key reader's 96 x 96 box at (64, 40) / battle (16, 20), placed so by `view.ts`; one screen palette (the map loader's last picture, colours 0-17 from an encounter's `.anm`) for the view, the picture and the text (`Mm2State.scrPal`). Open: `mm2-battle-view-box`, `mm2-panel-palette`. |
| Typed amounts in the command mode (2026-12-05) | **harness** | Game-rules 27: the sheet's trade of gold / gems / food runs the game's typed-number reader CODE+0x3EE0 (since 2026-12-08 as the port `sheet.ts` `typedNumberX` over the memory layer, equal on every `exptrade` vector; before on the interpreter, `runPicture` option `numReal`); its keys are `cmdKey`s like the routine's other keys (replayed, saved); `view().command.amount` holds the digits. `view().command.party` after a restore is rebuilt by a view-only replay (`cmdWaitOf`). Tests: `remake/cmdline.test.ts` (5). |
| Typed bribe and service 126 (2026-12-05) | code (reader harness) | Game-rules 28: the prompt takes raw keys (`promptKey`; `view().prompt.ask` / `amount`) and reads the bribe amount with the game's reader on the interpreter; 0 / Esc return to the menu; service 126's x / y are raw `svcKey`s on the reader; `retreat` after a fight a member ran from and the loop head's party-dead test (fuzz audit). Tests: `remake/typed.test.ts` (11), `tools/mm-classic/fuzz.test.ts` |
| Inn sign-in | **harness** (2026-12-04) | The roster save is a host call (`service-save`); the roster screen is the front end's (CODE+0x1A1F8, game-rules 19.2): the engine enters the 'front' mode on it and, when Z leaves it, loads the chosen town at its position (`front-play`). |
| Front end | **harness** (2026-12-04) | `front.ts` over `rules9.ts` (game-rules 19): `newGame(..., { front: true })` starts at the title; `menu` picks a menu item (about, town, backups, ram, roster, create), `feKey` answers the screen waiting (roster screen, creation, viewer, a text page); keys replay from the screen's snapshot; saved mid-screen (`fe` in the save). 'town' runs the start-up's roster screen; Z with a party sets out from the town it shows (position and facing from the town tables). The copy-protection step is skipped (19.6). |
| Door trap effect | stub | The damage half is harnessed (15.7); a door trap is reported (`trap: true`), no damage. Chest traps are wired (below). |
| Main loop, movement, wandering encounters, rest, search and chests | **harness** (2026-12-04) | `rules10.ts` (game-rules 20): a move / turn is the dispatch CODE+0x1482 then the loop head (the roll `rand(1, attrib +0x09) == 1`, void after a step; water monsters; the water hazard, its key wait collapsed into `swept`); rest is `restCommand` answered Y (ambush -> fight, then the rest's tail); `search` opens the 'chest' mode (`chestKey`, keys replayed from a snapshot, saved); a fight's gold, gems and items wait in the found buffer (`view().found`) and a step empties it. `takeLoot` and `loot` remain for version-1 saves only. Save format version 2 (version 1 loads). |
| Which town screen holds a Hall of Training | closed | The halls are the event file's selector-2 cells (game-rules 17.2); only the debug `train` command still allows screens 0-9. |
| Time a rest takes | **harness** | 0x55 ticks (game-rules 20.4). |
| Passability skills, overland terrain classes | **harness** | CODE+0x9424 (20.3); the overland flag from the map loader's area type (20.6, code). |
| Starting gold, roster delete / full flows | closed | Starting gold is 0 (census); the retail starter characters are used as they ship. Roster delete and rename are in the title menu's viewer (19.4, front end). |

## Tests (`tools/mm2/remake/`, 50; the 26 retail ones skip (or set `MM2_DATA_DIR` to an empty dir to check) without `data/mm2/amiga/data/`)

- `engine.test.ts` (26): detection and coverage (always run); new game, no-op step, walk / turn / wall / clock tick, screen border, fight to the end (XP, kills, log), party wipe and refusal, null control (a party that never attacks leaves the monsters alive), combat spell (SP paid, monsters hurt; resisted casts counted), lone-monster cast, null control (no SP / unknown spell), non-combat casts (First Aid, Light), rest, locked door unlock and bash (the door persists and the party walks through), shop buy / sell price rule, training after XP is set, prompt answers (hide / run / bribe / fight all occur over 40 seeds), wandering option, save / restore mid-battle, determinism (same seed equal, other seed diverges, one changed byte shows), parity (engine rest, cast, unlock and shop price equal the same rules called directly, byte for byte).
- `round.test.ts` (2): the round driver equals `roundLoop`; null control.
- `keys.test.ts` (3): key policy, HUD, registry entry.
- `events.test.ts` (8): event.dat scripts in play (game-rules 16).
- `services.test.ts` (11): the temple door two steps north of the start (Y / N, costs and keys in the view, Esc leaves), healing through the event equal to the verified interpreter with the service at its call (null control: no heal), a `visit` per service equal to a direct `runService` with the same keys (null control: another script), training through the hall (null control: one XP short), buying and selling at the blacksmith for the shown prices, save / restore mid-service, the service keys and the member view (stats, conditions, item ids).

## Original-mode screen (design phase A, `tools/mm-classic/`)

The shell's MM2 view and the walker hook draw the game's own screen (game-rules 18): `mm2/screen.ts` (the harnessed explore screen), `mm2/screens.ts` (per-mode
overlays: code-read encounter window, hyp popups), `mm2/adapter.ts` (`Mm2Classic`: engine view -> `MmClassicView` and the legal action list, one per key / click),
`mm2/presenter.ts` (font, palette, `.anm` pictures, hotspots), `mm2/view.ts` (the shell surface). Retail files are read at run time. `?hud=1` brings back the debug
HUD, `?mm2view=walker` the old walker-only view (shell) and `&hud=1` the old HUD in the walker hook. The shell-policy keys (W/S/Q/E, F1-F5) stay as aliases; M is the game's auto-map and F6 the debug encounter (game-rules 26.2).

## Remaster mode (design phase A2, first round, 2026-12-05)

Optional and off by default: `?mmui=remaster` on the shell page (or the title store's `mmui`; `?mmui=original` goes back). The remaster
(`tools/mm-classic/mm2/remaster.ts`, surface `remaster-view.ts`, drawing model `tools/mm-classic/remaster/`) runs the original surface unchanged on a canvas of its own
and draws a 960 x 600 mouse-first screen around its picture: the game's own 3D view at 3 x (click the left / centre / right third to turn / step), a movement pad and
command buttons with original vector icons, party cards (class badge, HP / SP bars, conditions; a click opens the game's sheet), a message pane, hover tooltips, and
a character sheet with item icons by the game's equip classes where equip / remove / drop are drags that play the game's own keys (E + letter, R + digit, D + letter)
into the sheet routine (game-rules 24.3). Encounter, battle (monster rows are the target letters), shops (stock rows with the routine's prices) and the other modes
show the original frame at 2 x with buttons for the adapter's listed actions; the front end and the control room are the original frame at 3 x. Keys are the
original mode's; F9 or the screen's switch flips presentations. Every clickable region is an action the adapter lists at that moment (tests:
`tools/mm-classic/mm2/remaster.test.ts`, 8; renders in the gitignored `build/mm2-remaster/`). Engine additions (view only): `Mm2Item.slot`, `view().command.party`
(the party in the waiting routine's memory; after a restore rebuilt by a view-only replay since 2026-12-05, game-rules 27.3).

Round 2 (2026-12-05): the encounter and the battle are a remaster layout (`remaster-battle.ts`: the game's encounter box at 3 x, monster rows that are the target
letters when the menu asks for one, party cards that are the member digits in the cast / position prompts, the actor's items at the use prompt, the listed actions as
buttons; the menu's own sub-screens stay the 2 x frame); the cast's level prompt shows the caster's book as one button per known spell (one click = the level digit and
the spell digit, the picker's own keys; spells are labelled by level and number, the user's `spells.dat` gives where / gems); an automap panel from the game's own marks
(`remaster-map.ts`, beside the view on the status line's map switch, and in place of the frame while M waits); view-only step / turn tweens with an off switch (`anim`
button, title store `mmtween`, `?tweens=0`). Engine additions (view only): `Mm2Member.spellCap`, `view().spellTable`, `view().battle.keyLog`, `view().automap`.
Tests: 15 in `remaster.test.ts` (clicks = keys byte for byte for a short battle and a cast; tweens on / off give the same commands and bytes).

Polish round (r3, 2026-12-05): the explore sheet's follow-up questions are laid out from the sheet routine's key wait, read off the routine on the 68000
interpreter (`tools/mm-classic/mm2/sheet-wait.ts`: the routine run again on a copy of its start memory with the keys so far, the return addresses above the key
reader read off the stack; view only). Trade = drag a backpack item onto another member's card (T, 4, the member digit, the item letter as a guarded plan: each key
only when the routine asks that question) or the what / whom / which buttons; use = the item rows; cast = the caster's book (one click = level and spell digits, a
plan), Enter casts; share / gather / equip / remove / drop answered by buttons or rows (`remaster-sheet.ts`). The battle menu's sheet, its spell book page and
quick reference and the options screen are remaster screens (protection stays the frame: the view has nothing to describe it). The pointer runs on the shared
`PointerCore`, the tweens on the shared `remaster/tween.ts` (no output change: the round-2 scenes hash the same). No engine change. Spell names: none; the game
itself labels spells by level and number (its guild screen prints the same notation), so the remake's labels stay. Tests: 21 in `remaster.test.ts`.

Typed amounts (2026-12-05, game-rules 27): the sheet's trade asks gold / gems / food again; at the amount (site `amount`: the routine waits in the game's
typed-number reader CODE+0x3EE0, read off the return address) the command pane is a pad of digits, Delete, Hand over and Cancel, each a one-step guarded plan
`plan:<key>@amount` that goes out only while the routine waits there; the digits held are `view().command.amount`. Tests: 23 in `remaster.test.ts` (the click plan
= the typed keys byte for byte; null controls: the pad sends nothing at another wait, Cancel hands over nothing).

Front end and control room by mouse (r4, 2026-12-05, `mm2-remaster-front-clicks`): the title, its text pages, the roster screen, the viewer, creation, the
inn's roster after a game over and the control room are the original frame at 2 x with buttons for the keys each screen offers, read off its cells in the
game's own notation (`tools/mm-classic/mm2/remaster-front.ts` `frontTokens`: quoted keys and ranges, `(Ctrl)`, bracketed sets, list markers inside an
offered range; click regions where a key is drawn); the title's six items are buttons; roster lists are rows in the party pane (view = the letter,
add / remove = the Ctrl-letter); an on-screen keyboard opens where the screen asks for 'Return' and in the control room (a switch elsewhere). The adapter
lists the viewer page's Ctrl-letters too. No engine change. Tests: `remaster.test.ts` (made-up rows for the parser; with the user's files every front
screen's region contract, the roster by clicks = by keys, creation's name typed on the keyboard); `fuzz.ts --mouse` checks that some region leads out of
every wait (0 dead of 3,668 checked).

## Playing it

`npm run dev`, then `/tools/walker/index.html?game=mm2&play=1` (dev server only: the retail files come through the `/data/` middleware). W/S move, Q/E turn, R rest, U unlock, B bash, T train, M meets monsters (debug); at an encounter A attack, H hide, R run, B bribe 100 gold; in battle Space plays a round, 1-6 select a member, C queues that member's first combat spell, F run, X wait, V shoot. The walker view draws the static map, so an opened door is not drawn open (the HUD says what is ahead). Headless frames were looked at in a real browser (the engine pose drives the 3D view and the minimap); they are not committed (retail art). A town service (two steps north of the start is the temple) or an event script waiting takes every letter, digit, Space and Esc as the game's own key read (the HUD lists the keys the service accepts); F1-F5 open the inn, training, temple, guild and blacksmith without their cells (debug). In the shell (`/tools/remake/index.html?launch=mm2`) the in-picture view hands those keys to the waiting service before the static key map. Screenshots of this round: `build/mm2-services/` (gitignored).
