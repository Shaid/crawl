# Black Crypt remake: play audit (2026-12-04)

An end-to-end pass through the remake in the browser shell, played as a user would, to check that the separately built and tested pieces work together.
Driven with headless Chromium (Playwright) against the dev server shell (`/tools/remake/index.html?launch=blackcrypt&debug=1`, with `&intro=menu` / `&intro=0` where
a phase did not need the start-up), one persistent browser profile so the save slots survive page reloads. State was read through `window.__bcShell` and
`window.__crawlAudio`; a few phases placed the party with `__bcShell.state().sim.party(x, y, facing)` (named below). Screenshots: `build/bc-audit/` (gitignored).

## What was played

| Step | Result | Shots |
|---|---|---|
| Intro (bcdfq), skip with a click; audio before / after the first gesture | works; the audio context is created on the first press (none before, `running` after) | 01-03 |
| Main menu, configuration menu (entered by a stray click), back | works | 03-05 |
| Create new party: creation screen, names typed (Backspace clears the class name the screen starts with), enter button, save menu, slot A, begin page, play | works; after the begin click the picture stays black for the load's Delay before play (the game's own wait) | 06-15 |
| Shell slot list: Load button (fast and slow press) | works after fix 1 | 16 |
| Walk, strafe, turn on map 1 | works | 17-19 |
| Floor item pick-up (party placed on map 1 (25, 8)), inventory (F1), bag open, item into the bag (swaps with the cell's item), item onto the body slot | works, but see open item 1: the item is drawn far from where the click takes it | 20-29 |
| Spell book from the name plate, memorise LIGHT and HEALING I, cast LIGHT from the side panel | works (counter A4+0x1754 = 111); see open item 2 | 30-33 |
| Melee with 1 / 2 against a Rock Eye (party placed at (31, 10)): busy hands stippled, hit splat with number, the monster dies, XP | works | 34-36 |
| Stairs down (map 1 (49, 23) -> map 2) and back up; the map left comes back as left (picked-up item gone, ids renumbered by the unpack) | works | 37-38 |
| Door north of map 1 (55, 4) (party placed there) opened with O, walked through | works | 60-61 |
| Esc game menu: save and play (slot B), click-to-resume page, play on; resume game; exit to AmigaDOS (black, then a shell slot load); create new party from the game menu (creation screen) | works | 39-42, 65-67 |
| Page reload, main menu, load game B: A4 image, RNG, map store equal to the save (digest over every non-zero A4 byte except the menu words A4+0x1E88 / +0x1EB0 and the busy word A4+0x1A1A) | identical | 43-44 |
| Wizard Sight (A4+0x1E2A set by hand), walk, F5 overview, click back | works | 45-47 |
| Ending from a debug state (`sim.won`, A4+0x1E88 = 3): victory page, save-slot menu (slot C), epilogue (fast-forwarded with `ending().clock.advance`), end | before fix 2: black picture, no input; now the main menu, from which game B loaded and played | 50-56 |
| Slot C (the ending's save) loaded and played on | works | 69 |
| Volume slider, mute, region select | gain follows; see fix 1b for the keys | - |
| Window resize 1280 -> 600 -> 1920 | layout reflows; clicks still map to the picture | 63-64 |
| Console | no errors or warnings in any phase | - |

Not reached in this round: bow / throw (the starting kit's dagger box click picks the dagger up rather than throwing it from that box; no bow at hand), the scroll menu
and the character / map pickers (no scroll or TELEPORT at hand), the party-dead menus. Each has its own earlier browser check (`remake-plan.md`).

## Fixed

1. **Shell slot buttons swallowed clicks** (`aeffba6`). The page rebuilt the slot list on every engine tick (160 ms), so a Load / Export / delete press that spanned a
   tick hit a removed button. The list is now rebuilt only when its contents change (`slotListKey`, `tools/remake/slots.ts`; test in `shell.test.ts`).
   **1b. Keys stuck after touching a shell control** (same commit): the canvas's pointerdown `preventDefault` kept the focus on the volume slider (or the slot name, a
   button), so the cursor keys moved the slider and the game read no keys until the user clicked outside the picture. A press on the picture now drops the focus from
   a form control (`holdsKeys`, `viewhost.ts`; test in `viewhost.test.ts`).
2. **The ending ended on a black picture with no way back in the game** (`cb6a1f3`). BlackCrypt shows its main menu when the epilogue returns; the remake now does
   too (`EndingScreen.onOver`, the view opens the start-up's main menu without the intro; load or create new party leave it as at start-up). Retail-gated test with a
   null control in `ending.test.ts`. Same commit: the engine's coverage panel listed combat feedback, the start-up / creation screens and the ending music as open.

## Open, ranked by how much it hurts play

1. **Fixed 2026-12-04** (game-rules 33, `rules-flooritem.ts`; drawn at their corner by the game's corner drawer, the click takes what is drawn). **Floor items drawn away from where they are taken** (`bc-remake-item-floor-height`, raised to high). An item on the party's own square is drawn at mid-wall height
   (one anchor per depth and lateral, own square y 75) and not at its quadrant; the click that takes it is the floor quadrant at the bottom of the view. A player
   clicks the item and nothing happens. Needs the quadrant placement of the floor-item drawer read and harnessed.
2. **Resolved 2026-12-04** (game-rules 33.4; the darkness transition, the 16-step view wipe `+0x237E0`, in 33.6): LIGHT matters only on dark squares (cell bit 29), where the game clears the view to colour 0 while the light counter is 0; map 1 has none, so the cast here rightly showed nothing. The remake now blacks the view on those squares. **LIGHT has no visible effect** (`bc-remake-light-view`, new). The counter runs, the picture does not change; what the renderer does with light is not read.
3. **Fixed 2026-12-04** (`tools/remake/layout.ts`, `shell.ts`, `viewhost.ts`; BC `describeEvent(e, names)`): the picture scales to the window (fit or whole pixels), the coverage table is folded, the status line clears on a rebuilt view, the log uses the party's names, the debug canvases are folded under a label. **Shell polish** (`bc-remake-shell-polish`, new, low): small picture on a wide window next to a long coverage table, a stale status line after a load, class names
   instead of party names in the event log, the walker's side canvases unlabeled under the picture.
4. Already tracked and seen again, low: the creation screen's shift-clear (`bc-remake-chargen-edges`; **closed 2026-12-04**, game-rules 36.4: either shift sets one of the two bits the screen tests, now mapped by key code), monster placement hyp (`bc-remake-monster-placement`; **fixed 2026-12-04**, game-rules 34: the game's drawers, attack pose and dying grey copy; the other wipe callers wired, 34.6).

## Tests

`npx tsc --noEmit -p .` clean; `npx vitest run tools/blackcrypt tools/remake`: 66 files, 663 tests passing (one ending-trace timeout under load in the first run,
passing alone and in a rerun).

## Play-through by a bot (2026-12-24)
`tools/blackcrypt/remake/longplay.ts` plays with the shared screen's own presses (`--seed N --seconds N [--strong N] [--map N]`; same seed, same game). It walks, fights, rests, casts, wears and
unlocks things, saves with a check that a restored twin plays on equally, and reports anything a player could not do. It answers no riddle.

* **Walked from the start:** level 1 only, in three games of up to 5,268 presses (409 of its squares seen in the longest). It never found its way to level 2, so nobody has yet shown that
  the game can be walked from start to finish.
* **By debug start (`--map N`, 2,000 extra hit points, 60 s each):** all 13 levels, no crash. How much was seen differs widely (200 squares walked on level 12, none on levels 3, 8 and 9).
* **Fixed, a right click on the weapon did nothing** (9c10f1d): the shared screen sent the box's magic button for an ordinary weapon. Right click strikes, Shift + right click uses the magic.
* **Fixed, the typed-answer plates did nothing:** they are ported (game-rules 38). The plates on levels 1, 4 and 12 ask for a word from the manual, which was the copy protection; the remake does
  not ask (the user's decision) and a click opens them. The riddles on levels 3 and 7 are asked.
* **Not faults:** a party under a hold spell can do nothing for a while; monster type 0xB2 on level 1 is hurt by one blade only.
* **Open:** `bc-remake-walk-through` (a walk from level 1 to the end), `bc-remake-plate-touch`.
