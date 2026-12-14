# Wizardry 6 remake: engine core (milestone 1, 2026-11-28)

The third implementation of the shell contract (`tools/remake/engine.ts`, `docs/remake-architecture.md`), after Black Crypt (real time) and Might & Magic II (turn based).
Code: `tools/wizardry6/remake/`. It contains no rule logic and no UI: every rule is a harness-verified port in `tools/wizardry6/*.ts` (`amiga/game-rules.md`, "W6 rules status"). Retail data is read at runtime from the user's files (`data/wizardry6/amiga/`, gitignored) and the walker's generated level files (`public/assets/wizardry6/amiga/dungeon/levelNN.json`, `npm run w6:levels`, gitignored); nothing retail is committed. Amiga only: the SNES variant was not attempted (different level and map formats, the rules are the Amiga executable's; see `docs/wizardry6/snes/`), so `coverage()` lists it as open.

## Architecture

| File | Role |
|---|---|
| `image.ts` | The memory the rules run on. `dataHunk()` parses the AmigaDOS hunks of `Bane` and returns the relocated DATA hunk (the spell table at A4-31698, the item-kind table at A4-31716, the formation template ...); `baseImage()` adds SCENARIO.HDR (the persistent trigger tables at A4-30310) and all 14 levels' section-2 / section-3 maze blocks on the heap. A game is `freshMem(base)` (the sparse byte map `Mem` of `combat.ts`); a save is the diff against `base`. |
| `levels.ts` | The walker's level files (collision planes, section-3 entity links, entrance) as `W6Level`. |
| `party.ts` | The template party, now only behind `start: 'stub'` (creation is `chargen.ts`, game-rules 13). Race base + class minimum + a fixed pool spread, HP / stamina from the class table maximum plus a margin, equipment through the verified give-item (`divvy.ts giveItem`), then worn through the ported EQUIP (`equip.ts`, game-rules 14: each category takes the first row it offers). |
| `engine.ts` | `W6Engine` / `makeEngine(assets)`: `detect`, `load`, `newGame(world, seed, opts)`, `step`, `view`, `save`, `restore`, `coverage`; `describeEvent`. Glue: commands become sequences of verified rules. |
| `keys.ts`, `browser.ts`, `shell-entry.ts`, `view-factory.ts` | Key policy (pure, tested), walker-page hook (`?game=wizardry6&play=1`, optional `&seed=N`), the registry entry (`w6Entry`, one line in `tools/remake/engines.ts`), and the in-shell 3D view (the walker's `Wizardry6View` driven through `createWalkerSurface` from the engine's live state: pose, `viewPlanes` from the maze block in memory, torch and door-opening frames; game-rules 21). |
| `node-files.ts` | Node-side `FileSet` over `data/wizardry6/amiga/` (`W6_DATA` overrides) and the level files, for tests. |

Flow: `detect(files)` (names and sizes of `Bane` 354,372, `scenario.dbs` 188,980, `scenario.hdr` 414, plus the hunk magic) -> `load(files, 'amiga')` (immutable: base image, scenario, levels, XP tables; levels and message text come from `makeEngine(assets)`, which the shell entry's `bind` builds from the generated assets) -> `newGame(world, seed, opts)` -> `step(state, cmds)` -> `view(state)`.

**Turn based.** `timing = { tickMs: 100, mode: 'turn' }`: nothing happens without a command; `step(st, [])` returns `[]` and changes no byte (tested). One command is one engine `tick`. W6 combat is *simultaneous* in the sense the contract cares about: every member's order and every monster's plan are set before the round, then one verified round (100-tick initiative loop) resolves them all; the engine exposes that as `plan` / `planAll` commands (collect orders) and `round` (resolve), not as one command per actor.

**Determinism.** `seedToRng(seed)`: splitmix32 -> the three 16-bit words of `W6Rng` (the game's generator, harness-verified). The original seeds from the clock and its seed source was not traced (`w6-rng-seed`), so the mapping is the engine's own. Same seed and command stream give the same game (tested, null control: other seed differs).

**Save / restore.** JSON bytes: the generator words, mode, pose, the fight / chest records and the memory diff against the base image (hex runs). `restore(world, bytes)` rebuilds the base from the user's files. A mid-battle round trip continues identically (tested).

**One memory image.** The party records (432 bytes at A4-17922), the 44-byte combat structs and monster records (`LAYOUT` of `combat-sim.ts`), the level blocks and the trigger tables all live in the one `Mem`; the verified rules read and write it exactly as they ran under Unicorn. Combat runs through `CombatWorld.gameRound` / `hasFled` / `finishFight` *adopted over the engine's own memory and generator* (`Object.create(CombatWorld.prototype)` + the fields): nothing is copied or re-implemented. Not called: `enableGameRound`, which would overwrite the real monster records' planner fields (it is for synthetic monsters).

## Commands

`move forward|back|left|right`, `turn +-1`, `camp`, `pickLock {who}`, `plan {member, plan}` and `planAll {plan}` (plan = `attack | cast {spell, power, tg, ti} | run | hide | useitem {slot} | swap {to}`, the `PartyPlan` of `combat-sim.ts`), `round`, loot: `take {who, index}` / `takeAll` / `leaveLoot`, chest: `chestInspect` / `chestDisarm {who, trap}` / `chestOpen` / `chestLeave`, debug: `encounter {id?}`, `chest {trapMask, treasure}`, `warp`.

## What is wired, and through which verified rule

| Area | Rules called |
|---|---|
| Movement | `movement.ts tryMove` on the walker planes (doors, locks, pits, the level-1 warp, off-map death, levitation off); the party's globals (level, region, local x / y, facing, absolute x / y, level-block pointers) are written to the A4 image after every move. |
| Cell entities | `entities.ts dispatchEntities` (LAB_06B6, harness) with handlers: kind 1 teleport and kind 7 door state (the arms of the walker's `arrive`, parity-tested against `arrive`), kinds 3, 6, 16 (`entityKind3/6/16`), kind 4 (`entityKind4`), kind 5 (inline). Other kinds are reported as `entity-unmodelled`. |
| Scripted fights | Level load (LAB_073F, **code**): transient triggers reloaded, bit-map cleared, each spot flooded with `scripted.ts setRegion`; per move `scriptedTest`; entry half `exploreEntry` after a fight (not after a flight, state 0x17). |
| World tick | `itemuse.ts stepTick`: clock, hunger, regeneration, poison, forced camp (`restParty`), wipe, wandering encounters (Random(1000) >= 995) with the pick `randenc.ts`. |
| Encounter | `encounter.ts startEncounter` (LAB_0A31) with a section-4 monster loader (the real scenario records). |
| Combat | `CombatWorld.gameRound`: planner, order of play, executor, attack resolver, weapon effects, status, casts (82 spell ids), summons, breath, hide, run, use item, swap. |
| End of fight | `finishFight`: `postCombatFull`, `compactGroup`, `decayBuffs`, `xpSplit`, `lootRoll` on the monster's treasure id (section 7). Then level-ups (hyp, see below), then the loot list. |
| Loot | `divvy.ts giveItem`, `removeListEntry`, `lootBlocksExit`; `takeAll` is the engine's policy (the divvy screen's cursor loop is UI). |
| Camp | `restParty` (2.5 percent interruption starts a wandering fight). |
| Chest | `pickTrap`, `canAct`, `inspectChest`, `disarmChest`, `chestTrap` (all 15 effects), `chestTreasureStep` + `lootRoll`. |
| Pick lock | `thief.ts pickLock` with a scripted poll (the last tumbler round counts). |
| Play screen (view) | `screen.ts`: the window system, startup windows, exploration bottom and command window, member boxes and bars (game-rules 15, harness); `remake/screen-view.ts` reads the party from the engine memory; the shell view draws it around the 3D view. Command-window clicks (regions **code**): forward, turn / side-step, TURN toggle. |

## Stubs and open items (also in `coverage()`)

| Item | Grade | Note |
|---|---|---|
| New-game party, starting HP / stamina / skills, resists | harness | A new game opens the roster screen (`create` mode): creation `LAB_123C`, the PCFILE roster and party formation are ported (`chargen.ts`, game-rules 13). The old template party (`party.ts`) is the explicit option `start: 'stub'`. |
| Party armour, equip / unequip | harness | The EQUIP command `LAB_15F5` is ported (`equip.ts`, game-rules 14); commands `equip` / `unequip` (keys I / X / V). Combat reads the armour from record `+352..+359`; the struct byte `+0x26` starts at 0 as in the game. A created character starts unequipped (the game does not equip it). Which line the player picks is the engine's policy; item powers are not invoked (TODO `w6-remake-equip`). |
| Level-up timing | hyp | The pieces (levels gained, HP / stamina, attribute raise, spell tier) are verified; running them straight after the XP award is the engine's choice. |
| Entity kinds 2, 8, 9, 10, 11, 21-25; kind 3 treasure spots | harness | Ported and wired (game-rules 20, `entities2.ts`): pushers / spinners, the scouting notice, pits, wall / feature changers, flag gates, gates, fountains (a `fountain` mode); state 0x15 opens the section-7 record's chest or rolls the treasure, then `LAB_1D52`. Walls rebuilt from the maze block in memory. Kinds 12 / 13 (puzzles) stay `entity-unmodelled` (TODO `w6-stubbed-entity-kinds`); NPC meetings (state 0x12) run in an `npc` mode, below. |
| NPC meetings (state 0x12, `LAB_1811`) | harness | Round 1 (game-rules 22): the set-up, stock roll, meeting loop, option menu and windows are ported (`npc.ts`, `remake/npc-run.ts`); commands `menuKey` / `menuClick`, replayed and saved; FIGHT starts the NPC's monster, LEAVE returns to exploring, POOL moves the gold. Round 2 (game-rules 23): the member pick `LAB_17D9` (the game's keys and clicks), the script processor `LAB_1848` on section 6 and the closing triggers `LAB_18A5` run (`npc-script.ts`); scripts can fight, leave, give / take items, set flags, move the party. Round 3 (game-rules 24): TALK runs the talk unit (`npc-talk.ts`: typed lines through the game's line reader, its parser and answers) and script case 6 asks its keyword question; the meeting gains `line` / `more` waits (typed characters as `menuKey`, replayed and saved; `view().npc.talk` = the window's rows). Round 4 (game-rules 25): TRADE (buy from the NPC's stock, sell, give gold and items), STEAL, SPELL (the 18 meeting effects, charm, identify) and USE run (`npc-trade.ts`, `npc-magic.ts`); their pickers take the same keys and clicks, the gift's amount is typed; gold, items, stock, attitude and party effects are committed with the meeting; refusals and boxes are `message` events. Round 5 (game-rules 26): the greeting box `LAB_17B4` runs in the engine (a `more` wait) with LAB_194A's sound choice; the NPC's picture with its animation, the slide-in / slide-out `LAB_1776`, picture changes and the timed pauses `LAB_1796` (n x 10 timed scene steps, a click or Return ends one) are played by the shell from the user's MON<NN>.PIC (`npc-scene.ts`, `remake/npc-view.ts`: own layer and generator; the meeting's screen is its replay stopped at the call being played; `npc-left` / `npc-fight` carry the last command for the slide-out). Stubs: the closing text does not wait, the key waits have no blinking marker, the engine ends pauses at once (the shell plays them), sounds are events (TODO `w6-sound-player`). `w6-npc-module` done. |
| Chests on the map | harness | Kind 3 treasure spots place them (section-7 record byte 39 > 0); `chest` stays as a debug command. That opening an armed chest springs its trap is hyp. |
| Loot screen input loop | stub | `takeAll` policy; `take` / `leaveLoot` honour the must-take flag (`lootBlocksExit`). |
| Out-of-combat casting (LAB_1D0D), use item outside a fight | code / open | Not exposed. `LAB_1D0D` has its own picker `LAB_1CCB`, not the combat one (game-rules 19.4, TODO `w6-remake-camp-cast`). |
| Retreat after a successful run | hyp | The party returns to the cell it stepped from (LAB_08E4 walks it back along its path). |
| Turning in place and the world tick | open | `tickOnTurn` (new-game option, default off); the code read says a turn loops through the same tick, not confirmed in play. |
| Water crossing (-18136), runtime door unlocks beyond `pickLock` | open | `w6-move-runtime-state`. |
| Shops, inns, training | open | UI and events (NPC talk: above, round 3). |
| SNES variant | open | Not attempted. |
| 3D view on live memory | harness | Game-rules 21: the view draws the maze block in memory (entity edits show), the torch frame (flipped by the exploration loop's tick, code) and the door opening (frames 1, 2 at 200 ms each, code); equal to `LAB_0554` on 4,949 live-memory cases (`__tests__/live-view.test.ts`). Door sounds not played. |
| Message window text, row-18 line, top strip | harness | `msgwin.ts` (game-rules 16): the event message box with its pages and key wait, the row-18 line for zone / bump / locked messages, the six party-effect pieces above the view; `remake/msg-layer.ts` plays the engine's events through them (input held under a box). Sounds not played. |
| Screens other than exploration | partly done | Combat screen done (game-rules 17): the combat windows, group list, the allies' shrunken view, and the monsters in the view from the user's MON<NN>.PIC. The party order menu `LAB_0C05` is done too (game-rules 18): the player gives each member's orders with clicks or the game's keys (`menuKey` / `menuClick`); its spell and item picks `LAB_0B92` / `LAB_0BE4` are the game's too (game-rules 19): realm, spell, power and the item list by clicks or keys, with the blink. Still open: the roster / creation screens and the options menu (TODO `w6-remake-screen`). |

## Tests (`tools/wizardry6/remake/`, 36; the 30 retail ones skip without `data/wizardry6/amiga/` or the level files)

- `engine.test.ts` (32): detection, coverage, seed ranges (always run); image tables equal the committed `spell-table.json`; determinism + other-seed null control; no-op step; walk / wall bump / turn; **parity: a random walk equals `tryMove` + `arrive` on 2,000 steps over 8 seeds**; teleporter with a level change; scripted fight on an armed cell; 0.5 percent wandering encounters; forced camp (and its null control); fight to a victory with XP, gold, loot, take; never-attacking null control; party wipe and refusal; cast (SP paid, damage); camp; level-up; chest trap / slay-all / disarm then open / inspect; pick lock; use item, swap, hide, run; save / restore mid-battle; **parity: every engine round equals the combat sim driven directly on a copy of the same memory (bytes and generator)** with a null control; a one-byte change in the user's monster record shows.
- `keys.test.ts` (4): key policy per mode, HUD, registration.
- `screen-view.test.ts` (5): the play screen from an engine state (redraw on a record change, side-step icons only inside the command window, pointer regions, the top strip from an effect word, the message layer: a box held, blinking and ended, a bump line timed out; no screen without WFONT / WPORT). The screen routines themselves: `tools/wizardry6/__tests__/screen.test.ts` (harness vectors).

## Run

Shell: `npm run dev`, `/tools/remake/index.html?launch=wizardry6` (HUD, event log, key map, slots; the game's play screen with the 3D view from the walker renderer in its window when the user's WFONT / WPORT files are there; `&w6start=stub` starts with the template party). Walker page: `/tools/walker/index.html?game=wizardry6&play=1`. Needs the retail files and `npm run w6:levels w6:atlas w6:slots` assets.
