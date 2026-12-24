# Remake UI/UX: dungeon crawlers of the era and one design for our remakes

Research and design (2026-12-23). Phase 0 of section 4 is built (section 4.1); the rest is design only.

How claims are marked:

- **[n]** a source in section 7. "s" after the number (**[n s]**) means only a search summary was read, not the page.
- **[repo]** read in this repository (docs, code or our own screenshots under `build/`).
- **[j]** my judgment or general knowledge of a game, not checked against a source or the repo. Verify before building on it.

## 0. Recommendations in short

1. **Keep two presentations per title.** *Original* stays primary and unchanged. *Enhanced* is optional, one shared kit, one adapter per title. This is the MM classic design [repo] made general.
2. **Unify actions and components, not screens or rules.** Every click, pad press and touch resolves to an action the adapter lists right now, carrying the exact command the title's key sends.
3. **Do not build a new layer.** Move the title-blind half of `tools/mm-classic/` (scene, regions, widgets, dispatch) to a shared kit, and grow it.
4. **Narrow screens need their own layout.** Today's 960x600 canvas scaled to a 390 px phone is 0.41x, so its 11 to 13 px text lands near 5 px [repo, computed].
5. **One focus ring over the hit regions** gives gamepad, keyboard-only use and most accessibility in a single piece of work.
6. **Enhanced shows no more than the original does by default.** Extra information (monster HP, a map the game would not draw) sits behind one labelled "assist" switch.
7. **Second adapter after MM: Black Crypt.** It is real-time, mouse first and paper-doll, so it is the real test of whether the kit is shared.

## 1. The UI families

### 1.1 Five families

| Family | Shape | Examples |
|---|---|---|
| **A. Real-time direct manipulation** | one screen, never leave the view; click hands to strike; drag items on a paper doll; the world keeps moving | Dungeon Master line, Eye of the Beholder line, Black Crypt, Lands of Lore |
| **B. Turn-based command menu** | text commands with one letter each; combat collects orders, then resolves | Wizardry 1-5, Bard's Tale, Might and Magic 1-2 |
| **C. Turn-based with an icon frame** | mouse buttons and portraits around the view, keys as shortcuts | Might and Magic 3-5, Wizardry 6-7 |
| **D. Separate tactical screen** | first-person or map exploration, top-down grid combat | Gold Box |
| **E. Adventure hybrids and free movement** | one hero or a loose party, icon verbs, or free 3D movement | Waxworks, Elvira, Zombi, Ultima Underworld |

The grouping is mine [j].

### 1.2 Our titles by interaction model

Titles with a remake engine [repo]:

| Title | Clock | Party | Items | Original input | Family |
|---|---|---|---|---|---|
| Black Crypt | real-time (160 ms tick) | 4 | paper doll + cells | mouse first; cursor keys, turn keys, F1-F4 | A |
| Wizardry 6 | turn, all orders then resolve | 6 | list, lettered equip | keys and clicks | C |
| Might and Magic I | turn | 6 | 6 equipped + 6 pack, lettered | keyboard | B |
| Might and Magic II | turn | 6 + up to 2 hirelings | 6 + 6, lettered | keyboard | B |
| MM1 on the MM2 engine (non-canonical) | turn | MM2's | MM2's | keyboard | B |

Titles under RE or walkable only. These rows are **[j] unless noted**; each needs its input routines read before an adapter is designed.

