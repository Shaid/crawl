# Eye of the Beholder III: browser remake plan

Started 2026-12-26. The game is AESOP/16 bytecode in `EYE.RES` run by `INTERP.EXE`. The bytecode may run in play on our
own verified TypeScript VM (`docs/remake-architecture.md`, "Engine script bytecode"), so the remake is: the VM, the
runtime functions in TypeScript, an offline export of every resource, and the shell. No rule is ported one by one, and
no interpreter of machine code runs in play.

## Where it stands (round 8, 2026-12-27)

| Piece | State | Grade |
|---|---|---|
| VM (`tools/aesop/vm.ts`, shared with the walkers) | every opcode but BRK; explicit, saveable call stack | harness (726 made-up programs) |
| Events (`remake/events.ts`) | notify, cancel, post, flush, dispatch | harness (400 made-up call sequences) |
| Windows, pictures, palette, text (`remake/gfx.ts`) | 34 natives | harness (210 made-up cases) |
| Objects, level and item files, saved-game directory (`remake/host.ts`) | create, destroy, load / save stream, restore | code |
| Pointer and timer events (`remake/input.ts`) | posted as the handlers do | harness (300 made-up input runs); keys code |
| Grid steps, spell lists, field frame, strings (`remake/runtime-gfx.ts`) | `natives.py` | harness (3,700 calls, 60 frames) |
| `do_dots` / `do_ice` | not shown; the page is the same after them as before (39 runs) | harness for the end state |
| Sound effects (`remake/sound.ts`) | `load_sound_block`, `sound_effect`, `set_sound_status`; played through the shell's audio | harness (200 made-up runs, 1,408 requests); rate and how long a voice stays busy: code |
| Export and shell | `npm run eotb3:extract`; entry in `tools/remake/engines.ts`; the game's own saves are kept in the shell's title store | run in a headless browser |
| In the game | menu, ready-made party, walking, fights up to the death of the party and the game's own game-over screen, camp, memorising, rest refused near monsters, the game's save and restore (also after a reload), exit; a player bot of 48,000 actions | seen; level changes both ways, see below |
| Played by mouse (round 4) | a level left and re-entered with its objects as before; doors, levers, drawers; taking, moving and throwing items; a potion that heals; memorise, a rest that completes, a cast spell; a won fight and its experience | seen, not compared step by step with `INTERP.EXE` |
| All 14 levels (round 5) | each entered by the game's level change (kernel message 27), 12 named by teleporters, 7 and 8 asked for directly (debug aid); 3,000 random actions on each: no error, no stuck wait, no unanswered function but `play_sequence` | seen |
| By intent (round 5) | prayer and a cure, a scroll read and one refused at scribing, keys in locks (party and key placed by debug aid), level-up after a fight (experience preset), a dead human raised, party death and the game-over screen | seen, not compared with `INTERP.EXE` |
| Old shell saves | a save from before the sound says so once | code |
| Party creation: rules (`remake/chargen.ts`, `maker.ts`) | menu lines, dice, rolls, hit-point bounds, gear, armour class, first spells, the party file's read part | harness (`chargen_oracle/chargen.py`); order of calls code; screens open |
| Party file natives (`remake/transfer.ts`) | the game reads `CREATE.SAV` and builds the four | harness (150 made-up files, 9,000 calls) |
| The maker's screens (`remake/maker-draw.ts`, `maker-flow.ts`) | behind the menu's third line; four made by mouse and keys, into the game, walking, both kinds of save and restore | drawing calls harness; order, clicks and keys code; seen in a headless browser |
| EOB2 party take-over (menu's fourth line) | the user's EOB2 save, copied at export, or a slot of its remake, through the game's own screens | run; fields checked against the script (below) |
| Music (`play_sequence`; `remake/music.ts`) | clips from the user's own driver run offline, started, looped and stopped as the program asks | driver itself for the writes; stop rules code; our OPL2 model |
| Introduction | | open |

Census of the 376 class objects (`npx tsx tools/eotb3/remake/census.ts`): 1,154 handlers, 73,823 reachable
instructions, no decode failure, 83 of 88 opcodes used (LADA, SADA, LEAA, LXDA, BRK are not), 118 runtime functions
called.

## Rounds

1. (done) Survey, interpreter harness, VM fixes, events, objects, restore.
2. (done) **Screen and input.** `npm run eotb3:extract` (classes, bitmaps, palettes, fonts, strings, the initial SAVEGAME files
   into gitignored `public/assets/eotb3/dosvga/engine/`); windows and pages, `draw_bitmap` (with scale and fade),
   `set_palette`, the text functions (font formats: `docs/dungeonhack/dosvga/data-structure.md` section 5), mouse and key
   events, a first `Engine` and shell entry. Result: the menu and the dungeon drawn by the game's code, clickable.
3. (done) **Play pass and runtime functions.** A player bot and browser runs on the first level (the quick start's,
   level file 3); the grid, spell and string functions and the input handlers compared under the harness. Found and
   fixed: windows lost at each restore; the script's `> 65535` test for a string address; the camp's exit leaving a
   frozen picture.
4. (done) **Ways off the first level, play with intent, sound effects.** Nothing was wrong with the exits: a step
   toward one puts up a question and the party stays where it is until it is answered; round 3's test only compared the
   position. A search by the player's mouse must answer the question (or start one action from the goal). Rest is
   refused while a monster is near, which is the game's rule.
5. **Start-up and polish.** Party creation (`CHARGEN` is a separate real-mode program, not bytecode: a port of its own),
   the introduction and endings (`CINE.EXE`, the GFF files), sound.

## Music (2026-12-27)

- Miles AIL 2: XMIDI, 66 sequences in `EYE.RES`, instruments in `STDPATCH.AD`; the sequencer is inside the driver
  (`A32ADLIB.DLL`, an LX image with a table of functions by AIL number; loader `tools/eotb3/music_oracle/lx.py`).
- **What plays now.** `npm run eotb3:sound` runs the user's own driver under Unicorn, offline
  (`music_oracle/capture.py`, needs the venv of `tools/mm2/rules_oracle`), in the order `play_sequence` (0x1a1e0) calls
  it: register, ask for and install each timbre, start, serve at the driver's 120 Hz. The port writes go through our
  OPL2 model (`eotb/sound/opl2.ts`) into clips. All 66 capture with no missing timbre; the 63 without an endless loop
  end one tick after the length read from their events; 3 loop (a second pass of the loop is the clip's loop). The OPL2
  model has never been compared with a chip.
- `play_sequence(a1, a2, a3)`: the first is the AdLib sequence (the third is silent on AdLib: the speaker's, code). A
  new one replaces the old; sound off, `unload_music` (code) and the end of the program stop it. The menu and the
  ready-made start ask for none; levels ask on certain squares.
- **Open.** A TypeScript port of the sequencer and driver, compared with these captures by port writes, so that the
  export needs no Python.

## Party creation (2026-12-27)

- `CHARGEN/CHGEN.EXE`: Borland C++ real mode with three overlay units; `tools/eotb/rules_oracle/exe.py` loads it
  unchanged. Its rules are a sibling of EOB2's (same record of 0x159 bytes) with their own routines and tables:
  experience from per-class tables, the dice divide by 0x8000, weapons and armour class differ.
- Routines (address at load segment 0x1000): menus 0x62037 / 0x6220E, roll 0x61BCD with limits 0x61E52, hit points
  0x1B251, editor bounds 0x1B3A3 (most) / 0x1B45E (least), gear 0x629CC, armour class 0x63277, spells 0x62CB4,
  0x62D14 copy, save 0x636ED, portrait picker 0x60AE7, ability editor 0x612E0 (screens: not ported).
- `CREATE.SAV` is the EOB2 saved-game layout: header 0x14, six records of 0x159, 0x5C bytes, 600 items of 14; the
  program writes more behind them, which the game's natives never read and the remake leaves out.
- The way into the game: low memory 0x4F0 holds the word `start` looks for after the maker, class `xfer` message 16
  opens `CHARGEN\CREATE.SAV` and builds the party.
- Checked beside the harness: our armour class for the four members of the shipped `CREATE.SAV` equals the stored one.
- Left: the screens (race, class, alignment, portrait, name, ability editor), then the menu's third line leads to them.

**Screens and order (round 7, 2026-12-27).** `maker-draw.ts` lists the program's own drawing calls; its routines equal
`CHGEN.EXE`'s on made-up tables and members (`chargen_oracle/screens.py`: buttons, boxes, names, sheet, stars, prompt,
the three lists, the face row, the ability editor, the view of a made member; drawing calls and the bytes written, not
pixels). The screens are the unit EOB2 has, at other addresses; the faces differ (39 male and 26 female through two
tables, no face is taken twice over, portraits from `CHARPICS.BMP`). The program's quirk is kept: up from the first
field of the editor lands on the second. `maker-flow.ts` has the order of screens, clicks and keys (code grade, read at
6000:0688, 03bc, 0db6, 0ec6); ours are Escape back to the menu from the first screen, the name line, the mark that the
keys move, and going back with Escape or the right button. The maker runs in the program's place and its state is in
the save (the changed bytes of its data segment). The game's text window used for the lists is window 2 (code).

**Taking over a party.** The export copies the user's `data/eotb2/dosvga/EOBDATA0.SAV`, if present, to the engine's
`TRANSFER.SAV`; the menu's fourth line then does the rest through the party-file natives. Run with a made-up file (test)
and once with the user's (counts only).

A save slot of the second game's remake can take the file's place (buttons under the picture, command `party-file`);
the slot is turned into the second game's file layout by `eotb2/remake/party-file.ts`. The first four records are
taken, as the original's copy program lists them (read in outline).

**What arrives (2026-12-29, made-up characters and items, against the game's own script, class `xfer` message 15):**
name, race, class, alignment, portrait, levels, experience, maximum hit points (also the current ones), food 100,
abilities (the maximum of each pair), known mage spells, arrows and the carried items as the script's tables allow.
No port fault was found. The script itself drops what it has no case or table entry for (item type 50 among them),
clamps weapon and armour bonuses to -5..5, and carries no cursed / identified marks or memorised spells.


## Decisions

- **The copy protection is not run.** It is the handler of message 313 of class `camp` ("copy protection dialog"), sent
  from one place: class `frstrail`, message 374 ("copy protect trigger", the send is at code offset 1084). That handler
  sets its own flag after the send and ends, so leaving the handler out is the path of a passed check. The host removes
  the handler at load (`LEFT_OUT` in `remake/host.ts`); it was not disassembled, printed or decoded.
- The introduction is another program (`launch`): the start object is restarted with the low-memory word it had written,
  as on DOS, so the shell skips the film and gets the main menu.
- A save is the VM call stack, the object statics, the event queue and request lists, and the files the game wrote.
- `dispatch_event` with an empty queue suspends the machine until input or a timer tick arrives.

## Risks

- **Timer** (code): `init_interface` registers 0x15bf0 and sets 60 Hz (0x1e17f: 1,000,000 / 60 us); every second call
  posts the timer event with the half count, so 30 counts a second; the remake's step is 33 ms.
- **Timing.** The original's loops run as fast as the machine; where a script waits by polling instead of dispatching,
  the host must give up its slice (`run(budget)` already stops after a number of instructions).
- **The loader is not harnessed**: the harness builds its own class tables, so inheritance order and static layout rest
  on the walker's frames and the level files loading cleanly.
- **A new party** needs `CHARGEN`; until then the shipped quick-start party is the only one.
- **Uninitialised locals** are zero in our VM and left-over stack in the original.

## Runtime functions

`#` is the function's place in INTERP.EXE's native table (at 0x30d00; `EYE.RES` special table 3 maps names to it).
"sites" counts call instructions in the class objects. "needed for" is the first step that wants it. "ours" (updated in round 2): H compared
with the shipped code, C written from the code (some do nothing on purpose), N not yet.

| # | name | what it does | sites | needed for | ours |
|---|---|---|---|---|---|
| | **Events, objects, programs** | | | | |
| 19 | `notify` | ask for message m on object c when an event of a type and parameter arrives | 301 | start | H |
| 20 | `cancel` | withdraw such requests | 85 | start | H |
| 22 | `post_event` | queue an event | 65 | start | H |
| 25 | `dispatch_event` | deliver the oldest event (waits when none) | 9 | start | H |
| 21 | `drain_event_queue` | deliver until empty | 1 | walk | H |
| 26 | `flush_event_queue` | remove pending events | 0 | walk | H |
| 27 | `flush_input_events` | remove pending input events | 13 | start | H |
| 24 | `peek_event` | is an event pending | 0 | walk | C |
| 97 | `create_program` | make an object (-1: next program slot) and send create | 37 | start | C |
| 98 | `destroy_object` | send destroy, drop the object and its requests | 31 | start | C |
| 127 | `launch` | replace the running program by another (intro, chargen) | 6 | start | C |
| 118 | `suspend_game` | write items and level to the temporary files | 3 | save | C |
| | **Level and item files** | | | | |
| 126 | `create_initial_binary_files` | convert shipped text saves (nothing to do) | 2 | start | C |
| 124 | `read_initial_items` | load the initial items | 1 | start | C |
| 125 | `write_initial_tempfiles` | make the temporary files of a new game | 1 | start | C |
| 122 | `restore_items` | load the items of a save slot | 1 | save | C |
| 123 | `restore_level_objects` | load a slot's level, copy the others to temporary files | 1 | save | C |
| 119 | `resume_items` | reload items from the temporary file | 2 | walk | C |
| 120 | `resume_level` | load a level's temporary file | 1 | walk | C |
| 121 | `change_level` | save one level, load another | 1 | walk | C |
| 117 | `save_game` | write a save slot | 1 | save | C |
| 114 | `read_save_directory` | read the save names | 1 | save | C |
| 116 | `write_save_directory` | write the save names | 1 | save | C |
| 115 | `savegame_title` | name of a save slot | 8 | save | C |
| 128 | `open_transfer_file` | Eye of the Beholder II party file: open | 2 | start | N |
| 129 | `close_transfer_file` | close it | 1 | start | N |
| 130 | `player_attrib` | a field of a transferred character | 16 | start | N |
| 131 | `item_attrib` | a field of a transferred item | 3 | start | N |
| 132 | `arrow_count` | arrows in a transferred party | 1 | start | N |
| | **Arithmetic, memory, strings** | | | | |
| 12 | `rnd` | random number in a range (Watcom rand) | 50 | walk | C |
| 13 | `dice` | n dice of s sides plus a bonus | 45 | fight | C |
| 14 | `absv` | absolute value | 16 | start | C |
| 15 | `minv` | smaller of two | 12 | walk | C |
| 16 | `maxv` | larger of two | 16 | walk | C |
| 11 | `peekmem` | read low memory (carries state across programs) | 1 | start | C |
| 10 | `pokemem` | write it | 7 | start | C |
| 8 | `envval` | read an environment variable | 2 | start | C |
| 7 | `strval` | number in a string | 3 | text | H |
| 6 | `string_compare` | compare two strings | 4 | save | H |
| 5 | `string_len` | length of a string | 1 | save | H |
| 2 | `copy_string` | copy a string | 3 | save | C |
| 0 | `load_string` | read a string resource | 1 | text | C |
| 1 | `load_resource` | pin a resource | 1 | walk | C |
| 99 | `flush_cache` | release cached resources | 2 | walk | C |
| 100 | `thrash_cache` | cache diagnostics | 1 | none | C |
| 17 | `diagnose` | diagnostics | 1 | none | N |
| 9 | `beep` | PC speaker beep | 4 | sound | N |
| | **Movement on the grid** | | | | |
| 101 | `step_X` | x after a step of a kind and direction | 28 | walk | H |
| 102 | `step_Y` | y after a step | 28 | walk | H |
| 103 | `step_FDIR` | facing after a turn or diagonal | 1 | walk | H |
| 104 | `step_square_X` | x within the four-part square | 1 | fight | H |
| 105 | `step_square_Y` | y within the square | 1 | fight | H |
| 106 | `step_region` | sub-square after a step | 1 | fight | H |
| 107 | `distance` | distance between two squares | 10 | fight | H |
| 108 | `seek_direction` | direction from one square to another | 6 | fight | H |
| 109 | `spell_request` | spell list bookkeeping | 2 | fight | H |
| 110 | `spell_list` | build a character's spell list | 1 | fight | H |
| 111 | `magic_field` | shimmer effect over a rectangle | 1 | fight | H |
| 112 | `do_dots` | particle effect | 4 | fight | C |
| 113 | `do_ice` | ice effect | 1 | fight | C |
| | **Windows, pictures, palette** | | | | |
| 41 | `init_graphics` | enter the graphics mode | 5 | start | C |
| 28 | `init_interface` | set up mouse and windows | 5 | start | C |
| 54 | `shutdown_graphics` | leave graphics | 2 | none | C |
| 29 | `shutdown_interface` | leave the interface | 2 | none | C |
| 62 | `assign_subwindow` | make a window inside another | 54 | start | H |
| 63 | `release_window` | free a window | 17 | start | H |
| 64 | `get_x1` | window left edge | 4 | start | H |
| 66 | `get_y1` | window top | 4 | start | H |
| 65 | `get_x2` | window right | 4 | start | H |
| 67 | `get_y2` | window bottom | 6 | start | H |
| 68 | `set_x1` | set the left edge (clipping) | 17 | walk | H |
| 69 | `set_x2` | set the right edge | 19 | walk | H |
| 70 | `set_y1` | set the top | 6 | walk | H |
| 71 | `set_y2` | set the bottom | 6 | walk | H |
| 49 | `draw_bitmap` | draw a shape, scaled and mirrored, with a fade table | 122 | start | H |
| 50 | `visible_bitmap_rect` | the rectangle a shape would cover | 3 | walk | C |
| 51 | `set_palette` | load a palette resource into a colour region | 65 | start | H |
| 53 | `wipe_window` | fill a window | 22 | walk | H |
| 46 | `fill_rectangle` | fill a rectangle | 6 | walk | H |
| 45 | `draw_rectangle` | outline | 1 | walk | H |
| 43 | `draw_line` | line | 10 | walk | H |
| 47 | `hash_rectangle` | dithered fill (disabled items) | 4 | items | H |
| 52 | `refresh_window` | show a drawn page | 47 | start | H |
| 58 | `pixel_fade` | dissolve one page into another | 2 | start | C |
| 59 | `color_fade` | fade the palette | 2 | start | C |
| 60 | `light_fade` | darken colours | 6 | walk | C |
| 55 | `wait_vertical_retrace` | wait for the next frame | 2 | walk | C |
| | **Text** | | | | |
| 72 | `text_window` | bind text output to a window | 19 | start | H |
| 73 | `text_style` | font and layout | 50 | start | H |
| 75 | `text_color` | text colours | 198 | start | H |
| 74 | `text_xy` | cursor position | 64 | start | H |
| 77 | `get_text_x` | cursor x | 5 | text | H |
| 78 | `get_text_y` | cursor y | 4 | text | H |
| 80 | `print` | formatted text | 403 | start | H |
| 81 | `sprint` | formatted text into a string | 42 | text | H |
| 82 | `dprint` | debug text | 11 | none | C |
| 84 | `crout` | line break | 35 | text | H |
| 85 | `char_width` | width of a character | 1 | text | H |
| 86 | `font_height` | height of the font | 6 | text | H |
| 76 | `text_refresh_window` | refresh the text's window | 2 | text | H |
| 87 | `solid_bar_graph` | bar (hit points) | 3 | walk | H |
| | **Input** | | | | |
| 30 | `set_mouse_pointer` | pointer shape | 5 | start | C |
| 31 | `set_wait_pointer` | busy pointer | 3 | start | C |
| 32 | `standby_cursor` | wait cursor | 5 | walk | C |
| 33 | `resume_cursor` | back to normal | 4 | walk | C |
| 34 | `show_mouse` | show the pointer | 12 | start | C |
| 35 | `hide_mouse` | hide it | 13 | walk | C |
| 38 | `lock_mouse` | freeze it | 2 | walk | C |
| 39 | `unlock_mouse` | release it | 3 | walk | C |
| 36 | `mouse_XY` | pointer position | 5 | walk | C |
| 37 | `mouse_in_window` | is the pointer in a window | 6 | walk | C |
| 40 | `getkey` | wait for a key | 1 | text | N |
| | **Sound and sequences** | | | | |
| 88 | `init_sound` | start the sound drivers | 6 | start | N |
| 89 | `shutdown_sound` | stop them | 2 | none | N |
| 95 | `set_sound_status` | sound on or off | 5 | sound | H |
| 91 | `sound_effect` | play an effect | 155 | sound | H |
| 90 | `load_sound_block` | load a level's effects | 15 | sound | H |
| 93 | `load_music` | load music | 21 | sound | C |
| 94 | `unload_music` | free it | 23 | sound | C |
| 92 | `play_sequence` | play a music sequence | 21 | sound | N |
