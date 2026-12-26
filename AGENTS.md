# AGENTS.md — Project conventions for AI assistants

## Multi-game layout

This repo hosts two first-person dungeon-crawler RE projects:

- **Black Crypt** (`data/blackcrypt/`, `docs/blackcrypt/`, `tools/`, `scripts/`,
  `public/assets/blackcrypt/`) — the original focus; this file's detail below
  is Black Crypt-specific.
- **Wizardry 6** (`data/wizardry6/`, `docs/wizardry6/`, `tools/wizardry6/`,
  `public/assets/wizardry6/`) — merged in from `~/Development/sorcery`
  (2026-08-12). Its source of truth is `docs/wizardry6/<platform>/data-structure.md`;
  its extractors run standalone from the repo root, e.g.
  `npx tsx tools/wizardry6/export-dungeon-levels.ts data/wizardry6/amiga`.
  Historical session notes inside `docs/wizardry6/` still say "sorcery".
  **Wizardry 6 game rules** (character state, level-up, creation, spells, victory/loot
  flow) live in `docs/wizardry6/amiga/game-rules.md`, with the 68k-oracle method:
  `tools/wizardry6/oracle/rules.py` (Unicorn single-routine harness) -> committed
  `oracle/rules-vectors.json` -> `tools/wizardry6/rules.ts` + `__tests__/rules.test.ts`;
  tables via `tools/wizardry6/rules-tables.ts` (wired into `buildAssets`) as
  `public/assets/wizardry6/amiga/data/{rules-tables,messages-full}.json`. Use
  `messages-full.json`, not `messages.json` (the old decoder is wrong, see game-rules §0.2).
  Combat is now largely solved: the attack resolver, weapon effects, status, spell engines,
  cast gate, round planner and driver, and item removal are harness-verified against the game
  (`tools/wizardry6/oracle/combat*.py`, `combat.ts`, `planner.ts`, `round.ts`, `spells.ts`,
  `engines.ts`, `combat-sim.ts`; spec in game-rules §7-§9). Casts, summons, hide/run, breath and encounter start are
  verified and wired into the sim. Pass 5 (2026-11-25, game-rules §10, `oracle/combat4.py`,
  `itemuse.ts`, `randenc.ts`): use item, party swap, post-combat outcome, the per-step world
  tick (hunger, regen, poison, forced camp, wipe), camp, wandering encounters (0.5%/step) and
  the encounter pick, and the chest-disarm decision are harness-verified; "call for help" was a
  banner and `+412` an identified-name flag (corrected). Pass 6 (2026-11-25, game-rules §11,
  `oracle/combat5.py`, `scripted.ts`, `endcombat.ts`, `spell-cases.json`): the scripted-spot trigger,
  zone code, end-of-fight chain (upkeep, compaction, decay, XP split, treasure roll) are harness-verified;
  monster flee/morale/surprise are established absent (writer census). Still open: item divvy screen,
  thief skills other than disarm, trap-effect harness, other entity kinds (TODO `w6-world-rules`,
  `w6-combat-ai-items`).