| Title | Clock | Party | Items | Original input | Family |
|---|---|---|---|---|---|
| Might and Magic III | turn | 6 + hirelings | list | mouse and keys | C |
| Bard's Tale 1-3 | turn | 6 + guest slot(s) | list | keyboard; mouse on Amiga | B |
| Gold Box (9 titles) | turn, tactical grid | 6 + NPCs | list, ready/unready | keys, mouse or joystick menus | D |
| Dungeon Master, Chaos Strikes Back, DM2 | real-time | 4 (chosen or fixed) | paper doll | mouse first; keypad moves [3] | A |
| Eye of the Beholder 1-3 | real-time | 4 + 2 NPCs | paper doll | left takes, right uses [4 s] | A |
| Dungeon Hack | real-time | 1 | paper doll | mouse and keys | A |
| Lands of Lore | real-time | up to 3 | paper doll | mouse first | A |
| Ishar 1-3, Crystals of Arborea | real-time | about 5 (Ishar) | paper doll or panels | mouse first (mouse is a game object [repo]) | A / E |
| Hired Guns, Liberation | real-time | 4 split views | per-character panels | mouse and joystick / pad | A |
| Waxworks, Elvira 1-2, Zombi | turn or timed | 1 (Zombi 4) | icon inventory | mouse verbs | E |
| Abandoned Places 1-2, Crystal Dragon, Evil's Doom, Perihelion | mixed | 4 to 6 (sources disagree for Perihelion [16 s]) | not decoded | not decoded | unsorted |

## 2. What worked and what did not

| Topic | Worked | Did not | For us [j] |
|---|---|---|---|
| Layout | Dungeon Master's single modeless screen for walking, fighting and resting [1]. Lands of Lore style compact frame [j] | World of Xeen's frame and buttons were faulted for eating the screen [9 s] | Give the view the most pixels; panels appear when needed |
| Party display | Portraits that show condition at a glance (Might and Magic III) [10 s]; always-visible HP [j] | Text rosters that hide condition until queried [j] | Always-on cards: HP, SP, condition pill *and* icon, not colour alone |
| Inventory and equip | Dungeon Master's paper doll and drag, praised as natural and widely copied [1][2] | Lands of Lore's scrolling inventory strip, and items whose effect is hard to read [5]. Gold Box ready/unready steps just to use a consumable [11 s] | Doll or slot list per title; whole pack visible; compare on hover; tap-to-move as well as drag |
| Spell casting | Rune assembly rewards experiment [1] | Re-entering runes every cast is the recurring Grimrock complaint [12 s]; a Might and Magic III reviewer wanted favourites [10 s]; rune meanings live in the manual [1] | Keep the title's system; add "last spell" and pinned spells that replay the same key sequence; show costs and why a spell is unavailable |
| Combat (turn) | Fast repeat of the last order [j] | Most turns being the same command; players ask for auto-battle [13 s] | "Repeat last round" as a guarded key plan, stops on any change (new foe, member hurt badly, unexpected prompt) |
| Combat (real-time) | Click-the-hand is immediate [3]; Eye of the Beholder III added attack-all [6 s] | Frantic small targets; dexterity barrier [12 s] | Big hand buttons, keys 1-8 per hand, optional attack-all only if it is the same as clicking each hand in turn |
| Automap | The most praised improvement: Lands of Lore [5], Dungeon Hack [14 s], Bard's Tale remaster [8 s], Wizardry 2024 [13 s] | No map is the hardest thing for a modern player in Dungeon Master [1]. Moving Etrian Odyssey's map drawing to one screen hurt it [15 s] | Automap with notes; never more than the game knows unless assist is on |
| Movement and input | Keys for movement plus mouse for objects [j]; an analogue of every click on the keyboard was praised in Ishar [17 s] | Thin keyboard support (Lands of Lore [5]); too much mouse (Ishar [17 s]); Underworld's controls called robotic by one contemporary [7] | Every action reachable by each input; remappable [18] |
| Menus | Hotkeys and one-key commands [j] | Deep nested menus (Pool of Radiance [11 s]) | One command palette, flat, with the key shown |
| Feedback | Portrait flashes, hit splats, sound cues for nearby monsters [3 for DM sound] | Silent failures; refused actions with no reason [j] | Message log with scrollback; refusal shows the game's own message |
| Character creation | Seeing what a roll qualifies for [j] | Blind rerolling and hidden class requirements [j] | One sheet: roll or spend, eligible classes update live from the title's own rule |
| Save / load | Save anywhere and several slots [j] | Laborious saving was noted even in 1987-88 [3] | Already solved by the shell's slots [repo]; add place, party and time to each slot |
| Remasters | Optional quality of life, original view still available (Wizardry 2024) [13 s][19 s] | The same remake's menus were called clunky by some and clean by others [13 s] | Optional and reversible, per switch |
| Modern descendants | Grimrock keeps the grid and offers a no-map "old school" mode [20] | Its interface was still called a little clunky [12 s] | A faithful-difficulty option is welcome, not a compromise |

