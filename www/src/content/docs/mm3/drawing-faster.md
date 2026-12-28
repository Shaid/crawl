---
title: Making the Amiga version draw faster
description: Where the time goes when Might and Magic III redraws its view on an Amiga, and how two patched versions cut a redraw from 630 to 180 ms on a 68000 and from 255 to 103 ms on an A1200.
---

Might and Magic III is slow on the Amiga. Every step means a wait. We measured
where the time goes, and changed the program: one version for the
plain 68000 machines, one that also gives them 64 colours, and one for the Amiga 1200 with **256 colours** and the
pictures of the DOS version.

> **What has and has not been tested.** All times here come from an emulator
> (Amiberry, timed exactly). **None of them has ever run on a real Amiga.**
> A script makes them from one's own copy of the game, and they are not
> offered for download.

## The result

Time for one whole redraw, in milliseconds:

| 68000, 32 colours | Original | Changed |
|---|---|---|
| standing still | 630 | **180** |
| turning | 570 | **206** |
| in a fight | 383 | **194** |

| Amiga 1200 | Original, 32 colours | 256 colours, first try | 256 colours, now |
|---|---|---|---|
| standing still | 255 | 221 | **103** |
| walking | 232 | 204 | **105** |
| in a fight | 176 | 165 | **105** |

The 68000 machine was set up with 1 MB of chip memory and 512 KB more. The
A1200 was a plain one with 2 MB and no fast memory.

## Where the time went

**Everything was shown twice.** The game draws on a hidden page, swaps it with
the visible one, then copies it back so that both match. A counter meant for
closing windows made it do the swap and the copy a *second* time after almost
every redraw. By then both pages were the same. We ran the routine on 240
made-up texts to be sure: same pages, same windows, same counters without the
second round.

**Pictures were made ready again and again.** A monster at a distance is a large
picture that is unpacked, shrunk and perhaps mirrored. The game did all of that
every time, even when nothing had moved. The new versions keep finished pictures
in a block of memory: 256 KB on the A1200, 160 KB on the 68000. In a long run
95% of the pictures came from there. When memory runs short, the block is given
back.

**The swap itself was slow.** The original asked the operating system to rebuild
the whole display list. A newer system call changes only the page address. On the
A1200 that alone went from about 30 ms to about 5.

## 256 colours

The game draws nearly everything through **one** routine. That made it possible
to widen it from 5 bitplanes to 8 inside the original program.

- 2,027 frames in 290 picture sheets now come from the DOS version: walls,
  monsters, people, objects and the frame of the play screen.
- The title, the ending and a few traps and water pictures are still the
  Amiga's.
- Each DOS picture is laid into the space of the Amiga picture it replaces, so
  the game's own lists of positions stay right.

The first DOS version was only a little faster than the original, because 8
planes are more work than 5. The two savings above made the difference.

## 64 colours on the old machines

The older Amigas have a mode with 64 colours, of which 32 can be chosen: the other
32 are the same colours at half brightness. A third version uses it on the 68000,
with the DOS pictures reduced to fit. A program picks the 32 colours that suit all
the pictures best; some are fixed, because the game's text asks for them by number.
Smooth skies show steps, but monsters, faces and walls keep nearly all their shading.

One more plane costs time: 219 ms standing still, against 180 with 32 colours and 630
for the original.

## What it changes in play

Nothing in the main loop waits for a clock, so whatever is counted in redraws now
runs faster. Figures standing about move twice as fast on the A1200, and pictures
in a fight come 1.4 times as fast. The rules, the game clock and the music are
not affected.

## A fault in the original

The routine that shrinks pictures to three quarters garbles any picture 16 pixels
wide or less. It forgets to clear one byte of an index and reads past its table.
The A1200 and 64-colour versions correct it.

## What about fast memory?

8 MB of fast memory saves the original 21 to 24% of a redraw, and the new A1200
version 11 to 14%. Most of the remaining work is done by the blitter, and that
only reaches chip memory.

## Not tried yet

A real machine. Dungeons and long sessions. On the 68000 versions also shops.

Next: [Might and Magic III](/mm3/), [status](/mm3/status/), or the
[full study](https://github.com/Shaid/crawl/blob/main/docs/mm3/amiga/aga-study.md).