- **Might & Magic II** (`data/mm2/amiga/`, `docs/mm2/`, `tools/mm2/`,
  `public/assets/mm2/amiga/`) — integrated 2026-08-12 as a **port from a
  finished ground-truth RE** (Vairn/MM2, https://github.com/Vairn/MM2): crawl's
  `tools/mm2/` codecs are original TypeScript informed by Vairn's format docs
  (`docs/mm2/amiga/data-structure.md` cites each), not ports of its C/Python.
  The ground-truth repo ships no retail data; retail files live (gitignored) at
  `data/mm2/amiga/data/`. Verifiable decoders run from the repo root:
  `npm run mm2:data` (dat → JSON) and `npm run mm2:gfx` (.32/.anm → PNG). Note
  `.dat` records are little-endian on disk (graphics are big-endian).

  **MM2 game rules** (RNG, monster unpack, melee rolls, damage, training, rest, XP, spell gates; pass 2:
  encounters, surprise/hide/run/bribe, turn order, monster turn and 30 special effects, monster damage/death,
  equipment/AC, treasure, training XP/cost; pass 3: spell dispatch + cast command + `partyEffect` engine + 76 of 96
  spell handlers, monster spell verbs, call for help, item use, equip command/compatibility, world clock; pass 4: the overlay hunk
  (character creation, table loaders), per-screen attrib bytes, doors, shop price/buy, cast charge, 16 more spell handlers) live in
  `docs/mm2/amiga/game-rules.md` (read its "MM2 rules status" block first), method: `tools/mm2/rules_oracle/` (Unicorn
  single-routine harness on the retail `mm2`; venv with `unicorn` at `rules_oracle/.venv`; `gen_vectors.sh` writes full
  vector sets to the gitignored `generated/`, small subsets are committed in `vectors/`) -> `tools/mm2/rules.ts`,
  `rules2.ts`, `rules3.ts`, `rules4.ts`, `rules5.ts`, `rules6.ts` + `__tests__/rules*.test.ts`. ~200,000 vectors, null controls; roster HP/SP labels,
  the spell-book range and `spells.ts`'s gem/SP/item-boost decode are corrected (game-rules sections 8, 12.1, 13.8). Still open:
  food outside rest, other traps/thief skills, the party command menu and main loop, exchange-stats and roster delete/full flows
  (TODO `mm2-rules-*`). Pass 5 (2026-11-26, `rules6.py`/`rules6.ts`): all 96 spell handlers, the undead engine, monster leaves,
  advance, shop sell/examine, party pool, Hall eligibility via a mid-function entry (game-rules section 15).

- **Might & Magic III** (`data/mm3/{amiga,dosvga}/`, `docs/mm3/`, `scripts/mm3lib/`,
  `tools/mm3/`, `public/assets/mm3/`) — container/sprite/maze RE (see `docs/mm3/plan.md`).
  **Game rules (Amiga, passes 1-5, 2026-11-25/26):** `docs/mm3/amiga/game-rules.md` (status block at the top),
  method = the MM2 one: single routines of the retail executable in Unicorn (`tools/mm3/rules_oracle/`,
  root + 8 overlay hunks, overlay stubs patched to `JMP abs.l`) -> committed vector subsets
  (`vectors/`) -> `tools/mm3/rules.ts` + `rules2.ts` + `rules3.ts` + `rules4.ts` + `rules5.ts` + `__tests__/rules*.test.ts` with strict read/write-footprint
  parity and null controls (`npx vitest run tools/mm3`). Verified: RNG, stat engine, max HP/SP/AC, XP thresholds,
  saves, damage to characters, monster-hits-character, **the monster's turn (target choice, own hit chance)**,
  turn order, party to-hit/damage/melee round, **damage to a monster with kill rewards, item generator, spell cast
  gate/costs, training payment/thresholds**, XP split, **75 of 77 spell handlers + combat spell engine + spell vs monster, the battle round loop, world clock/ageing**; the 22 `Mon*` tables are in the Amiga DATA hunk and
  `npx tsx tools/mm3/rules-tables.ts` exports them with the 77 spells to `rules-tables.json`. Pass 4 adds rest, item prices, training, traps, thievery, the party run command and the map loader. Pass 5 (`rules5.ts`, last round) adds character creation (OV6), the map event / lock executor, shop flows, Enchant/Duplication/Recharge, the damage unit composed with the item generator, the encounter-start volley. Open: new-game starting gold, other skills; monster-side surprise/flee/morale/spells and door bash are absent by a closed code census, not proven (`mm3-rules-*` in `docs/mm3/TODO.md`, game-rules 19.7).

- **Might & Magic I (DOS/EGA)** (`docs/mm1/dosega/game-rules.md`,
  `tools/mm1/rules_oracle/`, `tools/mm1/rules.ts`) — rules passes 1-2: Unicorn
  8086 harness over `MM.EXE` (symbols from `MM.RSM`), RNG, character creation,
  training, melee/damage, saving throws, resistances and monster touch effects
  harness-verified; pass 2 adds combat spells, monster abilities, treasure/XP/encounter generation and round-loop pieces (`tools/mm1/spells.ts`, `after.ts`). pass 3 adds non-combat cast/item use, encounter greeting, rest, movement, gather/share, search/lock/bash (`tools/mm1/world.ts`). Open: food, shops, traps, skills, overlay execution (`mm1-rules-world`, `mm1-ovr-code`). MM1 on the MM2 engine was studied 2026-12-04 (`docs/mm1/mm2-engine-port-study.md`): no shared rule code (different algorithms; strict-footprint vectors cannot cross); plan = its own `tools/mm1/remake/` engine, first harness `mm1-combat-loop`. MM2 DOS `1MENU2.OVL` imports MM1 characters (CODE 0x913A, harness `tools/mm2/dos_oracle/import_mm1.py`, port `tools/mm2/import-mm1.ts`); the Amiga build has no import. Rule-by-rule MM1 vs MM2: `docs/mm1/mm1-vs-mm2.md`; two-worlds design: `docs/mm-classic-two-worlds.md`.

- **Remake layer (2026-11-26):** lives in crawl; ScummVM-style host shell + per-title `Engine` plugins (concept only, no GPL code). Spec `docs/remake-architecture.md`, contract `tools/remake/engine.ts`. First engine: Black Crypt (`tools/blackcrypt/remake/`, plan `docs/blackcrypt/remake-plan.md`; play at `?game=blackcrypt&map=1&play=1` on the dev server). Verified per-title rules stay separate; share logic across titles only when both vector sets pass.
- **Shell and second engine (2026-11-27):** host shell in `tools/remake/` (registry `engines.ts`: one line per title; launcher at `/tools/remake/index.html`, detection from the dev server's `/data-index.json`, save slots + `.crawlsave` export). MM2 engine `tools/mm2/remake/` (turn-based: `timing.mode === 'turn'`; plan `docs/mm2/remake-plan.md`; walker hook `?game=mm2&play=1`). Contract changes from the second engine are in `docs/remake-architecture.md`.
- **Third engine and in-shell view (2026-11-28):** W6 engine `tools/wizardry6/remake/` (plan `docs/wizardry6/remake-plan.md`; needs `npm run w6:levels w6:atlas w6:slots` assets; walker hook `?game=wizardry6&play=1`). Shell views: an entry opts in with `hints.viewFactory` (see `docs/remake-architecture.md` Shell section, `tools/remake/viewhost.test.ts`); BC, MM2 and W6 draw the walker view inside the shell.
- **Input and BC panels (2026-11-29):** UI styles per title are surveyed in `docs/remake-architecture.md` ("Input and UI styles"). Black Crypt's input dispatcher `+0xD6D8` (region table, per-frame hotspots, key map, held-party whitelist) is harness-verified in `game-rules.md` §17 (`tools/blackcrypt/rules-input.ts`, oracle `rules_oracle/oracle_input.c`). The shell forwards pointer/key events through optional `ViewSurface` hooks (`pointer`, `key`, `pick`); BC maps them in `tools/blackcrypt/remake/ui.ts` and draws the adventure, inventory and spell-book screens (`panel.ts`, `panel-screens.ts`) from art cut by `scripts/extract_adventure_ui.py` (run by hand; output gitignored). Region rectangles are read from the user's S_2 at load, never committed.
- **BC sound and message line (2026-11-29):** the in-dungeon sound player (`+0x4AE` / `+0x825C` / vblank driver `+0x1EEF0`) is harness-verified in `game-rules.md` §20 (`tools/blackcrypt/rules-sound.ts`, oracle `rules_oracle/oracle_sound.c`); there is no in-dungeon music. The shell owns a title-blind audio service (`tools/remake/audio.ts`, `ViewContext.audio`, 4 Paula-style channels, volume + mute); BC plays its events through `remake/sound.ts` from the user's own sample banks. The message line sits under the 200-row picture (display lines 242-249, picture rows 202-209); titles can ask for a taller picture with `hints.viewHeight`.
- **BC weapon box (2026-11-30):** the click `+0x13768` is ported whole and harness-verified in `game-rules.md` §21 (`tools/blackcrypt/rules-missile.ts`, oracle `rules_oracle/make_vectors_missile.py`): bow, throw, zap and the scroll reader `+0x10BCE`. Shots and throws are resolved at the click by the ray march (no projectile object); arrows stick in the monster hit and drop with its loot. `bc-sim` `attack` takes `line` / `pick` / `map` for scrolls; the scroll-menu screen is open (`bc-remake-scroll-menu`). The 'Ram boss' of earlier notes is Estoroth (gfx 0x80C5, map 13).
- **BC scroll menu and pickers (2026-11-30):** the scroll reader screen (mode 10, `remake/scroll-menu.ts`), the character picker `+0x10852` and TELEPORT's map pick `+0x3B94` are harness-verified (`tools/blackcrypt/rules-picker.ts`, oracle `make_vectors_picker.py`, game-rules §21.7-21.8). The sim holds an `ask` command at the reader / picker (`BcSim.reader`, `BcSim.picker`, saved) and resumes it, byte-equal to the one-step command. Teleport works in normal play since the auto-map entry below.
- **BC auto-map (2026-11-30):** cell bits 20-27 are the auto-map tile (0xFF = unseen). Only RevealAroundParty `+0x382A` (Wizard Sight only; the party's square plus its four neighbours) and RevealWalls `+0x369E` write them; both are harness-verified (`tools/blackcrypt/rules-automap.ts`, oracle `make_vectors_automap.py`, game-rules §22) and called at the game's seven sites. F5 shows the overview.
- **BC map store (2026-12-03):** maps persist through `TempDungeons` (the only live dungeon file; `OrigDungeons<slot>` is the save-game snapshot). The stairs follow-up `+0x16C62` -> `+0x1A578` packs the current map (`+0x1900E(1)`: records freed, monster / type-5 / 0x22 / 0x28 / 0x29 events cancelled, other events kept) and unpacks the new one (`+0x18852`: ids from the free list, timers frozen while away); both harness-verified in `game-rules.md` §23 (`tools/blackcrypt/rules-mapstore.ts`, oracle `make_vectors_mapstore.py`). The remake switches inside the move via `BcSim.mapLoader`, keeps one stored image per map in `BcState.dungeon` and saves it. Open: the first map's object ids (`world-load.ts`, hyp).
- **BC ending (2026-12-04):** FORCEHAMMER sets A4+0x1E88 = 3 and hands over to BlackCrypt (messages 10, 7 / menu 3, 9), which runs the epilogue overlay `bcdfu` and then its main menu (game-rules §24). The overlay's whole main routine is harness-verified (`rules_oracle/oracle_ending.c`, `vectors_ending.json.gz`: screen and palette hash at every wait) and ported as `tools/blackcrypt/remake/ending.ts`; `ending-view.ts` plays it in the shell and the walker hook from the user's `bcdfu` / `bcdfv`. Mouse buttons only; the music cues are harnessed but the music is not played. Correction: the ruin clears plane 4 and the credits use the ruin palette. Open: `bc-remake-ending-save`, `bc-remake-ending-music`.
- **BC combat feedback (2026-12-04):** the hurt face and number (+0x60 / +0x61 / +0x5C: the hurt display, not a cast timer), the hand-box hit splat (+0x58 / +0x5A = damage), the tombstone, the gem slide `+0x23D4E` and the flight `+0x21A78` / `+0x219B6` are harness-verified call by call in `game-rules.md` §25 (`tools/blackcrypt/rules-feedback.ts`, oracle `make_vectors_feedback.py`, `oracle_spell` token `V`). The game draws nothing on a monster it hits. The remake draws the strip from `stripCalls` and plays the slide and flight in `remake/feedback-view.ts`. Open: the glyph rune effect and the busy word A4+0x1A1A writer `+0x2348` (`bc-remake-glyph-rune`).
- **BC ending save and glyph rune (2026-12-04):** BlackCrypt's own menu screen (`LAB_005F` / `LAB_008A`) is harness-verified (`rules_oracle/oracle_menu.c`, `remake/menu-screen.ts`, game-rules §26). After FORCEHAMMER the remake shows the warning page and the save-slot menu, read from the user's `BlackCrypt`. A slot choice goes to the shell slots as game A..E through the new `ViewContext.saveSlot`; it holds the world before 0x1E88 = 3 (stage 5), and loading it plays on. The busy word A4+0x1A1A and the glyph's rune are traced and harnessed (game-rules §27, `rules-rune.ts`, `vectors_rune.json.gz`): the view redraw `+0x2D46` clears the word, the drawer `+0x224C` sets it for a hidden glyph one square ahead, and PlayEffect draws a static BCSPEED.EFF group. Correction: word +0xC = 2 is the magic field, drawn by `+0x21504` (below).
- **BC game menu and magic field (2026-12-04):** Esc / region 0x5B (A4+0x1E88 = 1) stops the world (sim `gameMenu` / `resume`) and runs the game function `+0xD40C`'s menu loop on BlackCrypt's menu screen; party death goes to menu 6, then the main menu. The order is code (`remake/game-menu.ts`), the screens harness (`oracle_menu` `chain` vectors). Saves and loads use the shell slots game A..E through the new optional `ViewContext.loadSlot`. `+0x21504` / `+0x214F4` draw the magic field (type 0x10, word +0xC = 2) and active teleporters as checkerboard pieces (harness, `rules-field.ts`; `oracle_spell` token `Q` captures blitter registers), shimmering through a COLOR19 copper band (code). game-rules §28-29. Open: the configuration menu, field occlusion by nearer monsters.
- **BC music (2026-12-04):** bcdfu and bcdfq carry the same MED playroutine (not OctaMED; corrects the bcdfq entry below); bcdfq's title module is byte-identical to the epilogue's song B. The player is ported write for write in `tools/blackcrypt/remake/music.ts` (harness: `oracle_ending` mode `paula` -> `vectors_music.json.gz`, retail as hashes, 16 synthetic modules in full; game-rules §30). The shell has a title-blind `ShellAudio.stream`; the ending view plays songs A, C, B at the overlay's calls via `EndingClock.onMusic`. The title song plays on the intro (below).
- **BC start-up (2026-12-04):** a new game in the shell starts at bcdfq's intro (`remake/intro.ts`, harness `oracle_intro.c`, title song on the shell's audio stream), then BlackCrypt's main menu (`front-view.ts`, `game-menu.ts` `mainMenu` / `newParty`) and the configuration menu (`config-menu.ts`, harness `oracle_menu` family `config`); game-rules §31. The configuration lives in the shell's per-title store (`titleStore`, `ViewContext.store`): bytes 0-5 drive `ui.ts`'s keys, byte 7 the cursor item. `?intro=0` goes straight into play, `?intro=menu` skips the intro. Open: bcdfp's creation screens (`bc-remake-chargen-screen`, since done: below).
- **BC character creation (2026-12-04):** bcdfp's creation screen (LAB_0068, loop LAB_0059) is harness-verified in `game-rules.md` §32 (`oracle_chargen.c`, `make_vectors_chargen.py`; 240 scripts, every swap hash and template equal) and ported as `tools/blackcrypt/remake/creation.ts`; `game-menu.ts` `newParty` runs it after bcdfp's Delay(200) and saves `newGame({ party })`. There is no stat rolling and no copy-protection step; the game accepts an unspent pool and an empty name. Musashi's disassembler beats `bcdfp.asm`'s commentary (LAB_0110 lost an `ADDQ`). Open: `bc-remake-chargen-edges` (disk pages, the game's pointer image).
- **BC play audit (2026-12-04):** an end-to-end browser pass of the shell (start-up, creation, play, menus, save/load across a reload, stairs, ending) is in `docs/blackcrypt/remake-audit-2026-12.md`. Fixed: slot buttons rebuilt every tick, keys kept by focused shell controls, the ending stopping on a black picture (now BlackCrypt's main menu, `EndingScreen.onOver`). Top open item for play: floor items drawn away from their pick-up quadrant (`bc-remake-item-floor-height`); then `bc-remake-light-view` (both since done: below).
- **BC floor items and light (2026-12-04):** floor items are drawn by the corner drawer `+0x21C84(gfx, depth, lateral, dir)` (per-corner scatter counters `+0x21E2C`), not by the alcove-item anchor `+0x218FA`; harness-verified in game-rules §33 (`tools/blackcrypt/rules-flooritem.ts`, oracle `make_vectors_flooritem.py`). The remake swaps the package's floor items through the live plug's `rewrite` hook (`remake/live-play.ts` `withFloorItems`), so an item is drawn inside the click region that takes it. LIGHT's only visible effect: a dark party square (cell bit 29) with light counter A4+0x1754 at 0 clears the view to colour 0 (`+0x35AE` -> `+0x230A0`); map 1 has no dark squares. The darkness wipe is done (below).
- **BC view wipe and shell polish (2026-12-04):** the dissolve `+0x237E0` / `+0x237CE` (16 or 8 steps of a 4x4 ordered pattern, 2 blanks per step) is harness-verified in `game-rules.md` §33.6 (`tools/blackcrypt/rules-wipe.ts`, `make_vectors_wipe.py`); the shell view runs it when the party steps across cell bit 29 with no light and on same-map teleports; its other 13 callers are open (`bc-remake-wipe-callers`). The shell picture scales to the window (`tools/remake/layout.ts`, a fit / whole-pixel setting), `describeEvent(e, state)` gets the state, and a rebuilt view clears the status line.
- **BC monsters in the view (2026-12-04):** monsters are drawn by the game's own placement (kind 13, handler `+0x25B0`; drawers `+0x220F0`, `+0x221C0` attack pose, `+0x22B8A` grey death copy; event 5), harness-verified in `game-rules.md` §34 (`tools/blackcrypt/rules-monsterview.ts`, oracle `make_vectors_monsterview.py`): depth / lateral anchors, scatter, facing mirror, list order; the party's own square is not drawn. The remake plugs them in through `withMonsters`. Correction: a level file's first 1,402 bytes are the monster drawing tables. The wipe now runs at the other callers; open: VM op 0x0A relocation, DISMISS's shrink `+0x227DA`, Estoroth's pose (`bc-remake-boss-pose`).
- **BC monster effects (2026-12-04):** DISMISS's shrink `+0x227DA` (8 rows fewer, 4 lower per step), Estoroth's stage-4 backdrop (fill (40, 9, 127, 94) + BCSPEED.EFF 0x5D group A4+0x1A20, turned by the tick `+0x129E`) and his event-5 roar (key 0x0A, channels 2/3; not a party roll), VM op 0x0A (moves the records, a fast wipe per square in sight) and op 9 (correction: the monster appears beside the party, turned to it; not a random step) are harness-verified in `game-rules.md` §35 (`tools/blackcrypt/rules-monsterfx.ts`, oracle `make_vectors_monsterfx.py`). The sim notes `shrink` / `wipe` (`cause: 'vm'`) / `msfx` `roar`; the shell plays them (`remake/monsterfx-view.ts`); the tick clears the redraw flags (`+0x8D4`). Open: `bc-remake-shrink-edges`, `bc-remake-boss-occlusion`, `bc-remake-vm-two-wipes`.
- **BC monster effects, second pass (2026-12-04):** Estoroth's reset of the stage to 2 when he activates is the game's own rule (`+0xAB54`, harness `stage` family, `bossStageReset`). The stage-4 fill and vortex are draw items at his place in the list (`live-play.ts` `bossBackdropItems`). Op 0x0A's two wipes play old -> empty -> new (`BcLive.hidden`). Oracle token `Y` timestamps blits with 68000 clocks; the shrink's cadence is `shrinkSchedule` (harnessed CPU clocks plus a bus model, hyp). Creation and configuration edges are graded in game-rules §36.4. Open: `bc-remake-pointer-sprite`, `bc-remake-shrink-capture`, `bc-remake-music-open` (A500 filter, intro disk time).
- **MM classic UI layer (2026-12-04, design):** `docs/mm-classic-ui-design.md`. Shared presentation for MM1+MM2 only (MM3 belongs with MM4/5, a separate family): original mode primary, optional remaster mode (mouse first, MM2 art for MM1 with EGA fallback), per-title adapters to `MmClassicView`, keys and clicks through one action list, planned under `tools/mm-classic/`. Optional non-canonical 'two worlds' mode (VARN <-> CRON crossing through a converter with shadow records). Committed mapping tables hold integers only.
- **MM2 events and audit (2026-12-04):** the event.dat interpreter CODE+0x175E2 (all 51 opcodes, deferred records for locations 60..70, the cell fight) is harness-verified in `docs/mm2/amiga/game-rules.md` §16 (`rules_oracle/rules8.py`: `evcell` synthetic vectors committed, `evretail` every retail triplet in `generated/` only) and ported as `tools/mm2/rules7.ts`. The engine runs it after each step (`event` mode for keys and typed answers, replayed from a snapshot; event fights through `BattleSuspend` / `resumeAfterBattle`; `event.dat` is optional, outside `REQUIRED`). Gap audit and round plan: `docs/mm2/remake-audit-2026-12.md`; next is the town services (`mm2-remake-services`).
- **MM2 services (2026-12-04):** inn, Hall of Training, temple, mage guild and blacksmith behind event opcode 0x0E are harnessed whole with key scripts (`rules_oracle/rules9.py`, game-rules §17) and ported (`tools/mm2/rules8.ts`). The engine runs them at the interpreter's 0x0E call in a 'service' mode (`svcKey`, debug `visit` / F1-F5; keys replay from the snapshot; saves mid-service). `view()` now carries member stats, conditions, item ids, the service screen and a message stream. Open: tavern and specials (`mm2-remake-services-2`), the inn's roster screen (`mm2-remake-inn-roster`).
- **MM2 original-mode screen (2026-12-04):** the play screen's draw routines are harness-verified as a 40x24 cell picture (`rules10.py` `uiscreen`, game-rules §18) and ported in `tools/mm-classic/mm2/screen.ts`. `tools/mm-classic/` holds the shared MmClassicView model, the action dispatch and the MM2 adapter (game keys and clicks go through one action list); it is the default MM2 shell view and walker hook (`?hud=1` debug HUD, `?mm2view=walker` the old view). Open: `mm-ui-layout-capture` (user screenshots for battle / event / service / sheet layouts and picture placement), `mm-ui-protect-picture`, `mm2-remake-command-menu`.
- **MM1 remake round 1 (2026-12-04):** own engine `tools/mm1/remake/` (`Mm1Engine`, turn based; plan `docs/mm1/remake-plan.md`; registered in `tools/remake/engines.ts`, text HUD). The battle set-up `combat` 0x9736 and the round driver from `topround` 0x9799 are harness-verified whole (`rules_oracle/units_loop.py`; `tools/mm1/round.ts` `combatInit` / `CombatLoop` call the earlier ports; game-rules §7). Correction: `clragone` 0xBFE9 (clears the acted flags at a new round) and `clropt` 0xBFD1 (option letters) are game state, not screen calls. Party memory (`data-structure.md` "Party and roster memory in play"): party copies at DS:0x45FC + 0x80·i because the maze is read over the roster; the Algary start is (14,13) (walker table fixed). Prompts replay from a memory snapshot with the keys so far. Open: `mm1-x86-runtime`, `mm1-remake-events`, `mm1-remake-chest`, `mm1-remake-view`.
- **MM2 front end (2026-12-04):** the roster screen CODE+0x826 (character page, the inn's hand-over CODE+0x1A1F8), creation OVL+0x277E, the title menu loop OVL+0x2DDA with its text pages, the roster viewer OVL+0x37FE (delete and rename exist: corrects 14.2), the title animation OVL+0x2AC0 and the globe.32 unpack are harnessed whole with key scripts, both drawing pages recorded as cell pictures (`rules_oracle/rules11.py`, game-rules §19), ported as `tools/mm2/rules9.ts` and run in the engine's 'front' mode (`remake/front.ts`; view `tools/mm-classic/mm2/front-screen.ts` / `front-view.ts`). A new game starts at the title (`?front=0` skips). Copy protection described, not run (`mm2-remake-protection`). Open: title tune, spell-list key, per-screen palettes (hyp).
- **MM1 remake round 2 (2026-12-04):** the engine runs the game's own bytes at run time: `x86.ts` image-fetch mode over the user's MM.EXE/.OVR (`remake/runtime.ts`: stub set, text at `puts`, stop addresses where the engine takes over); every recorded code vector replays from the image and `rtcell` / `rtinn` record whole runs under the stub set. Arriving on a square runs `stclr` 0x11D3: special cells, shops, temple, tavern, training, food, statues, inn + main menu, in an `event` mode replayed from snapshots. No chest after a battle: Search (0x4A28 -> 0x3740) finds it. The DEMON gate is not run. game-rules §8. Next: `mm1-remake-view`, `mm1-remake-explore-keys`, `mm1-remake-create`.
- **MM2 main loop (2026-12-04):** the main loop CODE+0xF1C is harness-verified whole with key scripts (`rules_oracle/rules12.py`, game-rules §20) and ported as `tools/mm2/rules10.ts`: dispatch, step/turn, passability 0x9424 with mountaineering / pathfinding / walk on water, the wandering roll `rand(1, attrib +0x09) == 1` (void after a step), the water hazard, the rest command (pay, ambush, 0x55 ticks; its last roll is the era return, not an encounter), search and the chest screen (a fight's treasure waits in the found buffer for Search). The engine moves through it (walker collision and `wanderPct` gone), has a replayable `chest` mode, saves v2 (v1 loads). The harness now counts stub reads in the read footprint. Open: the battle command menu CODE+0x119C2, the whole map loader (`mm2-maploader`).
- **MM1 remake round 3 (2026-12-04):** the engine draws the game's own EGA screen with the game's code: `x86.ts` gained segments, string ops and port/int hooks; `remake/video.ts` holds the A000 planes behind the map mask, the back buffer and shape buffers. The arrival is the game's `draw` (view from WALLPIX.DTA via `getshape`/`plot`; `readpix_` is the engine's file layer); explore keys other than arrows and R/S/B run `inwait` from the image; creation and view-all run from the main menu. Screen routines harness-verified with video mapped (`rules_oracle/units_screen.py` `rtscreen`, game-rules §9). Shell: `tools/mm-classic/mm1/` (adapter, presenter, viewFactory; `?hud=1` text HUD). Load runs the EGA branch and `start_` state (DS:0x3BD3 = 4). Open: `mm1-remake-battle-screen`, `mm1-remake-rtview`.
- **MM2 command menu and services II (2026-12-04):** the party battle menu CODE+0x119C2 is harness-verified whole with key scripts and the picture at every key wait (`rules_oracle/rules13.py` `bcmenu`, `tools/mm2/rules11.ts`, game-rules §21). The engine's battle goes through it (`battleKey` replays the round from its snapshot; `round` feeds the orders' keys); front-rank and missile rules now apply to the party. The remaining opcode 0x0E services (3, 7, 8, 100, 126-131, 201/202, 203-207, 226, 253) are harnessed (`rules14.py`, `rules12.ts`, §21.7) and run in the 'service' mode; a service's fight is `ServiceBattle` -> `BattleSuspend` tagged 'service'. Open: `mm2-control-room`, the battle screen layout (`mm-ui-layout-capture`).
- **MM1 remake round 4 (2026-12-04):** the encounter and battle run from the image with video (`encounter` 0x2F87 -> greeting/`monstpix` -> `combat` -> round driver -> `victory`/`runcomb` -> `draw`), so the game draws them; every `combatloop`/`combatinit`/`encgen`/`victory`/`surprise` vector replays strictly from MM.EXE (`__tests__/battle-image.test.ts`), and a 250-battle census closes `mm1-loop-display-scratch` (game-rules §10). Units `rtbattle`/`rtview` (`rules_oracle/units_battle.py`) record whole runs with video. Event runs stop at key waits with their CPU state (`x86.ts` `cpuSave`/`resume`). The victory pause 0xA1D5 is held until a key (hyp). DEMON's gate runs from the image, never recorded. Open: `mm1-remake-delays`, `mm1-remake-alldead`.
- **MM2 endgame and map loader (2026-12-04):** the control room CODE+0x14EA4 (after service 253's guardians) and the map loader CODE+0x1B2A are harnessed whole (`rules_oracle/rules15.py`: `ctlroom` with its two constant words synthetic in every vector; `mlgoto`; `mlgotoretail` generated/ only) and ported (`tools/mm2/rules13.ts`, game-rules §22). The engine runs the room in a 'control' mode (`ctlKey` / `ctlWait`; the words are read from the user's executable at run time, never written anywhere), every screen change goes through the loader, and the water hazard waits for its key. Open: the roster read back on a time out, in-battle sheet / options (`mm2-remake-battle-screens`), a full play audit.
- **MM2 sound and battle sub-screens (2026-12-04):** MM2 has no sample bank and never writes Paula's registers: sounds and the title tune are note scripts played through audio.device on a 1 KB wave the game computes at start-up. The audio start-up CODE+0x7070 / 0x766E, the player CODE+0x6FB8 and the tune OVL+0x2AC0 mode 0 are harnessed as request streams (`rules_oracle/rules16.py`; retail runs committed as hashes only) and ported (`tools/mm2/rules14.ts`); `remake/sound.ts` (`Mm2Sound`, `Mm2Mixer`) plays them on `ShellAudio.stream`. The battle menu's sheet CODE+0x907A (quick reference, spell book) and options CODE+0x13CCE run whole (`rules15.ts`); option 3 is the encounter difficulty A4-31150. Corrections: opcode 0x1D's CODE+0x6798 is a timed wait; the text routine restores the fill pen after Text(). game-rules §23. Open: `mm2-remake-sound-battle`, `mm2-remake-sheet-explore`, `mm2-remake-sound-edges`.
- **MM1 remake round 5 (2026-12-04):** the death screen `alldead` 0x6555 runs from the image (Enter via `mygetch` 0x349, then main menu -> inn; harness `rtdead`); a new game starts at the main menu (`?mm1start=town` = old start). Timed delays (`machdelay` / `delay` / `dl1` / `delayt`) become frames with their unit counts, played back by `tools/mm-classic/mm1/presenter.ts` (2 ms a unit, hyp; `?delays=`). Stub set 5 runs `clear7` / `backview` for real (harness `rtview5`; older vectors replay with set 4). `loadnext` ends in `resfrinn` (correction, game-rules §11.4). Non-town starts from the event table's arrivals (`tools/mm1/starts.ts`). Play audit: `docs/mm1/remake-audit-2026-12.md`. Open: `mm1-remake-delay-clock`, `mm1-remake-typeahead`.
- **MM2 play audit (2026-12-04):** an end-to-end browser pass of the shell is in `docs/mm2/remake-audit-2026-12.md` ("Play audit"; `window.__mm2Shell` for state). Fixed: a new round plays up to its first menu question (`openRound`); party death is the game-over routine CODE+0x5376 -> 0x14106 (code: counter, window, sound 7, Enter, home town, the roster read back from `Mm2State.disk` = the last roster save, the inn), also used by the control room's time-out; a screen change clears old event text; the typed-number line echoes. Open: the services' own text (`mm2-remake-service-text`), explore C/D/E/Q (`mm2-remake-explore-commands`), main-loop messages, set-10 wandering check (`mm2-wander-set10-check`), the 3D view's sky/ground.
- **MM2 own screens on a 68000 interpreter (2026-12-05):** the town services of opcode 0x0E (`pic*`) and the explore commands C D E M Q / digit (`exp*`) are harnessed whole with only the OS stubbed (window and text layers are the game's code, str.dat synthetic, both pages hashed at every key wait; `rules_oracle/rules17.py`, game-rules §24). The remake runs these routines at run time on its own original 68000 interpreter (`tools/mm2/m68k.ts`, `cpu.ts`, `remake/screenrun.ts`), which reproduces every vector (`__tests__/rules16.test.ts`). Service waits draw from the user's executable (`SvcWait.gfx`; the tavern plays), explore commands run in a `command` mode (`cmdKey`), the blocked-step / hazard message line is drawn (`view().line`). Open: `mm2-remake-explore-hostcalls`, `mm2-remake-mkey`, `mm2-remake-message-callers`, `mm2-remake-sound-battle`.
- **MM2 view, battle sounds and explore host calls (2026-12-05):** the 3D view is the game's own view redraw CODE+0x53A0 run on the 68000 interpreter (`viewPicture`, Unicorn unit `rules18.py` `view3d`, game-rules §25.4); its clip blits are painted from the user's `.32` files (`tools/mm-classic/mm2/view3d.ts`; the walker is only a fallback). The battle ports call `sound-calls.ts` `soundCall` at the game's sound points, checked against the game's code on the interpreter over 21,900 battle vectors (`__tests__/rules18.test.ts`). Explore routines' map-loader calls run the verified loader (census: no fight or roster save reachable, §25.1); search and rest draw the game's message line; M (CODE+0x223A) is the auto-map. Open: per-clip palettes (hyp), monsters in the scene, M's key in original mode, the party lines' current HP.
- **MM2 and MM1 polish (2026-12-05):** MM2 (game-rules §26): the party line prints current HP only (+0x5E); M is the auto-map in original mode (debug encounter on F6); the view redraw CODE+0x53A0 draws no monster, the encounter picture is the key reader's 96x96 box at (64,40), (16,20) in battle (0x3266 -> 0x23C8C, on the interpreter); one screen palette is live, the map loader's last picture plus colours 0-17 from an encounter's `.anm` (`Mm2State.scrPal`). MM1 (game-rules §12): `mach_set_` / `machdelay` run on the interpreter (`tools/mm1/remake/delay-clock.ts`), unit ~1.8 ms on a reference PC/XT (hyp for the DOS poll's share); a key during a game delay ends that delay only and is dropped. Open: `mm2-battle-view-box`, `mm2-panel-palette`, `mm1-remake-slide-hold`.
- **MM2 remaster mode (2026-12-05, design phase A2 round 1):** optional, off by default (`?mmui=remaster`, title store `mmui`, F9 or the on-screen switch). `tools/mm-classic/remaster/` holds the draw-op scene, hit regions, original vector icons, canvas and Node raster back ends; `tools/mm-classic/mm2/remaster.ts` composes a 960x600 mouse-first screen (the game's 3D view at 3x with clickable thirds, movement pad, command buttons, party cards, message log, tooltips, a character sheet with item icons by the game's equip classes; drags send the game's own keys). Other modes show the original frame at 2x with buttons for the listed actions; the original surface runs unchanged inside on its own canvas. Every region is an action the adapter lists at that moment (`remaster.test.ts`: null controls, click/key byte parity). Open: automap, tweens, a battle layout, spells, trade/use/cast drags, a browser check of the canvas back end (`mm-classic-remaster` in `docs/mm2/TODO.md`).
- **MM2 remaster round 2 (2026-12-05):** encounter and battle are a remaster layout (`tools/mm-classic/mm2/remaster-battle.ts`): the game's encounter box at 3x, monster rows = target letters, party cards = member digits at the cast/position prompts, the actor's items at the use prompt, listed actions as buttons; the menu's sheet/book/options/protection stay the 2x frame. The cast level prompt shows the caster's book (one click = the picker's level and spell digits; no spell names, remake labels plus `spells.dat` data). Automap panel from the game's marks A4-20300 (`remaster-map.ts`, `view().automap`; nothing is marked without the skill the redraw checks). View-only step/turn tweens (`mmtween`, `?tweens=0`). Engine additions are view only (`spellCap`, `spellTable`, `battle.keyLog`, `automap`). Clicks = keys byte for byte for a battle and a cast; tweens on/off same bytes. Browser check passed (shell `?launch=mm2&mmui=remaster`). Open: sheet trade/use/cast flows, battle sub-screens, spell names from the executable, monster max HP.
- **MM1 remaster mode (2026-12-05, design phase C2 round 1, EGA art only):** optional, off by default (`?mmui=remaster`, title store `mmui`, F9; prefs shared with MM2 in `tools/mm-classic/remaster/prefs.ts`). `tools/mm-classic/mm1/remaster.ts` composes MM2's 960x600 layout: the game's EGA view window at 2.6x with clickable thirds, movement pad, the game's command list as buttons, party cards, encounter menu, battle rows (target letters) beside the game's battle screen with the options it offers, a sheet with item icons and drags (E + letter / R + digit / D + letter); every other screen is the 2x frame with its offered keys clickable. No engine change: item/monster names, current character, option letters and sheet waits are read from the running image (`remaster-data.ts`); screen text is read back with the game's own font (`screen-text.ts`). A click re-checks its region against a fresh compose (the MM1 adapter lists every key at every wait). Shared widgets and pointer core: `tools/mm-classic/remaster/widgets.ts`. Tests `mm1/remaster.test.ts` (region contract, null controls, clicks = keys). Open: `mm1-remaster-mm2-art`, `mm1-remaster-polish`.
- **MM classic remaster polish (2026-12-05, r3):** tweens are shared (`tools/mm-classic/remaster/tween.ts`, `mmtween` / `?tweens=`), MM1 has them; MM2's pointer is on the shared `PointerCore`. MM2's explore sheet lays out its follow-up questions from the routine's key wait, read off the routine on the 68000 interpreter (`mm2/sheet-wait.ts`, view only; sites in docs/mm-classic-ui-design.md section 8): trade by dragging a backpack item onto a member card, use by item rows, cast by the book, as guarded `plan:` key plans (`mm2/remaster-sheet.ts`; each key only at its question). MM2's battle sheet / book / quick reference / options and MM1's battle member sheet / quick reference are remaster screens. Spell names: none (MM2 labels spells by level and number itself; MM1 has no table). Found: `mm2-remake-cmd-line` (the sheet's gold/gems/food trade waits for a typed amount the `command` mode cannot answer).
- **MM2 typed amounts (2026-12-05):** the typed-number reader CODE+0x3EE0 runs as the game's code (game-rules §27; `rules19.py` `numline` / `exptrade`, the interpreter reproduces every vector; `cpu.ts` `numReal`, `numline.ts` model). The 'command' mode runs it, so the sheet's trade of gold / gems / food takes digits, Backspace, Enter and Esc as ordinary `cmdKey`s, replayed and saved (`view().command.amount`); only the trade reaches it from the explore commands. Remaster trade: an amount pad of guarded `plan:<key>@amount` steps. `view().command.party` after a restore is rebuilt by a view-only replay (`cmdWaitOf`). Open: bribe (0x12C6E, hyp) and service 126 still use the host-answered line.
- **MM classic fuzz audit (2026-12-05):** `tools/mm-classic/fuzz.ts` (`npx tsx tools/mm-classic/fuzz.ts mm1|mm2|both --seed N --steps N [--minimize]`; test `fuzz.test.ts`) drives MM1/MM2 through the adapters' listed actions and reports stuck waits, exceptions, save/load drift and remaster regions naming unlisted actions, each with a seed + action-list repro; it never types words (control room, copy protection, DEMON left by Esc). Fixed (MM2): front roster keys; an event's typed line; the hang after a fight a member ran from (`retreat` CODE+0x11646 ported, code, plus the loop head's party-dead test before explore commands); bribe 0 returns to the menu. The bribe amount (CODE+0x13004) and service 126's x/y (CODE+0xD576) run the reader CODE+0x3EE0 on the interpreter (`promptKey`, raw `svcKey`; old saves load). game-rules §28; audits in `docs/mm{1,2}/remake-audit-2026-12.md` "Fuzz audit". Open: `mm2-fuzz-fled-party` (harness retreat).
- **MM2 pass 18 (2026-12-05):** `retreat` CODE+0x11646, the melee hit's application `applyHit` CODE+0xFF42, the game-over routine CODE+0x5376 -> 0x14106 (text layer real, picture at the key wait), monster spell verbs 9, 11-14, 29 and the `special` leaf CODE+0x1042C are harnessed whole (`rules_oracle/rules20.py`, `tools/mm2/rules16.ts`, `__tests__/rules20.test.ts`, game-rules §29); every vector reproduced on the 68000 interpreter. The engine runs `retreat` on the interpreter (`screenrun.ts` `runRoutine`) and draws the game-over window from the routine (`gameOverGfx`). Fixed: verb draw on ranged hits, 0-damage hits, missing protection halvings, save flags written to globals; the six verbs take effect. Open: sound 2 at fight start, door trap damage wiring, per-clip palettes, control room clock.
- **MM1 remake pass 6 (2026-12-05):** explore keys start at the main loop's key wait 0x4CD9 (`wait_` -> `inwait` from the image; refused steps print and re-run `stclr`, rest's Y/N is the player's, the ageing hang 0x7100 = game over); `loadmaze` runs from the image with only `readmaze_` / `ovloader_` stubbed. Stub set 6 runs `wait_` 0x4582 from the image: it reseeds the RNG at every key from its poll counter (0x45B9) and upper-cases a..z (every older stub skipped both); `Mm1Cmd` keys carry `polls` (shell real time, hyp; else a seeded stand-in); old saves replay with set 5. Harness `rtexplore` / `rtname` (`rules_oracle/units_explore.py`), `world-image.test.ts` (ports equal the image). Creation's name line checked (Backspace clears the name; 0x20..0x7A; 15 chars), adapter punctuation; victory pause 8960 polls (code); slide hold 123 units (hyp); food census closes 'food outside rest' (game-rules §13). Open: `mm1-remake-sound`, `mm1-ovr-code` (29 gated handlers), trap variants outside the chest.
- **MM1 sound (2026-12-05):** the PC-speaker player runs from the image (`dosound` 0x1AD6 / `noises` 0x1AB3 / `Sound_` 0x187A / `Noteoff_` 0x197B, INT 8 handler 0x18ED); the interpreter delivers the timer interrupt from a clock (`x86.ts` `X86Timer`; harness `rules_oracle/units_sound.py`: `sound` synthetic tables committed whole, `sndretail` the game's tables as hashes; game-rules §14). A tick is 262,144 reference PC/XT clocks (code + hardware); 25 clocks per instruction and 1,795 per poll are hyp. Each command's speaker writes plus the tail of a playing sound go to `Mm1State.sound`, played by `tools/mm1/remake/speaker.ts` on `ShellAudio.stream` (original and remaster). Flag waits are frames (`'sound'`, `'soundwait'`). Correction: the battle won waits for the playing sound before the victory tune, which plays during the pause. Open: `mm1-remake-sound-edges` (key during dosound's wait, mute keys untested, title tune).
- **MM classic browser audit (2026-12-05):** MM1/MM2, original and remaster, played in headless Chromium (walk, sheet item and gold ops, typed amounts, bribe, service 126, battles and sub-screens, retreat -> game over, services, save/reload/load, MM1 creation, sound reaching `ShellAudio.stream`); no console errors, keys 20-200 ms. Fixed: the shell forwards the typed character in an optional `SurfaceKey.key` (MM1 `punctCode`, MM2 `frontKey`); MM2 `endBattle` runs `retreat` before the party-dead test when the last able member ran; the remaster's bribe label; event log text in both titles; an MM1 remaster label. Open: `mm2-remaster-front-clicks` (mouse-only player stuck on the roster screen), `mm2-all-fled-check`, `mm1-remake-log-noise`. Audits: `docs/mm{1,2}/remake-audit-2026-12.md` "Browser audit 2026-12-05".
- **MM classic audit follow-ups (2026-12-05):** MM2 remaster r4: the front end (title, text pages, roster, viewer, creation, the inn's roster after a game over) and the control room are the frame at 2x with the keys each screen offers, read off its cells in the game's notation (`tools/mm-classic/mm2/remaster-front.ts`), plus roster rows and an on-screen keyboard. `fuzz.ts --mouse` checks mouse-only reachability (MM2 3,668 waits, MM1 1,001, 0 dead after one MM1 fix: battle option buttons only at the option line 0x980C). MM1: the shell log groups pieces into screen lines (`Mm1LogLines`); a key in `dosound`'s wait drops the new sound and is kept (game-rules 14.6, `PcSpeaker.drop`); a key ending a delay does not cut the sound (code); V and Ctrl+A under test. Open: MM1 title tune, `mm2-all-fled-check` (needs the real game).
- **MM1 pass 7 (2026-12-05):** the 29 handlers with unreached code are listed with their gates (game-rules §15) and recorded whole from the image with the gates opened (`rules_oracle/units_gates.py` `rtgate`; rare rolls steered by a model of `random` 0x451B / reseed 0x45B9). Typed words and CAVE8's combination: wrong path only, made-up input; the right path is code grade and never run. Door traps (bash / pick lock -> `trap` 0x3749 -> effect 0x3D65) are `rttrap`; no other trap outside the chest exists. Vectors carry a checkpoint per key wait and no retail bytes: `ri`/`rih` are refilled from the user's files by the shared replay `__tests__/rt-replay.ts`. Fixed: `record`'s letter-run synthesis had rewritten dispatcher tables (`nosyn`). Open: `mm1-vector-word-byte`.
- **MM1 vector scrub (2026-12-05):** no committed MM1 vector holds a byte of the user's files. `tools/mm1/rules_oracle/scrub_vectors.py` (run by `gen_vectors.sh`) replaces retail init bytes with `ri` / `rih` / `rs`, executed code snippets with `rc` / `rch`, drops zero file-layer `wpre` and the `ovcell` DEMON-gate runs. Tests refill from data/ (`tools/mm1/__tests__/retail.ts`, `vectors.ts` `load`) and skip without it (`MM1_NO_DATA=1` / `MM1_COMMITTED=1` to check). `__tests__/vector-scrub.test.ts` guards the typed-word / letter / combination data addresses (game-rules 15.5). New MM1 units must go through the scrub. Git history still holds the earlier files.
- **MM1 on the MM2 engine, rebalanced (2026-12-05, design):** optional non-canonical mode wanted by the user (events rewritten as MM2-style scripts by an automatic translator, MM1 difficulty matched per area, MM2's 8 classes, MM2 art through a user-reviewed table). `docs/mm1-on-mm2/design.md`, TODO `docs/mm1-on-mm2/TODO.md` (`m1m2-*`). A world builder (`tools/mm1-on-mm2/`) turns the user's MM1 files into MM2-shaped buffers at load (map, attrib from `getod` bytes, monsters, items, an `event.dat`-layout file; MM1 screen n = engine screen n); MM2's rules run unchanged. Handlers are translated to MM2 opcodes plus extension calls `0D x` (x >= 0x80), graded by a differential check (x86 vs rules7 via a state bridge); gates run by reference on the user's overlay (`X86_GATE`), never decoded. Text/art/data from the user's files only. Needs optional hooks H1-H4 in `tools/mm2/remake/engine.ts`. Probes in `tools/mm1-on-mm2/probes/`.
- **MM1 on MM2, round R1 (world, 2026-12-05):** `tools/mm1-on-mm2/world.ts` builds MM1's 55 screens as an MM2 world in memory (map, attrib from getod, area ranges, town starts, door locks, special cells, hybrid overland = MM2 terrain + skills + remake-only solid edge). Gates come from the reachability report (`npx tsx tools/mm1-on-mm2/reach-report.ts` -> build/m1m2-reach/); the user opens gated regions in `tables/overland.ts` `OPEN_GATES`. MM2 engine hooks: optional `Mm2World.ext.onScreen` (H4) and `ext.blocked` (solid edge; only adds a refusal). Parity vs MM1 `Step`: 71,680 indoor + 40,960 overland steps, 0 differences; 459 edge crossings. Dev shell entry `mm1-on-mm2` (both titles' files; MM1 EGA walker view). Corrections: MM2 collision bit 0x02 is antimagic; door trap is getod(0x30). Next: R2 translator core.
- **MM1 on MM2 R2 (2026-12-05):** event translator core in `tools/mm1-on-mm2/translate/` (decoder checked against `x86.ts`, path-forking lifter, emitter to MM2 opcodes plus remake-only `0D x>=0x80` extension calls, event-file builder copying text from the user's overlays at load) and `ext.ts`. MM2 engine hooks H1 (`ext.call`) and H2 (`ext.initState`, `Mm2State.ext`, kept in event snapshots and saves). 304 of 609 handlers translated, all `same` in the differential (`translate/diff.ts`, MM1 dispatcher on x86.ts vs rules7, null controls); the rest log and do nothing; gates never lifted. Open: fixed fights, member fields / party loops (gold, gems, food), pending `inwait` commands, sound map (`m1m2-*`).
- **MM1 on MM2 R3 (2026-12-05):** the translator covers 522 of 598 non-gate handlers (521 graded `same` over 3,352 differential runs, plus the ending override) and runs the 11 gate handlers by reference. Fixed fights emit opcode 0x12 with provisional ids (`tables/monsters.ts`); member fields go through `tables/fields.ts` with expression values (`translate/expr.ts`); the lifter merges rejoining branch arms; extension tables are paged and batched. The search key becomes MM2's search after the event (chest bytes fill the found buffer); sounds via `tables/sounds.ts`. Gates: XGATE (`gate-run.ts`) feeds the player's keys to the original overlay on the MM1 interpreter and reads back only whether the completion address was reached; tests use wrong paths only, plus a guard. The ending is ASTRAL f5ea with XP `floor(500000 x need2(11) / 656000)`. Spec: docs/mm1-on-mm2/design.md §8 R3 note. Open: statue, mykbhit, getinfo, DEMON, gate texts (`m1m2-lift-rest`).
- **MM1 on MM2 R4 (2026-12-05):** content. MM1's monsters sit at tier = level, record = index (`tables/monsters.ts`, `content.ts`; level-10 copies fill MM1's empty slots, 0xE0 mirrors record 0; byte 0x14 = attacks/uses corrects design 4.1). MM1's items go into MM2's class ranges (`tables/items.ts`, generated by `gen-items.ts`); the 21 that don't fit are folded onto MM2 instance flags (enchantment, alignment tag, cursed) because MM2's code takes a byte item id; the user's 'extend beyond 256' needs rule/engine changes (open, asked). The bridge is exact (item (id, flags) pairs, condition bijection; differential unchanged at 522 of 598). `town.ts` rewrites blacksmith, temple, food, loot, Fly and Nature's Gate rows (correction: MM2 halls have no level limit). `translate/services.ts` adds an invented guild and mountaineering/pathfinding teachers beside each inn (MM2 opcodes, own texts; 14 of 15). New game: empty roster, MM2 front end into Sorpigal; saves carry a world fingerprint. No engine change. Open: `m1m2-fight-topup`, balance (R5), art (R6).
- **MM1 on MM2 R5 (balance, 2026-12-05):** `tools/mm1-on-mm2/balance/` drives both titles' own fight code with matched parties (own training and equip, same shop gear and level, attack-only policy, shared seeds; MM1 `encGen` -> `Surprise` -> `combatInit` -> `CombatLoop` -> `victory`, MM2 engine encounter -> `round`). `balance/fit.ts` (by hand, ~13 min) fits regularised HP / damage / AC factors and an XP factor per band plus per-area limit / ceiling / floor knobs; a scripted walk sets the wander byte; set-10 sectors get extra one-time fight squares. Output: integer-only `tables/balance.ts` (read by `content.ts`, `world.ts` `BuildOption.balance`; `IDENTITY` = R4 world), report in `build/m1m2-balance/`. Win-rate gap 0.22 -> 0.09, HP lost 0.17 -> 0.14, but only 6 of 55 areas in tolerance (design §8 R5). Open: `m1m2-balance-cast`, `m1m2-fight-topup`.
- **MM1 on MM2 R4b, items past 256 (2026-12-05):** the user chose to extend MM2's item table. MM1's 21 overflow items own records 256..276 through an optional engine item page (H6 `Mm2World.xitems`), keyed by the (id, instance flags) pair the game already moves together (flags byte = page; byte ids stay in MM2's class ranges; R4's pairs unchanged, so the bridge and the 522/522 differential are unchanged). Census of the user's CODE: 17 items.dat record reads (`MULU 20` + `LEA A4-16126`); 11 paged (TS ports via rules-mem `itemRecAt`, interpreter via `M68k.hooks` + cpu.ts `ITEM_SITES`), 6 flagless (loot roll, service item, quests) keep MM2's record. Absent hook = MM2 unchanged. Gaps (loot pair collision, flag rewrites re-key, shop list 2, id-only event scans): design.md §8 R4b, TODO `m1m2-items-gaps`. World build 5. Skill teachers are in Sorpigal only (user's choice); a guild door beside every inn.
- **MM1 on MM2 R6 (art, 2026-12-05):** `tools/mm1-on-mm2/tables/art.ts` is the MM1 -> MM2 picture table (69 MM1 monster-picture rows, 5 area-kind rows; integers and booleans only, no string literal), candidates ranked by structure never names (R4's monster conversion vs MM2 records; wall sets by area kind and matching `.32` clip layouts; `art.ts`). `npm run m1m2:art-review` writes the gitignored sheet `build/m1m2-art/index.html` (MM1 pictures from the game's own `monstpix` / `draw` on the MM1 interpreter, MM2 from `NN.anm` frame 0 and `viewPicture` with the wall set swapped); the user's picks file goes back through `art-apply.ts`. `view.ts` draws MM2 art only for reviewed rows (`gate`), else MM1 EGA, encounter picture included. Monster byte 0x15 is never drawn: art is presentation only, saves unaffected. Open: `m1m2-art-review` (the user), `m1m2-art-more`, `m1m2-water-slots`.
- **MM1 on MM2 R5b (casting policy, 2026-12-05):** `tools/mm1-on-mm2/balance/policy.ts` decides once a round for both titles (run under 25% party HP, heal under 40%, best affordable damage spell when the fight is hard, else attack), sent as MM1 cast-menu keys and MM2 `cast` / `run` orders; MM1 casters get max SP from the rest's `maxSp` (R5 had creation SP); the MM2 book holds every spell of the caster's levels; speed is fitted; N/B variant measured. Refit (`balance/fit.ts`, by hand, ~31 min): 7 of 55 in tolerance, win gap 0.09, HP gap 0.13. Structural limit: MM1's generator scales the group to the party and MM2's does not, and MM2 parties have about twice the HP, so per-band factors fit one level per area; options a-e in design §8 R5b, TODO `m1m2-balance-scaling`. Found: two hangs in the MM2 engine's `round` order path (target re-sent until accepted; places shuffled by verb `v141B`), TODO `m1m2-order-target`. No engine or rule change.
- **MM1 on MM2 R5c (balance scaling, 2026-12-06):** correction to R5b. MM2's generator does scale the group to the party (game-rules 10.1 / 4.8: groups are added until the tier sum reaches party power = max HP / 8 by difficulty A4-31150; the tier window rises with half the highest level). What made it level-flat were R5 / R5b's own monster-limit knobs of 2..6. `balance/fit.ts` now scores each area over a level grid (`--grid`), keeps limit / ceiling / floor as loose bounds around MM1's getod 0x22 / 0x21 / 0x2F (limit never below 8), and fits the difficulty byte. `BalanceTable.difficulty` goes through `M1m2World.difficulty` to the shell entry's new game; no rule or engine change. Committed run: difficulty 0. Over 385 area x level cells the win gap goes 0.161 -> 0.122, the signed bias -0.085 -> 0.000, and in-tolerance cells 57 -> 60; the HP gap (MM2's ~2x HP) and the top areas stay open (design §8 R5c note, TODO `m1m2-balance-scaling`).
- **MM2 round orders (2026-12-06):** the remake's `round` shortcut now gives each order to the character it was meant for (party table A4-31082 at the command), not to whoever holds the place, so monster verb `v141B` and runners no longer move orders. A group letter past `pickGroup`'s range is answered with the prompt's last letter, and any spell prompt is answered at most 4 times, then Esc (the game's own cancel: nothing charged). Engine layer only (`playRound` / `orderFeedTest`, `tools/mm2/remake/orders.test.ts`); rules and `battleKey` unchanged; the balance sim's workarounds stay until the next refit (`m1m2-order-target`).
- **MM1 on MM2 R5d / R5e (2026-12-06):** new games start at MM2's normal difficulty 2 (user's choice; refit `--diff 2`, MM2 about 10 points harder on wins, HP-lost gap nearly closed). Training halls follow MM1's progression (Sorpigal 1/2 x1, Portsmith and Algary 2/3 x2, Erliquin 3/4 x3, Dusk full x5): the world builder permutes the user's own hallMul/hallDiv words (A4-25838 / -25828, rows 0..4) in its image, no rule change (`hp-option.ts`; `halls: 'mm2'` = R5d; world build 6). A player HP-per-level setting (Normal / 75% / 50%, half up, never below 1) runs through optional engine hook H7 `ext.trainHp`, saved in the extension state (older states load as Normal); F7 at the title or `?m1m2hp=`. A 385-cell measurement: halls and the setting move the HP-lost gap only; the win gap is at L1-L6 (design.md §8 R5d / R5e notes).
- **MM1 on MM2 R5f (2026-12-06):** the low-level gap (MM2 25-31 points under MM1 at L1-L6) came from MM2's generator: the tier-base row at A4-28608 puts difficulty 2 about 1.4 tiers above MM1's window, and the max-HP/8 budget is three times MM1's at L1. The world shifts its tier-base row by -2 (data image, no hook) and caps the monster limit by party level through optional engine hook H8 `encounterLimit` (absent = MM2 unchanged; user-approved); refit at difficulty 2, world build 7. Over 385 cells: L1-L6 win gap 10-12 points, cells in tolerance 61 -> 83, L9-L20 held (design.md §8 R5f, TODO `m1m2-balance-low`).
- **MM1 on MM2 R7 play audit (2026-12-06):** `docs/mm1-on-mm2/play-audit-2026-12.md`. Fixed: the shell crashed at load for every title (`town.ts` imported a Node exporter; `__tests__/play-audit.test.ts` now guards the shell's import graph against Node built-ins), the shell's 64-file fetch cap (`tools/remake/detect.ts` `MAX_FETCHES` 256), Enter at game over (`keys.ts`), and 139 weapon-immune monsters (MM1 resist bit 2 had become MM2 mres bit 2; world build 8, refit pending `m1m2-balance-refit-immune`). Fuzzer `npx tsx tools/mm1-on-mm2/fuzzer.ts`; state hooks `window.__m1m2Shell`. Open: `m1m2-play-screen` (text only in the log), `m1m2-gate-exit` (CAVE7 f4dd never ends on a wrong path), `m1m2-start-kit`.
- **MM1 on MM2 R8 (2026-12-07):** the mode plays on MM2's original-mode screen (`tools/mm-classic/mm2/view.ts` optional `Mm2OriginalHooks`: MM1's EGA view in the 3D window, MM1's monster picture in the box; M = auto-map). Esc leaves a by-reference gate that keeps asking (`gate-run.ts` `escExit`, no match). New characters start with the gold of MM2's pre-made roster slot 0, read at load, through optional engine hook H9 `afterFront` (design.md §8 R8). Open: `m1m2-roster-towns`, `m1m2-gate-text`.
- **MM1 NES and art review R6b (2026-12-07):** MM1 NES ROM decoded (`tools/mm1/nes/`, spec `docs/mm1/nes/data-structure.md`): MMC3 CHR-ROM pictures, plain custom-charset text, monster/item/area tables, mazes, first-person view by the game's own routine on a 6502 harness. The MM1-on-MM2 art table (format 2) offers NES art beside MM1 EGA and MM2 (picks `nes<id>` / `nes`); `view.ts` draws it from the user's ROM with EGA fallback; the sheet also writes `review-standalone.html` (design.md §8 R6b).
- **Original code at run time (rule, 2026-12-08):** reimplementation is the target; interpreters and harnesses (`m68k.ts`/`cpu.ts`, `x86.ts`, 6502/65816 cores, Unicorn, musashi) are test oracles, not the shipped engine. Run-time use in the browser path only as a listed, justified, temporary exception with a TODO id in `docs/remake-runtime-interpreter-inventory.md` (rule in `docs/remake-architecture.md`); new work must not add one without an entry. Other platforms' art is extracted by offline tooling into gitignored `public/assets/`, never at load or in play. Inventory: BC 0, W6 0, MM2 10 (`rt-port-mm2-*`, phases M1-M5), MM1-on-MM2 6 (`rt-port-m1m2-*`), MM1 5 (`rt-port-mm1-*`).
- **MM2 without original code in play (2026-12-08):** phases M1-M5 of the run-time rule are done: retreat, typed reader, message lines, the text layer (`tools/mm2/textlayer.ts`), explore commands C D E M (`explore.ts`, `automap.ts`), the character sheet (`sheet.ts`), non-combat spells (`ncspells.ts`), the 21 service screens (`services.ts`, `svc-*.ts`) and the 3D view (`viewdraw.ts`) are TypeScript ports, each equal to the routine on its vectors (view: every square/facing/light of the user's 60 screens, generated/ only). `tools/mm2/remake/runtime-guard.test.ts` `ALLOWED` is empty; `m68k.ts`/`cpu.ts`/`screenrun.ts` are oracle-only. Fixed on the way: the no-front-end start's pop-up pens, night views (WritePixel). Open: `mm2-view-dark-word`.
- **MM1 run-time ports, status at 2026-12-08 (handoff):** MM1's remake still runs original code through the x86 interpreter at X1 only (plus mm1-on-mm2 gate-run G1); guard `tools/mm1/remake/runtime-guard.test.ts` lists ['G1','X1'] and may only shrink. Retired: start-up / screen loads / arrival draw / EGA layer / battle-screen routines (`tools/mm1/screen.ts`, `screen-ports.ts`), sound = WAV clips from `npm run mm1:sound` (`remake/sound.ts`, gitignored `public/assets/mm1/dosega/sound/`; silent without them), the battle as a TS driver (`remake/battle-driver.ts`, `waitOf(st)`, replay-from-snapshot, sound clock by `battle-costs.ts` mean gap costs), the death screen (`remake/dead.ts`). Still X1: main loop (`wait_` 0x4582 / `inwait` and every explore handler), main menu, inn, creation, view all, town services, `stclr`, chest flow, the battle's sheet / protect / quick-reference / Ctrl+A / use-item sub-run, and the 598 + 11 special-cell handlers (P5). Next steps and the method (port `wait_` with exact instruction counts, then the `inwait` chain, smallest handler first) are in TODO `rt-port-mm1-mainloop`, `rt-port-mm1-overlays`, `rt-port-m1m2-*` (art extractor `m1m2:art-extract`, gates), and `docs/remake-runtime-interpreter-inventory.md`. MM2 and BC / W6 run no original code in play. Shared-UI ideas: `docs/remake-TODO.md` (`remake-view-3d`).
- **MM1 run-time ports P4/P5 (2026-12-13):** the main loop (`wait_` / `inwait`, explore keys, sheet and item commands), main menu, inn, creation, screen loads, chest, non-combat spells, town services, arrival and battle sub-screens are TS ports checked against the image command by command (`remake/mainloop.ts`, `explore-keys.ts`, `sheet*.ts`, `menu.ts`, `inn.ts`, `create.ts`, `chest.ts`, `cast.ts`, `services.ts`, ...). Special-cell handlers are committed generated TS (`remake/gen-handlers.ts` -> `remake/handlers/*.ts`, runtime `ovr-rt.ts`; texts and operands read from the user's overlays at run time; literal guard `handlers.test.ts`); 603 of 604 graded equal to the image (the last is a dead table entry; `npx tsx tools/mm1/remake/grade-handlers.ts [NAME,...]`, output generated/ only; explorer `ovr-explore.ts` phase 3 steers the RNG by a GF(2) solve). X1 (`special` 0xD2E on the interpreter) covers only the 7 gate entries + DEMON (by reference, never decoded; handlers run up to the gate exit).
- **MM1-on-MM2 art offline (2026-12-13, A1):** NES / SNES / JP art for reviewed rows comes only from `npm run m1m2:art-extract` (gitignored `public/assets/mm1-on-mm2/art/`, index + deduplicated frame sheets); `view.ts` loads the files (`art-assets.ts`), EGA without them; the console renderers live in tooling-only `art-console.ts`. Guard `tools/mm1-on-mm2/__tests__/art-assets.test.ts`: the only original code left in MM1 and MM1-on-MM2 play is the gates (X1 gates + DEMON, G1), by reference.
- **W6 character creation (2026-12-14, pass 8):** creation `LAB_123C` whole (pool, class gate, vitals `LAB_1203`, starting skills `LAB_11FC`, spells, items, the PCFILE write), the roster file header (slot flags 0/1/2) and party add / remove / position (`LAB_0410` / `LAB_0413` / `LAB_037C`) are harness-verified (`tools/wizardry6/oracle/chargen.py`, committed vectors synthetic only) and ported (`tools/wizardry6/chargen.ts`); the remake's new game starts in a 'create' mode (`start: 'stub'` = old party). game-rules §13. Open: `w6-party-ac`, equipping created characters, the screens (text HUD only).
- **W6 equipment (2026-12-14, pass 9):** the EQUIP command `LAB_15F5` with derived stats `LAB_15BC` (resists, strikes per hand, initiative, base armour +352..+359), candidate lists and item powers is harness-verified (`oracle/equip.py`, synthetic vectors) and ported (`tools/wizardry6/equip.ts`); party armour is the record's +352..+359 (struct +0x26 is spell-only: the old constant AC 5 is gone). Corrections: the +240 copy is item bytes 24..27 plus others; +425/+426 are strike maxima. The game never equips a new character. game-rules §14. Open: `w6-remake-equip`.
- **W6 play screen (2026-12-14, pass 10):** Bane's window system (priorities, cell ownership, deferred draw, borders, flush), the play-screen windows, member boxes `LAB_03D1` and the exploration command window `LAB_03C7` with its five click regions are harness-verified (`oracle/screen.py`, synthetic vectors + retail hashes) and ported (`tools/wizardry6/screen.ts`, shell `remake/screen-view.ts`); the walker viewport sits at (72,32). game-rules §15. Open: message text (`LAB_0052`), top strip `LAB_054D`, monsters, combat / roster / creation screens, options `LAB_0898`, palette capture (hyp).
- **W6 messages and top strip (2026-12-14, pass 11):** the message box `LAB_05B1` with its line printer `LAB_05A1` (control characters, centring, pages, pauses, key waits), the key wait `LAB_0595`, the row-18 lines and the top strip `LAB_054D` (six party-effect cels from mazedata.ega) are harness-verified (`oracle/screen2.py`) and ported (`tools/wizardry6/msgwin.ts`, `screen.ts`); the shell plays engine messages through them (`remake/msg-layer.ts`). game-rules §16; combat screen leads in §16.6.
- **W6 combat screen (2026-12-14, pass 12):** combat windows (`LAB_0AB5` set-up, `LAB_0C9F`, teardown `LAB_0A99`), the group list `LAB_0AC4` (in the right command window), the allies' view shrink `LAB_0ACD`, picture slots `LAB_098A` / `LAB_097E`, formation `LAB_0A69`, the scene list and frames `LAB_0A34`..`LAB_0A87`, the entry animation `LAB_0A89` and the cel drawer `LAB_0229` are harness-verified (`oracle/screen3.py`) and ported (`tools/wizardry6/combat-screen.ts`, shell `remake/combat-view.ts`, monsters from the user's MON*.PIC). game-rules §17. Open: the party order menu `LAB_0C05` and combat clicks, mid-fight arrivals, the rows word and frame rate (hyp).
- **W6 combat order menu (2026-12-14, pass 13):** the party's order menu `LAB_0C05` (initiative and attack rolls, options offered, key map A4-15180, click regions, attack-mode / parry / group / member pickers, backup, confirm) is harness-verified (`oracle/screen4.py`, key and click scripts) and ported (`tools/wizardry6/combat-menu.ts`, engine `menuKey` / `menuClick`, `remake/menu.ts`). Fix: `gameRound` now writes combat state back to the party records (`LAB_0DFE` -> `LAB_0D6A`) after party actions, party defenders and spell engines, so dead members stay dead. game-rules §18. Open: spell / item picks `LAB_0B92` / `LAB_0BE4` (`w6-remake-menu-picks`).
- **W6 spell and item picks (2026-12-14, pass 14):** the combat spell pick `LAB_0B92` (realm -> spell -> power; max power = level - spell level + 1, clamped 1..6; cost within the realm's points), the item pick `LAB_0BE4` and the blink `LAB_0AFA` are harness-verified (`oracle/screen5.py`) and ported (`tools/wizardry6/combat-picks.ts`); spell-table byte 4 is the target kind (1 member, 2 group). Out-of-combat casting `LAB_1D0D` uses its own picker `LAB_1CCB` (TODO `w6-remake-camp-cast`). game-rules §19.
- **W6 map entities (2026-12-14, pass 15):** entity kinds 2 (pusher / spinner), 8 (`LAB_05E0`), 9 (pits / hazards), 10 (wall changer), 11 (flag gate), 21 (gate), 22, 23 (feature changer), 24, 25 (fountain) and kind 3's after-step `LAB_1D52` are harness-verified (`oracle/entities2.py`, synthetic worlds) and ported (`tools/wizardry6/entities2.ts`); the engine rebuilds movement walls from the live maze block, places chests (kind 3 is a treasure spot), and has a fountain mode. Census and grades: game-rules §20. Open: puzzles 12 / 13 (never write answers), the NPC module `LAB_1811` (`w6-npc-module`; state 0x12 is wrongly played as a fight), the 3D view does not show wall edits.
- **W6 live view (2026-12-14, pass 16):** the view renderer `LAB_0554` reads only the pose, the level, the live maze block (-18462), the torch frame -11736 and the door-opening frame -11728 (byte census); the remake feeds the walker renderer live planes and frames (`tools/wizardry6/live-planes.ts`, `Wizardry6View.setLive`), equal to the renderer under Unicorn on 4,949 cases (`oracle.py live`, hashes only). Doors are always drawn closed; the door opening (TryMove CODE+0x11736) and the torch flip are played. Re-run `npm run w6:slots` (two door cels). game-rules §21.
- **W6 NPC module, round 1 (2026-12-14, pass 17):** state 0x12 runs `LAB_1811` (module map in game-rules §22): set-up `LAB_1A13` / stock roll `LAB_1A0D`, the meeting loop `LAB_19EB` and the 8-option menu `LAB_17BB` are harness-verified (`oracle/npc.py`) and ported (`tools/wizardry6/npc.ts`, engine 'npc' mode, `remake/npc-run.ts`); FIGHT -> state 10. Kind 5's operand is the NPC index; the after-action hostile roll is dead code. Next rounds: scripts `LAB_1848`, member pick, talk (made-up words only), trade / steal / spell / use, pictures.
- **W6 NPC module, round 2 (2026-12-14, pass 18):** the NPC script processor `LAB_1848` (all 45 cases; section-6 census: 39 used), the event triggers `LAB_18A5` (gift sum -8812) and the member pick `LAB_17D9` are harness-verified (`oracle/npc.py` `script` / `menu --pick`) and ported (`tools/wizardry6/npc-script.ts`, `npc.ts`); scripts run in meetings, moves and level changes follow. No script compares typed input (the keyword compare is the talk unit, round 3). game-rules §23.
- **W6 NPC talk (2026-12-14, pass 19):** the talk unit `LAB_1B35` (line reader `LAB_1781`, synonym pass, word classes, ten verbs, topic replies by question word, rumours, the word-wrap printer) and script case 6's question `LAB_1B2D` are harness-verified with synthetic tables and made-up words only (`oracle/npc_talk.py`; runs on the user's files hash only, words checked absent from the user's tables without printing) and ported (`tools/wizardry6/npc-talk.ts`). Never write keyword or reply text anywhere. game-rules §24. Next: trade / steal / spell / use, pictures.
- **W6 NPC trade (2026-12-14, pass 20):** the meeting's TRADE `LAB_19C9` (buy from the stock cache, sell with refusals, give gold / items), STEAL `LAB_19D5` (growing penalty A4-8804, caught -> event 10 and attitude drop), SPELL `LAB_1975` (pick `LAB_1908` = the combat pick with the meeting's keys) and USE `LAB_1972` with the 18 effects of `LAB_18BB` are harness-verified (`oracle/npc_trade.py`) and ported (`tools/wizardry6/npc-trade.ts`, `npc-magic.ts`). Frame buffers overflow on long texts (game-rules §25.4, not modelled). Open: NPC picture, greeting box, scene end (round 5).
- **W6 NPC scene (2026-12-14, pass 21):** the meeting has its own copy of the scene code (`LAB_1764` / `LAB_1709` / `LAB_170F` / `LAB_1724` / `LAB_1769` / `LAB_1774`); the picture and sound `LAB_194A`, the slides `LAB_1776`, the greeting box `LAB_17B4` and the pause `LAB_1796` are harness-verified (`oracle/npc_scene.py`) and ported (`tools/wizardry6/npc-scene.ts`, shell `remake/npc-view.ts`). `w6-npc-module` is done. Open: `w6-npc-scene-rng` (the scene's draws are on the shell's generator, not the meeting's), `w6-sound-player`.
- **W6 sound (2026-12-14, pass 22):** one audio.device request (`LAB_0174`); the player JT -32634 = CODE+0xc86 (setting byte A4-29902, alias slots, volume cap 63, rate 0x4000 - (w << 6), abort / skip-if-busy / block flags) and the loaders are harness-verified (`oracle/sound.py`) and ported (`tools/wizardry6/sound.ts`, shell `remake/sound.ts` on `ShellAudio`). Section 9 is the sound record; SOUND<NN>.SND is headerless unsigned 8-bit PCM. game-rules §27. Open: `w6-sound-combat-calls` (the round's own sound calls).
- **W6 round sounds and meeting generator (2026-12-14, pass 23):** the combat ports call `sound-calls.ts` at the game's sound / delay points (attack, weapon effects, status, spell damage, executor, round driver), equal to the game over all 414 combat vectors (`oracle/combat_sound.py`); fights play them timed by the delay word A4-18602 (= options byte A4-29901). The meeting's scene routines run in the engine on the meeting's generator (`npc-run.ts` `liveScene`; whole-meeting harness `npc_scene.py meeting`); an input already waiting costs no scene step. game-rules §28. Open: `w6-sound-combat-calls-2` (spell missiles, breath, item / hide / run, vanish).
- **W6 casting outside combat (2026-12-14, pass 24):** the options menu `LAB_0898` (code) sets state 0x13 / 0x14; the dispatcher `LAB_1DA6` runs cast `LAB_1F67` / use `LAB_1F42` with the camp member pick `LAB_1DC8`, the effect `LAB_1EA4`, the door spell `LAB_1E0A` and key items `LAB_1ECB`, harness-verified (`oracle/camp.py`) and ported (`tools/wizardry6/camp-magic.ts`, engine `camp` mode, `remake/camp-run.ts`, keys C / T). `LAB_1D0D` / `LAB_1CCB` are the chest menu's SPELL. game-rules §29. Open: `w6-options-menu`, `w6-wizard-eye`, `w6-chest-spell`.
- **W6 options menu (2026-12-14, pass 25):** the exploration options menu `LAB_0898` (list menu `LAB_07D2`, input wait `LAB_0798`, member pick `LAB_0768`, gate `LAB_081A`, DISK `LAB_0890`, configuration `LAB_082B`) is harness-verified (`oracle/options.py`) and ported (`tools/wizardry6/options-menu.ts`, engine `options` mode, region 4 / Return); SPELL / USE go to the camp mode, REST to `restParty`, the configuration block A4-30310 persists in the shell store. Open: search, open, order, review, save, line editor, rest screen (`w6-options-*`). game-rules §30.
- **W6 options menu II (2026-12-16, pass 26):** SEARCH `LAB_06D1`, OPEN `LAB_071B` (treasure spots, the locked-door screen `LAB_070D`), ORDER `LAB_07EF` and the force game `LAB_06DD` are harness-verified (`oracle/options2.py`, `combat6.py` `forcedoor`) and ported (`options-menu.ts`, `entities2.ts`, `thief.ts`); the engine's options mode runs them, and SEARCH drops the cached live planes when the maze changes. Open: review `LAB_1294`, save, line editor, rest screen (`w6-options-*`). game-rules §31.
- **W6 character sheet (2026-12-22, pass 27):** the options menu's REVIEW `LAB_1294` / `LAB_14FE` (sheet, command list, EQUIP, trade with the number line, examine, bag, combine, drop, view another member) is harness-verified (`oracle/sheet.py`) and ported (`tools/wizardry6/sheet.ts`). Open: spell, use, skill, edit, level-up windows `LAB_1705` (`w6-sheet-*`, `w6-levelup-screen`). game-rules §32.
- **W6 sheet SPELL / USE (2026-12-23, pass 28):** the sheet's cast `LAB_13F0` and use `LAB_142C` (they differ from camp casting: no fizzle roll, points taken first, no key-item check) are harness-verified and ported (`tools/wizardry6/sheet-magic.ts`), with examine identification; a shell fix stops the 3D view and top strip painting over full windows (`screen.ts` `owns`). Open: sheet SKILL `LAB_143E`, EDIT `LAB_14F6`, level-up windows. game-rules §33.
- **W6 sheet SKILL / EDIT and level-up (2026-12-23, pass 29):** the sheet's skill pages `LAB_143E`, EDIT `LAB_14F6` (rename, portrait, profession change) and the level-up screens `LAB_1705` are harness-verified (`oracle/sheet.py --train` / `--levels`) and ported (`sheet-skill.ts`, `sheet-edit.ts`, `levelup.ts`; engine `levelup` mode). Correction: the old automatic level-up gave only hit points, stamina, attributes and spell tier and skipped members with a condition (the game has no such check); without the user's class tables or messages the engine still applies that reduced form. When the screens open after a fight is the engine's choice (hyp). game-rules §34. Open: options save, drive-name editor, rest screen.
- **W6 party menu (2026-12-23, pass 30):** the game's party menu `LAB_043B` (add via the roster picker, review, remove, remove all, start / resume / training / quit, the animated picture and door opening) is harness-verified (`oracle/partymenu.py`) and ported (`party-menu.ts`, `remake/party-run.ts`); a new game starts on it. Training opens the old text creation screen (`w6-training-screens`, `w6-creation-screens`). The game's manual-lookup question before the first dungeon entry is not run and the remake asks nothing. Hyp: wait-loop and door timing. game-rules §35.
- **W6 roster maintenance (2026-12-23, pass 31):** state 0x10 `LAB_1285` (menu, view, delete, rename, portrait, the create name line and checks up to `LAB_123C`) is harness-verified (`oracle/training.py`) and ported (`training.ts`); the text roster screen and `trainingDone` are gone, creation itself is still text (`w6-creation-screens`). The walker page now always starts with the template party. game-rules §36.
- **W6 creation screens (2026-12-23, pass 32):** `LAB_123C` runs on the game's own screens (`oracle/creation.py` -> `creation-screens.ts`); the text creation and the `cgNew` / `cg` commands are gone, and all creation input is `menuKey` / `menuClick` (a queued second Enter used to reach the confirm step). Party menu, roster and creation are now all the game's screens. Hyp: karma roll speed. game-rules §37.
- **Remake UI phase 0 (2026-12-23):** `docs/remake-ui-design.md` (UI research and unified design; user likes the Eye of the Beholder arrangement; hidden information allowed only behind an assist switch; Black Crypt is the second adapter). Done: per-title assist switch, off by default (`?assist=`, view only; neither MM original shows monster HP), `touch-action` on the game picture only, a 100 / 125 / 150 % text size. Browser-checked (touch emulation; sheet drag by touch not tried). Open: `remake-assist-shell-log`.
- **W6 save / resume and rest screen (2026-12-23, pass 33):** the save `LAB_0870` and the party menu's resume `LAB_039E` (`oracle/savegame.py` -> `savegame.ts`; kept in the shell's title store, the user's files are never written) and the rest screen `LAB_0808` (`oracle/rest.py` -> `rest-screen.ts`) are harness-verified and ported. Resume restores no NPC state (the file holds none). Correction: "leave" returns to the party menu. The manual-lookup question before resume is not run. The drive-name editor is not ported (no use with shell storage). game-rules §38-39. Open: the chest screen and its SPELL (`w6-chest-spell`).
- **W6 chest screen and spell (2026-12-23, pass 34):** the chest screen (menu, member pick, inspect, disarm, open, trap effects) and its SPELL `LAB_1D0D` / `LAB_1CCB` are harness-verified (`oracle/chest.py`) and ported (`chest-screen.ts`, engine chest mode takes `menuKey` / `menuClick`; the `chestInspect` / `chestDisarm` / `chestOpen` / `chestLeave` commands are gone). Confirmed: opening always springs the trap; cancelling a single-target spell's member pick still charges it and runs it on member -1. Pause pass time is hyp; the after-fight entry `LAB_1DA1` is not wired. game-rules §40. Open: `w6-delay-word`.
- **W6 victory, treasure and round end (2026-12-23, pass 35):** the module `LAB_1B3A` after a won fight (state 0xf) and at a treasure spot (0x15) (victory line, XP split, chest, a spot's after-step, found items / gold, the hand-out screen `LAB_1D2D`, then the level-up) and the round-end chain `LAB_0AB0` are harness-verified (`oracle/victory.py`, `roundend.py`) and ported (`victory.ts`, `round-end.ts`); the text loot mode and `take` / `takeAll` / `leaveLoot` are gone, saves are v3 (older ones convert). Corrections: `LAB_0AB0` runs after every round (poison, regeneration, decay, regrouping are per round), the level-up comes after the loot (code), leaving the chest forfeits everything, the found list's number is weight. The pause word A4-18604 is 16 from a new game on. XP and items are written when the screen ends. game-rules §41-42. Open: `w6-sound-combat-calls-2`, `w6-round-lines`.
- **W6 wizard-eye map and puzzles (2026-12-23, pass 36):** WIZARD EYE's map `LAB_1E58` (`oracle/eye.py` -> `wizard-eye.ts`; camp cast only) and the puzzle entity kinds 12 `LAB_0674` (picks from a list) and 13 `LAB_068C` (typed line) (`oracle/puzzle.py`, synthetic worlds and made-up text only -> `puzzles.ts`, `remake/puzzle-run.ts`, engine `puzzle` mode: the cell scan stops at the slot and resumes behind it) are harness-verified and ported; all 25 entity kinds are done. The right answers are the user's message data, compared in memory inside `puzzles.ts`; never put them in an event, view, save, log, test or doc, and never add a retail mode to `puzzle.py`. game-rules §43-44.
- **W6 round sounds complete (2026-12-23, pass 37):** every sound and delay call of a combat round (spell and missile animations, breath, items, hide, run, swap, equip, summon, clouds, vanish) is made by the ports with the scene step it falls on (`sound-calls.ts` `SceneClock`; `oracle/combat_sound2.py`, `sound-clock-*-vectors.json`); a click or Return ends the delay under way (code); 20 ms a step is hyp. Fixed: the combat order menu ignored the keyboard in the shell. Browser-checked (with forced states): chest after a fight, treasure spots, level-up after loot. No monster record in the user's data names a chest treasure, so a chest after a fight does not happen with the shipped data. game-rules §45. Open: `w6-round-lines`, `w6-sound-round-pictures`.
- **W6 round pictures (2026-12-24, pass 38):** the combat round is drawn while it plays (monster frames, missiles, bursts, message lines, party boxes, group advance), harness-verified step by step (display hash and generator words of whole rounds, `oracle/roundplay.py`, sharded with `--from` / `--to` / `--out` and `--dir`) and ported (`round-text.ts`, `combat-screen.ts` `roundStep`, `remake/round-view.ts`); presentation stays out of state and saves. The scene draws on the rules' one generator and the engine now takes those draws, so a seed's fight differs from earlier builds (none while the order menu waits: engine choice). Corrections: the life drain's gate reads the defender's record; spells carried by attacks are cast; group clouds act every round (the engine had ignored the driver's calls). Open: `w6-combat-equip-sheet`, `w6-menu-idle-frames`. game-rules §46.
- **W6 play audit (2026-12-24):** an end-to-end browser pass from an empty roster is in `docs/wizardry6/remake-audit-2026-12.md`. Corrections: a new game starts on level 0 (NEWGAME.DBS's party block; the old level 12 start is where the ending leaves the party; re-run `npm run w6:levels`); an equip order in a fight opens the member's sheet and the round driver `LAB_102D` then runs again from tick 100 (harness, `roundplay.py`; earlier builds dropped the rest of the round). The engine's `loopPass` is the game's exploration loop (scripted fight, cell scan, clock; turns and refused steps tick; code), and a debug `warp` scans its square. A wiped party goes to the graveyard and the party menu; the roster is kept in the title store; menus follow the last input device; test keys need `?debug=1`. The shell loop queues fast typing over ticks (`tools/remake/loop.ts`). Fuzzer `npx tsx tools/wizardry6/remake/fuzz.ts --seed N --steps N [--create]`. Esc ends a talk (remake addition, user's decision; at a question asked until answered it takes the party back a square, never past the asker; game-rules 24.7). Open: `w6-remake-npc-replay`, `w6-remake-roster-free`, `w6-remake-combat-view-after-sheet`. `w6-combat-equip-sheet` is done.
- **W6 long play (2026-12-24):** a player bot (`tools/wizardry6/remake/longplay.ts`, `--seed N --steps N --seconds N [--twin 2] [--party SAVE]`; player keys and clicks only, no debug commands) plays from an empty roster: levels 0, 1, 2, 6 and a corner of 12, party level 7 to 10; every way further asks for an answer, which it never gives. Fixed: set-piece fights (entity kind 4) mark themselves when they start (`CODE+0xcfb4`, a call the harness stubs; they used to come back for ever); the water word A4-18136 opens water on level 8 (code); an equipped item lost in a meeting leaves a bare hand. When a port only logs a stubbed call, check that the engine makes it. Open: `w6-remake-deep-levels` (user's decision).
- **BC restored Windows demo, ending (2026-12-24):** the 1998 demo build has no ending; `scripts/patch_crypt_exe_add_ending.py` adds the Amiga epilogue as a new PE section compiled from `scripts/crypt_ending/ending.c` (C port of `remake/ending.ts`; checks `verify.py`, `verify_exe.py`), run from the user's `bcdfu` / `bcdfv` and rendered songs, with a closing page as fallback. `python3 scripts/build_dos_testpkg.py --clipper build/blackcrypt/phase3/clipper.clp --force` builds the package. The Phase 3 art and map changes still need the owner's live test.
- **BC restored Windows demo, cheat menu (2026-12-24):** `scripts/patch_crypt_exe_add_cheats.py` (code `scripts/crypt_cheats/cheats.c`, check `verify.py`) adds a CHEATS line to the Esc menu; off by default, `--no-cheats` leaves it out. New code for `crypt.exe` goes into its own section through `scripts/bclib/pesection.py` (`.text` is full).
- **W6 deep levels by warp (2026-12-24):** levels 3 to 13 entered with the labelled debug warp (`longplay.ts --warp`) and played on by the bot; nobody walked there and no question was answered (audit "Deep levels (by warp)"). Fixed: the three endings' full-screen text (script case 41, `LAB_1835` -> `npc-talk.ts` `closingScreen`, harness `npc_scene.py closing`) had only been logged; the 3D view stayed black after a script put the party before a second person; two meetings in one command now play in turn (`MeetingQueue`). The game has no ending picture: text, a mark on each member, then level 12. Open: `w6-remake-finish` (needs a person's play), game-rules 23.4. Since then: Esc at a hand-out that cannot be left (a must-take item, every pack full) puts everything back (remake addition, game-rules 41.3).
- **Common game view, phase 1 (2026-12-24):** `docs/remake-game-view-plan.md` (approved; section 8 = as built). `tools/remake-ui/` is a game-blind layer (`model.ts` `GameView` / `GameViewSource`, kit, shared inventory and automap screens); each title translates its own state in an adapter (`tools/blackcrypt/remake/game-view.ts`, `tools/mm-classic/mm2/game-view.ts` map only). Rules and state are never merged; `boundary.test.ts` enforces the imports. Black Crypt shows the shared screens with `?ui=enhanced` / F9 (off by default); every press goes through `BcUi.press` and the verified dispatcher, so saves are byte-equal to the original screen's. Maps follow each title's own unlock rule; hidden values are left out of the model without assist.
- **Common game view, phase 2 (2026-12-24):** the walked map (`tools/remake-ui/assist-map.ts`, assist only, labelled, never mixed with a game's own map) for Black Crypt and MM1 (`tools/mm-classic/mm1/game-view.ts`). Squares live in the title store under the game's id (`GameSession.gameId`, optional slot-envelope field `game`; never in engine memory or save bytes); walls are read from the running game when drawn; only walked squares are shown (a neighbour's tile would give away false walls). The walker's mini map and strip exist only with assist or `?debug=1` (`tools/remake/debug-panel.ts`). Open: `remake-walked-mm2-w6`.
- **BC start square (2026-12-24):** a new party starts where bcdfp `LAB_004E` puts it (code; read from the user's file by `engine.ts` `parseStart`; game-rules §18.5), not at the first corridor square. The old square lay in a sealed part of map 1 without wall bits, which is why the party could step into rock; the step rule was right. Only the walker page still uses the guess.
- **Common game view, phase 4 (2026-12-24):** Black Crypt's exploring screen in the Eye of the Beholder arrangement (`tools/remake-ui/screens/frame-eob.ts`, `GameView.frame`, `BcGameSource.frame()`), under the same `?ui=enhanced` / F9 switch. Left on a hand takes or puts, right strikes, the face opens the inventory, the name changes places; each is one press of the game's own, save bytes equal to the original screen's (plan section 8). Fixed on the way: alcoves and plaques were drawn one wall to the left of their own (error in the seer package's `singleWallDir`; the remake places them itself, `live-play.ts` `withWallPieces`; the walker page still has it). Next: phase 5.
- **BC wall switches and fountains (2026-12-24):** switches / levers (type 0x1D, `+0x2040E`), fountains and special panels with insets (type 0x1F, `+0x224C`) are harness-verified (`oracle_spell`, `make_vectors_wallpiece.py`, game-rules §37) and ported (`tools/blackcrypt/rules-wallpiece.ts`); the remake draws them from the live chains (`live-play.ts` `withSwitchesAndPanels`) and uses the game's own click rectangles for all wall pieces (`ui.ts` `CLICK_RECTS`). `rules-tables.json` gains `wallPiece` (re-run the asset build). The strike button in the shared frame shows only for touch or pen; a mouse has the right button. Open, low: `bc-remake-fountain-tick`.
- **BC typed-answer plates and play bot (2026-12-24):** the plate `+0x15F4C` (type 0x21) is harness-verified with made-up text only (`rules-plate.ts`, `make_vectors_plate.py`, game-rules §38; never add a retail mode). Riddles (levels 3, 7) are compared in memory with the user's strings; the question out of the manual (levels 1, 4, 12: the copy protection) is not asked, by the user's decision: a click opens the plate. Re-run the asset build (`rules-tables.json` gains `plate`). Player bot `npx tsx tools/blackcrypt/remake/longplay.ts --seed N --seconds N [--strong N] [--map N]`; findings in the BC audit. On the shared screen a right click on a hand strikes, Shift + right click uses the weapon's magic. Open: `bc-remake-walk-through`, `bc-remake-plate-touch`.
- **MM2 on the shared screens (2026-12-25):** the MM2 remaster's exploring screen, character page and map M are the shared screens of `tools/remake-ui/` (plan section 8, phase 5), filled by `tools/mm-classic/mm2/game-view.ts`. New: `screens/sheet.ts` (the character screen for a title that asks by key: no item on the pointer; MM1 and W6 can use it) and `screens/party.ts` (small cards, up to eight, at one place on every screen). `Mm2Remaster` still owns the pointer and sends the adapter's actions; battle, services and the front end keep their layouts in the stone colours (`stoneColours`). `remaster-map.ts` is gone. MM1's remaster uses the same screens (`tools/mm-classic/mm1/game-view.ts`), and `MmClassicView` is gone: `tools/mm-classic/model.ts` holds only `MmAction`.
- **W6 on the shared screens (2026-12-25):** exploring, the options menu and the character page, off by default (`?ui=enhanced`, F9; plan section 8). `tools/wizardry6/remake/enhanced-view.ts` wraps the unchanged original surface, `game-view.ts` (`W6GameSource`) is the adapter; every press is a step, a turn or a `menuClick` in a region the game waits on, several as a guarded plan. `SheetWait` / `OptWait` carry `items` / `ask` / `at` (view only: what each region stands for); keep them when a wait is added. The sheet is read from the options run's layer, not from `st.m`. The spell and use picks (`PickNote` on the wait), bag, skills and examine are on the character page too; so are fights, on the exploring screen (`FrameView.panel`; while a round plays the cards read `RoundFrame.party`, not the engine's state, which is already past it), the victory lines, chests and the hand-out (`W6Surface.treasure` = the memory of the pause being shown); meetings too (`NpcWait.pick` / `prompt` / `member` say what a wait shows; `W6Surface.meeting` = the memory of the slide or pause being shown; TALK's line is typed, and no word is ever suggested, listed or logged), rest (`RestLive.mem`) and level-up (`PickNote.given` / `amount`); edit and the disk list stay the original's (`remake-shared-w6-more`).
- **EOB1 remake, round 1 (2026-12-25):** the reference for both Eye of the Beholder games is the DOS executable (`EOB.EXE`; EOB2's `START.EXE` opens with the same overlay loader). RNG, dice, movement, doors, wall clicks, the 26 script opcodes and a level's fresh entry are harness-verified (`tools/eotb/rules_oracle/`, `docs/eotb/dosvga/game-rules.md`) and ported (`tools/eotb/{rules,script,level}.ts`); shell entry `eotb1` (`tools/eotb/remake/`, needs `npm run eotb:extract`). No party, items, monsters or door art yet; plan `docs/eotb/remake-plan.md`. Correction (both games, all platforms): the VMP backdrop is stored row by row and the wall-slot table had width and height exchanged, so the walkers drew fragments. Lands of Lore's slot table is unchecked for the same fault.
- **EOB1 remake, round 2 (2026-12-25):** items (`tools/eotb/items.ts`) and the object pass of the view (`scene.ts`: decorations, doors, floor items) are harness-verified against `EOB.EXE`; play screen with inventory and hands, presses matched against the game's button records (DS:3A62, code); party from the user's `EOBDATA.SAV`, else a labelled stand-in. Re-run `npm run eotb:extract` (`gfx.json`); round 1 saves do not load. game-rules §8-10. `items.py` leaves the message text built on the stack out of its vectors: keep it so. Lands of Lore's backdrop had the column-major fault too (fixed; its slot table is right). Open: item use, monsters, timers, creation.
- **EOB1 remake, round 3 (2026-12-25):** the timer scheduler (runs when due < clock; clock = BIOS tick, 18.2 Hz, code), monster turns, melee both ways, monster death with drops and the party's melee are harness-verified (`tools/eotb/rules_oracle/monsters.py`) and ported (`tools/eotb/monsters.ts`, `combat.ts`); monsters are drawn. Right click on a hand strikes, F / G for the two front members. Routines listed under 19c4:xxxx are 18e6:(xxxx + 0xde0) and must be run with that segment; start a new emulator after a failed run. Re-run `npm run eotb:extract`. Open: ranged and spell attacks, other item use, experience, character timers, compass, button dispatcher, level revisit. game-rules §11.
- **EOB1 remake, round 4 (2026-12-25):** character timers, experience and level gain, thrown weapons and bows, flying items, potions, food, saving throws and the level revisit are harness-verified (`tools/eotb/rules_oracle/{chars,missiles,revisit}.py`) and ported (`chars.ts`, `missiles.ts`, `use.ts`, `level.ts`). Compass, attack pose and hit marks are code grade. Re-run `npm run eotb:extract`; saves are v4, older ones do not load. `passable()` returns 0xFFFF when blocked: never test it as a boolean. Open: spells, scrolls, wands, the button dispatcher, items in flight. game-rules §12.
- **EOB1 remake, round 5 (2026-12-25):** spells (book, scroll, wand, monsters' missiles, impacts, effect ends, armour class) are harness-verified (`tools/eotb/rules_oracle/spells.py`) and ported (`tools/eotb/spells.ts`); items and missiles in flight are drawn (679a:19c4, harness); button presses are checked against each record's callback. Re-run `npm run eotb:extract`; saves are v5. Open: camp, rest and memorising (a new game cannot cast until then), character creation, the game's messages, hit flash. game-rules §13.
- **EOB1 remake, round 6 (2026-12-25):** camp (memorise, pray, scribe, rest), character creation's roll and starting gear, and the force door are harness-verified (`tools/eotb/rules_oracle/{camp,chargen}.py`) and ported (`camp.ts`, `create.ts`); a new game makes its own party, messages use the game's font, saves are v6 (older ones do not load). Creation and camp windows have the remake's own layout. Re-run `npm run eotb:extract` (`gfx.json` gains text and font). The force door's sprintf buffer holds game text: keep it out of vectors. Open: E6 scenes, a rest that can be broken off, live button lists. game-rules §14.
- **EOB1 remake, round 7 (2026-12-25):** a rest passes hour by hour and stops at a key; meetings (script E6, scenes 0-7) are harness-verified (`tools/eotb/rules_oracle/meetings.py`) and ported (`meetings.ts`; texts and pictures from the user's files); saves are v7; re-run `npm run eotb:extract`. The bot `npx tsx tools/eotb/remake/longplay.ts` has not left level 1 (`eotb1-remake-bot-level1`: bot or engine, unknown). EOB2 (`docs/eotb2/remake-plan.md`, `rules_oracle/eotb2_map.py`): its dice divide by 0x8000 where EOB1 divides by 0x7fff, so never share a routine because its instructions match; run the vectors on both programs.
- **EOB1 remake, round 8 (2026-12-25):** `tools/eotb/remake/solver.ts` searches saved states with a player's commands; level 1 is solved and replays from a new game (the engine was not at fault), level 2 is open (`eotb1-remake-bot-level2`: bot or engine, unknown). The live button lists (DS:506A / 51D2 / 53C6) are traced: the wall ahead takes a press first, only on its picture (before, an item in hand was thrown at a niche). Rusting blow, maze spells, monster teleport (the facing argument is the monster's quarter), the ending's text and the saved-party choice are ported; the original's contest screen with its password is left out: never work the password out. To compare the port with the original on real state under Unicorn, poke only the bytes changed from the load image. game-rules §13, §16-17.
- **EOB1 remake, round 9 (2026-12-26):** level 2 passes by player commands (route in gitignored `build/eotb-remake/route.json`, replayed by `solver.test.ts` when present; never write a level's solution into docs); level 3 is open (`eotb1-remake-bot-level3`). 4,926 wall and niche clicks on the engine's own states equal `222e:0933` after the niche was routed through the click's handlers (`wall.special10`).
- **EOB1 remake, round 10 (2026-12-26):** character creation and the ability editor are drawn by ports of the game's own routines (`tools/eotb/create-draw.ts`, oracle `rules_oracle/create_screen.py`: draw calls and member bytes equal; game-rules §18); re-run `npm run eotb:extract`, saves v8 (v7 loads). In a shared tree vite reloads the page when anyone edits a watched file, which starts a new game: read the server log before blaming the engine. The shell autosaves only once a command has been played (`ShellLoop.played`). Open: level 3.
- **EOB1 remake, round 11 (2026-12-26):** the camp's windows and the character page's hit points and food bar are the game's drawing calls (`tools/eotb/camp-draw.ts`, `rules_oracle/camp_screen.py`, game-rules §19); re-run `npm run eotb:extract`.  The oracle harnesses start with a blank data segment, so a routine reads only synthetic tables; never type a format string of the game's into one.
- **EOB1 remake, round 12 (2026-12-26):** the route finder resumes across runs (`--memory FILE` under `build/`, up to 400 MB: delete it afterwards; `--avoid L:SQUARE`). Level 3 is saturated at 402 squares and its wall clicks equal the original's, so the next step is a new kind of action, not more search time. The camp's spell windows were tried in the browser with casters.
- **EOB1 remake, round 13 (2026-12-26):** the camp's Preferences and Game Options work (game-rules §19.1); Save / Load Game use the shell slot `eob save`; Drop Character and the hit-point bars are harness-verified (`rules_oracle/drop.py`, `camp_screen.py`), what the menu lines do is code grade. The remake has no sound yet.
- **EOB1 remake, round 14 (2026-12-26):** the route finder treats a square as stairs or a teleport only if its own script can reach that instruction, and counts a newly carried quest item as progress; level 3 has two ways down so far, both into sealed rooms of level 4 (`eotb1-remake-bot-level3`). Clicks and script runs along the way equal the original.
- **EOB1 remake, round 15 (2026-12-26):** levels 4-12 were entered by debug warp only (`longplay.ts`); the one unported script command there (create monster, `level.ts` `createMonster`) is harness-verified, and wall clicks and scripts equal `EOB.EXE` on those states; much of these levels was not walked. A stubbed host call passes every differential: list the ports' call-outs against what the engine handles. Sound survey in `docs/eotb/remake-plan.md` (both drivers are inside `EOB.EXE`; nothing built).
- **EOB1 sound (2026-12-26):** the AdLib driver is ported (`tools/eotb/sound/adl-driver.ts`) and equals `EOB.EXE`'s by port writes on every sound; the OPL2 model is our own (`opl2.ts`, never compared with a chip, nobody has listened yet). `npm run eotb:sound` renders clips, `remake/sound.ts` plays them. A by-distance request sounds the one stored before it, and the main loop's request for sound 0 lets the last one out each pass (`flush`): when a routine looks odd alone, read its callers. game-rules §21.
- **EOB1 remake, round 17 (2026-12-26):** the main loop is read against the engine's tick (background sound on levels 1 to 3 and the turning of undead ported, `tools/eotb/loop.ts`), and a census of the ports' host calls fixed rules the engine had silently dropped (thrown things and spells working wall switches, things in flight after a step, leaving a level, clocks of cured members, game over); `__tests__/host-calls.test.ts` guards it: a new host call must be answered or listed. The game rolls the turning die once a loop pass, the engine once a tick. game-rules §22.
- **EOB1 remake, round 18 (2026-12-26):** the calls wired in round 17 have engine tests that fail without their branch; a game over shows a box; the Sounds switch, a thrown item on a switch and game over were seen in the browser. An engine's optional `over(state)` stops the shell's autosave once the game is lost (EOB1, Black Crypt). No way on from level 3 yet but into sealed parts of level 4: read the scripts next, do not search longer. game-rules §23.
- **EOB1 remake, round 19 (2026-12-26):** level 3's way on works in the port and equals `EOB.EXE` step by step (done by hand, hit points topped up); the finder had missed it (identical items scored as one, one rest per walk). Read scripts backwards from the exit before searching longer. Level 4's changing walls are not yet walked (`eotb1-remake-bot-level4`). game-rules §24.
- **EOB1 remake, round 20 (2026-12-26):** the character page's second side is the game's own drawing (`camp-draw.ts` `infoPage`, harness) and the game's pointer replaces the browser's over the picture (code grade). Levels 3 and 4 are passable (hit points topped up on level 3); round 19's 'not found' for level 4 came from a walk script that dropped states which had changed level: before believing a search that finds nothing, give it a start one action from the goal. game-rules §25-26.
- **EOB round 21 (2026-12-26):** `tools/eotb/remake/solver.ts` `walk` keeps level changes as outcomes; a path counts only when `follow` plays it. When a walk removes monsters, clear every place they are recorded, and expand an action that rolled dice under several seeds. EOB1's way on is known from level 3 to 7 (monsters taken out on level 5, hit points topped up). EOB2: five of EOB1's vector sets hold on `START.EXE` with its own addresses and dice divisor (`rules_oracle/eotb2_vectors.py`); first playable round planned in `docs/eotb2/remake-plan.md`.
- **EOB2 remake, round 1 (2026-12-26):** walking only. `Game` in `tools/eotb/rules.ts` takes a `Profile` (addresses, block size, dice divisor); `tools/eotb2/remake/` (shell id `eotb2`, `npm run eotb2:extract`) has stepping, turning, doors, wall switches and level entry equal to `START.EXE` under Unicorn (`tools/eotb2/rules_oracle/`; level entry against the program's own loader on all 16 levels, hashes only). A new game starts on file level 4. No scripts, monsters, items or door pictures yet. `docs/eotb2/dosvga/game-rules.md`.
- **EOB2 remake, round 2 (2026-12-26):** level scripts (`tools/eotb2/remake/script.ts`, `rules_oracle/script.py`), stairs, teleports and sub-levels: made-up scripts equal `START.EXE`, and so do the user's scripted squares wherever the port knows the instruction (hashes only). A condition about items, monsters, characters or an answer stops the script and says so. Re-run `npm run eotb2:extract`; saves are v2, older ones do not load. Open: door and decoration drawing, compass, items, monsters, party.
- **EOB2 remake, round 3 (2026-12-26):** door leaves and buttons, decorations, wall of force and compass (`tools/eotb2/scene.ts`, `rules_oracle/scene.py`) make `START.EXE`'s draw calls (made-up views in full, 960 level views by hash); clicks use the program's rectangles. Re-run `npm run eotb2:extract`. In the harness advance the clocks DS:667C / 6684 inside the two waiting routines, or scripts never return. Next: items, then the party. game-rules §8.
- **EOB2 remake, round 4 (2026-12-26):** items on the floor, in niches and on the pointer, and the scripts' questions and instructions about them, equal `START.EXE` (`tools/eotb2/items.ts`, `rules_oracle/items.py`; the list routines are EOB1's under `Profile`). What is carried beyond the pointer is a labelled stand-in bag until there is a party; throwing is open (`eotb2-remake-throw`). Re-run `npm run eotb2:extract`; saves are v3, older ones do not load. game-rules §10.
- **EOB2 remake, round 5, first step (2026-12-26):** the character record (0x159 bytes, DS:E608) and the rules of creation equal `START.EXE` (`tools/eotb2/create.ts`, `rules_oracle/chargen.py`; not EOB1's rules); not wired into the engine yet. The gear lists are read through far pointers into the program's image (`exe.ts` `farReader`). Next: the saved party, then the party screens (`eotb2-remake-party`). game-rules §11.
- **EOB2 remake, the party (2026-12-26):** party panel, both character pages, hands, pack, quiver, name swap and armour class equal `START.EXE` (`tools/eotb2/{party,party-draw}.ts`, `rules_oracle/party.py`; drawing calls, not pixels). A new game takes the party of the user's `EOBDATA0.SAV` (`save.ts`, layout in data-structure "Saved game"; without one, labelled stand-ins) into a fresh world; never write names or contents of that save into docs or tests. Re-run `npm run eotb2:extract`; saves are v4, older ones do not load. Open: creation screens, scripts about characters, using items, resuming a whole save. game-rules §12-13.
- **EOB2 remake, members in scripts and conversations (2026-12-26):** the scripts' questions about members, healing, damage with saving throws, experience and level gain equal `START.EXE` (`tools/eotb2/member.ts`, game-rules §14). Conversations show and take answers; a command that asks is run again from the state before it once the answer is known (§15; the screen's layout is ours). Never note which answer is right. Saves are v5, older ones do not load. Open: creation screens, monsters, camp.
- **EOB2 remake, creation screens (2026-12-26):** New game asks for a new party or the saved one; the creation screens' drawing calls equal `START.EXE` (`tools/eotb2/create-draw.ts`, `rules_oracle/create_screen.py`, game-rules §16), their order, clicks and keys are code grade (`remake/creation.ts`), the name line is ours. Re-run `npm run eotb2:extract`; saves are v6, older ones do not load. Next: monsters, then camp and spells.
- **EOB2 remake, monsters round 1 (2026-12-26):** records, types, timers, the monsters in the view and their turn (noticing, hunting, patrols, doors) equal `START.EXE` (`tools/eotb2/monsters.ts`, `rules_oracle/monsters.py`, game-rules §17); the scripts' monster questions, create, move and mark run. A monster beside the party does nothing yet and says so. `.CPS` type 3 is unpacked (`tools/eotb/remake/extract.ts`). A harness stub that answers 'no such file' hides data: check that the oracle opened every file the port reads. Re-run `npm run eotb2:extract`; saves are v7, older ones do not load. Next: fighting, drops, experience.
- **EOB2 remake, monsters strike (2026-12-26):** a monster's attack, the panel's hit mark, falling members and game over (`over(state)`) are in (`tools/eotb2/blow.ts`, `rules_oracle/blow.py`, game-rules §18). A quirk of the original is kept: the to-hit roll gets the attack's number where the member's belongs, so a first attack is tried against the first character's armour class. Special touches are only reported (`eotb2-remake-touches`); `__tests__/host-calls.test.ts` guards the ports' host calls. The party cannot strike back yet. Re-run `npm run eotb2:extract`.
- **EOB2 remake, striking back (2026-12-26):** members' clocks, the party's blows (right click on a hand, F / G), monster death with drops and experience, poison, paralysis and stone equal `START.EXE` (`tools/eotb2/{strike,timers}.ts`, `rules_oracle/strike.py`, game-rules §19); game over by the program's own test (code). Made-up cases can all pass while almost none reaches the path: count what the vectors exercise. Saves are v8, older ones do not load. Next: throwing and shooting, then spells and camp.
- **EOB2 remake, throwing and shooting (2026-12-26):** things in flight, throws, bows and slings, the upper-view throw, script throws, the thing knocked from a hand (gone for good, as in the original) and the bursting monster equal `START.EXE` (`tools/eotb2/flight.ts`, `rules_oracle/flight.py`, game-rules §20); saves are v9, older ones do not load. Key a harness stub on the call's target, not on a listing label behind the prologue, and check that every stub fired. Next: spells and camp, with the monsters' casting and throwing.
- **EOB2 remake, resting (2026-12-26):** the camp's rest (unit 0x67680) equals `START.EXE` on made-up state (`tools/eotb2/camp.ts`, `rules_oracle/camp.py`, game-rules §21); R rests, the remake answering the camp's questions itself until its windows are ported. Spell lists are +0x39 (mage) and +0x89 (priest), 80 bytes each, negative = waits for a rest. In long Unicorn runs hook only the far-call sites, not every instruction. Open (`eotb2-remake-camp`): camp windows, memorise / pray / scribe, casting.
- **EOB2 remake, memorise, pray, scribe (2026-12-26):** the rules of unit 0x65020 equal `START.EXE` on made-up state (`tools/eotb2/camp-spells.ts`, `rules_oracle/camp_spells.py`, game-rules §22); `+0xD9` is the mage's book; messages use FONT6, which has capitals only (§23, code). No window calls the rules yet. In these harnesses also stub calls through data-segment pointers, not only direct far calls.
- **EOB2 remake, camp windows (2026-12-26):** C or the camp button opens the camp (`tools/eotb2/remake/camp-screen.ts`): rest with its own questions, memorise, pray, scribe, preferences, save and load on the shell slot `eob2 save`. Drawing calls equal `START.EXE` (`camp-draw.ts`, `rules_oracle/camp_draw.py`, game-rules §24); the main loop is code grade. A view must not make side effects wait for a changed picture. Open: casting, dropping a character.
- **EOB2 remake, casting (2026-12-26):** the spell book (right click on a book or holy symbol in a hand), the cast routine `0x2252E`, 31 spells that act at once, their timers and ends equal `START.EXE` on made-up state (`tools/eotb2/{spells,book-draw}.ts`, `rules_oracle/spells.py`; census of all spells in game-rules §25). A spell that is not ported says so and is not used up (ours). Open (`eotb2-remake-spells`): attack spells, monsters' casting, scrolls, wands, potions.
- **EOB2 remake, flying spells (2026-12-26):** the launch, each flying spell's harm, and the monsters' casting, throwing and holding gaze equal `START.EXE` on made-up state (`tools/eotb2/burst.ts`, `rules_oracle/burst.py`, game-rules §26). The burst's picture is not ported (the log says it). Open (`eotb2-remake-spells`): spells on the squares ahead, touches, conjured weapons, one-monster spells, scrolls, wands, potions.
- **EOB2 remake, near spells and things used (2026-12-26):** area, one-monster, touch and conjured-weapon spells (`tools/eotb2/near.ts`, `rules_oracle/near.py`) and scrolls, wands and potions with charges (`use.ts`, `rules_oracle/use.py`) equal `START.EXE` on made-up state (game-rules §27-28). A routine called directly by a harness lacks the registers its real caller sets: when one is read unset, test from the real entry. Open: the monsters' flying spell of kind 9, turning, wall of force, the burst's picture, eating.
- **EOB2 remake, eating, turning, scenes (2026-12-26):** the monsters' own spells 65-69, turning the undead, the wall of force and eating (the plate button on a member's page, food on the pointer) equal `START.EXE` on made-up state (`rules_oracle/turn.py`, `use.py`, game-rules §29). Of the scripted squares 1,023 equal the program and 6 still stop (scenes 0xE6, and 0xE2 kinds 1, 3, 4); scenes 0xE2 kinds 0 and 6 are stepped over. No playthrough has been made and the ending is not traced (`eotb2-remake-engine`).
- **EOB2 remake, first exploration (2026-12-26):** `tools/eotb2/remake/solver.ts` explores with a player's commands (debug aids: party topped up, no monsters) and reaches file levels 4, 1, 5, 6 and 2 from a new game; what stops it there is not established yet (remake-plan.md Round 16). A companion asking to join and raising the dead equal `START.EXE` in what they change (`tools/eotb2/scenes.ts`, `rules_oracle/scenes.py`, game-rules §30). Scripts that cast spells are stepped over; 4 scripted squares still stop. Routes and where keys lie stay out of docs and tests (`build/eotb-remake/e2x/`).
- **EOB2 remake, play replayed in the program (2026-12-26):** `tools/eotb2/remake/solver.ts --record` and `rules_oracle/replay.py` run a walk's script runs and wall hits again in `START.EXE` from the port's state; it found that wall switches of types 2 and 8 hand their script 0x40 whatever hit them (fixed), and nothing else on the walks tried. Scripted spells and the three companions' meetings are ported (game-rules §30-31); 2 scripted squares still stop. The explorer still ends at levels 4, 1, 5, 6 and 2 (`eotb2-remake-engine`).
- **EOB2 remake, sound (2026-12-26):** `START.EXE` carries EOB1's AdLib driver with small differences (jumps are relative, 250 programs), so `tools/eotb/sound` runs both under an `AdlProfile`; port writes equal on made-up programs and on every program of the user's `*.ADL` files (hashes), and the request rules are harnessed (`rules_oracle/{adl,sound}.py`, game-rules §32). `npm run eotb2:sound` renders the clips (silent without); nobody has listened yet. The end of the game is located, not ported (§33, `eotb2-remake-ending`).
- **EOB2 remake, the ending (2026-12-26):** the two-stage death on level 16 and the whole ending equal `START.EXE` as a trace of its requests (`tools/eotb2/finale.ts`, `rules_oracle/{finale,death}.py`, game-rules §33); script, texts and tables go from the user's files into gitignored `ending.json` (re-run `npm run eotb2:extract` and `npm run eotb2:sound`). An equal trace says nothing about the layer that draws it: two colour faults showed only by looking. Reached from a prepared state only, not by play; the music's marks and the rising animation are open (`eotb2-remake-ending`).
- **EOB2 remake, level links (2026-12-26):** all 65 real level-to-level links work from one action away, and 96 recorded level changes ask for the same level in `START.EXE`; walking from link to link is shown only for levels 4, 5, 1 and 2 (remake-plan.md Round 20, `eotb2-remake-engine`; the map holds routes and stays in gitignored `build/eotb-remake/map/`). Scene 0xE6 kind 0xFE no longer ends its script (it had blocked 12 links; read, not run). A way found on a static map was wrong three times: walk it before believing it.
- **EOB2 remake, level 15 (2026-12-26):** level 15 passes to 16 in stages from a prepared start (not one unbroken walk). The explorer's state key had ignored what lies on the floor, so its 'every state tried' was false: before reading an exhausted search as a port fault, check that the key holds everything the scripts read. Script 0xE2 kind 5 was not ported (now is), and `record.ts` had never recorded a script that asks a question (fixed; earlier replay counts hold none). Levels 2 to 3, 3 to 6, 6 to 15 and 16's two halves are not found yet (`eotb2-remake-engine`).
- **EOB2 remake, the other ways (2026-12-26):** 2 to 3, 3 to 6, 6 to 15 and 16's two halves pass in the port, in stages in one world state with hand-placed presses and debug aids; levels 7 and 9 to 14 are not played through and there is no route by player commands alone (`eotb2-remake-engine`). Forcing a door (wall special 5) is ported (250 made-up cases). When a replay differs, first list what the script can read and check the replay was given all of it.
- **EOB2 remake, the last scenes (2026-12-26):** scene 0xE2 kinds 1, 2 and 4, dropping a member (a full party, and the camp's Drop Character) and script damage out of a weapon equal `START.EXE` on made-up state (`rules_oracle/{scenes,script}.py`, game-rules §30); their screens have not been seen in the browser. A first pass by keys and clicks from a new game with monsters alive is in remake-plan.md Round 27. Open: burst particles, the rising animation.
- **EOB2 remake, conversation pictures (2026-12-26):** instruction 0xE3 sub-kind 0xD3 (`tools/eotb2/picture.ts`, `rules_oracle/picture.py`) equals `START.EXE` by its drawing calls, and the conversation's text window keeps everything printed until the script clears it (the remake had lost many lines). Re-run `npm run eotb2:extract`. All 1,029 scripted squares run and are equal. Open: the long 0xE6 sequences, a picture's fade, the window's and buttons' own measures.
- **EOB2 remake, round 29 (2026-12-26):** a monster keeps striking an unconscious member until that one is dead (the program's own rule, same member and damage in 432 attacks from the engine's states, no differing byte). The main loop's background sound is ported (`tools/eotb2/loop.ts`, `rules_oracle/ambient.py`), and the camp marks a member with the program's box.
- **EOB2 remake, round 30, paused (2026-12-26):** the doorway animation (0xE6 0xFE, `tools/eotb2/portal.ts`) equals the program's calls; 0xE6 0xFF is the check out of the manual and stays out (never port it or record its tables); conversation text and buttons stand where the program puts them (code). To run the program on engine state, lay only the bytes that differ from the file over the loaded data segment. EOB2 waits for the user's play; `docs/eotb2/TODO.md` is in the order a player would notice, and remake-plan.md has "Picking this up again". Re-run `npm run eotb2:extract`.
- **Lands of Lore remake, round 1 (2026-12-26):** `MAIN.EXE` (real mode, Borland overlays) loads with EOB1's harness loader; dice, steps, doors, wall clicks, the wall-table loader, the EMC2 script interpreter and 9 of the 175 script functions in use equal it on made-up state (`tools/landsoflore/{rules,emc,natives}.ts`, `rules_oracle/`). Shell entry `lol` (needs `npm run lol:extract`) walks with walls only, on a start square of its own; the view is not compared. No GPL source read. Plan `docs/landsoflore/remake-plan.md`, rules `docs/landsoflore/dosvga/game-rules.md`.
- **EOB3 remake, round 1 (2026-12-26):** the game's own AESOP bytecode is to run in play on `tools/aesop/vm.ts` (shared with Dungeon Hack's walker), which now equals `INTERP.EXE`'s interpreter on 726 made-up programs (`tools/eotb3/vm_oracle/`; a send nobody handles gives -1, negative dividends are read unsigned) and has a call stack that can be saved; events equal the program's too. The host (`tools/eotb3/remake/`) runs the game's start-up as far as its main menu, with 16 drawing and sound functions unanswered; no screen, export or shell entry yet. Class `camp` message 313 (the check out of the manual) is left out at load: never decode it. Plan `docs/eotb3/remake-plan.md`.
- **MM3 remake, round 1 (2026-12-26):** shell entry `mm3` (`tools/mm3/remake/`, needs `npm run mm3:extract`; plan `docs/mm3/remake-plan.md`) walks the indoor maps. Walking, locks tried by walking into them, map edges and the indoor view's draw list equal the program under Unicorn (`tools/mm3/{walk,view}.ts`, `rules_oracle/rules7.py`, game-rules §21; painting the list is code grade). `view-tables.ts` is generated from the program's decision code. A new game is the game's own `mm3.cur` inside `global.cc` (party, gold, position), which closes the starting-gold question. No square events, outdoor view, monsters or battle yet.
- **EOB3 remake, round 2 (2026-12-26):** shell entry `eotb3` (needs `npm run eotb3:extract`): the game's own scripts draw its menu, restore the shipped party and walk; a save is the VM's state. Windows, pictures, palettes and text (34 natives) equal `INTERP.EXE` on made-up data (`tools/eotb3/remake/gfx.ts`, `vm_oracle/gfx.py`); drawing takes screen coordinates, window 1 is the hidden page. Pointer, key and timer events, grid and string functions are code grade; speed is not compared. Only the menu and a few steps have been played; sound, introduction and party creation are not built.
- **Lands of Lore remake, round 2 (2026-12-26):** a new game starts on the square `LEVEL1.INI` sets (the program writes none); level changes, and the view's drawing calls for walls, decorations and doors with the click rectangle, equal `MAIN.EXE` (`tools/landsoflore/view-draw.ts`; 38,304 views of the user's levels). 20 script functions are ported. Painting is ours and not compared; no frame, party, items, monsters or text. Re-run `npm run lol:extract`; saves are v3, older ones do not load.
- **EOB3 remake, round 3 (2026-12-26):** a player bot and browser runs on the first level (walking, fights, party death, camp, the game's own save and restore, kept in the shell's title store) found and fixed windows leaked at each restore and a frozen exit. Grid steps, spell lists, strings, the field frame and pointer / timer events equal `INTERP.EXE` on made-up data (`tools/eotb3/vm_oracle/{natives,input}.py`). The scripts tell a string's address from a resource number by `> 65535`, so `tools/aesop/vm.ts` addresses are positive; states saved by earlier builds are refused. No level change has been played, doors, items and spells are not tried with intent, no sound.
- **MM3 remake, round 2 (2026-12-26):** square events run on arrival (signs, speakers, questions, typed answers, teleports, traps, chests, quest flags): the runner `OV4+0x9B86`, its index and the field routines equal the program (`tools/mm3/{events,stats}.ts`, `rules_oracle/rules8.py`, game-rules §22); the engine's answers to the runner (`remake/squares.ts`) are code grade. Typed answers are compared in memory only: never print or note one. Event parameter bytes are signed. Re-run `npm run mm3:extract`; round 1 saves do not load. Services, found items, monsters, battle and the outdoor view are open.
- **Lands of Lore remake, round 3 (2026-12-26):** the view is painted by ports of the program's tile blitter, shape drawer and shade tables (`tools/landsoflore/blit.ts`), pixel-equal on made-up input and on 11,004 draw lists of the user's levels (`paint-census.ts`, `rules_oracle/paint_levels.py`). A stubbed window call had hidden a clipping fault behind 38,304 equal views: a stub must write what the real routine writes if the caller reads it back. Re-run `npm run lol:extract`. No frame, text, party or monsters yet.
- **Lands of Lore remake, round 4 (2026-12-26):** string unpacking, the font, line breaking and the answer buttons' places equal the program on made-up text (`tools/landsoflore/text.ts`, `rules_oracle/text.py`); script functions 94, 111, 69 and 88 run in the engine (`remake/talk.ts`, how they are asked for is code grade), and a script waiting for an answer is saved and goes on after a load. The timed `.TIM` scripts, which carry most dialogues, are not ported, so few people speak yet. Re-run `npm run lol:extract`; saves are v4.
- **MM3 remake, round 3 (2026-12-26):** the program's map loader places monsters and objects on every map change (2,657 and 1,531 on the user's 66 maps), so locks on chests arm; the loop's recovery, dawn, sky-map and object-on-the-square routines equal the program (`tools/mm3/loop.ts`, `rules_oracle/rules9.py`, game-rules §23). Monsters are not drawn, do not move and do not fight; what a map held is kept by a rule of ours. Re-run `npm run mm3:extract`; saves are v3, older ones do not load.
- **EOB3 remake, round 4 (2026-12-26):** the first level can be played with the mouse and left both ways: a step toward an exit asks a question and the party stays until it is answered, so a test that compares only positions reads that as blocked. Items, doors, levers, a potion, rest, a spell and a won fight were seen working, not compared step by step with `INTERP.EXE`. Sound effects make the program's requests (`tools/eotb3/remake/sound.ts`, `vm_oracle/sound.py`; nobody has listened; shell saves from before stay silent). Later levels, scrolls, keys and cleric spells are unrun; music, party creation and the introduction are open.
- **MM3 remake, round 4 (2026-12-26):** the sprite painter `R+0x2398` (raw, one-mask-row and run-length pictures, four sizes, mirroring, clipping) is ported in `tools/mm3/paint.ts` and equal by pixels on 700 made-up sprites and 480 views of the user's maps (`rules_oracle/paint.py` with its own small area-blitter model, not compared with a real machine; game-rules §24). Re-run `npm run mm3:extract`. Objects and monsters are still not drawn.
- **EOB3 remake, round 5 (2026-12-26):** all 14 levels load by the game's own level change (asked for by a debug aid) and take 3,000 random actions each without an error or a stuck wait; prayer, scrolls, keys, level-up, raising the dead and the party's death were seen working by mouse, partly from prepared states, not compared with `INTERP.EXE`. No level has been played through. Surveys in `docs/eotb3/remake-plan.md`: music is Miles AIL XMIDI, party creation is the separate program `CHARGEN/CHGEN.EXE`; neither is ported.
- **Lands of Lore remake, round 5 (2026-12-27):** the timed scripts (`.TIM`, `tools/landsoflore/tim.ts`) equal the program's loop on 686 made-up scripts, and `.WSA` picture differences (`wsa.ts`) equal its routine; level 1's people appear and speak in text (`remake/tim-run.ts`; the script functions around them are code grade, pictures not compared with the program's pixels). A scene's colours come from the last picture that brought a palette. Shop choices, labels, the play frame and compass are open. Re-run `npm run lol:extract`.
- **EOB3 remake, round 6 (2026-12-27):** the party maker's rules (`CHARGEN/CHGEN.EXE`: rolls, limits, hit points, gear, armour class, first spells, the party file) equal the program (`tools/eotb3/remake/chargen.ts`, `chargen_oracle/`), and the party-file natives equal `INTERP.EXE` (`remake/transfer.ts`), so the game's own scripts take in a party made by our rules. The maker's screens are open, so the menu's third line only says so. Re-run `npm run eotb3:extract`.
- **MM3 remake, round 5 (2026-12-27):** objects are placed, drawn and animated in the indoor view as the program does it (`tools/mm3/objects.ts`, generated `object-tables.ts`, `rules_oracle/rules10.py`, game-rules §25): 1,500 made-up views equal as lists, 960 views of the user's maps by pixels. The redraw rate is ours (5 a second). No monsters in the view and no fights; what a first fight needs is listed in `docs/mm3/remake-plan.md`. Re-run `npm run mm3:extract`; saves are v4, older ones do not load.
- **Lands of Lore remake, round 6 (2026-12-27):** the play frame, the movement pad with the program's own click areas (`tools/landsoflore/frame.ts`, code grade), the compass (`compass.ts`, equal to the program on 3,000 made-up states) and the printer's tab / escape codes are in; a new game lists the four champions, but no character record is written yet. DS:4ee0 is animation slots; characters are four 0x82-byte records at 2803:362d. `%n` in a string is a member's name, not a speaker label. Shops still close at any command (function 134 is not ported). Re-run `npm run lol:extract`.
- **EOB3 remake, round 7 (2026-12-27):** the menu's third line makes a party on the maker's own screens (`tools/eotb3/remake/maker-{draw,flow,render}.ts`; drawing calls equal `CHGEN.EXE`, `chargen_oracle/screens.py`; the order of steps, clicks and keys is code grade, the name line and Escape back to the menu are ours); the fourth takes over the user's EOB2 save, copied at export into gitignored assets (its members not compared). The maker draws no pointer, so the page shows the browser's. Open: music, introduction. Re-run `npm run eotb3:extract`.
- **Lands of Lore remake, round 7 (2026-12-27):** a chosen champion joins as the program has it (record, starting items; `tools/landsoflore/party.ts`, 300 made-up cases) and the member panel makes the program's drawing calls (1,800 cases, calls not pixels; how darkened parts look is ours); item kinds come from the program's own start-up script (`remake/kinds.ts`, code grade), a kind's own script is not run. `LolRules.u16` / `w16` reach the default data segment only; party and items are in `fs`. Items cannot be handled yet, shops are open. Re-run `npm run lol:extract`.
- **MM3 remake, round 6 (2026-12-27):** monsters are seen and engaged (`OV4+0x8AEE`), drawn and animated, and walk to the party (`R+0x98CA`) as the program has it (`tools/mm3/monsters-{view,move}.ts`, `rules_oracle/rules11.py`, game-rules §26; 1,440 views of the user's maps equal by pixels). The one view that first differed was ours: the painter compares each list header with the one before it, empty ones included. A listing that leaves out 'trivial' instructions caused two port errors: read constants from the full one. Shots do nothing, outdoors shows nothing, fights are not wired (command table in §27). Re-run `npm run mm3:extract`; saves are v5.
- **EOB3 remake, round 8, paused (2026-12-27):** music plays from clips: `npm run eotb3:sound` runs the user's own `A32ADLIB.DLL` under Unicorn offline (`tools/eotb3/music_oracle/`, needs the venv of `tools/mm2/rules_oracle`) and renders its port writes through our OPL2 model (never compared with a chip; nobody has listened); a TypeScript port of the driver is open (`eotb3-remake-music`). Levels ask for music on certain squares, the menu asks for none. Every maker screen was looked at by mouse. Open: introduction, fades; EOB3 waits for the user's play.
- **Lands of Lore remake, round 8 (2026-12-27):** the hand, the inventory row with its scrolling and script functions 12, 15, 18 and 73 equal the program on 1,200 made-up cases (`tools/landsoflore/inventory.ts`, `rules_oracle/items.py`, game-rules 4.5). A player rarely meets an item yet: picking up from the floor reads a picture page the view's drawer writes, so floor items and their drawing are one piece of work, and the member's inventory page is open. Re-run `npm run lol:extract`.
- **MM3 remake, round 7 (2026-12-27):** indoor fights work (attack, block, run, target, turn, monsters' turns and shots, win, flight, party dead = `over(state)`). `tools/mm3/fight.ts` equals the program on 1,469 of 1,500 whole made-up fights with scripted commands (`rules_oracle/rules12.py`, game-rules §28); the other 31 have no verdict: there the original aims past its data segment after members ran, and the port drops that attack. Panel, messages and splat timing are ours or not compared. No casting, item use, found-item hand-out or outdoor fights yet. Re-run `npm run mm3:extract`.
- **Lands of Lore remake, round 9 (2026-12-27):** things on the floor: block lists, dropping, script functions 16 and 17, storing on leaving a level, the drawer's item pass and the pick page equal the program (`tools/landsoflore/floor.ts`, `rules_oracle/floor.py`, 1,100 made-up cases; 2,641 floor pictures of the user's levels by pixels, one without verdict), and picking up and putting down go through the program's click areas. In the program's own list the step-back area comes before the pick-up area, so clicks low in the view step back (code, not seen in the running game). Open: the member's inventory page, shops, flying things, monsters. Re-run `npm run lol:extract`.
- **Lands of Lore remake, round 10 (2026-12-27):** money (`tools/landsoflore/money.ts`) equals the program on 460 made-up cases; while the far byte 0x44 is set a click runs the script of the square ahead (functions 33, 146-156; code). One purchase was made by mouse from a prepared state only: how play opens a selling screen is not known, so shops are not usable in normal play. Item names and row pictures equal the program for all 285 kinds. The step-back click area low in the view is confirmed by the user from memory.
- **MM3 remake, round 8 (2026-12-27):** casting in a fight (casting screen, spell list, quick action) and the hand-out of finds `OV4+0x13E14` equal the program (`tools/mm3/{spellbook,loot,fight}.ts`, `rules_oracle/rules12.py`, game-rules §29): 1,454 of 1,500 whole made-up fights, 46 without verdict, 0 different; 300 hand-outs. Spells 4, 24, 37, 55, 57 and 66 say they are not in and cost nothing; with every pack full the finds are left. The screens are ours. Open: member page and equipping, items in fights, casting outside a fight. Re-run `npm run mm3:extract`.
- **Lands of Lore remake, round 11 (2026-12-27):** the member's inventory page (click the face) and the running of a thing's own script equal the program on 680 made-up cases (`tools/landsoflore/invpage.ts`, `rules_oracle/invpage.py`, game-rules 4.6; drawing by calls); what is worn has no effect until script functions 19 and 20 are ported. Monsters and combat are surveyed with a routine table and an order of work in `docs/landsoflore/remake-plan.md` (read in outline, nothing run); a member's attack runs through the weapon's own script. Re-run `npm run lol:extract`.
- **Lands of Lore remake, round 12 (2026-12-27):** script functions 19 and 20 (read and set a member's fields) equal the program on 600 made-up cases, so worn things and the starting gear count (game-rules 4.6). Setting hit points or magic by script (`0a21:06fd`) and items' scripts on use are open; there are still no monsters.
- **MM3 remake, round 9 (2026-12-27):** the item screen `OV7+0x0F1C` (wear, take off, give, throw away, use; 2,500 made-up runs) and item use in fights (1,410 of 1,500 whole fights equal, 90 without verdict, 0 different) equal the program (`tools/mm3/{items,member}.ts`, `rules_oracle/rules13.py`, game-rules §30-31); casting outside a fight (code grade) and rest are wired. The order of item powers is read from the user's executable (`itemPowerSpell`): a list copied out of a jump table is game data too. Open: spells 4, 24, 37, 55, 57, 66, the full-pack screen, town services, outdoors.
- **Lands of Lore remake, round 13 (2026-12-27):** monsters are defined, placed and drawn as the program does it (`tools/landsoflore/monsters.ts`, `rules_oracle/monsters.py`, game-rules 4.7; script functions 11, 56, 63): 3,262 of 3,264 views of the user's levels equal by pixels (in the other two the program shows leftovers of its unpack buffer); of the general view census 167 of 11,187 have no verdict, cause not found. `.TLC` files are the tables for see-through monsters. Monsters shut their square but do not act yet; keeping them across levels is ours. Re-run `npm run lol:extract`.
- **Lands of Lore remake, round 14 (2026-12-27):** monsters take their turns (`tools/landsoflore/monster-turn.ts`: standing, noticing, guarding, wandering, walking, chasing, the waits, the fall), equal to the program over 9,600 made-up timer runs (`rules_oracle/turns.py`, game-rules 4.8); blows and ranged attacks are only reported. Level 1's monsters stand until something wakes them (the program's rule). Monsters wait while text is up (ours). The view census's missing verdicts were the harness's instruction budget: 11,186 of 11,187 now equal, one differs only inside a long batch.
- **MM3 remake, round 10 (2026-12-27):** the town services (smithy, training, temple, bank, inn, tavern; `tools/mm3/services.ts`, `remake/town.ts`) and item-screen modes 1 to 6 and 8 equal the program on made-up state (`rules_oracle/rules14.py`, `rules13.py --venue`, game-rules §32), which brings spells 4, 55, 57 and 66 and the full-pack screen. Wording and layout are ours; shut hours, number entry and the inn's sign-in are code grade. A stub of the leave routine had hidden that every service moves and turns the party. Open: guild, service 7, arena, shop restocking, the inn's roster screen, outdoors. Re-run `npm run mm3:extract`.
- **Lands of Lore remake, round 15 (2026-12-27):** monsters' blows, members' hit points (`0a21:06fd`), falling, timed effects and the lost party equal the program in whole runs together with the monsters' turns (`tools/landsoflore/monster-blow.ts`, `rules_oracle/turns.py fights`, 14,133 made-up runs, game-rules 4.9; each special effect was taken only 1 to 8 times); the engine offers `over(state)`. A `cdq` in the 16-bit listing is `cwd`: a shifted product is a signed word. The scene and menu the program shows for a lost party are not in, the party cannot strike back yet, and most ranged attacks are open.
- **MM3 remake, round 11 (2026-12-27):** the guild (spells bought; open only at night), the jester and shop restocking `R+0xC1E6` equal the program (`rules_oracle/rules14.py`, 2,700 whole screens over nine entries, game-rules §32.1). Correction: service 7 is the arena (not ported), 8 the jester. Movement and map edges outdoors were already compared; what is missing for walking outside is the outdoor view, one routine of about 8.5 KB at `OV4+0x50B2` (survey and order of work in `docs/mm3/remake-plan.md`). The inn's roster screen is open. Re-run `npm run mm3:extract`.
- **Lands of Lore remake, round 16 (2026-12-27):** the party strikes back: the click on the weapon, script functions 64, 65, 92, 108, 109 and 113, damage to monsters and their answers, death, drops, experience and levels equal the program in whole fights with made-up weapon scripts (`tools/landsoflore/attack.ts`, `rules_oracle/turns.py fights`, 15,625 runs, game-rules 4.10). A null control must change the expected memory as well as the port's: several of rounds 14 and 15 changed only one side and could not fail (measured again). Magic, most ranged attacks and blows at walls are not in. Re-run `npm run lol:extract`.
- **Ishar remake, round 1 (2026-12-25):** Ishar 1's own scripts run on our TypeScript ALIS VM (`tools/ishar/vm/`), written from the user's `T.X` only and checked opcode by opcode under Unicorn (`tools/ishar/vm_oracle/`; 223 of 230) and frame by frame (217 frames). Engine `tools/ishar/remake/` (shell entry `ishar`; needs `npm run ishar:vm-extract`; the other three titles are planned on the same VM). Hypotheses: main-loop timing and input; bitmap drawing is not compared with the original; no sound. Plan `docs/ishar/remake-plan.md`. The older `tools/shared/{silmarils-unpack,alis-interp,alis-disasm}.ts` are partly from the MIT project alis (`tools/shared/alis-LICENSE.txt`); the VM does not use them, only the extractor's RLE path does.
- **Ishar remake, round 2 (2026-12-25):** Ishar 1's input (code grade), the game's own save and load (an emulated floppy in the shell store; the user's files are never written) and bitmap drawing (8,040 of 8,040 cases equal to the original, `tools/ishar/vm_oracle/blit.ts`); whole frames equal through talk, sheet, map and a fight. The movement pad's top row steps, its bottom row turns. Two drawing mistakes of the original are reproduced. Older shell saves do not load (version 3). Hypothesis: frame pacing (a held pad button repeats, from about 160 ms). No sound. Plan `docs/ishar/remake-plan.md`.
- **Theron's Quest, first round (2026-12-25):** Dungeon Master: Theron's Quest (PC Engine CD) decodes: 7 dungeons, 34 maps with their object chains (`tools/theronsquest/pcecd/`, `npm run theronsquest:data`; needs `chdman extractcd` output in gitignored `data/theronsquest/pcecd/`). It is Dungeon Master 1's data model as little-endian in-memory structures, not a `DUNGEON.DAT` file. Round 2: the game's own reader and drawer run on an offline HuC6280 harness (`oracle.ts`, `machine.ts`, tooling and tests only); every open square's four views are captured from the drawer (`npm run theronsquest:views`, minutes per dungeon, no creatures or door movement) and the walker shows them. Start pose, per-map lists and teleporters confirmed; the drawer's piece tables are open (`tq-pieces`). `docs/theronsquest/`.
- **Perihelion and Zombi, second round (2026-12-25):** walkers with the game's own movement, compared with the executables under Unicorn. Perihelion (`tools/perihelion/amiga/{rules,events,pictures,media}.ts`): ladders and teleports work, 50 lock records keep doors shut (which event opens them is open: `peri-event-handlers`); the overhead maps are battle arenas, not levels. Zombi (`tools/zombi/amiga/{move,items}.ts`): all of `move()`, objects and the walking figure drawn in the rooms. Main-routine tables for a remake are in each `plan.md`; no combat is harnessed.
- **Gold Box, later titles (2026-12-25):** Champions, Death Knights, Dark Queen, Gateway and Treasures (`data/ssi/`). Wall textures by the games' own composition, read from the code (`tools/shared/goldbox-{cok,dqk}-walls.ts`); sprites and pictures (`goldbox-krynn-pic.ts`, `goldbox-glib-image.ts`); script operand counts per title from each executable's own command handlers (`goldbox-ecl-exe.ts`: every script walks with no unknown opcode; Death Knights uses the later engine's shapes). Walkers draw only the wall straight ahead. No rules traced. Survey for a shared remake engine, Gateway first: `docs/goldbox-remake-survey.md`; the scripts' memory map is the main gap.
- **Ishar remake, round 3 (2026-12-25):** Ishar 1's sound driver (effects, samples, pattern music) is ported from `T.X` (`tools/ishar/vm/sound.ts`), equal to the original under Unicorn on made-up data and in whole frames; it plays through `ShellAudio.stream` (`remake/paula.ts`, mixing hyp). Script passes take the processor's time (`remake/pacing.ts`, assumed A1200 speed, hyp). The game's own load works in the browser. `machine.heard` keeps 25 frames only: a tool that records must drain it at least that often. Open: buildings, inn, recruiting and a won fight not played; the other three titles.
- **Abandoned Places 1 and 2 (2026-12-25):** both views, with doors, stairs, gates, monsters, items and chests, are our own TypeScript and pixel-equal to the games' renderers under Unicorn (1,302 and 1,037 views; harnesses in each title's `amiga/oracle/`, hashes only). Closed doors block, AP2's stairs and pits are followed (its movement routine matches on every cell). A harness must load the files the kernel loads later (`item.dat`), or items look right and are wrong. Rules, triggers and new-game starts are open; routine tables in each `plan.md`.
- **Abandoned Places 1 and 2, round 2 (2026-12-25):** movement, doors, stairs, teleports, switches, plates, levers and locks (`tools/abandonedplaces{,2}/amiga/world.ts`), item and character records (`records.ts`) and AP1's melee and explosion hits (`fight.ts`) equal the games' routines; the walkers run them. AP2's mechanism programs are in `button.dat` (loaded by `menu`, so a harness that skips it sees zeros); its new game is level 0, (10,15), north. AP1 starts on the world map, not in a dungeon (code). Scan for retail bytes against the unpacked files in `build/cache/abandonedplaces{,2}`, not `data/`. Open: monsters, AP1's world map, AP2 `chargen`, gate animation.
- **Abandoned Places 2 remake, round 3 (2026-12-25):** shell entry `ap2` (`tools/abandonedplaces2/remake/`, needs `npm run ap2:assets`): the game's party generator and new-game start, 28 levels with their mechanisms, messages, items, chests, sheets, save and load. Messages, item handling, `chargen`, level and hit-point rolls, monsters (movement, attacks, death) and hand blows equal the game's routines (`tools/abandonedplaces2/amiga/oracle/`, data-structure 6.7-6.8). Frame time (100 ms) is a guess; the layout and strike lines are ours. Open: missiles, thrown and shot weapons, spells, party death. AP1's monsters are not started.
- **Abandoned Places 2 screen, round 4 (2026-12-25):** the play screen, character sheet and carried-places panel are composed by our own code and equal the game's redraw routines pixel for pixel (`tools/abandonedplaces2/amiga/{screen,sheet-screen}.ts`, `oracle/screen.py`; line blits, so the leader's frame, are outside the comparison); re-run `npm run ap2:assets`. A loop pass is 6 ticks (code; 120 ms if the tick is the PAL blank, hyp). Levels are gained in play. The chest and party-making panels are still plain. Open: missiles, spells, item use, gate and attack drawing; AP1's monsters.
- **Crystal Dragon and Evil's Doom (2026-12-25):** Crystal Dragon's static view (`tools/crystaldragon/amiga/scene.ts`: doors, frames, decorations, the game's own occlusion) and movement (`movement.ts`) equal the game's routines under Unicorn; new game, areas and passages are followed; `view-model.ts` is gone. Evil's Doom: a new game is save slot Y, closed doors block (not drawn yet), stairs and teleports are followed; the forward step is checked in all five modules. Monsters, items, triggers and rules are open in both.
- **Evil's Doom view (2026-12-25):** walls, doors, decorations, stair pictures and monsters equal each dungeon module's own drawing routine on all 36 levels (`tools/evilsdoom/amigaaga/scene.ts`, `emu/view_oracle.py`, hashes only; regenerating takes about 15 minutes). Re-run `npx tsx tools/evilsdoom/amigaaga/export-walker.ts`. Monsters show only where the new-game state marks their cell (few levels). Floor items, objects, monster AI and scripted passages are open; Crystal Dragon's triggers (`cd-record-lists`) are read, not ported.
- **ScummVM-derived extractors replaced (2026-12-25):** `tools/eotb/`, `tools/eotb2/`, `tools/landsoflore/`, `scripts/kyralib/` and `scripts/mm1lib/` are our own code now (row `gpl-derived-extractors` in `docs/remake-TODO.md` lists what is left). Wall sets of EOB1 and EOB2 (DOS) hold **two** colour tables, bytes 2-17 for the backdrop and 18-33 for the walls: pass `wallTiles`. Re-run `npm run eotb:extract` and `npx tsx tools/eotb2/export-dungeon.ts data/eotb2/dosvga`.
- **Gateway to the Savage Frontier, round 2 (2026-12-25):** script memory (`script-mem.ts`), the script commands (`vm.ts`: 32 harnessed, the rest code grade), the 3D view's draw list (`view.ts`) and the forward step, doors and clock (`rules.ts`) equal the game's routines under Unicorn (`tools/gatewaytothesavagefrontier/oracle/`, synthetic vectors). Pixels are not compared with the running game. The original never returns from bashing a wizard-locked door with a weak first member; the port reports `hang`. Champions and Dark Queen have different view code. Plan: `docs/gatewaytothesavagefrontier/remake-plan.md`.
- **Gateway remake, rounds 1-2 (2026-12-25):** shell entry `gsf` (`tools/gatewaytothesavagefrontier/remake/`, needs `npm run gsf:extract`): the user's saved party, walking, doors, level scripts, text, menus, typed input, pictures, save and load; combat, camp, shops, temple, vault and treasure are labelled stand-ins. Saves hold only changed script bytes, never the strings answers are compared with: keep it so. The locked-door hang is a failed bash (deliberate). Not compared with the running game. Next: round 3 of the plan.
- **Gateway remake, rounds 3-4 (2026-12-25):** items and `recalculate` (`items.ts`), camp, rest, effect expiry, memorising and part of the casting outside combat (`camp.ts`) equal the game's routines (data-structure 12-13); keys V (character) and C (camp). Re-run `npm run gsf:extract`. Screens are our own layout. Open: combat, frame art and font (`gsf-screen-frame`), most spell routines (`gsf-spells-effects`).
- **Gateway screen and combat rules (2026-12-25):** the remake draws the game's frame (`frame.ts`: same tile and fill calls as the game's routines) and font at 320x200 (`remake/game-screen.ts`; re-run `npm run gsf:extract`). Combat preparation, turn order, to-hit, saves, damage, backstab and one whole attack (`combat.ts`) and the dungeon battlefield (`battlefield.ts`) equal the game's routines (data-structure 14-16); turns, sprites and a fight in play are open (`gsf-combat`).
- **Gateway fights (2026-12-25):** the computer's turn (`turns.ts`, `sight.ts`), the player's turn (`player.ts`), weapon choice, round end, aftermath (`fight.ts`) and monster conversion equal the game's routines (data-structure 17); the remake plays dungeon fights from the script to the words it reads afterwards (`remake/fight.ts`, saves mid-fight; set-up, screen and difficulty scaling are code grade; re-run `npm run gsf:extract`). No spells in fights (`gsf-spells-effects`), no outdoor fights. Message wording is ours: never copy the game's.
- **Gateway spells in fights (2026-12-25):** the casting path `0x3CFAA` for 15 level 1 and 2 combat spells and the computer's spell choice equal the game's routines (data-structure 19; `casting.ts`, `effects.ts`); the remake casts them (C). What effects do inside ordinary attacks is wired by us at blow and save moments only. `remake/longplay.ts --seeds N --steps N` plays from the saved party and lists what stops it: the vault, outdoor map and fights, scripted treasure, party menu, shop, temple.
- **Gateway money and shops (2026-12-25):** pool, share, take, drop, buy, scripted and random treasure equal the game's routines (`treasure.ts`, data-structure 20); the shop, vault and treasure menus are ours (`remake/trade.ts`); the vault lives in the remake's save. Open: temple, party menu, selling and appraising (`gsf-temple-party`), outdoor map and fights.
- **Gateway temple, appraise and sell (2026-12-26):** the temple's ten services, gem and jewellery appraisal and item sales equal the game's routines (`temple.ts`, `treasure.ts`; data-structure 21; the services' 'no' answers and the menu around them are code grade); a script's treasure joins the next won fight's loot (`joinLoot`, code). Open: party menu, a companion joining, outdoor map and outdoor fights.
- **Gateway outdoors (2026-12-26):** outdoor levels are 16x16 tile grids in the dungeon block's first plane; the map (`overland.ts`), moving, the wilderness battlefield and outdoor fights equal the game's routines (data-structure 22) and are in the remake. The redraw must set word 0x4CF6 (the side ahead) or no outdoor step succeeds; a river takes an extra step (the game's script). Whether the game's outdoor fights are as hard as the remake's is not known (`gsf-outdoor-strength`). Open: party menu, companion, routine 0x80F.
- **Gateway monster set-up (2026-12-26):** `addMonsters` with its loader equals the game's, so outdoor fights are as hard as the data makes them (difficulty 2 = stored hit points; closes `gsf-outdoor-strength`); copies after the first carry items and effects reversed; outdoor fight ground is `WildCom.tlb` (re-run `npm run gsf:extract`); the party menu's lines are harnessed (`party-menu.ts`), data-structure 23.
- **Gateway training and combat palette (2026-12-26):** the training hall with its level-up equals the game's (`training.ts`, data-structure 23.3: the fee is asked before the character is examined, class loops over 8) and opens from a script's party menu (pages are ours); fights use screen mode 0's palette (`palette.ts`), ground brown outdoors and dark grey in dungeons (section 18; corrects the dungeon-palette claim). Open: the other party menu actions.
- **Gateway companions (2026-12-26):** joining, leaving and engine routine 0x80F (money changing) equal the game's (`companion.ts`, data-structure 23.4) and are in the remake; with a full party (eight) nobody joins but the newcomer's morale byte still lands on the current member, who then counts as a guest, as in the game. The `--heal` bot meets no unported part on its routes any more; nothing is compared with the running game.
- **Gateway, a party of one's own (2026-12-26):** character creation (`creation.ts`) and the test for adding a member equal the game's; remove, drop and the start position are code grade (data-structure 24); the pages are ours (`remake/make-screen.ts`). New game asks for the saved party or a new one; made characters live in that game's save only (`gsf-roster-across-games`). Correction: training clears 18 spell-slot bytes, not 12; put random values in the fields a routine clears, not only in its inputs. Open: modify, change class.
- **Gateway spells, effects and turning (2026-12-26):** 41 spells in fights, 55 effects at every moment the ported rules raise, and turning undead (`turning.ts`) equal the game's (data-structure 25); made characters persist in the shell's title store (`roster`). Open (`gsf-spells-effects`): the other level 1-3 spells, level 4 up, spells outside fights. Before stubbing a routine as drawing in a harness, check that nothing reads what it returns; keep committed vector files under about 1.5 MB.
- **Gateway item use (2026-12-26):** using items in a fight, casting out of them and the computer's choice of item equal the game's (`itemuse.ts`, data-structure 26); Use is in the turn menu and on the character page (wiring code grade); scribing is open. The `--new` bot buys, readies and rests; made parties still often die early, since some fights are far above level 1 and guards break off a rest on most town squares.
- **Gateway dispel, cures and rest breaks (2026-12-26):** spells 31, 37, 39-41 and 46 equal the game's (data-structure 27; dispel's quirk kept: only the first target is worked on). Rest breaks and the outdoor encounter come from script words, the place and rolls, never the party's strength (code); the break counter A4-0x2964 carries between rests.
- **Gateway recalculation (2026-12-26):** `recalc.ts` = `0x1ED54` for all six attributes (data-structure 28); enlarge, reduce, friends and strength equal the game's in fights and are code grade outside; the temple's curse case recalculates. Potion, wand and scroll tried in the browser from a prepared save.
- **Gateway lightning and stinking cloud (2026-12-26):** both, and cloud removal in dispel, equal the game's on the dungeon battlefield (data-structure 29; drawing not compared). A fight's round end takes one turn off every timed effect (`roundPasses`; the remake had missed it).
- **Gateway, the last spells of levels 1 to 3, and scribing (2026-12-26):** spells 10, 26-28, 43 and scribing (a marked scroll is copied at the next rest) equal the game's (data-structure 30); stinking cloud and lightning are played, saved and drawn in the remake's fights; a fight round moves the game clock a minute (code).
- **Gateway aiming, modify and change class (2026-12-26):** the target picker (`aim.ts`, `0x192B2`) for the player and the computer, the scribe command's scroll list, modify and change class equal the game's (data-structure 31); area spells go off at the aimed square. Cursor order and keys are ours; renaming is not ported.
- **Gateway census (2026-12-26):** training never gives a spell above level 3; nine more spells outside fights and two that items carry equal the game's; a static walk of the scripts (13,610 commands) finds one stand-in left, the ending (`gsf-ending`); damage dealt by scripts now hurts (code grade) (data-structure 32).
- **Gateway ending, script damage, identifying (2026-12-26):** the script's damage command as a whole, seven more effects and identifying equal the game's (data-structure 33); the ending's six pages are read from the user's executable at export (`amiga/ending.ts`; re-run `npm run gsf:extract`; drawing code grade); renaming asks for a typed name (ours). Open: sound, one item spell.
- **Gateway effects in attacks (2026-12-26):** whole attacks between fighters carrying effects equal the game's (order of moments in data-structure 34.1), and every effect the user's monsters carry has its handler; script damage hears effects too; the engine offers `over(state)`. Sound is surveyed, not built (`gsf-sound`, remake-plan.md "Sound").
- **Gateway sound (2026-12-26):** the sample player and the fight tune make the game's audio requests (`sound.ts`, `oracle/sound.py`), fights ask for each sound where the game does (recorded in the vectors; dungeon steps and fight set-up code grade), and `remake/sound.ts` plays them; re-run `npm run gsf:extract` (silent without). Nobody has listened yet (`gsf-sound`). A fight without strikes ends after 15 rounds (data-structure 35).
- **Gateway songs (2026-12-26):** the song sequencer makes the game's register writes (`oracle/song.py`; the user's three songs by hash) and the songs play in the remake (their call sites code grade); a forward step in a dungeon sounds twice in the game too (`oracle/dungeon_sound.py`); Ctrl+S is the game's sound switch. Re-run `npm run gsf:extract` (data-structure 35).
- **Gateway play audit (2026-12-26):** a browser pass by player keys (own and saved party, town services, camp, fights, save and reload) is in `docs/gatewaytothesavagefrontier/remake-audit-2026-12.md` with what still separates the remake from a complete game: above all, nothing is compared with the running game (`gsf-remake-play-check`, the user). For long browser runs in the shared tree use a scratch vite config with watching off.
- **Treasures of the Savage Frontier remake, round 1 (2026-12-26):** the overlay executable runs in the harness (`tools/treasureofthesavagefrontier/oracle/tsf.py`, stubs resolved from `HUNK_OVERLAY`), and Gateway's oracles can be run on its routines (`match.py`, then `run.py NAME`; output in gitignored `build/tsf/`). Two of 46 pass, three differ, 41 give no verdict yet (not the same as differing). The script address space differs, so script memory gets its own port; a Gateway rules module is shared only once its own oracle passes here. Never open the data folder's `Solution` or `Journal`. Plan: `docs/treasureofthesavagefrontier/remake-plan.md`.
- **Treasures remake, round 2 (2026-12-26):** script memory (`script-mem.ts`: words 1..0x334, character fields 0x401..0x800, script bytes 0x8000..0xB6B0), the 3D view's draw list (`view.ts`; the walk over the squares is Gateway's `composeView` under `ViewRules`) and the forward step with its clock (`rules.ts`) equal the game's routines on synthetic data. Locked doors and the overhead map are open.
- **Treasures remake, round 3 (2026-12-26):** shell entry `tsf` (`tools/treasureofthesavagefrontier/remake/`, needs `npm run tsf:extract`): walking and turning with a labelled stand-in party on a plain layout of ours; palette and sky colours read where the program loads them (`oracle/palette.py`). The start square is the program's (code), the start map is our choice (`tsf-remake-start-map`). No scripts, party, doors or fights; colours not compared with the running game.
- **Treasures remake, round 4 (2026-12-26):** the dungeon uses screen mode 3's palette (A4-0x71D4; round 3 had mode 0's table, matched by likeness to Gateway: follow the mode the drawer itself selects), and a new game's block is 16 (code). Re-run `npm run tsf:extract`. Next: the script commands (`tsf-remake-script-commands`).
- **Treasures remake, round 5 (2026-12-26):** 29 of the script commands (sums, compares, jumps, IFs, strings) equal the game's handlers; Gateway's `Vm` runs both titles, with memory access as a parameter (`ScriptIo`; `tools/treasureofthesavagefrontier/vm.ts`, `oracle/vm.py`). `census.ts` walks all 30 script blocks: 20,588 commands, 7,311 of them still stand-ins (text, pictures, menus, encounters). The engine runs no script yet (`tsf-remake-script-engine`).
- **Treasures remake, round 6 (2026-12-26):** a block's entry, step and look scripts run in the engine (`remake/script.ts`: text, pictures, horizontal menu, block and map changes, code grade; re-run `npm run tsf:extract`). Encounters, fights and treasure are passed over, so what a script does after one is not the game's (`tsf-remake-encounters`); typed answers stop the script and are never read. Saves hold changed script bytes, never text.
- **Treasures remake, round 7 (2026-12-26):** a new game has the user's saved party (`remake/party.ts`; never write its names or contents anywhere), `%` and a hex digit in a text sets its colour, and script commands 0x1D (wait for Return), 0x22 (yes / no) and 0x23 (clear and stop) are the program's. Round 6 had named them after the other titles' tables (party strength, surprise), and its way out of block 16 came from that mistake: read a handler before naming its command. No way off block 16 is known yet. Gateway's `recalculate` does not hold here (389 of 600). Re-run `npm run tsf:extract`.
- **Treasures remake, round 8 (2026-12-26):** every script command the walk reaches is named from its own handler (`tools/treasureofthesavagefrontier/commands.ts`, graded; many are code grade). Leaving block 16 needs won fights (code), and fights are not ported: each counts as not won and says so. What fights need, Gateway oracle by oracle, is in remake-plan.md "Round 8". Name a harness stub by its address until the routine has been read: a guessed name made the vectors seem to confirm the guess.
- **Treasures remake, round 9 (2026-12-26):** the derived character values (`items.ts`, 0x24700, a port beside Gateway's) and monster loading (`monsters.ts`: Gateway's stored layouts and record converter, command 0x0B's own steps) equal the game's routines on made-up data. The engine loads and forgets monsters; a fight still counts as not won. Estimate to a first fight: about eight rounds, battlefield first (remake-plan.md "Round 9"). Re-run `npm run tsf:extract`.
- **Theron's Quest, round 3 (2026-12-25):** our own view renderer (`tools/theronsquest/pcecd/{view,blit,pieces}.ts`) equals the game's drawer on 10,925 of 10,944 views (`npm run theronsquest:verify-view`); the walker draws with it (`npm run theronsquest:data`). Open: movement rules, creatures, thing fields, nine views.
- **Theron's Quest, round 4 (2026-12-25):** the party's actions (`tools/theronsquest/pcecd/play.ts`: steps, stairs, pits, teleporters, doors, wall switches, floor plates) are compared one action at a time with the program (`npm run theronsquest:verify-play -- walk|plate|switch|button`: switches 188 of 190, buttons 45 of 45, special floor squares 1,128 of 1,264; nearly all the rest are generated creatures and launched projectiles, which are not ported). Open: creatures (`$A32F`), thing fields, a shell engine (described in `docs/theronsquest/plan.md`).
- **Theron's Quest, round 5 (2026-12-25):** creatures are drawn (`view.ts`; 1,707 of 1,710 views with the groups in place equal the program's, `npm run theronsquest:verify-creatures`) and stand still in the walker; generators work. With creature behaviour held, all wall switches, door buttons and special floor squares equal the program, and 10,352 of 10,358 actions in runs of up to 40 (projectiles and explosions are not compared). Open: creature movement and attacks, projectiles, thing fields, champions.
- **Theron's Quest remake, round 6 (2026-12-25):** shell entry `theronsquest` (`tools/theronsquest/remake/`, needs `npm run theronsquest:data`): choice of the seven dungeons, walking, doors, switches, one hand that takes and puts objects (floor, alcoves, keyholes, plates), save and load. Click boxes, object types and object actions equal the program (`npm run theronsquest:verify-{zone,objects,items}`). Champions (`tq-champions`), creature movement and combat are open; the 166 ms pass is a guess; the plain layout is ours.
- **Liberation, movement and interiors (2026-12-25):** party movement with stairs, ramps and falls (`tools/liberation/cd32/move.ts`), street views and building interiors (`interior.ts`) equal the game's code in the harness; the walker enters and leaves buildings. City, plot and building generation is still the game's code at export (never in play). Doors, signs, people and droids are not drawn (`lib-o3dg-chunks`); a shut door is invisible.
- **Liberation, objects indoors (2026-12-25):** doors, lifts, furniture and fittings in buildings are drawn offline by the game's own vector / tridee / math libraries in the harness (`tools/liberation/cd32/emu`, own blitter model `blitter.h`, not compared with a real machine: `lib-blitter-check`) and composited as layers (`objects.ts`, `export-objects.ts <world> <zone>`: about half a minute a building, resumes; check `verify-objects.ts [world] [zone] [buildings] [poses]`, which takes about two minutes with no arguments). So far 15 buildings of zone 8 are exported. Street doors, signs, people, droids and the TypeScript generators are open.
- **Browser checks side by side (2026-12-25):** every session or agent uses its own server port and its own Chrome debugging port, and stops its server by its own process id, never by "whatever listens on the port". Two runs on the same ports drove each other's pages and left false errors.
- **W6 SNES art (2026-12-25):** the remake can show the SNES version's walls and monsters (off by default: F8, `?w6art=snes`, title store `art`; needs `npm run w6:snes:monsters`, `w6:snes:view`, `w6:snes:windows`). Nothing is matched by hand: the SNES monster table goes by the Amiga's monster numbers and the mazes are the same at the same global coordinates (`docs/wizardry6/snes/data-structure.md` 3.11.1, 3.14.14). `remake/monster-art.ts` hooks the scene drawer (`W6SceneCtx.skin`), `remake/snes-walls.ts` runs the SNES view walk on the live Amiga maze; both paint true colour over the view window, using the cover bits `W6Screen` keeps of what `drawCels` drew. They write no game memory and draw on no generator. A round is recorded with one picture set, so a switch shows after it. Shared screens take a title's own switches (`SharedScreens.switches`). Open: people and chests (`w6-remake-snes-people`).
- **Engine script bytecode in play (2026-12-13, user decision):** the run-time rule covers machine code. A game's own script bytecode (Ishar / Crystals ALIS, MM2 `event.dat`) may run in play on our verified TypeScript port of its VM with no inventory entry, if every script is extracted from the user's files by offline tooling before play (gitignored `public/assets/`, no unpacking at load). `docs/remake-architecture.md` "Engine script bytecode".
- **Rules pass 5-7 additions (2026-11-26):** W6 pass 7 (chest traps, thief skills, entity dispatcher, group renumbering, loot hand-out, 8 spells as data; game-rules §12), MM2 (exchange-stats, party toggle, disarm, trap effect; starting gold 0), MM3 (party skill check, absent-list footprint audit), MM1 pass 5 (chest flow, equip/remove/trade/discard, terminal screens, event table coverage 94.6%), BC LIGHT/hold effects. Open items are in each game's TODO.md.

Both games share the generic `@seer-project/dungeon` walker package, which
lives in `~/Development/seer/packages/dungeon/` (linked via `file:../seer/...`).

## Extraction Status

`docs/blackcrypt/amiga/data-structure.md` is the source of truth for file
formats — read it before touching an extractor. This section is a quick
index plus a log of dead ends worth not repeating; where the two disagree,
`data-structure.md` wins.

### Solved and extracted
- **bcdfr**: 4 full-screen images (Raven logo, Title, Logo banner, Plot text)
- **bcdfo**: **36** character portraits (32×24×6bpp) + 23 **7-plane masked** UI elements via LAB_010D descriptors + three 8×8 fonts and the mouse-pointer sprite bank. Fully accounted, 0 remainder.
  **Correction:** previously miscounted as 109 — tiles 36-108 are not more
  portraits, they're the same-file-but-differently-shaped LAB_010D UI
  descriptor region (already separately extracted correctly by
  `scripts/render_all.py` → `sprites/ui.*`) misread at the wrong fixed
  576-byte stride. Tile 36 starts at exactly `0x60+36×576=0x5160` = desc00's
  own source offset. Fixed in `tools/shared/game-config.ts`
  (`N_REAL_PORTRAITS=36`); see data-structure.md's bcdfo section for the full
  writeup, including ~8.3KB across 4 gaps between known UI descriptors that
  still isn't accounted for by any of them.
- **bcdfb–bcdfn** (monster sprites): 204 sprites, byte-exact across all 13 files, 0
  unknown palette indices. `scripts/extract_monsters.py` →
  `public/assets/blackcrypt/amiga/sprites/monsters.*`. The "vertically scrambled"
  symptom recorded in earlier notes was a decode-offset bug (RLE stream starts at
  byte 1402, not immediately after the directory) — not a bitplane ordering
  problem, and not fixed by frame-splitting (that theory is wrong, see
  data-structure.md's "Animation frames" correction).
- **bcdfa** (BCSPEED effect animations): a **mixed** container — do not split it
  blindly into RLE streams (the old "887 streams", "stream 407", "streams 708–739"
  and "32×14 @4bpp" claims all come from that mistake and are wrong). Locate blocks
  by marker string. `BCSPEED\0GFK\0`: one RLE stream starting at `bcdfa+0x0DFFB`
  (the 336 raw bytes before it are the tail of the effect sound bank's last
  sample, **not** a "movement/delta table" as previously guessed — see the
  sound-bank entry below), 16 records of `12-byte name + BE count + count×224`, each
  frame a 16×16 sprite in 7 planes (mask + 6bpp EHB). 73 frames, **confirmed**
  100% against the DOS port's 73 16×16 spell effects. `BCSPEED\0PRG\0`: 34
  **uncompressed** records of `name + BE count + count×3`. Decoders live in
  `scripts/bclib/bcdfa.py`; assets via `scripts/render_all.py` → `sprites/bcspeed.*`.
- **bcdfa's offset-0 RLE stream** (18,932 B) is **not** BCSPEED data — it's the
  in-dungeon "Adventure Screen" **UI panel bank**: the class LV:/AC: stat panel
  (`as_stats`, confirmed against `data/default-2.png`'s CLERIC panel and DOS
  `clipper.clp`'s "AS Stats", 99.360%), the portrait placeholder frame
  (`face_square` vs DOS "Face Square", 98.810%), the twin-gem ring-slot graphic
  (`gem_stone` vs DOS "Gem Stone", 100%), the Save/Rest buttons (`options` vs DOS
  "Options", 100%) and the movement compass (`up_arrows` vs DOS "Up Arrows",
  100%) — plus one unidentified 24×24 checkerboard dither tile and one
  ambiguous second `as_stats` occurrence (see data-structure.md's "bcdfa — UI
  Panel Bank" for the open question on that last one).
  `scripts/extract_bcdfa_ui.py` → `sprites/ui-panel.*`.
- **bcdfa's `0x06F4D`–`0x0DFFB` span** (28,846 B) is a raw **signed 8-bit PCM
  sound bank** — the BCSPEED effect sound effects — not the "336-byte raw
  movement/delta table" this project previously guessed. 10 samples tile the
  span with zero gap, byte-identical (`XOR 0x80`) to 14 of DOS `clipper.clp`'s
  22 sound entries; the other 8 are the already-known bcdfb/c/f/j/m monster
  sound bank samples, so every DOS sound is now accounted for.
  `scripts/extract_bcdfa_sfx.py` → `audio/bcspeed-sfx-*.raw`,
  `data/bcspeed-sfx.json`.
- **bcdfa's container directory** (13 entries, S_1 `+0x1DC54`, loader
  `OpenBcdfaFile` at S_1 `+0x1DBD2`): the same in-executable-directory
  mechanism already documented for bcdfx/y/z, applied to bcdfa itself for
  the first time this pass. Sums to bcdfa's exact 197,894 B file size
  (13/13, zero deviation); 10 of 13 entries land byte-exact on
  already-confirmed banks. Closes the long-standing "bcdfa has no known
  loader" gap everywhere it appeared in this project's docs.
  `bclib.read_container_directory`/`read_container_chunks`.
- **bcdfa's `0x10779`–`0x111E1` span** (container-directory entry 4, 4,288 B
  decoded) is the game's **in-dungeon message-log font**: 128 glyphs, 8x8,
  1bpp, full printable ASCII + arrows — confirmed via its own consumer code
  (a scrolling-text blitter at S_1 `+0x1F3D2` reading `$E0(A5)`, stride 8
  bytes/glyph, index = ASCII−0x20), not just by rendering.
  `scripts/extract_bcdfa_font.py` → `sprites/font-mono.*`. The chunk's
  remaining 3,264 B render as a second, legible 8x8 alphabet (136 glyphs,
  3 planes) but no consumer was found for it — extracted as `font-mono2.*`,
  clearly flagged rendered-not-confirmed.
- **bcdft** (LZ77 compressed **game code + data**, not just data): decompressed
  by emulating the game's own 68k decompression routine with musashi, rather
  than reimplementing the custom LZ77 by hand. See `tools/bcdft_decompress/`.
  It produces **two** outputs — `bcdft_decompressed.bin` (S_1, 166,676 B, code
  + graphics/string data) and `bcdft_s2_data.bin` (S_2, 40,808 B, the `A4`
  small-data segment where every global and per-level table lives,
  `A4 = S_2 + 0x7FFE`). The emulator used to run a *fixed* 20 M cycles, which
  truncated S_1 at `0x1FEE0` and skipped the relocation-fixup pass; it now runs
  until the engine returns (~30 M cycles). Regenerate with
  `cd tools/bcdft_decompress && bash build.sh run`.
- **bcdfq palettes**: three contiguous tables at **file** offsets 0x266 (raven,
  16-color), 0x286 (title, 32-color), 0x2C6 (game, 32-color) — confirmed against
  a live Amiberry screenshot. There is no separate "monster" palette;
  `CODE + 0x2C6` in older notes double-counts the 36-byte hunk header and lands
  18 words past the table, into 68k opcodes.
- **Dungeon accent ramp (COLOR26-31) — solved.** It varies **per dungeon
  level**, and the table is not in `bcdfu`. (The tileset *file* is also chosen
  per level, so ramp and tileset do correlate — see the tileset entry below.)
  Authoritative
  table: `bcdft_decompressed.bin + 0x27B00`, **12 entries × 12 bytes**;
  `SetDungeonPalette(index)` at `+0x26900` writes them into the copper list at
  `$510(A5) + 0x6A` (= COLOR26). Per-level defaults: 13 words at
  `bcdft_s2_data.bin + 0x39E` = `0,0,0,0,1,2,2,2,2,2,2,3,3`. Overrides: map
  square flag bit 31 forces ramp 4 (`+0x02D46`), and `bcdfs` action opcodes
  `0x1E`/`0x1F` set it from the action record's byte `0x06` (`+0x0CCE6` /
  `+0x0CD3E`). `bcdfu`'s five palettes are the **epilogue screens'** copies of
  ramps 0-4. Cross-checked against DOS `clipper.clp` palettes. Full trace in
  `docs/blackcrypt/amiga/data-structure.md`.
- **Screenshot capture**: Amiberry IPC screenshot endpoint works (`/runtime/screenshot`)
- **bcdfb–bcdfn trailing data → wall decorations + monster sound bank**
  (**confirmed**): the 9–19 KB per file that follows the monster-sprite RLE
  stream splits at a **fixed 1932-byte** boundary. `[0,1932)` = **3 wall
  decorations × 644 B**, each holding the same object at three view distances
  (16×20 / 16×15 / 16×11, 7 sequential planes = mask + 6bpp EHB; 280+210+154 =
  644 exactly). `[1932,EOF)` = a **raw signed-8-bit PCM monster sound bank**,
  samples back to back, last one ending exactly at EOF.
  **Correction applied in place — this supersedes TWO earlier wrong passes:**
  first "692 standalone 1bpp icons", then "92 7-plane 16×20 icons, 7/file".
  Both were wrong in the same way: they treated 7–17 KB of *audio* as
  bitplanes (every old "icon" index ≥ 7 was PCM), and the second also assumed a
  uniform 280-byte icon stride when the real block is three nested sizes.
  Verified: sound bank matches **8 DOS `clipper.clp` samples byte-for-byte**
  (DOS byte = Amiga byte XOR 0x80); bcdfb's 9914-byte bank is **100 % tiled**
  by three of them with no gap; the 1932 boundary holds 13/13 files with zero
  deviation (lag-644 bit agreement 0.60–0.98 before it, chance after); 0
  unknown palette indices across 23,550 opaque pixels; every decoration renders
  as the same recognisable object at three shrinking sizes (keyhole/lock
  plates, a red-cross panel, a gargoyle face with glowing eyes). See
  data-structure.md's "Trailing Data — Wall Decorations + Monster Sound Bank"
  section. `scripts/extract_bcdfbn_decor.py` → `sprites/wall-decorations.*`,
  `audio/level<NN>-sfx.raw`, `data/level-sfx-banks.json`.
  (`scripts/extract_bcdfbn_icons.py` deleted.)
  > **Correction (2026-11-13):** levels 2/3/4/6/9/11 hold a **special-panel
  > block** between the decorations and the sound bank (4,320-B 80x72 panel
  > body + 112-B inset descriptors + inset pixels, gated by S_1 `+0x21FE8`);
  > the bank is the last `sfx[level]` bytes (S_1 `+0x22002`), 13/13 exact.
  > `scripts/bclib/levelfile.py`; see data-structure.md "Trailing Data".

- ~~**bcdfv** ("sound + sprite container")~~: **SOLVED — and the question was
  malformed.** bcdfv is the **endgame/epilogue sequence data** for `bcdfu`: 16
  sequentially-read blocks, every size byte-exact — congratulations screen
  (320×200, planes 0–3), ornate picture frame (320×200×6 EHB), 8×8×6bpp font
  (59 glyphs, 48 B each, ASCII 0x20–0x5A), **ten 160×99×6bpp narrated
  illustration panels** (1,980 B/plane, 11,880 B each), Black Crypt facade
  intact (320×200, planes 0–4) and destroyed (planes 0–3, plane 4 retained),
  and a 240×153 **one-bitplane** credits graphic (30 B/row × 153 = 4,590
  exactly). Geometry read off the blitter in `LAB_0064`/`LAB_0072`/`LAB_0020`/
  `LAB_0076`, not guessed. There is **no monster sprite and no sound** in the
  file — the old claim came from hand-written speculative comments in
  `bcdfu.asm`, and the "Two Head" sprite everyone was hunting is in `bcdfb`
  and was already extracted (100.00% silhouette match vs. the DOS oracle,
  14/14 frames). `scripts/extract_bcdfv.py` + `scripts/bclib/bcdfv.py` →
  `screens/ending-*.png`, `sprites/ending-panels.*`, `sprites/ending-font.*`,
  `data/ending-script.json`.

### Game rules
`docs/blackcrypt/amiga/game-rules.md` holds the code-derived rules (character record, XP/level-up, melee, spells, world) with a musashi oracle in `tools/blackcrypt/rules_oracle/`; open rules work is in `docs/blackcrypt/TODO.md` (`bc-rules-*`).

### Extraction history (mostly solved — current open work is in `docs/blackcrypt/TODO.md`)
- ~~**Item sprites (dungeon floor)**~~: **SOLVED.** All 180 item icons are
  24x24 @ 6 sequential bitplanes with **no mask plane** (the only Black Crypt
  sprite format without one), 432 B per record, in two RLE streams inside
  `bcdfa`: `+0x1B5B3` -> 75,600 B = 175 icons, and `+0x2FE5C` -> 2,160 B = 5
  icons. Both decode to an exact multiple of 432 with zero remainder.
  Confirmed three ways: the whole bank is byte-for-byte resident in chip RAM
  at `$7D918` in three in-game emulator savestates (75,600/75,600 B); the DOS
  `clipper.clp` port holds the same 180 icons in the same order (entries
  447-621 and 624-628) with 100.000% silhouette agreement
  (103,680/103,680 px); and 13 icon placements in three real screenshots match
  pixel-exactly (3,683/3,683 opaque px). Extractor `scripts/extract_items.py`
  -> `sprites/items.*`. Spec + evidence:
  `docs/blackcrypt/amiga/data-structure.md`, "bcdfa - Item Icon Bank".
  The bcdfo-gap lead was **not** it; those 4 "gaps" turned out not to exist —
  bcdfo is now fully accounted for, 0 remainder (see data-structure.md's
  bcdfo section).
  `gfxNumber` -> icon index is now **confirmed** as `table[gfxNumber]` via a
  236-byte LUT in the decompressed `bcdft` S_1 at `+0x26EF2` (max value 174),
  reached by `MULU.W #$1B0` at five sites - the earlier "no `MULU #$1B0`
  anywhere" note was wrong (it had not searched the decompressed overlay).
  **Item names are also solved:** each `bcdfs` record's word `+0x02` is a
  *tagged* name reference - bit 15 clear = byte offset into the map-item name
  block at `bcdft` S_1 `+0x1C4E2`, bit 15 set = index into a 19-entry `char *`
  table at S_2 `+0x07BA`. 685/685 references in the shipped `bcdfs` resolve to
  an exact string start. Note `+0x1C430` (the offset older notes call "the item
  name block") is where the *starting-equipment* names live; the map-item block
  starts `0xB2` bytes later. `scripts/extract_bcdfs_items.py` ->
  `data/item-names.json`.
- **`bcdfs` has a verified walker**: `scripts/bclib/bcdfs.py`, ported
  instruction-for-instruction from the game's loader (S_1 `+0x188D0`,
  `+0x18570`, `+0x18764`). Walks 13/13 maps with zero deviation (every square
  passes the nibble check; maps 1-12 each end exactly 3,948 B before the next
  map). Use it - do **not** hand-roll a `bcdfs` scan: records are a fixed 20
  bytes, monsters are two of them, every action record is 8 bytes (not "7 for
  the first"), and empty rows are encoded `40 FF` with **signed** column
  bounds, which is what breaks naive walkers on maps 11-13.
- **Equipment-panel paperdoll art**: solved in two banks.
  **Chest armour** = RLE stream at `bcdfa+0x2D05E` -> 13,224 B = **19** x 696,
  32x29 @ 6bpp, no mask, selected by a second LUT at `bcdft` S_1 `+0x270CA`
  (values 0..18). 99.631% silhouette agreement with the DOS port's 19 32x29
  icons (17,567/17,632 px, 15/19 frames pixel-exact) and record 0 matches
  `default-3.png` at (250,33) 928/928 RGB-exact.
  **Large panel art** = **7** records inside the `bcdfa+0x036FD` stream
  (4 x 48x29 crests, 3 x 48x25 body armour; only the left 36 px are drawn);
  records 2 and 4 match `default-3.png` 1044/1044 and 900/900 RGB-exact.
  Extractor `scripts/extract_paperdoll.py` -> `sprites/{armour,paperdoll}.*`.
  The rest of the `0x036FD` stream is **also solved** (48 blit-descriptor
  records, data-structure.md "Large Equipment-Panel Art"); open work is only
  `docs/blackcrypt/TODO.md` (`bcdfa-panel-unidentified-pair`, low).
- **Dungeon-floor item sprites - SOLVED (147 sprites = 49 items x 3 view
  depths).** Pixels = one RLE stream at `bcdfa+0x270C4` -> 31,388 B; geometry =
  a 147 x 10-byte blit-descriptor table in decompressed `bcdft` S_1
  `+0x271B6`, read by the consumer at S_1 `+0x2193E` (`group*30 + depth*10`).
  Variable per-sprite geometry (16-80 px wide, 1-26 rows), 7 planes
  (mask + 6bpp EHB), packed back to back. Selected by the **third** 236-entry
  `gfxNumber` LUT at S_1 `+0x26FDE` (0..48, `0xFF` = no floor graphic).
  Verified: 147/147 descriptors self-consistent and tiling the bank with 0
  gaps/overlaps ending exactly on 31,388; **100.000% pixel match against 43
  placements in 10 real screenshots (7,474/7,474 opaque px)**.
  Extractor `scripts/extract_floor_items.py` -> `sprites/floor-items.*`.
  > **Correction:** this entry previously read "no separate asset class found
  > ... floor items reuse the 24x24 icon, unscaled". That was wrong. The
  > search that produced it was a fixed-record-size `MULU` census, which
  > cannot see a bank whose records carry their own dimensions.
- ~~**Front-facing wall tiles**~~: **SOLVED.** Not small repeating tiles —
  whole per-depth wall bitmaps (Wall 0/1/2 at 176/112/64 px, plus Ceiling and
  Floor) inside slot `$B0` of bcdfx/bcdfz's in-executable chunk directory
  (see the "bcdfx/bcdfy/bcdfz loading mechanism" entry below). The two leads
  this was previously chasing are both retracted dead ends, not the answer:
  bcdfq's appended data is not read via any "self-reading mechanism" (LAB_0019
  opens `"bcdfr"`, confirmed by `strings`, not `"bcdfq"`), and the "Tile
  Table" at bcdfp file offset 0x566C is a character-creation screen layout
  (traced to `LAB_0068`'s literal call-site coordinates; 9× 32×24 + 4× 192×47
  UI positions, not dungeon tiles).
- **bcdfx/bcdfy/bcdfz loading mechanism — SOLVED.** It *is* indirect filename
  construction; the earlier "no partial `"bcdf"` prefix + patched-byte pattern
  either" was a false negative because the template lives in the **decompressed**
  `bcdft` image, not in any raw overlay. `bcdft_decompressed.bin + 0x1DE0A`
  holds one `"bcdf" 'a' 0` template; two routines patch its last byte:
  `+0x21E7E` (`0x62 + level-1` → `bcdfb`..`bcdfn`) and `+0x1DD16`
  (`0x77 + param` → `bcdfw`/`x`/`y`/`z`). The level-entry routine at `+0x1A5CC`
  selects the tileset by hardcoded level range:
  **levels 1-4 & 12-13 → bcdfx, level 5 → bcdfy, levels 6-11 → bcdfz.**
  Combined with the per-level ramp table that gives
  **bcdfy → ramp 1 (violet), bcdfz → ramp 2 (bone/cream), bcdfx → ramp 0
  (levels 1-4) and ramp 3 (levels 12-13)**. Each tileset's chunk directory
  is in the executable (`+0x1DE10`/`+0x1DE5A`/`+0x1DE86`, 3-word entries:
  size, RLE flag, A5 slot, zero-terminated) and each sums to the file's exact
  byte size (3/3, zero deviation). `scripts/bclib/bcdfxyz.py` reads this
  directory (`read_chunk_directory`/`read_chunks`) and the confirmed
  per-sub-image geometry (`iter_sub_images`/`SUB_IMAGES`, 84 named sub-images
  for bcdfx/bcdfz, 47 for bcdfy) directly — `render_all.py` no longer scans
  RLE-decompressed payload sizes (`find_payload_by_size`, retired: it was
  blind to raw-stored chunks and to same-size collisions) and no longer
  defaults to a blanket bcdfu-variant-0 palette; it calls
  `read_dungeon_palette_for_tileset` per file, matching the ramp table above.

### Extraction Paths Tried (historical — do not repeat)

| Format | Approach | Result | Notes |
|--------|----------|--------|-------|
| bcdfb | RLE decompress all streams, use dir offsets into concatenated output | **204 sprites correct** | Root cause: offsets into decompressed data, not raw file |
| bcdfb | 7-plane seq planar at directory offsets (raw file) | Noise | Was reading raw compressed data as if uncompressed |
| bcdfb | 42-entry dir + RLE decompress + 7-plane sequential, stream start at 0x4A4 | 204 sprites, misaligned | Wrong stream start — 214-byte raw table between directory and RLE data was decoded as if compressed |
| bcdfb | Frame-splitting entries sharing data_off by dividing height evenly | "495 animation frames" | **Wrong** — entries sharing data_off are a normal/mirrored pair of the same image, not sub-frames. See data-structure.md. |
| bcdfa | 64×24 tiles, 6bpp, RLE streams | 280 tiles, unrecognizable | |
| bcdfa | 32×24 tiles, 6bpp, RLE streams | 599 tiles, unrecognizable | |
| bcdfa | Split whole file into RLE streams from offset 0, index blocks by stream number | "887 streams", "stream 407", "streams 708–739", "streams 0–1 = viewport masks" | **Wrong — retracted.** bcdfa is a *mixed* container; the `.PRG` block is uncompressed and the `.GFK` stream starts at a specific offset. Every stream-index-based bcdfa claim descends from this. Locate blocks by marker string. |
| bcdfa | 32×14 @4bpp, BCSPEED.GFK 16 entries | "16 multi-frame sprites, 74 frames, cursors/reticles/UI" | **Wrong — retracted.** 224 B/frame is also 16×16×7; the real format is 16×16 mask + 6bpp EHB, 73 frames, spell/projectile effects. The 4bpp reading also required the only maskless, non-EHB sprite format in the game — that anomaly was the clue. |
| bcdfa | RLE stream started at `+0xDEAB` (first `0x00`-terminator boundary) | 333-byte phantom "preamble"; record 0 281 B too long and rendering as noise | **Wrong — retracted.** 336 raw uncompressed bytes precede the stream; decoding them as RLE desyncs the decoder, which resynchronises only before record 1. Real start `+0x0DFFB`. Same trap as the monster files' `MONSTER_STREAM_START`. Tell: the parse consumed a `0x01` control byte, which `LAB_0043` would read as a 65,535-byte literal — impossible in a valid stream. |
| bcdfa | PRG analysis via RLE streams | "283 keyframe entries, 7 action types (0x09/0x0b/0x0d/0x10/0x13/0x15/0x1f)" | **Wrong — retracted.** The PRG block is **uncompressed**; RLE-decoding it shreds the marker strings. Real: 34 records, and those "action types" are the big-endian record *counts*. Sizing confirmed 33/33. |
| bcdfa GFK | Cross-checked against DOS `clipper.clp` spell-effect atlas | **73 frames, 16×16, same order; 17,152/17,152 opaque pixels agree (100.000%)** | The oracle that confirmed the 16×16 mask+6bpp decode. |
| bcdfv | RLE block + raw, 6bpp seq planar as 64×96 sprites | 69% shape match | **Wrong — retracted.** That block is a 320×200×5bpp full screen (40,000 = 5 × 8,000), the intact Black Crypt facade. There are no sprites in bcdfv. |
| bcdfv | RLE block + raw, 6bpp word-interleaved | 65% shape match | same — wrong premise, not a layout problem |
| bcdfv | RLE block + raw, 7-plane (mask) word-intl | Mask runs avg 2.4px | same |
| bcdfv | Sweep start offsets for a hidden sprite stream | n/a | Unnecessary: all 191,917 bytes are consumed by the 16-block read schedule, each block's RLE terminator landing on its last input byte. |
| bcdfv | Font at decompressed offset $A148 | saved font sheet | Coincidental. The real font is block 3, read **raw** to buffer+$1A5E0, 8×8×6bpp, 48 B/glyph, 2,832/48 = 59 glyphs exactly (`LAB_0020`). |
| bcdfv | **Audit the `.asm` comments against the code they annotate** | **Solved the whole file** | The "monster sprite"/"sound" annotations in `bcdfu.asm` were hand-written guesses. bcdfu's own narration strings ("THROUGH INCREDIBLE BRAVERY…") identify it as the epilogue player in one grep. |
| bcdft | Simple backwards token LZ77 (hand-written) | 0 bytes | Abandoned in favour of emulating the game's own decompressor |
| bcdft | Simple bit-stream LZ77 (hand-written) | 182 bytes | |
| bcdft | musashi 68k emulator running the game's S_4 decompression engine | **166,676 B, correct** | Avoids hand-translation bugs entirely |
| bcdft | same emulator, fixed `m68k_execute(20000000)` budget | **Silently truncated** — 113,853 non-zero bytes, stopped at S_1+0x1FEE0, relocation-fixup pass never ran | Engine needs ~30 M cycles. Symptom: absolute `JSR $xxxxxx.l` targets point into an all-zero region. Fixed by looping until PC leaves S_4 |
| Dungeon COLOR26-31 source | Byte-searched the whole Amiga corpus (raw + all RLE-decompressed bcdfx/y/z payloads) for the live-captured ramp | Exactly one hit, `bcdfu+0x420` | Misleading: that is the **epilogue overlay's copy**. The real table is inside `bcdft`'s compressed payload, invisible to a raw search |
| Dungeon palette loader | `bcdfp LAB_0137` "copies a 32-word palette, indexing by (n-1)*64" | Wrong routine | It is a 16-step screen **fade**; its table (`bcdfp+0x4194`) has exactly one entry and both call sites pass n=1/0. Real loader is in decompressed bcdft |
| bcdfq palette (dungeon) | `CODE + 0x2C6` = file offset 0x2EA | Garbage / runs into 68k code | Off by the 36-byte hunk header; correct offset is file 0x2C6, no separate dungeon palette |
| bcdfq palette (game) | 0x2C6 offset verified vs screenshot | Confirmed correct | EHB palette matches in-game colors |
| bcdfo UI | Descriptors from LAB_010D | Correct | |
| bcdfo portraits | Treated all `(fileSize-0x60)/576 = 109` tiles as character portraits | **Wrong — 73 of the 109 were the LAB_010D UI region, misread at the wrong stride** | Only tiles 0-35 (36) are real faces; tile 36 begins at exactly `0x60+36×576=0x5160` = desc00's own offset. Fixed in `tools/shared/game-config.ts` (`N_REAL_PORTRAITS=36`). |
| bcdfr | 4 screens at documented BPP | Correct | |
| bcdfq "self-read" | Assumed LAB_0019 opens `"bcdfq"` by filename, chunk tables = per-disk tile/texture data | **Wrong — retracted** | `LAB_001C` is `"bcdfr"`, not `"bcdfq"`; `strings -a bcdfq` finds zero `"bcdfq"` bytes in the file. LAB_0019/22/27/2B/2F load bcdfr's 4 screens (chunk sizes sum to exactly bcdfr's file size). See data-structure.md correction. |
| bcdfp "Tile Table" @ 0x566C | Assumed 9-entry table = dungeon viewport tile descriptors, pointers into bcdfa | **Wrong — retracted** | Byte-parsed directly: 15×14-byte records, 9×(32×24 @ X∈{12,45,78},Y∈{106,132,158}) + 4×(192×47 @ X=128,Y∈{5,54,103,152}). Exact-match traced to `LAB_0068`'s literal `LAB_010E` calls (character-creation screen), which render existing bcdfo descriptors at these same coordinates. Not wall tiles, no bcdfa pointers. |
| Item sprites | Entropy-scanned bcdft decompressed blob (2KB windows, unique-byte-count + printable%) for an image-shaped region | No image region found | 0–108KB dense structured tables (140–180 unique bytes/2KB), 108–129KB ASCII text, 129KB+ zero padding. Ruled out bcdft as an item-icon source. |
| Item sprites | Checked bcdfa's non-GFK/PRG "streams" for icon-sized payloads | "mostly padding, 410/887 zero-length" | **Void** — built on the discredited blind stream split of a mixed container. bcdfa's non-BCSPEED regions are un-surveyed; redo from real block boundaries before concluding anything. |
| Item sprites / wall tiles | Grepped `strings -a` across bcdfp/bcdfq/bcdfu/bcdft/BlackCrypt for any bcdfb–n/x/y/z filename fragment | None found | No `"bcdf"` + single-letter-patch pattern either (checked bcdfu's one `"bcdfv"` string — never modified before its one `Open()` call). **Since answered:** the game stores one `"bcdf" 'a' 0` template in the *decompressed* `bcdft` image and patches its last byte before each `Open()` (S_1 `+0x21E7E` for bcdfb–bcdfn, `+0x1DD16` for bcdfw/x/y/z) — which is why no raw overlay contains the strings. |
| Item sprites | Traced every `Open()` (LVO -30) call site in bcdfp/BlackCrypt.asm for a filename operand | All accounted for (bcdfs, bcdfo, CHARACTERS, GAMESAVE:, OrigDungeons, TempDungeons, Configuration.dat, bcdfq/p/t/u overlays) | No new/unexplained Open() call found — confirms item sprites aren't loaded via a not-yet-noticed filename string. |
| bcdfb–bcdfn "Trailing Data" | Split at a fixed 1932 B boundary: `[0,1932)` = 3 wall decorations × 644 B (3 nested sizes 16×20/16×15/16×11, mask+6bpp EHB); `[1932,EOF)` = raw signed-8-bit PCM sound bank | **117 decoration sprites + 13 sound banks; bcdfb's bank 100 % byte-exact vs DOS `clipper.clp` #170/#169/#177** | **Confirmed.** Supersedes both "692 standalone 1bpp icons" and "92 7-plane icons" — both treated PCM audio as bitplanes. Boundary holds 13/13 files, zero deviation. See data-structure.md's "Trailing Data — Wall Decorations + Monster Sound Bank" (incl. paths-tried table). |
| bcdfb–bcdfn "Trailing Data" | Read raw (uncompressed) 40-byte blocks starting right after the sprite stream terminator, decoded each as a **standalone 16×20×1bpp** planar bitmap | "692 icons across 13 files, visually clean" — **wrong, superseded** | Each 40-byte block is actually *one plane* of a 7-plane mask+6bpp-colour icon (same convention as monster sprites), not its own icon — a single colour bitplane of a real image still renders as a clean-looking 1bpp bitmap in isolation, which is what made this look right. Boundary counts (61/49/49/49/69/49/52/52/49/56/52/53/52) clustering near multiples of 7 was the tell, missed at the time. |
| bcdfb–bcdfn "Trailing Data" | Read raw 280-byte blocks (7×40), decoded as mask+6bpp-EHB colour via `bclib.decode_masked`, same convention as monster sprites | **92 icons across 13 files (7/file, 8 for bcdfj), coherent finished colour art** (control panels, dials, gargoyle face, keyhole/lock panel) | **Corrected finding** — see data-structure.md's "Trailing Data — Wall-Mechanism/Structure Icon Region". Boundary (real icon vs. following unidentified data) found via a per-icon colour-diversity heuristic (>40 distinct palette indices ⇒ noise), not a length field. |
| Item sprites | Parsed the emulator savestates (`data/blackcrypt/default*.uss`) as a static chip-RAM dump (zlib `CRAM` chunk), located the on-screen inventory cheese icon's source by searching all 2 MB for a bitmap reproducing it under an unknown (row-stride, bit-shift) pair, then matched the region back to an RLE stream in `bcdfa` | **Found: `bcdfa+0x1B5B3` -> 175 icons, `+0x2FE5C` -> 5 icons, 24x24 @ 6bpp, no mask, 432 B/record** | **Confirmed** three independent ways (chip RAM byte-exact 75,600/75,600 in 3 savestates; DOS silhouette 103,680/103,680 = 100.000% over 180/180 frames; 3,683/3,683 screenshot pixels). See data-structure.md's "bcdfa - Item Icon Bank". |
| Item sprites | Assumed the game's usual `plane0 = 1bpp mask + 6bpp EHB colour` convention and looked for a 7-plane (504 B) record | Never matched | **Refuted premise.** Item icons are the one Black Crypt sprite format with **no mask plane**; "transparency" is colour index 53, which is RGB `0x222222`, byte-identical to the inventory slot interior it is blitted onto. Assuming a mask cost several wrong record sizes. |
| Item sprites | Took the RLE stream start as `bcdfa+0x1B5B4` (the round boundary after the last `BCSPEED\0PRG\0` record) | 74,850 B, not a multiple of 432, decoder desynced but output still looked like icon data | The real start is `+0x1B5B3`, one byte earlier - the only start in the neighbourhood whose output is an exact multiple of the record size. Third instance of this trap in this project (cf. `MONSTER_STREAM_START`, the GFK preamble). |
| Item sprites | Mapped screenshot RGB back to palette indices, then searched chip RAM per bitplane for the equipment-panel armour | Only planes 0 and 4 hit; planes 1/2/3/5 found nothing anywhere | **Not a failed search - an ambiguous index map.** Under EHB, register 22 and register 56 are both RGB `0x666666`; planes 0 and 4 are exactly the two bit positions where those two indices agree. Compare in RGB, not in recovered indices. The stride-6 hit was real. |
| Item icon -> `bcdfs` gfxNumber | Grepped bcdfp/bcdfq/bcdfu disassembly for `#$1B0` (432) or a `MULU` by the record size | No literal found | **Still open.** The blit call site for item icons has not been located; the mapping from an item's `gfxNumber` to its 0-179 icon index is unresolved. |
| bcdfa `0x00000` stream | Structural scan for a column that is one constant colour index across every row of every one of 6 planes, first pinned to the paperdoll bank's known padding index (33), then generalised to "any single index, per plane" | **7 records found; 6 identified against DOS `clipper.clp` at 98.8-100% silhouette agreement** | The strict (index-33-only) scan is clean (one hit per record); the generalised (any-index) scan is much noisier and needs cross-checking (DOS name/dimension match, or the strict scan) before trusting a hit — see data-structure.md's "bcdfa — UI Panel Bank" |
| bcdfa `0x06F4D`-`0x0DFFB` | Byte-value entropy/autocorrelation profiling (this range's entropy, 6.91 bits/byte, was *higher* than the file's own confirmed-compressed streams, and its lag-1..10 autocorrelation decayed smoothly like a waveform, not like image or compressed data) then cross-referencing every DOS `clipper.clp` `type=4` sound entry (`XOR 0x80`) against the raw byte range | **10 unique PCM samples, byte-identical to 14 DOS sound entries, tiling the whole 28,846 B span with 0 gap** | Retracts the "336-byte raw movement/delta table" guess — that span is the tail of the last sample. See data-structure.md's "bcdfa — Effect Sound Bank" |
| bcdfa `0x10779`-`0x1AE70` | Opaque/masked render sweeps (widths 16-208px) plus both padding-column scans | No coherent image; strict scan found 0 hits, generalised scan found too many (100K+) to be useful | **Superseded — `bcdfa` does have a loader.** Found it (`bcdft` S_1 `+0x1DBD2`, structurally identical to `OpenTilesetFile`) and its 13-entry container directory, which resolved this whole span at once: entry 4 (`0x10779`, 4,288 B) is a confirmed message-log font; entry 5 (`0x111E1`, 34,340 B) has 14 real consumer-code hits (heterogeneous bank, not one image, still open); entry 6 (`0x15F8D`, 20,195 B) is directory-confirmed **raw, not RLE** — explaining why it never chained as RLE — **solved** as BCSPEED.EFF via `re-codebreaker` + independent re-verification. See data-structure.md's "bcdfa — Container Directory" and "bcdfa — BCSPEED.EFF" |
| bcdfa container directory | Found by re-applying the bcdfx/y/z "template-patch + in-executable directory" mechanism to bcdfa itself (a 4th patch site of the same shared `"bcdf?"` template, hardcoded rather than parameterised) | **13-entry directory at S_1 `+0x1DC54`, sums to bcdfa's exact 197,894 B file size, 13/13 zero deviation; 10/13 entries land byte-exact on already-confirmed banks** | Retroactively fixed a wrong "chest armour size looks inconsistent" hand-check (an off-by-one cumulative-offset arithmetic slip, not a real inconsistency). See data-structure.md's "bcdfa — Container Directory" |
| bcdfo UI descriptor gaps (4 gaps, 8,326 B total) | Opaque 6-plane render sweep (8 widths), both padding-column scans, a byte-density histogram, and a "mask-adjacency" check that matched each descriptor's 6-plane end offset to a gap start | Every technique returned a confident wrong or partial answer | **Superseded — there were never 4 gaps.** The `LAB_010D` descriptor's **`+10` field is an explicit mask pointer** and its `+22` flag byte's bit 1 selects mask-first vs. mask-elsewhere storage (`LAB_011E`, `bcdfp.asm:4091`). All 23 elements are 7-plane masked sprites; three of the four "gaps" were simply the last *colour* plane of `chargen_ui`/`chargen_stats`/`chargen_title`, read one plane early. The 5,288 B range between them is bcdfp's text machinery — three 8x8 fonts at `0x9E28`/`0xA148`/`0xA320` (the latter two confirmed 100.000% vs DOS `"CG Font"`, at full colour depth) plus the mouse-pointer sprite bank at `0xA028` (byte-identical to bcdfa's). bcdfo now tiles with **0 remainder**. Lesson: the descriptor table was in front of two prior passes, which read only its source offset and `w|h` word. See data-structure.md's "bcdfo" section. |

## Agent: amiga-re (Amiga 68k Reverse Engineering Specialist)

Available via the `task` tool with `subagent_type="amiga-re"`. Loads the profile from
`.opencode/skills/amiga-re.md` and has access to radare2 MCP + openground (amigadocs).

Use for: analyzing 68k disassembly, custom chipset usage, AmigaOS LVO resolution,
custom compression formats, bootblock analysis.

## Reverse Engineering

### What to annotate
- Data tables: decoded values, sizes, counts, purpose
- Functions: what they do, parameters, return values
- Constants: magic numbers, addresses, offsets
- Structures: field layout, byte-level format
- File format discoveries: chunk sizes, palette locations, descriptor tables

### How to annotate
Use `; ── ... ──` style comments for section headers, and `;` for inline notes:
```asm
; ── Portrait tile descriptor (32×24×6bpp sequential planar) ──
; Source = $60 + index×$240 (96 + index×576). Stride = $60/plane.
LAB_010C:
    DS.L    1               ; runtime source offset
    DC.L    $00600000        ; $60 = 96 (plane stride)
```

### Priority files
- `data/blackcrypt/amiga/BlackCrypt.asm` — main executable
- `data/blackcrypt/amiga/bcdfp.asm` — game logic overlay (blitter, BCSub, tile descriptors)
- `data/blackcrypt/amiga/bcdfq.asm` — rendering overlay (chunk readers, palettes)
- `data/blackcrypt/amiga/bcdft.asm` — data carrier overlay (7 hunks, no file I/O)
- `data/blackcrypt/amiga/bcdfu.asm` — RLE decompressor, sound, 4 palette variants

### bcdfa — BCSPEED Effect Animations
- 197,894 bytes. A **mixed** container: some blocks RLE-compressed, some raw.
  **Do not split it into RLE streams from offset 0** — that model is retracted
  and everything phrased as "stream N" for bcdfa is wrong. Find blocks by marker.
- **Loaded by `bcdft` S_1 `+0x1DBD2`** (`OpenBcdfaFile`) — solved this pass.
  Has a real **13-entry container directory** at S_1 `+0x1DC54`, same 3-word
  (size, compressed, A5-slot) shape as bcdfx/y/z's `CHUNK_DIRECTORIES`,
  summing to bcdfa's exact 197,894-byte size (13/13, zero deviation).
  `bclib.read_container_directory`/`read_container_chunks`. See
  data-structure.md's "bcdfa — Container Directory" for the loader trace and
  the full entry table.
- **BCSPEED.GFK** — **solved**. One RLE stream at file offset `+0x0DFFB` (the byte
  before the first marker; the 336 raw bytes ahead of it are the tail of the
  effect sound bank's last PCM sample, not a table), decoding to 16,576 B = 16
  records, no header, no trailing slack. Record:
  `12-byte "BCSPEED\0GFK\0" + 2-byte BE frame count + count×224`. Each 224-byte
  frame is **16×16, 7 sequential planes** — plane 0 = 1-bit cookie-cut mask,
  planes 1–6 = 6bpp EHB colour (the same convention as the monster sprites).
  **73 frames**: spell/projectile effects — bee, stars, fireballs, ice burst,
  flames, fly, skull, serpent, bolts.
- **BCSPEED.PRG** — **uncompressed**, 34 records at `+0x1AE70`…`+0x1B566`:
  `12-byte "BCSPEED\0PRG\0" + 2-byte BE count + count×3`. Sizing confirmed
  (33/33 gaps exact); tag-byte semantics still open.
- Verified against the DOS port: `clipper.clp` yields exactly 73 spell-effect
  frames of 16×16 in the same order, 100.000% silhouette agreement (17,152/17,152
  opaque pixels) on the 67 frames without a stored background.
- Decoders: `scripts/bclib/bcdfa.py`; assets via `scripts/render_all.py`.
- `0x00000`–`0x036FC` (18,932 B) is the **UI panel bank** — **32 records, 15
  named** (`UI_PANEL_RECORDS`/`ui_panel_records`, `scripts/extract_bcdfa_ui.py`
  → `sprites/ui-panel.*`, 15 frames). Every record is 7-plane masked (stencil
  + 6 EHB colour), decoded cookie-cut against its own stencil — the earlier
  "6-plane opaque, backdrop-keyed" reading put every record one plane block
  late (`as_stats_alt` was `as_stats`'s own stencil, misread as a second
  record — dropped). Named: `as_stats`/`face_square`/`gem_stone`/`options`/
  `up_arrows` (AS Stats/Face Square/Gem Stone/Options/Up Arrows, 98.2-100%
  DOS agreement), `ghost` (DOS `Ghost`, a 50% black stipple — renamed from
  `checker_tile`, rendered as a mask), `page_1`-`5` and
  `pressure_plate_1/2_up/down` (all 100.000% DOS silhouette).
- `0x06F4D`–`0x0DFFB` (28,846 B) is a raw signed 8-bit **PCM sound bank**
  (`sfx_samples`, `scripts/extract_bcdfa_sfx.py`) — 10 samples, byte-identical
  to 14 DOS `clipper.clp` sound entries.
- `0x10779`–`0x111E1` (container-directory entry 4, 4,288 B decoded) is
  **solved**: **four** fonts, not two — region A (message-log font, 64
  glyphs, 8x8 1bpp, consumer S_1 `+0x1F3D2`), region B (micro font, 59
  glyphs, 4x5 1bpp, consumer `+0x20040`), regions C+D (big font mask+colour,
  59 glyphs, 8x8 6bpp masked, consumer `+0x2024E`/`+0x2025C`). The old "128
  glyphs twice over" / "unconfirmed 136-glyph second alphabet" readings were
  both numerological coincidences — see data-structure.md's "The chunk is
  four fonts, not two". `mono_font_glyphs`/`font_micro_glyphs`/
  `font_big_glyphs`, `scripts/extract_bcdfa_font.py` → `sprites/font-mono.*`
  (64), `sprites/font-micro.*` (59), `sprites/font-big.*` (59) — all four
  regions code-confirmed, `font-mono2` retired.
- `0x111E1`–`0x15F8D` (entry 5, 34,340 B) is **solved** (13 records, see
  data-structure.md "UI / Automap Resource Bank"; the old "partly solved /
  still open" wording below is superseded). Its
  `0x0000`-`0x3480` sub-record (13,440 B) is the **Spell Book background**
  (100.000% DOS silhouette). Its `0x7CA0`-end tail (2,436 B) is the **29 key
  icons** (`key_icon_sprites`, `scripts/extract_bcdfa_keys.py` →
  `sprites/keys.*` — 100.000% DOS agreement, all 29 frames; DOS's own
  unnamed `Start Keys`/`End Keys` bracket is the same 29 8x14 icons). The
  remaining sub-records (`0x3480`/`0x62C4`/`0x7110`/`0x7230`/`0x7350`/`0x73A0`)
  are identified too (`scripts/extract_bcdfa_ui_bank.py`).
- **bcdfa's `0x15F8D`–`0x1AE70` span** (entry 6, 20,195 B, directory-confirmed
  **raw not RLE**) is **BCSPEED.EFF — solved**: 95 effect particle-emitter
  scripts, the third BCSPEED bank, tying the GFK sprites to the PRG movement
  scripts. Cracked via `re-codebreaker` (consumer code traced at S_1
  `+0x25536`/`+0x25624`), then **independently re-verified from scratch**
  in the orchestrating session (fresh r2 disassembly, a from-scratch blind
  parser reproducing the in-executable 95-entry table byte-exact with zero
  unaccounted bytes, and a DOS `clipper.clp` byte-identical cross-check via
  this project's own `parse_clp`, not the escalation's code) before being
  promoted to a committed extractor. `bclib.bcdfa.eff_scripts`/
  `eff_table_offsets`, `scripts/extract_bcdfa_eff.py` →
  `data/bcspeed-effects.json`. All 18 PRG tag-byte jump-table handlers are
  now also traced and implemented as a **true per-tick particle simulation**
  (`simulate_effect`, `scripts/render_bcspeed_eff.py` →
  `data/bcspeed-effects-simulated.json`, verified error-free across all 95
  effects/1,833 ticks with a 95/95 tick-0-matches-raw-spawn regression
  check). See data-structure.md's "bcdfa — BCSPEED.EFF".
- `0x300C2`–EOF (entry 12, 1,092 B, also raw) is **solved**: the
  **Throwing-Items projectile sprite bank** — Arrow + Dagger at 3 view
  depths x 2 facings (12 records, 7-plane masked). Found by searching
  `clipper.clp`'s catalog for the `Start Throwing Items`/`End Throwing Items`
  markers, the move that also solved entry 6. `throwing_item_sprites`,
  `scripts/extract_bcdfa_throwing.py` → `sprites/throwing-items.*` — DOS
  agreement 100.000% on both named entries (`Arrow`, `Dagger`), mirror
  invariant holds on 39/39 rows.

### Known conventions
- IRA disassembly: BCLR instructions at label data are raw bytes, not code
- DOS LVO offsets: Open=-30, Close=-36, Read=-42, Write=-48, Lock=-84, etc.
- A6 = library base (dos, exec, graphics), A5 = local data frame, A4 = overlay data
- BLTSIZE encoding: (height << 6) | width_in_words
- 6bpp EHB: colors 0-31 base, 32-63 half-bright (color >> 1)
- 12-bit Amiga RGB → 24-bit: each nibble × 17
- **Minterm $0FCA**: D = (A AND B) OR (NOT A AND C) — mask+color sprite blit
  - Channel A = transparency mask (1=pixel, 0=transparent), fixed per plane loop
  - Channel B = color data, advances by stride each plane
  - Channel C/D = screen (read/write), same pointer
- **Minterm $09F0**: D = C — straight screen-to-screen copy
- **Minterm $03CA**: D = B — opaque source-to-screen copy (no mask)
- **Minterm $00F0**: D = C — full word fill/copy
- **LAB_010D**: 28-byte descriptor table entries for UI elements (source offset, stride, BLTSIZE, modulo, flags, width, height)
- **LAB_010E**: Render UI element by descriptor index → LAB_011E
- **LAB_010F**: Render portrait by tile index → LAB_011E (uses LAB_010C as live descriptor)
- **LAB_011E**: Main sprite blitter with clipping (flag bit0=LAB_0124 path)
  - Minterm $0FCA: A=mask(fixed), B=color(stride), C/D=screen
  - 6 iterations (DBF D0,5) — one per color bitplane
- **LAB_0110**: Simple opaque screen blitter (2-pass: aligned words + edge pixels)
- **LAB_011B**: Screen-to-screen blit for scrolling
- **LAB_0124**: Alternate sprite blitter with screen-edge clipping

### bcdft — Data Carrier Overlay
- **7 hunks**: S_0 CODE (entry stub), S_1 BSS (166KB target), S_2 BSS (40KB target), S_3 BSS (1L), S_4 CODE (LZ77+relocation engine), S_5 DATA (85KB compressed), S_6 BSS (18KB read buffer)
- **S_0 entry**: chain resolver frees S_3/S_5/S_6, returns modified A1
- **S_4 engine**: LZ77 decompresses S_5 into S_1/S_2, then applies pointer relocation fixups
- **S_5 DATA**: 84,976 bytes custom LZ77-compressed game data (item names, game strings, quest text, data tables). **NOT** wall/floor textures — those come from bcdfx/y/z.
- **Decompression**: Achieved via **musashi 68k emulator** (see `tools/bcdft_decompress/`). The S_4 engine is run directly by emulating the 496 bytes of 68k code, avoiding hand-translation bugs.
  - Build: `cd tools/bcdft_decompress && bash build.sh run`
  - Output: 166,676 bytes, ~113KB non-zero, containing all item names, game strings, and data structures
  - Key finding: `POTION OF WATER BREATHING` at offset 118185, `CANNOT PLACE ITEM IN INVENTORY` at 120287
- **WHDLoad slave**: matches by hunk size $4c1ac, patches at $496ba/$496c2 (trainer)
- **bcdfb-bcdfn**: 13 dungeon level graphic stores (one per map, b=map1 through n=map13). Opened by name from the decompressed `bcdft` image (S_1 `+0x21E7E`); nothing to do with bcdfv. Each file contains RLE-compressed sprite data for that map's monsters. Format: 12-byte header + 42 × 28-byte entries. Entries sharing data_off are a normal/mirrored **pair of the same image**, not sub-frames — see the "Animation frames" correction in data-structure.md. 7-plane sequential bitplane (mask + 6bpp EHB). RLE decompression + directory produces **204 sprites**, byte-exact, across all 13 files.

### bcdfx/bcdfy/bcdfz — The three dungeon tilesets (SOLVED, 100% coverage)

**Never RLE-scan these files.** Each is a bare concatenation of chunks whose
directory lives in the *executable* — decompressed `bcdft` S_1 at `+0x1DE10`
(bcdfx, 12 entries), `+0x1DE5A` (bcdfy, 7), `+0x1DE86` (bcdfz, 12); three
big-endian words each — size, compressed flag, destination `d16(A5)` slot —
zero-size terminated. Each table sums to the file's exact byte size (3/3, zero
deviation). **Five chunks per file are stored uncompressed**, so a blind RLE
walk desynchronises on them; that is the single root cause of every wrong
"payload boundary"/"P0–P9" table in this repo's history.

Each chunk is a *sequence* of independent sub-images, back to back, no header
or separator — every image has its own width, height and plane count.
Sequential planar; 6 planes = opaque, **7 planes = mask plane first**.

- **84 named sub-images in bcdfx and bcdfz, 47 in bcdfy. 205,922 of 205,922
  decompressed bytes assigned, zero overlap, zero remainder.** The 84th is a
  1-plane `door-clip-stencil` (slot `$0C` +42,434, 80x32) that the door
  open/close animation feeds to the blitter's A channel.
- The geometry comes from the game's own blit-descriptor tables, not from
  guessing: a **20-byte** record (walls/ceiling/floor, S_1 `+0x22CE2`/`+0x22D96`),
  a **28-byte** record carrying its own `slot`, `src`, `bytesPerPlane`,
  `BLTSIZE`, modulo, dest X/Y, flags, width and height (side walls, doors,
  pits, pillars, chains, buttons), and an **18-byte** record for the stairs
  (S_1 `+0x25246`). The 28-byte record is self-validating —
  `bytesPerPlane == (w/8)*h`, `BLTSIZE == (h<<6)|(w/16+1)`,
  `modulo + blitBytes == 40` — which held on 61/61 records found by a
  whole-binary scan.
- Slot map: `$08` side walls (4 depths × L/R, masked) · `$0C` doors (2 leaf
  types × 3 depths + 7 door-way frames) · `$B0` front walls ×3 depths +
  ceiling + floor · `$10` floor/ceiling pits · `$BC` alcove A–E · `$C0` plaque
  A–E · `$14` pillars · `$B8` Door Slot 64×136 · `$C4` stairs (2 flights × 3
  depths) · `$20` pull chains · `$C8` Panel Top + Fountain · `$1C` 18 wall
  buttons.
- **Each wall row is three pieces — left return, front face, right return** —
  so the returns can swap under mirroring. `16+176+16 = 48+112+48 =
  64+80+64 = 208`. The old "Wall 2 = 64×57" was a *return*; the front face is
  **80×57**. DOS `clipper.clp` stores each row pre-composited at 208 px.
- 70 of `dungeon.json`'s 76 entries have an Amiga counterpart at identical
  dimensions in these three files (or, for the 5 wall entries, by exact
  decomposition). The remaining 6 (`Floor 2`, the four `Pressure Plate`s,
  `Ram Block`) are **all now found elsewhere in the Amiga corpus** — 4
  `Pressure Plate`s and `Floor 2` in `bcdfa` (the UI panel bank's newly-named
  records, and a runtime mirror of `bcdfx`'s own `floor` sub-image,
  respectively), `Ram Block` also in `bcdfa` (the `0x036FD` paperdoll
  stream's tail). None were ever in `bcdfb`–`bcdfn`. See data-structure.md's
  "DOS `Floor 2` and `Ram Block` — SOLVED".
- `bcdfy` carries **7 of the 12 chunks**, not 2 — the earlier "only stream
  44 + 45" reading missed its side-wall chunk (stored *raw*, 14,448 B at
  offset 0) and its door chunk (compresses to a different raw size than
  bcdfx's, so a decompressed-size match never fired). It lacks only pits,
  alcove, plaque, panel/fountain and buttons.
- Renders: composite 208×140 viewports built straight from the descriptors'
  dest X/Y join seamlessly for all three tilesets, at ramps 0/1/2 respectively.
  Full offset tables in `docs/blackcrypt/amiga/data-structure.md`.

**PALETTE — the bcdfq `game` table is only 26/32 right for the dungeon.** A
live copper-list capture (`COP1LC` → 32 `MOVE`s to `COLOR00`–`COLOR31`) matches
bcdfq `game` exactly for COLOR00–25 and differs entirely for COLOR26–31, which
the game reprograms per tileset. Five 32-word variants live in **`bcdfu`** at
`0x03EC` / `0x042C` / `0x046C` / `0x04AC` / `0x04EC` (64-byte stride, identical
in entries 0–25). Variant 0 (`432 542 653 764 875 986`, tan sandstone) is
live-confirmed and occurs exactly once in the whole corpus. Use
`bclib.read_dungeon_palette()`. Which variant each level/tileset selects is
still unknown.

### bcdfq — Intro + Music Only
- Contains intro/title screens (loaded from bcdfr) and the MED playroutine (not OctaMED; game-rules §30)
- **ZERO dungeon rendering code** — all 3D rendering is in bcdfp
- Contains one palette used for both monsters and dungeon walls/floors, at
  **file** offset 0x2C6 (red/orange/tan — correct for ogres). There is no
  separate "dungeon palette": `CODE+0x2C6` (file offset 0x2EA) was a stale
  offset that reads 18 words past the table into unrelated file content —
  monsters and stonework necessarily share one EHB palette.

### File Loading Summary
Only these files are ever loaded by name in the WHDLoad version:
| File | Loaded By | Contents |
|------|-----------|----------|
| bcdfp | BlackCrypt (LoadSeg) | Game logic, blitters, save/load |
| bcdfq | BlackCrypt (LoadSeg) | Intro screens, music engine |
| bcdft | BlackCrypt (LoadSeg) | LZ77-compressed text tables + item names (85KB) |
| bcdfu | BlackCrypt (LoadSeg) | RLE decompressor, sound engine |
| bcdfo | bcdfp (LAB_00AE) | 36 portraits + UI graphics (63KB) |
| bcdfs | bcdfp (LAB_0047) | Map data (all 13 maps, NOT a save file) |
| bcdfv | bcdfu (LAB_0033) | Endgame/epilogue sequence data (192KB) |
| Configuration.Dat | BlackCrypt | Game config (8 bytes) |

bcdfb-bcdfn (b through n, 13 files) are **per-map monster sprite files** on floppy.
bcdfb-bcdfn are opened by name from the decompressed `bcdft` image via the patched `"bcdf?"` template (S_1 `+0x21E7E`) — not from bcdfv.
bcdfx/bcdfy/bcdfz — the three dungeon tilesets, opened through the *same*
patched `"bcdf?"` template from `OpenTilesetFile` (S_1 `+0x1DD16`,
`ADDI.W #$77,D0` / `MOVE.B D0,$4(A0)` / DOS `Open()` LVO −30). No literal
`"bcdfx"`/`"bcdfy"`/`"bcdfz"` string exists in any build — `strings` cannot
find one, and an empty search here is evidence about how the name is built,
not that the loader is missing.

### Monster Sprite Rendering Pipeline (bcdfp.asm)

The monster sprite rendering code is entirely within **inline raw data blocks** that IRA encoded as `DC.L` (failed to disassemble). There are **no labeled callers** of LAB_011E for monster sprites in the disassembly.

#### VBlank Handler LAB_00D3 (line 3100)
Drives the 3D viewport rendering pipeline. Dispatches through a jump table (lines 3104-3107) to rendering phases.

#### Direction Dispatch (lines 3156-3183)
For each player direction (0=N, 1=E, 2=S, 3=W), calls different viewport + monster rendering functions via `BSR.W`. Each direction target renders walls AND monsters for that viewing angle.

#### Sprite Descriptor Construction (inline, around line 3212-3213)
After LAB_00D8, the inline code:
- Loads sprite data pointer from `A5+$03CE`
- Loads sprite descriptor base from `A5+$03C2`
- Writes sprite dimensions to descriptor offset +2 (width) and +6 (height/BLTSIZE)
- Loads a buffer base from `A5+$03C6` — **not** bcdfv sprite data; it is a
  copper list (torch-flicker colour cycling). See data-structure.md.
- Skips 12 bytes of header (`LEA $000C(A1),A1`)
- Copies sprite data in a loop: `MOVE.W (A0)+,(A1)+` followed by `LEA $000C(A1),A1` — stride of 12 bytes ($0C) between plane words

#### Sprite Copy Loop (inline)
```
MOVEQ #7,D0            ; 8 iterations
loop: MOVE.W (A0)+,(A1)+
      LEA $000C(A1),A1  ; stride 12 between planes
      DBF D0,loop
```
Copies 8 words (16 bytes) from a lookup table into the sprite buffer, spacing them 12 bytes apart. This may be setting up a render descriptor, not the source sprite data itself.

#### Source Data Access Pattern (inline)
```
MOVEA.L $03C6(A5),A1   ; sprite data buffer base
LEA $000A(A1),A1       ; offset 10 bytes into sprite entry
```
Two different header offsets appear: `$000A` (10) and `$000C` (12). The purpose of each is unclear.

#### Sprite Blit Invocation (inline)
The inline code at line 3229 calls `BSR.W *+$886` — a function that eventually reaches LAB_011E or does an inline blit with the same $0FCA minterm setup.

#### Key A5 Offsets for Monster Sprite Rendering
| Offset | Purpose |
|--------|---------|
| A5+$03BE | Alternate sprite pointer |
| A5+$03C2 | Sprite descriptor base pointer (A2 in blitter) |
| A5+$03C6 | Copper list pointer (torch-flicker colour cycling) — **not** bcdfv data |
| A5+$03CE | Sprite data pointer (current monster) |
| A5+$03D6 | Sprite type/index |
| A5+$03D8 | Sprite state longword |
| A5+$03D9 | Sprite-active flag (byte) |
| A5+$03DA | Sprite direction/movement byte |
| A5+$043C | Rendering state flag |

### Text Rendering Blitter (bcdfp.asm LAB_0103, line 3646)
A separate blitter for rendering text characters:
- Plane stride: 256 bytes ($100)
- BLTSIZE: $0211 = height=8, width_words=17 (272 pixels/34 bytes per row)
- Screen modulo: 6 bytes
- 6 iterations (DBF D0,5)
- Font data loaded from 0(A5)+$A148

### bcdfv — Block Loading Structure

> **Superseded.** The block *sizes* below are right, but the "Phase 1 intro /
> Phase 2 game data" framing and every content label are wrong. See the
> data-structure doc's "bcdfv" section for the full 16-block table with
> content, geometry and verification. Kept here only so the old block numbers
> stay resolvable.

Confirmed by reading LAB_0033-LAB_003A in bcdfu.asm. File size = 191,917 bytes (0x2EDAD).

**Phase 1 (intro screens)** — data overwritten by Phase 2:
| Line | Block | Read Size | Type | Destination |
|------|-------|-----------|------|-------------|
| 61 | 1 | $4EB0 (20144) | RLE | buffer+0 → 32000B output |
| 68 | 5 | $5067 (20583) | RLE | $17700 → $BB80 → 48000B |
| 74 | 6 | $0B10 (2832) | RAW | $1A5E0 |
| 76 | 4 | $2500 (9472) | RLE | $EA60 → $BB80 |
| 72 | — | — | COPY | LAB_003D: $BB80 → buffer+0, 48000 bytes |

**9× LAB_0022 calls** (intro screens): total $14525 (83237) bytes

**Phase 2 (game data — final buffer state)**:
| Line | Block | Read Size | Type | Destination |
|------|-------|-----------|------|-------------|
| 131 | 2 | $6754 (26452) | RLE | $BB80 → buffer+0 (**40,000B output**) |
| 132 | 3 | $678C (26508) | RAW | $BB80 |
| 148 | 7 | $0A81 (2689) | RLE | $EA60 → $BB80 (**4,590B output**, overwrites Block 3 start) |

### bcdfb-bcdfn — Monster Sprite Format (CORRECT EXTRACTION)
13 files (b=map1, c=map2, ..., n=map13). RLE-compressed (bcdfu LAB_0043).
Each file has exactly **42 directory entries** with 12-byte header + 28-byte entries
(546 entries total across all 13 files) — but entries sharing `data_off` are a
**normal/mirrored pair of the same image**, not separate animation frames, so
this yields **204 distinct sprites**, not 546.
7-plane sequential planar decode (mask=plane0, color=plane1-6, EHB).
⚠ **Bit order: standard.** Plane 1 → bit 0 (LSB), plane 6 → bit 5 (EHB half-bright MSB).
The half-bright problem was the palette loading (`range(64)` vs `range(32)`), not the bit order.
204 sprites extracted across all 13 files — see `scripts/extract_monsters.py`.

**Palette: one table, not two.** Monster sprites and dungeon walls/floors share
the single palette at **file** offset `0x2C6` (NOT `CODE+0x2C6` = file 0x2EA —
that's mid-table, 18 words past the end, into unrelated file content). Loading
from `36+0x2C6` gives blue ogres because it's reading the wrong bytes, not
because there's a second "dungeon" palette to fall back to.

The table stores only **32 base colors** (64 bytes). EHB half-bright entries
32-63 must be **computed**, and the computation has to happen on the 4-bit
nibble, not the scaled 8-bit value:

```
correct:   half = (nibble >> 1) * 17        # shift the nibble, then scale
wrong:     half = (nibble * 17) // 2        # scale, then halve — off by up to
                                             # 8 per channel on every odd nibble
```

`bclib.ehb_palette` / `amiga-planar.ts`'s `ehbPalette` do this correctly by
computing from the raw palette word. `bclib.load_palette_json` — which reads
a plain `{index: [r,g,b]}` JSON with no nibble to recover — had the wrong
(`// 2` on the scaled value) formula until this was caught; it now recovers
the nibble as `component // 17` (exact, since every stored component is
`nibble * 17`) before halving. Using `range(64)` instead of computing entries
32-63 at all reads past the palette table entirely → garbage half-bright colors.

**File structure:**
- **12-byte header**: 2 pad + 2 map_id + 2 extra_id + 2 extra_id2 + 4 pad
- **42 × 28-byte directory entries** (starting at byte 12)
- **RLE-compressed data** after the directory (bcdfu LAB_0043 algorithm)
- Directory data offsets index into **concatenated decompressed stream**

**Directory entry (28 bytes):**
| Offset | Size | Field | Notes |
|--------|------|-------|-------|
| +0 | 4 | data_off | offset into concatenated decompressed data |
| +4 | 4 | bpr | bytes per plane = (width/8) × total_height |
| +8 | 4 | reserved | 0 |
| +12 | 2 | BLTSIZE | (height<<6) \| (width/16 + 1) |
| +14 | 2 | modulo | screen modulo |
| +16 | 4 | reserved | 0 |
| +20 | 2 | type | 0x0100/0x0500 (frame variant) |
| +22 | 2 | width | pixels |
| +24 | 2 | height | total rows (sum of all frame heights) |
| +26 | 2 | reserved | 0 |

**Animation frames:** Entries sharing data_off are frames of the same sprite.
Frame heights = base_h or base_h+1, where base_h = height // n_frames.
Frames are concatenated within each plane: frame0 rows, frame1 rows, etc.

**Data block layout (per sprite, 7-plane sequential):**
```
plane_0 = raw_data[0 : bpr]               ; mask (1-bit, 1=opaque)
plane_1 = raw_data[bpr : bpr*2]           ; color bit 0 (LSB)
plane_2 = raw_data[bpr*2 : bpr*3]         ; color bit 1
...
plane_6 = raw_data[bpr*6 : bpr*7]         ; color bit 5 (MSB/half-bright)
```

**Example frame splits (from bcdfb):**
| data_off | Width | Total H | Frames | Frame Heights | Description |
|----------|-------|---------|--------|---------------|-------------|
| 0 | 96 | 129 | 2 | 65, 64 | Two-frame monster animation |
| 10836 | 96 | 124 | 3 | 42, 41, 41 | Three-frame animation |
| 31836 | 64 | 79 | 3 | 27, 26, 26 | Three-frame small monster |
| 65394 | 32 | 32 | 8 | 4,4,4,4,4,4,4,4 | 8-frame tiny sprite |
| 66290 | 16 | 17 | 8 | 3,2,2,2,2,2,2,2 | 8-frame very small sprite |


### Character Record Layout (from WHDLoad trainer)
0xA8 (168) bytes per character, 4 chars:
- +$00: name
- +$4E: current HP (w)
- +$50: max HP (w)
- +$52: experience (l)
- +$56: gold (w)
- +$64..$68: current STR/INT/WIS/CON/CHR (b)
- +$6E..$72: max STR/INT/WIS/CON/CHR (b)
- +$A2: level/XP (w)
Base: $1758(A5), offsets: +0, +$A8, +$150, +$1F8

### RLE Algorithm (bcdfu.asm LAB_0043)
- ctrl byte 0x00 = end of stream
- bit0=1: literal copy (byte>>1) bytes from source
- bit0=0: fill next byte (byte>>1) times

### bcdfs — Map Data Format (220KB, all 13 maps)
**NOT a save file** despite being read by LAB_0047. Contains ALL map layouts.

Each of 13 maps has:
1. **52-byte global offset table** at file offset 0 (13 longwords, buffer-relative offsets). Maps 2-13 have 52 zero bytes (their tables are at the start of each map's section).
2. **Per-map header** (7 bytes): starts at file offset 52 for map 1; subsequent maps at absolute position `52 + offset_table[N]`. Header = `height 00 00 00 00 00 00`. For map 1, height = 30 lines.
3. **Variable-length line data** — grid is **256 columns wide** (not 64). Format per line:
   - **Per-line header (2 bytes)**: `col_start col_end` (each 0-255, e.g. `1F F2` = cols 31-242). Lines with `00 00` encode a **single transition cell** (col 0).
   - **Square records (4 bytes each)**: `0F F1 00 00`
     - nibble0: terrain flags (+1 wall, +2 dark, +4 spell_fail, +8 water; 0=floor/open)
     - nibble2-3: always `0F`
     - nibble3 nybble: 4 bits = level number (1-N per 256×N map)
     - nibble4: 4 bits = wall flags (+1 N / +2 E / +4 S / +8 W)
     - nibble5-6: 12 bits = unique number (0=empty, 1-FFF=item/monster/structure data follows)
4. **Line count per map**: maps 1-5 have 30 lines (rows 0-29), maps 6-7 have 24 lines, maps 8-13 have 22 lines, except map 13 which has only 1 line with cols 64-255 (a special transition row).
5. **3950+ bytes 0x00** — per-map scratch space for items dropped on floor
6. **Items/monsters/structures** — inserted between squares using unique numbers; stacking uses chained unique numbers

### Monster Entry (~40 bytes, referenced from bcdfs square unique number)
```
a aa 80 bb cc de F0 fg 0h ii jj jj 0k kk ll ll 00 0m 00 00 0n nn ...
```
- `bb`: **graphics file selector** (which bcdfX file provides the sprite)
- `cc`: chance-to-hit / XP variance
- `d`: door-pass flag (bit)
- `e`: attack speed (nibble)
- `f/g`: move speed (nibbles)
- `h`: attack method (nibble)
- `ii`: magic attack intensity
- `jjjj`: HP
- `kkk`: carry item number
- `llll`: spell set flags
- `m`: movement type
- `nnn`: stacking number
- `oooo`: XP gain
- `pppp`: attack strength
- `q`: position on square (0-4: NW/NE/SE/SW/center)

### Item Entry (~20 bytes, referenced from bcdfs square unique number)
```
a aa bb bb cc cc d e ff gg ...
```
- `bbbb`: gfx number (determines weapon properties)
- `cccc`: **name offset into bcdft** (decompressed data); 0 = first name at byte 115978
- `d`: position on square (nibble)
- `e`: who can use (bitmask: +1 Fighter, +2 Cleric, +4 Magic User, +8 Druid; corrected 2026-11-23, see docs/blackcrypt/amiga/game-rules.md §8.9)
- `ff`: item type (defines trailing bytes)
- `gg`: position in container

### bcdfo Descriptor Table (bcdfp.asm LAB_010D)
28-byte entries:
- +0: word → pointer table index (base address)
- +2: long → source data offset (added to base)
- +6: long → stride per bitplane
- +10: long → alternate source offset (if flag bit1=1)
- +14: word → BLTSIZE = (h<<6)|<w/8
- +16: word → screen modulo
- +18: word → X position (runtime)
- +20: word → Y position (runtime)
- +22: word → flags (bit0=clipped path LAB_0124, bit1=alternate addr)
- +24: word → width pixels
- +26: word → height pixels

## Extracted Assets

All extraction scripts live in `scripts/`. Output goes to `data/blackcrypt/extracted/`.
Use greyscale by default unless the palette is confirmed correct by the user.