Observed in our own screenshots [repo]:

- A saved MM2 remaster render truncates two command labels and lists ten identical monster rows.
- The MM1 remaster prints each monster's HP beside the game's own battle screen, which does not show it.
- The MM2 remaster's battle rows also print HP (whether the original does was not checked).
- No remake has gamepad input; on-screen movement pads exist only in the MM remasters. The shell page sets no `touch-action`, so a touch drag is likely to scroll the page instead (inferred from the CSS, not tried).

## 3. Proposed design

### 3.1 Principles

1. **Original is primary and the default.** Its screen, art, keys, timing. The kit never draws into it.
2. **Enhanced is view and input only.** No rule, RNG, state or save change. With it on or off, the same intent gives the same command log and save bytes (the test MM already has [repo]).
3. **A click can do nothing a key cannot.** Multi-step conveniences are *guarded key plans*: one key at a time, only while the engine waits at the expected prompt [repo, MM2 r3].
4. **Unknown stays unknown.** A component with no verified data is hidden, not guessed.
5. **No retail content committed.** Art, names and text come from the user's files. Icons are our own vectors.

### 3.2 Shape

```
engine.view() + UI state
        |
  title adapter  (tools/<title>/remake/ui-model.ts)     knows the game
        |  UiModel = components + actions
  shared kit     (tools/remake-ui/)                     knows no game
     layouts (wide | narrow) -> draw ops + regions -> canvas / Node raster
     input (keys, pointer, pad, touch) -> action -> the title's Cmd
     focus ring, tooltips, log, hidden DOM mirror
```

`tools/remake/` stays the shell. The kit is a sibling so the shell keeps knowing nothing about games.

**Components** (each optional; an adapter fills only what its title has):

| Component | Content | Variants |
|---|---|---|
| `View` | the title's own 3D picture, integer or fit scaled | click zones: thirds, or the title's hotspots (`pick`) |
| `PartyCards` | 1 to 8: name, class, bars, condition, acting mark | hand buttons with cooldown (real-time) |
| `Sheet` | stats, derived values | |
| `Items` | slots with legal moves | `doll`, `lettered`, `list` |
| `SpellPicker` | groups, cost, availability, pinned | `levels`, `realm+power`, `memorised`, `runes` |
| `Foes` | groups or individuals, target marks | hidden in real-time |
| `Commands` | the flat palette with key hints | |
| `Prompt` | question, answers, number pad, text line | |
| `Map` | seen cells, walls, pose, notes | only what the game records |
| `Log` | the game's messages, scrollback | |

