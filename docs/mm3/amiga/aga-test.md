# Might and Magic III, AGA version, round 1: test sheet

This first version opens a 256-colour AGA screen and shows the **same Amiga pictures** as before. It should look
exactly like the original. The test is whether it starts, looks right, is fast enough and fits in memory.

It has never run on an Amiga or in an emulator of one. Parts of it were checked in a processor simulator on the
computer, with made-up stand-ins for the Amiga's operating system.

## 1. Build the two folders

In the project folder:

    python3 scripts/mm3_aga/install.py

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
On a **copy** of your boot drive, keep `S:Startup-Sequence` under another name and write a new one of three lines:

    C:SetPatch QUIET
    cd DH1:compare-original
    execute start-mm3

For the AGA version change the second line to `cd DH1:install`. `SetPatch` matters: without it the A1200 does not
switch the AGA modes on, and the AGA version says so and stops.

**Or, from a Workbench Shell:** `cd DH1:install`, then `execute start-mm3`. The game tries to close Workbench and
cannot while a Shell window is open; if you only see Workbench, the game's screen is probably behind it (drag the
Workbench title bar down, or press left Amiga + M). The original behaves the same way.

## 4. What to do

Run **compare-original first**, then **install**, doing the same things in both.

1. Does it start and reach the title and the menu? Do the fades look the same?
2. Start a new game. Walk a few steps, turn around several times.
3. **Timing:** in one spot, turn right 20 times as fast as the game accepts it and time it with a stopwatch.
4. Look for: wrong colours, black dots or black patches, stripes, pieces of an old picture left behind, a picture
   shifted sideways, a flickering or strange mouse pointer.
5. Open and close some windows (a character, the item screen, a spell list). Does what was behind come back whole?
6. Go into a shop or building, then walk outdoors, and get into a fight if you can.
7. Save, load, and quit the game from its menu if you can.

Small dark or odd pixels on very small, far-away figures may also occur in the original: compare before reporting.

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

The original writes no such file.
