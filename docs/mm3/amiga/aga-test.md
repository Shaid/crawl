# Might and Magic III, AGA version, round 3: test sheet

This version opens a 256-colour AGA screen and shows the **DOS version's pictures** inside the Amiga program. Text,
window borders, the title, the intro, the ending, water and a few other pictures are still the Amiga ones. The test is
whether it starts, looks right, is fast enough and fits in memory.

In Amiberry (A1200, 2 MB chip, 2026-12-28) it starts and shows the title, a town, an inn, a fight and the outdoors;
saving, loading and coming back to the town work; at least 308,472 bytes of chip memory stayed free. It redraws about
twice as fast as the original, so figures move and the party walks faster too: **please say whether that is too fast.**
Not tried: sound by ear, most shops, dungeons, the ending, long play, a real A1200.

**Quick way on this computer:** `bash scripts/mm3_aga/play.sh aga` or `bash scripts/mm3_aga/play.sh orig` opens that
version in an Amiberry window on a fresh copy, with the settings below; sections 1 to 3 are then done for you. Close
the window to end. The memory report is printed. A number behind it adds that many MB of fast memory (`play.sh aga 8`). A game saved there stays in that run's folder.

## 1. Build the two folders

In the project folder (the DOS pictures need your DOS copy, extracted once):

    npm run mm3:extract
    npm run mm3:extract:vga
    python3 scripts/mm3_aga/install.py

With `--amiga` the last command keeps the Amiga pictures and needs neither extraction.

It makes, from your own game files (which it does not change):

| Folder | What it is |
|---|---|
| `build/mm3-aga/install/` | the AGA version |
| `build/mm3-aga/compare-original/` | an untouched copy of the original, to compare with |

## 2. Amiberry settings

Model A1200, chipset AGA, CPU 68EC020 at "A500/A1200 original" speed (not fastest), cycle-exact CPU and blitter on,
immediate blitter **off**, JIT off, **2 MB chip RAM**, no slow or fast RAM, Kickstart 3.1 for the A1200.

You need a hard drive that boots Workbench 3.1. Add both folders as a second hard drive (a directory), or copy them
onto one. Below, that drive is called `DH1:`.

## 3. Start the game

The game asks for drives by name (`MM3-PLAY:`, `MM3-01:` and so on). Each folder holds a script, `start-mm3`, that
sets those names up and starts the game.

**Recommended: boot straight into the game**, so that the Workbench screen is not in the way and no memory goes to it.
On a **copy** of your boot drive, keep `S:Startup-Sequence` under another name and write a new one:

    C:MakeDir RAM:ENV RAM:T
    C:Assign ENV: RAM:ENV
    C:Assign T: RAM:T
    C:SetPatch QUIET
    cd DH1:compare-original
    execute start-mm3

Without the first three lines the system stops and asks for a volume called ENV. For the AGA version write
`cd DH1:install` instead. `SetPatch` matters: without it the A1200 does not
switch the AGA modes on, and the AGA version says so and stops.

**Or, from a Workbench Shell:** `cd DH1:install`, then `execute start-mm3`. The game tries to close Workbench and
cannot while a Shell window is open; if you only see Workbench, the game's screen is probably behind it (drag the
Workbench title bar down, or press left Amiga + M). The original behaves the same way.

## 4. What to do

Run **compare-original first**, then **install**, doing the same things in both.

1. Does it start and reach the title and the menu? Do the fades look the same?
2. Start a new game. Walk a few steps, turn around several times.
3. **Timing:** in one spot, turn right 20 times as fast as the game accepts it and time it with a stopwatch. Is the
   movement of standing figures, of a fight and of the party with the key held down too fast to enjoy?
4. Look for: a gap or a smear along the frame under and over the view; water and floor traps (still Amiga);
   wrong colours, black dots or black patches, stripes, pieces of an old picture left behind, a picture
   shifted sideways, a flickering or strange mouse pointer.
5. Open and close some windows (a character, the item screen, a spell list). Does what was behind come back whole?
6. Go into a shop or building, then walk outdoors, and get into a fight if you can.
7. Save, load, and quit the game from its menu if you can.

The original garbles some very small, far-away figures; this version mends that, so a difference there is expected.

Keep one saved-game folder per version: saved games made by either should work in the other (they hold no pictures),
but that has not been tried.

## 5. What to send back

- Runs or not. If not: how far it got and what was on the screen (a screenshot, or the Guru number).
- Any picture fault, with a screenshot, and whether the original shows it too.
- The two times for 20 turns.
- The file `mm3aga.txt` from `build/mm3-aga/install/` (or wherever you copied it). The AGA version writes it by itself
  while you play. It looks like this:

| Line | Meaning |
|---|---|
| display fetch width in bits (want 64) | how the system set up the display; 16 or 32 would make it slow |
| free chip before the screen opened | memory free when the program started |
| free chip at the first picture | after the two screens were set up |
| lowest free chip seen | the tightest moment while you played (the most important number) |
| largest free block at that moment, smallest largest-block seen | whether memory is getting broken into small pieces |
| pictures shown | how often the screen was redrawn |
| pictures taken ready from memory, prepared anew | the first should be much larger; if not, drawing is slower |
| picture memory given back | above 0 means that memory ran short and the kept pictures were dropped |

The original writes no such file.