**Action** (extends today's `MmAction` [repo]):

```ts
interface UiAction {
  id: string;                 // 'move.forward', 'member.2.hand.left', 'cast.open', 'sheet.open.3'
  cmd: unknown | null;        // exactly what the title's key sends; null = presentation only
  keys: string[];             // the title's own keys
  label: string; icon?: string;
  plan?: { cmd: unknown; at: string }[];   // guarded steps
  repeat?: boolean;           // movement only
  disabled?: string;          // reason, shown greyed with no region
}
```

Real-time titles use the same model. Black Crypt's actions go through `BcUi` and its verified dispatcher [repo], so key gating, cooldowns and dropped input stay the game's. The enhanced view never pauses a real-time world by opening a panel; a pause is a separate, labelled assist.

### 3.3 Wide layout (960x600 logical, 16:10, as today)

Explore:

```
+--------------------------------------------+------------------+
|                                            | [1] Member  HP SP|
|              3D VIEW                       | [2] Member  HP SP|
|      (left third | middle | right third)   | [3] Member  HP SP|
|                                            | [4] Member  HP SP|
+--------------------------------------------+ [5] Member  HP SP|
| place  x,y  facing  time          [map]    | [6] Member  HP SP|
+--------------+-----------------------------+------------------+
| [<] [^] [>]  | [Cast] [Use] [Search]       | LOG              |
| [ ] [v] [ ]  | [Rest] [Map] [Order] [...]  | ...              |
+--------------+-----------------------------+------------------+
```

Combat, turn-based:

```
+-----------------+--------------------------+------------------+
|  foe picture or | FOES                     | [1] Member  *act |
|  3D view        | [A] group or foe  state  | [2] Member       |
|                 | [B] group or foe  state  | ...              |
| round, who acts | +N more                  |                  |
+-----------------+--------------------------+------------------+
| [Attack] [Cast] [Use] [Block] [Run]  [Repeat last] [Resolve]  |
| orders: 1 Attack A | 2 Block | 3 ...             LOG ...     |
+---------------------------------------------------------------+
```

Combat, real-time (the explore screen stays; cards grow hands):

```
+--------------------------------------------+------------------+
|              3D VIEW                       | [1] HP [Hd][Hd]  |
|          monsters, hit splats              | [2] HP [Hd][Hd]  |
|                                            | [3] HP [Hd:wait] |
|                                            | [4] HP [Hd][Hd]  |
+--------------------------------------------+------------------+
| [<] [^] [>] / [strafe] [v] [strafe]   spell slot     LOG      |
+---------------------------------------------------------------+
```

Character and inventory:

```
+---------------------------------------------------------------+
| [<] Member 2 of 6 [>]   class  level  xp             [close]  |
+----------------+---------------------+------------------------+
| stats          | EQUIPPED            | PACK                   |
| HP  SP  AC     |   doll or numbered  |  [ ][ ][ ][ ]          |
| load, food     |   slots             |  [ ][ ][ ][ ]          |
| conditions     |                     |  [give to: 1 3 4 5 6]  |
+----------------+---------------------+------------------------+
| selected item: what the game shows about it                   |
| [Equip] [Use] [Give] [Examine] [Drop]                         |
+---------------------------------------------------------------+
```

Spells:

```
+---------------------------------------------------------------+
| caster [1][2][3][4][5][6]        points left         [close]  |
+----------------+----------------------------------------------+
| group/level    | spell                       cost   where   |
|  [1][2][3]...  |  spell row                   2     combat  |
|                |  spell row (greyed: reason)  5             |
| pinned [*][*]  |  power [1..n]  target [members / foes]     |
+----------------+----------------------------------------------+
| [Cast]  [Cast last]  [Cancel]                                 |
+---------------------------------------------------------------+
```

Automap:

```
+--------------------------------------------+------------------+
|  MAP: seen cells only, party arrow         | small 3D view    |
|  [-][+]  drag to pan                       +------------------+
|                                            | cell info, notes |
|                                            | [add note]       |
+--------------------------------------------+------------------+
| [<] [^] [>] [v]   walk with the map open             [close]  |
+---------------------------------------------------------------+
```

### 3.4 Narrow layout (below about 700 CSS px, portrait; 400 logical wide)

A second composer over the same components, not a scaled copy. Panels become one bottom sheet with tabs.

```
 EXPLORE              COMBAT               CHARACTER
+----------------+   +----------------+   +----------------+
|                |   | foe picture    |   | < Member 2 > x |
|    3D VIEW     |   | [A] foe  state |   | [Stats|Gear|Pk]|
|                |   | [B] foe  state |   |                |
+----------------+   +----------------+   |  slot list or  |
|[1 ##][2 ##][3#]|   |[1*#][2 #][3 #] |   |  doll, one tab |
|[4 ##][5 ##][6#]|   |[4 #][5 #][6 #] |   |  at a time     |
+----------------+   +----------------+   +----------------+
| log, 2 lines   |   | [Atk] [Cast]   |   | item line      |
+----------------+   | [Use] [Block]  |   | [Equip] [Use]  |
| [<-] [^] [->]  |   | [Run] [Repeat] |   | [Give]  [Drop] |
| [sL] [v] [sR]  |   | [  Resolve  ]  |   +----------------+
| [Cast][Map][=] |   +----------------+
+----------------+

 SPELLS               AUTOMAP
+----------------+   +----------------+
| caster 123456 x|   |                |
| level [1][2][3]|   |   MAP (full)   |
| spell row    2 |   |                |
| spell row    5 |   +----------------+
| spell row    3 |   | cell note      |
| power / target |   | [<-] [^] [->]  |
| [ Cast ][Last] |   | [-][+][3D][ x ]|
+----------------+   +----------------+
```

Real-time titles on narrow screens put the hands in the party grid (two buttons per member) and keep movement under the right thumb. Real-time play on a phone will stay hard [j]; say so and offer the pause assist.

Sizes: touch targets at least 24 CSS px (WCAG AA minimum [21 s]), aim for 44 [j]. Body text at least 18 px at 1080p on desktop [22], with a UI text-size setting (100 / 125 / 150 %).

### 3.5 Input maps (enhanced mode)

Original mode keeps each title's keys and pointer only. In enhanced mode the title's keys still work unchanged, and the columns below are added.

| Intent | Keyboard | Mouse | Gamepad (standard mapping [23 s]) | Touch |
|---|---|---|---|---|
| Forward / back | arrows, keypad | pad; view centre = forward | d-pad or left stick | pad |
| Turn | arrows, keypad | pad; view side thirds | d-pad or left stick left/right | pad; swipe on view (opt-in) |
| Strafe (where the title has it) | title's keys | pad | LB / RB | pad |
| Interact with the view | title's key | click the object | A with nothing focused | tap |
| Secondary / inspect / back | title's key | right click | X | long press |
| Confirm, cancel | Enter, Esc | click | A, B | tap, x |
| Move focus | Tab, Shift+Tab, arrows in panels | hover | right stick or d-pad in panels | none |
| Select member | title's digits or F-keys | click card | LT / RT | tap card |
| Hands (real-time) | 1-8 | click hand | focus, A | tap hand |
| Command palette | title's letters | command bar | Y opens grid | command button |
| Automap | title's key or M if free | button | Back/View | button |
| System menu | Esc at top level | button | Start | button |
| Drag an item | pick, move focus, drop | drag, or click then click | pick, move, place | drag, or tap then tap |

Rules:

- **No forced WASD.** The MM titles use most of those letters as commands [repo]. A WASD preset ships only for a title with no collision (Black Crypt's current shortcut set is one [repo]).
- **Remappable**, per title, stored in the title store; a remap changes which physical input selects an action id, never the command [18].
- **Drag is never the only way** (WCAG 2.5.7 [24]).
- **Right click has a long-press twin** (Black Crypt needs it).

### 3.6 Accessibility

- Focus ring over the region list: the same list the painter drew, so no second layout to maintain.
- A hidden DOM mirror: one button per region (label = its tip) and a live region for the log. This is what makes a canvas usable by a screen reader [j].
- Never colour alone: condition pills carry text, HP bars carry numbers.
- Switches: text size, reduce motion (tweens off), high-contrast theme, subtitles for sound cues in the log, pause assist for real-time.
- Test keyboard-only and pad-only reachability the way `fuzz.ts --mouse` tests mouse-only today [repo].

### 3.7 Creation, save/load, feedback

- **Creation:** original screens stay. Enhanced shows roll or point controls, live class eligibility and the party so far, driven by the title's verified creation code. It never offers a reroll or a spend the game lacks.
- **Save/load:** one shell screen. Add to each slot: title, place, party levels, play time, a small picture of the view (generated locally, stored with the slot). Keep export/import.
- **Feedback:** the game's own text in the log; hit flash on the card; refused action shows the game's reason. Tweens are view only and cancellable [repo].

### 3.8 How this changes the MM classic layer

Extends, then absorbs the shared half. Nothing in `docs/mm-classic-ui-design.md` is withdrawn.

| Today [repo] | Becomes |
|---|---|
| `mm-classic/remaster/` (scene, canvas, raster, widgets, tween, icons, prefs) | `tools/remake-ui/` |
| `mm-classic/dispatch.ts`, `MmAction` | the kit's action model |
| `mm-classic/model.ts` (`MmClassicView`) | stays, as the MM family's step before `UiModel` |
| `mm1/remaster.ts`, `mm2/remaster*.ts` composers | shrink to adapters plus title-only screens (front end frame, keyboard, sheet waits) |
| `?mmui=remaster`, F9 | `?ui=enhanced`, F9; old parameter and store key still read |
| two worlds, MM2 art for MM1, integer mapping tables | unchanged, stays in `mm-classic` |

"Remaster" and "enhanced" are the same mode; pick one word (decision 1).

**Status (2026-12-24):** the first two rows are done (`tools/remake-ui/kit/`, `actions.ts`; the old names re-export). What this section calls `UiModel` is `GameView` (`tools/remake-ui/model.ts`), with Black Crypt as its first adapter: a shared inventory and map behind `?ui=enhanced` / F9, off by default. MM2 uses the shared map renderer. The MM titles still use `?mmui=remaster`. See `docs/remake-game-view-plan.md` section 8.

### 3.9 What must not be unified

| Differs | Why |
|---|---|
| Rules, RNG, timing, turn order | each title's verified code is the truth |
| Original screens, fonts, palettes | the faithful mode |
| Clock: real-time, turn, orders-then-resolve | changes difficulty |
| Spell systems (memorise pages, realm and power, level and number, runes) | share the list widget, not the flow |
| Inventory shape and limits (doll, lettered slots, weight) | same |
| Combat structure (per actor, whole party, tactical grid) | Gold Box tactical combat needs its own screen |
| Movement set (strafe, about-face, free movement) | the pad shows only what the title has |
| What the player knows (automap, monster HP, identification, traps) | revealing it is a rule change in effect |
| Art and icons borrowed across games | only the MM1/MM2 pair already decided |
| Text and names | from the user's files, never a shared table |
| Copy protection | the UI never asks for, shows or stores an answer |

## 4. Build plan

Sizes are relative (S = 1 unit, M = 2 to 3, L = 5). Each phase ends with its parity and reachability tests.

| Phase | Work | Size | Depends on |
|---|---|---|---|
| **0 Foundations** | `touch-action` on the picture, long press, UI text-size setting, "assist" switch and put monster HP under it | S | decisions 1, 3 |
| **1 Extract the kit** | move the title-blind files to `tools/remake-ui/`; MM renders must be unchanged (scene hashes) | M | |
| **2 Input layer** | action ids, focus ring, gamepad, remap, hidden DOM mirror | M | 1 |
| **3 Narrow layout** | second composer; MM2 then MM1; browser and real-phone check | M | 1, 2 |
| **4 Black Crypt adapter** | `doll` items, hands with cooldown, hotspots in `View`, automap under assist; fix what the kit assumed about turns | L | 2 |
| **5 Wizardry 6 adapter** | its menu waits as guarded plans, realm and power picker, 6 cards | M-L | 4; wait until the current W6 screen work has landed |
| **6 Comforts** | pinned and last spell, repeat last round, notes on maps, richer slots, creation sheet | M | 3 |
| **7 Later titles** | one adapter as each engine arrives; family A reuses 4, Gold Box needs a new combat screen (L) | M each | engines |

Order: 0, 1, 2, then 3 and 4 in parallel.

### 4.1 Phase 0 status (2026-12-23)

Built: the assist switch, the MM remasters' hidden information under it, `touch-action` on the game picture and the UI text-size setting. Long press is not built. Checked in Node (`tools/mm-classic/remaster/assist.test.ts`, renders in the gitignored `build/ui-phase0/`); **not yet checked in a browser or on a touch device**.

**Assist** (`?assist=0|1`, the "assist on / off" button in the remaster's message pane, kept per title as `assist`; off by default). View only: same clicks and keys, same commands and save bytes. With it on and text at 100 %, every screen compared (20 MM2, 10 MM1) composed as before, plus the button (one-off comparison against the previous composers; the new scene ops carry an extra `fixed` flag that draws nothing).

| Gated | MM2: what the game's own screen shows | MM1: what the game's own screen shows |
|---|---|---|
| Monster hit points | none: the list CODE+0x1265E is reach mark, letter, name, condition word (port `rules11.ts`, harness) | none: `pmonst` 0xB958 is range mark, letter, name, then the condition word or a mark for a hurt monster (`screen.ts`, harness); the remaster now shows that word with assist off |
| Monster level, raw condition byte | not shown | not shown |
| Base statistics "(base)" | the character page CODE+0x398C prints the working values only | the sheet prints the working values only |
| "A class cannot use it" (sheet, shop) | not shown on the page or in the shop's list (shop list: not re-verified) | not shown on the sheet |
| Spell "where" and gem cost | the book page CODE+0x65FA marks known spells only | no such panel |
| Screen number | not shown (day, year, facing on the status line; x, y on the M screen, which is free, so x, y stay) | the explore screen shows no screen, square or facing: all three are gated |
| Locked door; wall / door ahead in the dark | the view shows a door; a dark square shows a black window | no such line |
| Torch walls on the map | the M screen draws a torch wall with the wall's tile (checked on the user's tile table) | no map |
| Dim darkness (non-canonical) | now part of assist | none |
| Message pane lines | "left on the square: gold, gems, items" (the chest is unrevealed) and the screen number of a move are dropped or cut | the pane holds the game's own text |

Not gated, with the reason:

- Party cards and quick reference (HP and maximum, SP, level, class, AC, conditions): the game shows all of these on its free sheet or quick reference.
- MM2's automap panel: the same marks as the M screen, which any party may open.
- Item category icons and words (sword, bow, two-handed): a picture of what the item's name says. A judgement call; easy to move under assist.
- The "L take loot" button's presence says something waits on the square. It is a remake command, not a view item.
- The shell's event log and the `?hud=1` text HUD sit outside the remaster and print the engine's events in both modes (including MM2's "left on the square" contents). Original mode was to stay as it is (`remake-assist-shell-log`).

**Touch:** `.screen, .screen canvas` have `touch-action: none` (and no text selection or callout); the rest of the page scrolls as before. `pointercancel` now ends a press off the picture.

**Text size** (the "Text" box in the shell's header: 100 / 125 / 150 %): the shell page's CSS fonts scale by `--ui-scale`; in the remaster the message pane and tooltips re-wrap at the size, and every other line grows only as far as its own box and neighbours allow (`Scene.scaleText`), so some lines stay smaller than asked. 100 % composes unchanged. The games' own screens, and Black Crypt's and Wizardry 6's pictures, are not affected.


## 5. Decisions for you

| # | Question | Recommendation |
|---|---|---|
| 1 | Name of the optional mode | **"Enhanced"**: "remaster" suggests new art, and most titles will keep their own |
| 2 | Canvas (as now) or HTML/DOM for the enhanced UI | **Canvas** plus the hidden DOM mirror: already tested in Node, one layout for hit test and paint |
| 3 | May enhanced show what the original hides (monster HP, visited-squares map where the game has none, item effects)? | **Off by default**, one labelled "assist" switch per title. This changes what the MM remasters show today |
| 4 | Phones: full target, or "playable for turn-based only"? | **Turn-based titles fully; real-time best effort** with pause assist |
| 5 | Auto conveniences (repeat round, cast last, attack all) | **Yes, only as guarded key plans**, never an engine shortcut; stop on anything unexpected |
| 6 | Gamepad now or later | **Now (phase 2)**: it is the same focus ring the keyboard needs |
| 7 | Second adapter: Black Crypt or Wizardry 6 | **Black Crypt**: the harder case, and W6 is still changing |
| 8 | New icon art | **Own vector set, extended by need**; no borrowed or retail icons |

### Decided (2026-12-23)

- **Hidden information (row 3):** enhanced mode may show it, behind the assist switch, **off by default**. The MM remasters' monster HP moves under that switch (phase 0).
- **Second adapter (row 7):** Black Crypt.
- **Taste:** the user likes the Eye of the Beholder UI. Take it as the reference arrangement for the wide layout when building: view at the left, party in two columns at the right with both hands on each card, movement pad under the view. Arrangement only, with our own art. Check it against real screenshots before drawing it.
- Still open: rows 1, 2, 4, 5, 6 and 8.

## 6. Limits of this research

- Many reception claims rest on search summaries (marked **s**) and single reviewers. They guide design; they are not measurements.
- No sourced finding for Captive, Stonekeep or Phantasie was strong enough to drive a choice. The Wizardry 1-5 and Bard's Tale descriptions are mostly [j].
- No player testing. Before phase 4, watch one person play each mode for ten minutes.
- No dev server or browser was run for this document.

## 7. Sources

1. The Digital Antiquarian on Dungeon Master: https://www.filfre.net/?p=2149
2. Time Extension, making of Dungeon Master (s): https://www.timeextension.com/features/the-making-of-dungeon-master-a-truly-trailblazing-first-person-rpg
3. CRPG Addict, Dungeon Master: https://crpgaddict.blogspot.com/2010/11/game-33-dungeon-master-1987.html ; Wikipedia: https://en.wikipedia.org/wiki/Dungeon_Master_(video_game)
4. Eye of the Beholder reference card (s): https://mocagh.org/ssi/eob-refcard.pdf
5. CRPG Addict, Lands of Lore rating: http://crpgaddict.blogspot.com/2022/05/lands-of-lore-won-with-summary-and.html
6. Eye of the Beholder III player review (s): https://www.mobygames.com/game/dos/eye-of-the-beholder-iii-assault-on-myth-drannor/reviews/reviewerId,67846/
7. Wikipedia, Ultima Underworld: https://en.wikipedia.org/wiki/Ultima_Underworld:_The_Stygian_Abyss
8. Bard's Tale Trilogy review (s): https://www.cubed3.com/games/reviews/pc/the-bards-tale-trilogy
9. World of Xeen reviews (s): https://www.ataniel.org/xeenreview.htm
10. Might and Magic III (s): https://crpgaddict.blogspot.com/2017/10/might-and-magic-iii-summary-and-rating.html ; https://rpgjeuxvideo.com/might-and-magic-iii-les-iles-de-terra
11. Pool of Radiance reviews (s): https://www.mobygames.com/game/502/pool-of-radiance/reviews/
12. Grimrock (s): https://gamebanshee.com/k3k6p ; https://steamcommunity.com/app/207170/discussions/0/810920325489097570/ ; https://www.grimrock.net/forum/viewtopic.php?t=872
13. Wizardry 2024 (s): https://nestalgiacast.com/episodes/346-wizardry-proving-grounds-of-the-mad-overlord/ ; https://gamefaqs.gamespot.com/boards/462483-wizardry-proving-grounds-of-the-mad-overlord-remaster/80779312?page=2
14. Dungeon Hack (s): http://crpgaddict.blogspot.com/2024/05/dungeon-hack-summary-and-rating.html
15. Etrian Odyssey HD (s): https://www.nintendoworldreport.com/review/63844/etrian-odyssey-iii-hd-switch-review
16. Perihelion (s): https://en.wikipedia.org/wiki/Perihelion:_The_Prophecy
17. Ishar (s): https://amr.abime.net/review_2339 ; https://gamefaqs.gamespot.com/pc/955799-ishar-legend-of-the-fortress/reviews/147494
18. Xbox Accessibility Guideline 107, input (s): https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/107
19. Wizardry 2024 store page (s): https://store.steampowered.com/app/2518960
20. Wikipedia, Legend of Grimrock: https://en.wikipedia.org/wiki/Legend_of_Grimrock
21. WCAG 2.2 target size (s): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum
22. Xbox Accessibility Guideline 101, text: https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/101
23. W3C Gamepad (s): https://www.w3.org/TR/2021/WD-gamepad-20210408/
24. WCAG 2.2 dragging movements: https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements
