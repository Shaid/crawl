# MM classic presentation layer: shared UI for Might and Magic I and II (design, 2026-12-04)

Design only. No code was written or changed. Nothing under `tools/mm2/`, `tools/remake/`, `docs/mm2/` or `docs/mm1/` was edited; another agent is working in `tools/mm2/` and `docs/mm2/`.

The idea is to build MM1 with MM2's graphics and UI improvements, behind a shared presentation layer for both titles, as an optional "remaster" mode.
This document covers what that layer is, what data it needs from each engine, how it draws and takes input, where the art comes from, an optional combined "two worlds" mode, and the order of work.

Scope: **MM1 (DOS/EGA) and MM2 (Amiga) only.** They share one design generation: 16x16 screens with two pages each, 7 stats, 5 races, 3 alignments, a party with gold, gems and food, and the same kind of command set (`docs/mm1/mm2-engine-port-study.md` section 1).
MM3 belongs with MM4 and MM5 (a later family: different screen model, a mouse-driven interface, a different item system). If that family gets a layer, it is a separate one. Nothing here is meant to grow into it.

Sources read: `AGENTS.md`; `docs/remake-architecture.md`; `docs/mm1/mm2-engine-port-study.md`; `tools/remake/{engine,registry,viewhost,walker-surface,layout,audio,settings}.ts`; `tools/mm2/remake/{engine,keys,view-factory,shell-entry}.ts`; `docs/mm2/remake-plan.md`; `docs/mm2/TODO.md`; `docs/mm2/amiga/{data-structure,game-rules}.md`; `docs/mm1/dosega/{data-structure,game-rules}.md`; `docs/mm1/TODO.md`; `tools/walker/games-mm.ts`; Black Crypt's `panel.ts` / `ui.ts` / `game-menu.ts` model (as described in `docs/remake-architecture.md` and `AGENTS.md`); and the generated, gitignored assets under `public/assets/mm1/dosega/` and `public/assets/mm2/amiga/`.

## 0. Answer in short

- **Two presentations per title.** *Original* is primary: the title's own screen, its own art and its own keyboard input. *Remaster* is an optional, shared MM1+MM2 presentation: mouse first, higher resolution, MM2 art where it exists, and MM1's EGA art as the fallback. Both drive the **same** engine through the **same** commands. No rule moves into the UI.
- **One view model, filled by per-title adapters.** Each engine keeps its own `view()`. A small, pure, per-title adapter maps it to a shared `MmClassicView` (types in section 2). The layer draws only `MmClassicView`. The adapter also publishes the list of commands that are legal right now. Keys and clicks both dispatch from that list, so a click cannot do anything a key cannot.
- **Gaps in MM2's `view()` today:** stats, race, alignment, age and item ids (only names are exposed), decoded conditions, a generic prompt and message stream, service screens (shops, inns, temples, training; these wait on `mm2-remake-events`), automap seen-bits, chest state and per-member legal actions (section 2.3).
- **Art mapping study (MM1 monsters to MM2 sprites, by name identity, counts only).**
  - 50 of 195 MM1 monster records (25.6%) have a strong match to an MM2 record.
  - At the portrait level, **38 of MM1's 69 portraits** resolve strongly, with 91.2% mean vote agreement (32 unanimous). They cover **122 of 195 monster records (62.6%)**.
  - 22 portraits (60 records) have only a weak candidate and need a human pick; 9 portraits (13 records) have none and keep their EGA art.
  - MM1's four wall-set families map onto MM2's three indoor sheet families plus its outdoor layers, with one biome (lava) that has no MM2 counterpart (section 5).
- **Mouse-first remaster UI (section 4).** Icons come from each game's art where art exists: MM2's spellbook, automap tiles and monster animations, MM1's portraits. **Neither game has item icons, character portraits or command icons** in the decoded data, so those are new original art or vector/CSS glyphs.
- **"Two worlds" (section 6)** is an optional, **non-canonical** combined mode: one party crosses between VARN (MM1) and CRON (MM2), in the spirit of World of Xeen.
  - Neither title has a character import in the evidence we have: zero import or transfer strings in either executable, and no import routine in either rules doc.
  - The only canonical link is narrative. MM1's endgame screen has a gated departure, and MM2's own text calls VARN part of CRON.
  - Rules stay per world. The party is converted at the crossing by a converter that keeps a shadow record, so a round trip loses nothing.
- **Code location:** `tools/mm-classic/`, a family layer beside the titles. It is not in `tools/remake/`, which stays title-blind.
- **Shell changes:** two small additive ones, both after the MM2 agent has finished. (1) An optional larger backing store for remaster mode. (2) Optional access to a second title's data directory, needed for MM2 art in MM1 and for the two-worlds engine.
- **Phases:**
  - A: MM2 original screens on the layer, about 1 round.
  - A2: MM2 remaster UI, 1 to 1.5 rounds.
  - B: MM1 engine, 3 to 4 rounds per the study.
  - C: MM1 on the layer and MM1 remaster with MM2 art, 1.5 to 2 rounds.
  - D: two worlds, 2 to 2.5 rounds.

## 1. Principles

1. **Faithful first.** Each title's *original* presentation is the default and the reference. It draws that title's screen from its own art and takes its own input (MM2: one key per member turn through the game's key set, game-rules 14.7; MM1: its menu keys, as the `Caster` ports script them). The remaster mode is optional, chosen per title in the title's store (`ViewContext.store`), and never the only way to play.
2. **Rules never move into the UI layer.**
   - The layer never decides an outcome, rolls a number or edits engine memory. It sends `Cmd`s through `ViewContext.command`, exactly as BC's `ui.ts` does.
   - Where the remaster mode shows something the original did not (an hp bar, a "can equip" tint, a shop price on hover), the value comes from the engine's view. If it depends on a rule, the engine (or a pure call of that title's verified rule, made by the adapter on a copy) provides it. The layer does not re-derive it.
3. **Engines expose data through `view()`; the layer draws it.**
   - The layer reads `MmClassicView` only. Title differences are handled in the adapters, and sometimes as optional fields.
   - The engine contract (`tools/remake/engine.ts`) does not change.
4. **Timing and order are the engine's.** Both titles are turn based (`timing.mode === 'turn'`). The remaster's animations (turning, stepping, fades, monster idle loops) are view-only: they never delay, reorder or drop a command. A key or click that arrives during an animation either cancels the animation or queues behind it; in both cases the command reaches the engine unchanged. With remaster animations off, the command sequence for the same inputs is byte-identical (a parity test, section 8).
5. **No retail content committed.** Art, names and text are read from the user's own files at runtime (or from the gitignored `public/assets/` they generated). A committed mapping table holds integers only (section 5.4).
6. **Copy protection is out of scope for the UI.** MM1's card file and the typed-word gate, and MM2's protection sheet, stay as the engines already treat them (refusing stubs). No screen in either mode asks for, shows or stores an answer.

## 2. Shared view model

### 2.1 Shape

The adapter for each title is pure: `(engineView, world-side lookups) -> MmClassicView`. The world-side lookups are names, art ids and service stock read from the user's files at load.

```ts
// tools/mm-classic/model.ts (sketch, not code in the repo)
type Title = 'mm1' | 'mm2';
type Mode = 'explore' | 'prompt' | 'battle' | 'service' | 'chest' | 'message' | 'over';

interface MmClassicView {
  title: Title;
  world?: 'varn' | 'cron';                 // two-worlds mode only (section 6)
  tick: number;
  mode: Mode;
  pose: { screen: number; x: number; y: number; facing: 0 | 1 | 2 | 3 };
  area: {
    kind: 'town' | 'cave' | 'castle' | 'outdoor';
    art: ArtRef;                           // the title's own wall-set reference (MM1: 3 WALLPIX entries; MM2: sheet family + attrib tileset id)
    outdoor: boolean;
  };
  ahead: { code: number; blocked: boolean; locked: boolean; event: boolean };
  maze: { screen: number; openedDoors?: number[] };   // the walker draws the static pages; opened doors overlay them
  clock: { day: number; year?: number; sub?: number };
  party: MmMember[];
  selected: number;                        // the member the UI acts for (a UI state, echoed back by the adapter's command list)
  prompt: MmPrompt | null;
  battle: MmBattle | null;
  service: MmService | null;
  chest: { trapped?: boolean; opened: boolean } | null;
  loot: MmItemRef[];
  messages: MmText[];                      // this command's text, in order (names and strings resolved from the user's files at runtime)
  automap: { screen: number; seen: Uint8Array | null; walls: Uint8Array };   // seen = 256 bits when the title tracks them, null when it does not
  actions: MmAction[];                     // every command legal now (section 2.2)
  gameOver: boolean;
}

interface MmMember {
  slot: number; name: string;
  cls: number; race: number; sex: number; align: number;   // title-native numbering; labels come from the title's own tables
  level: number; xp: number; age?: number;
  stats: { cur: number[]; base?: number[] };   // 7 entries, in the layer's fixed identity order (section 6.3), so sheets look the same in both titles
  hp: number; maxHp: number; sp: number; maxSp: number; spellLevel?: number;
  gold: number; gems: number; food: number;
  ac: number;
  cond: { raw: number; flags: CondFlag[] };    // decoded by the adapter from the title's own bit table
  equipped: MmItemRef[]; pack: MmItemRef[];
  spells: number[];                            // title-native spell numbers
  hireling?: boolean;                          // MM2
}

interface MmItemRef { id: number; name: string; charges?: number; flags?: number; cursed?: boolean; usableBy?: boolean; category: ItemCategory }

interface MmPrompt {
  kind: 'encounter' | 'yesno' | 'choice' | 'member' | 'spell' | 'item' | 'number' | 'text';
  text: MmText[];
  options?: { id: string; label: string; key?: string }[];
  encounter?: { surprise: number; count: number; monsters: MmMonsterRef[] };
}

interface MmBattle {
  round: number;
  monsters: (MmMonsterRef & { slot: number; hp?: number; status: number; inMelee: boolean })[];
  queued: number;                              // MM2: monsters beyond the 10 slots
  actor: number | null;                        // whose order the engine waits for (MM1: threshold order; MM2: initiative order)
  orders: (MmOrder | null)[];
}
interface MmMonsterRef { id: number; name: string; art: { title: Title; picture: number } }

interface MmService {
  kind: 'shop' | 'smith' | 'inn' | 'temple' | 'training' | 'tavern' | 'food' | 'guild' | 'other';
  stock?: (MmItemRef & { price: number })[];
  offers?: { id: string; price?: number }[];   // temple cures, training, food, etc.
}

interface MmAction {
  id: string;                    // stable, layer-wide ('move.forward', 'turn.left', 'battle.attack', 'service.buy', ...)
  cmd: unknown;                  // the exact engine Cmd that a key and a click both send
  member?: number;               // when the action is per member
  target?: { kind: 'monster' | 'member' | 'item' | 'slot'; index: number };
  keys: string[];                // the title's own keys (original mode); the remaster may add aliases
  icon: IconId;                  // layer icon id (section 4.2)
}
```

### 2.2 The `actions` list is the parity guarantee

- The adapter builds `actions` from the engine's mode and the view: the commands the engine would accept right now, with their exact payloads.
- Keys (original and remaster) and clicks (remaster) both resolve to an `MmAction` and send its `cmd`. One function serves both: `dispatch(view, actionId, args)`.
- A test drives one fixed script through keys and through clicks and compares the command logs. They must be equal.
- The engine still refuses a command in the wrong mode (`refused` event); the list is a convenience, not a gate.
- Today `tools/mm2/remake/keys.ts` (`Mm2Keys`) holds this policy. In phase A it becomes the MM2 adapter's action builder. MM2's file is not edited until the MM2 agent is done; until then the adapter lives in `tools/mm-classic/` and imports `Mm2Engine`'s types only.

### 2.3 What MM2's `view()` gives today and what the screens need

| Need | `Mm2View` today | Gap | Where it comes from |
|---|---|---|---|
| Pose, facing, screen, outdoor flag | yes | none | |
| What is ahead (wall code, blocked, locked) | yes | event-cell flag | engine (event index lookup) |
| Opened doors in the 3D view | no (`maps` is in the state, not the view) | `openedDoors` or a door-state version stamp | engine; also `mm2-remake-view` |
| Clock | day, year, sub | none | |
| Party sheet | name, class (as text), level, xp, hp, sp, gems, gold, food, raw condition, ac, spell ids, item **names** | race, sex, alignment, age, 7 stats (current and base), **item ids** with charges and flags, decoded condition, hireling flag, class as a number | record bytes the engine already reads (roster layout, data-structure 5) |
| Encounter prompt | surprise, count, monsters (id, name) | monster art id (adapter: `monsters.dat` byte 0x15 & 0x7F) | adapter |
| Other prompts (yes/no, member, spell, item pick) | none | a generic prompt state | engine (as event scripts and pickers are wired) |
| Message text | events only; text through `describeEvent` | a per-command message list using the game's own strings from the user's `str.dat` / `event.dat` | engine (event VM round) |
| Battle | round, melee count, queued, monsters (slot, id, name, hp, status) | current actor, per-member legal orders, art id | engine + adapter |
| Shops, inns, temples, training | commands `shopBuy` / `shopSell` / `train` exist; no service state | `service` mode with stock and prices | engine, blocked on `mm2-remake-events` (stock lives in `event.dat`) |
| Chest | none | chest state | engine (rules harnessed, 15.6; trigger squares in `event.dat`) |
| Loot | ids and names | none | |
| Automap | none | seen bits (where MM2 keeps them is **open**), walls from the pages | engine for seen bits; adapter for walls |
| Item use, unequip, give, drop | `equip` only | commands for unequip, give or trade, drop, use | engine; the item-use rule is harnessed (13.6); give / drop need a census (open) |
| Party order, pooled gold, exchange | not exposed | commands | rules harnessed (15.2 pool, 14.2 exchange) |

MM1 has no engine yet. Per the study, its `view()` will read from `Mm1Mem`: the party table at DS:3CA8, the record layout in the roster, and position and maze pages at DS:0x3CFA / 0x3DFA. MM1 is **ahead** of MM2 for services: its town services, chest flow, equip, trade and discard are already replayed (`docs/mm1/dosega/game-rules.md` 5.3, 6.1, 6.2). So the MM1 adapter can fill `service` and `chest` from its first engine round.

## 3. Screens and layout

### 3.1 The MM2 Amiga screen set as the base

MM2's play screen has four parts:

- a 3D view window;
- a party roster area with one line per member, showing condition and hp;
- a compass, position and command area;
- a message area for narration and prompts.

Combat replaces the 3D view with the monster group's animated picture (`NN.anm`, TV format, data-structure 2) and the message area with the round's narration. Full screens cover:

- the character sheet: stats, equipment and pack, spells, conditions, awards;
- the spellbook (`book.32` art);
- shops, smithies, inns, temples, training halls and guild services, all driven by `event.dat`;
- the roster and party screens at an inn: add or remove members, create a character, exchange;
- the automap (`outb.32` / `townb.32` tiles, 14x11 each);
- the title and intro (`intro.32`, `introclips.32`) and the ending (`endgame.32`).

**Geometry is open.** Neither game's screen layout is recorded in the repo, and MM2's party command menu (CODE+0x119C2) is not harnessed: only its key map is (game-rules 14.7). The original mode needs rectangles, fonts (`fonts/mm2.font`) and colours for each screen.

- Proposed task `mm-ui-layout-capture`: measure them from screenshots the **user** takes, plus the draw calls where they are code-read. Agents do not drive Amiberry or DOSBox.
- Until then, the original mode uses a provisional layout marked `hyp`, as BC did before its panel tables were cut from S_2.

### 3.2 MM1 onto the same screens

| Screen | MM1 (DOS/EGA) | MM2 (Amiga) | Layer screen |
|---|---|---|---|
| Explore: 3D view, party, messages, commands | yes (WALLPIX frustum, roster lines, text window) | yes | `explore` (shared) |
| Encounter prompt | attack / run / bribe / surrender (`world.ts` 786) | attack / bribe / hide / run (10.2) | `prompt.encounter`, options from the adapter |
| Combat | static 104x96 portrait (MONPIX) per group | animated `.anm` picture | `battle` (picture slot shows either) |
| Character sheet | yes | yes | `sheet` (shared: same fields, title labels) |
| Spell casting | menu by level x slot inside `ComCast` (keys read by the verified routine) | spell number via the book | `spell` picker. MM1 sends the key script, MM2 sends the number. Both are `actions` |
| Town services | food, general store, smith, temple, tavern, training: all replayed (5.3) | shop, inn, temple, training in `event.dat` (not executed yet) | `service` (shared panels; offers per title) |
| Chest | open / disarm / detect (6.1) | disarm (15.6) | `chest` |
| Inn / roster | roster of 18 + town bytes | 24 roster + 24 hirelings | `roster` |
| Automap | not documented for MM1 (**open**; a remaster-only addition if absent) | `outb` / `townb` tiles | `automap` |
| Overland | biome walls per wall code (WALLPIX 6-13) | layered horizon sheets, terrain classes | `explore` (walker handles both) |
| MM1 only | surrender; tavern tips; the typed-word gate (stub, refuses) | | `prompt` |
| MM2 only | hirelings; Hide; time-dependent events (calendar year); skills | | fields optional in the model |

### 3.3 Input model

- **Original mode.** Each title's own keys, through the title's key policy (`Mm2Keys` today; an `Mm1Keys` from the MM1 engine round). Pointer: none for MM2 (the game is keyboard only, 14.7). MM1 also takes no pointer: the DOS version is keyboard driven.
- **Remaster mode.** The same keys plus pointer (section 4). Both resolve through `actions`. Keys use the shell's existing path: `ViewSurface.key` consumes title keys, and an unconsumed key falls through to the entry's `keymap`.
- **Shell key map.** It stays the union of all modes' keys (unchanged MM2 policy). Mode-aware handling lives in the surface's `key` hook.

### 3.4 Remaster improvements that change no rule or timing

- **Scaling.** The shell already fits the picture (`layout.ts`). Remaster mode adds a larger backing store: the 3D view is drawn at an integer multiple, and the UI is drawn at native resolution (shell change 7.2a).
- **Readable fonts.**
  - Original mode: the game's own bitmap font (MM2 `mm2.font`; MM1's EGA font from `MM.EXE`, location **open**).
  - Remaster mode: a web font (an OFL-licensed font loaded from Google Fonts), so text is selectable and accessible.
- **Smooth transitions.** View-only step and turn tweens; fades on screen change. A setting turns them off, and they are off in the parity test.
- **Dim darkness (MM2, optional, non-canonical, 2026-12-08).** The game shows a dark square as a black view window with the darkness word (CODE+0x53A0's dark branch; original mode always does, game-rules 25.4). In the remaster only, the 'dark: game / dim*' switch under the view (`ui:dimdark`; title store `mmdark`, `?mmdark=0|1`; off by default) draws instead the view the redraw would draw on that square with light (`viewPictureLit`: the light counter A4-31147 set on a copy of the memory) darkened to about 5%, with the word's glyphs over it. It is a deliberate departure from the game, marked with an asterisk and said so in the switch's tooltip. View only: no rule, state, save or key changes; the same clicks give the same commands, regions and state bytes with it on and off (`tools/mm-classic/mm2/dark-view.test.ts`). F9 to the original screen shows the game's black window.
- **Automap.** Always available in remaster mode. It shows only the squares the party has seen: the title's own seen bits where the title tracks them, otherwise the layer's own record of visited squares, kept in the title store and **not** in the engine state. A remaster automap must not reveal squares the original would not.
- **Message log.** Scrollback of `messages`. The shell's event log already exists; the remaster shows the game's own text instead of `describeEvent` output.
- **Hover information.** Values come from `view()` only (principle 2).

## 4. Mouse-first remaster UI

### 4.1 Screen furniture and what each click sends

| Element | Behaviour | Command (same as the key) |
|---|---|---|
| Party portraits strip (6 MM1 / up to 8 MM2) | click selects the member; double-click opens the sheet; hp/sp bars; condition badges | `selected` is UI state; the sheet is a layer screen with no command |
| Character sheet panel | stats, equipment slots, pack grid, spells tab, conditions | none until an item or spell action |
| Inventory: slot grid with a paperdoll silhouette (vector) | drag pack to equipment slot = equip; equipment to pack = remove; item onto another portrait = give or trade; onto a "drop" well = discard; click = context menu (use, equip, examine, drop) | `equip`, `unequip`, `give`, `drop`, `use`, each the exact `Cmd` the key path sends. MM1 already harnesses equip, remove, trade and discard; MM2 harnesses equip and use, while give and drop are open (2.3) |
| Command bar | icons for the explore commands (rest, search, unlock, bash, cast, use, map, party order, quick reference), each with its key shown | the `MmAction` behind the icon |
| Movement pad | clickable arrows (forward, back, turn left and right; strafe only where the title has it). Clicking the 3D view's left, right or centre third turns or steps | `move`, `turn` |
| Encounter prompt | buttons per option; monster picture and count | `prompt` choice |
| Battle | click a monster group to target; per-member order buttons (attack, shoot, cast, use, block or wait, run); "fight" ends ordering | `round` with `orders`; MM1: the per-actor command from its combat-loop cut (study 4.4) |
| Spell list | grouped by level; icons per spell school; cost and gem cost shown from `view()`; disabled when the engine's gate data says so | `cast` |
| Service panels | stock list with price and buy button; sell by dragging an item onto the counter; temple and training offers as buttons with prices | `shopBuy`, `shopSell`, `train`, and the title's service commands |
| Automap | click a seen square to show its coordinates; zoom; no click-to-travel (that would be a new rule) | none |
| Tooltips | item, spell, monster and condition names and values from `view()` | none |

Implementation notes:

- Drag and drop uses the forwarded `SurfacePointer` (`down` / `move` / `up`). Hit testing uses the same region list the painter drew from, as BC's `ui.ts` / `panel.ts` do, and `pick(x, y)` returns the region id for tests.
- Tooltips are drawn on the canvas (the shell owns the DOM layout), or placed in `ctx.side` when wider.
- A drop the engine would refuse (class cannot equip, cursed item) is still sent. The engine's `refused` or game message is what the player sees. The layer may pre-tint "cannot use" from the item's class mask in `view()` (`usableBy`), which is data, not a rule.

### 4.2 Icon and art sources

| Asset | MM2 Amiga (user's files) | MM1 DOS/EGA (user's files) | Otherwise |
|---|---|---|---|
| Monster pictures | 72 `.anm` files, 58 picture ids in `monsters.dat`, animated | 76 MONPIX portraits (69 in use), 104x96, 4-colour remap | (none needed) |
| 3D walls, floors, ceilings | `town` / `cave` / `castle` (+f, +t) `.32`, outdoor layers, sky | 18 WALLPIX sets x 12 slices | |
| Spellbook | `book.32` (5 frames, 89x61) | none found | spell-school and level glyphs: **new vector art** |
| Automap tiles | `outb.32`, `townb.32` (36 tiles of 14x11 each) | none found | vector fallback |
| Font | `fonts/mm2.font` | EGA font in `MM.EXE` (open) | web font (remaster) |
| Title / ending art | `intro.32`, `introclips.32`, `endgame.32`, `nwcp.32` (one 300x90 image, role open) | `SCREEN0-9` | |
| Item icons | **none found** (`items.dat` has no picture field) | **none found** | **new original art** or vector glyphs, one per item category (about 14: blade, blunt, axe, polearm, bow, missile, staff or wand, shield, body armour, helm, gloves or boots, ring, amulet, misc). Category comes from each title's own item fields |
| Character portraits | **none found** | **none found** | new original art (class x race x sex) or vector class badges. MM1 roster records have default portrait bytes (`roster.json` `defaultPortraits`; meaning **open**) |
| Command bar, movement pad, condition badges | none | none | vector / CSS |
| `throw.32` (11 frames, 72 high) | role open (projectile or ranged animation?) | | |

Black Crypt's 180 item icons are **not** used for MM. They belong to another game, and mixing titles' art is only acceptable within the MM1+MM2 pair the user owns.

### 4.3 How this differs from the original mode

| | Original | Remaster |
|---|---|---|
| Layout | the title's own screen, provisional until `mm-ui-layout-capture` | the layer's layout, the same for both titles |
| Input | the title's keys only | the same keys plus pointer, drag and drop, tooltips |
| Art | the title's own | MM2 art for both titles where mapped; MM1 EGA fallback; new icons |
| Text | the title's bitmap font, the game's message timing | web font, scrollback |
| Automap | only if the title has one | always, revealing seen squares only |
| Animations | the title's own (MM2 `.anm` loops) | plus view-only tweens, which can be switched off |
| Rules, commands, RNG | identical | identical (parity test) |

## 5. Asset plug-in and the MM1 to MM2 art mapping

### 5.1 Asset packs

An **asset pack** is a per-title runtime provider: `ArtPack { monster(picture), walls(areaRef), sheet(name), font(), automapTile(code) }`. It is built from the user's files at runtime with each title's own decoders: MM2 `.32` / `.anm` through `tools/mm2/` codecs, MM1 `.DTA` through the MM1 decoders.

- The dev server can instead read the gitignored generated `public/assets/<title>/` (as the walker does today).
- Nothing decoded is committed.

**MM1 remaster with MM2 art** needs both titles' files.

- **Detection.** The MM1 entry detects MM1 as usual. The view factory then asks for the MM2 pack:
  1. through the shell's optional second-directory access (7.2b) when it lands;
  2. otherwise through `/assets/mm2/amiga/manifest.json` on the dev server.
- **Fallback.** No MM2 pack means MM1's own EGA art, with a status line saying so. Each monster, wall set or sheet falls back on its own when its mapping row is `none` or under review.
- **Fingerprint.** The launcher shows "MM2 art: found / not found". A save never depends on the art pack, because art is presentation only.

### 5.2 Monster mapping study (2026-12-04)

**Method.** A throwaway script, under a temporary directory and deleted afterwards, read each title's monster records as decoded from the user's own files: MM1 `MM.EXE` 195 x 32 B (imgNum byte +0x1F) and MM2 `monsters.dat` 256 x 26 B (picture byte 0x15 & 0x7F).

- Names were normalised: upper case, punctuation removed, simple plural folded. Each MM1 record was then matched to MM2 records in this order:
  1. exact name;
  2. near-exact (sequence ratio >= 0.85);
  3. same head noun (last word);
  4. any shared word;
  5. none.
- "Strong" means tiers 1-2; "weak" means tiers 3-4.
- Portrait level: every MM1 portrait (imgNum) takes a majority vote of its monsters' MM2 pictures. Strong votes count first, and weak votes are used only when no strong vote exists.
- Only counts and index pairs were printed. No names were written anywhere.

| Measure | Result |
|---|---|
| MM1 monster records / distinct portraits in use / MONPIX entries | 195 / 69 / 76 |
| MM2 monster records / distinct picture ids / `.anm` files | 256 / 58 / 72 |
| Record level: exact / near-exact (strong) | 46 / 4 (50, 25.6%) |
| Record level: head noun / shared word (weak) | 74 / 19 (93, 47.7%) |
| Record level: no candidate | 52 (26.7%) |
| Strong matches with more than one MM2 candidate | 0 |
| Portrait level: strong / weak / none | 38 / 22 / 9 of 69 |
| Strong portraits: mean vote agreement, unanimous | 0.912, 32 of 38 |
| MM1 records covered by a strong / weak / no portrait mapping | 122 (62.6%) / 60 (30.8%) / 13 (6.7%) |
| Distinct MM2 pictures used by the whole mapping | 40 of 58 |
| Level band of strong pairs (MM1 `index >> 4` minus MM2 `index >> 4`) | 7 of 50 equal, 41 of 50 MM2 higher (range -7..+1, one outlier +10) |

What it means:

- **Name identity is a good art key, not a strength key.** The same creature usually sits in a higher MM2 tier, so only the art is mapped and never stats; MM1's rules keep MM1's numbers.
- **Weak rows need a human.** Head-noun votes collapse onto a few generic MM2 pictures: one MM2 picture won five portraits, mostly by weak votes. The policy for a weak or none row is to keep MM1's EGA portrait until someone reviews it by eye, in the user's own browser, with the user's own art.
- **One MM1 picture per group, animated.** MM2 pictures are `.anm` loops whose size flag (bit 7 of byte 0x15) changes placement. The remaster draws them in the battle picture slot. Original mode never mixes art.
- **Related tables, same method:**
  - Items: 40 of 255 MM1 item names match an MM2 name exactly. 104 of 255 match after removing the enchantment number, but only 40 of MM1's 184 distinct base names exist in MM2.
  - Spells: 55 of MM1's 94 spell names exist among MM2's 96.

  These matter for section 6, not for art.

### 5.3 Wall and area mapping

| MM1 wall sets (WALLPIX entries, chosen per screen by the `.OVR` wall fields) | MM1 screens | MM2 art | Confidence |
|---|---|---|---|
| 0-2 (town family) | 0-4 (5 screens) | `town` / `townf` / `townt` | code: the same role |
| 3-5 (cave family) | 5-12; screen 13 mixes cave and town sets | `cave` / `cavef` / `cavet` | code |
| 14-17 (area table 3: castles and dungeons) | 34-54 (21 screens) | `castle` / `castlef` / `castlet` | hyp (MM2 has no separate dungeon sheet) |
| 6-13 overland biomes (labels in `wallpix.json`: trees x2, mountains x2, lava, swamp, water, thick forest) | 14-33 (20 overland sectors) | MM2 outdoor layers: `swamp` <- swamp; `ocean` <- water; `outdoor1-3` <- trees, thick forest and mountains (layer roles **open**); `desert`, `tundra` unused | hyp; **lava has no MM2 counterpart** and keeps its EGA set |

- The two outdoor models differ. MM1 picks biome art per wall code. MM2 draws layered horizons by terrain class (`MM2View` / `outdoor3d.ts`).
- The remaster can render MM1 overland with MM2's outdoor renderer only if each MM1 wall code is mapped to a terrain class. Proposed `mm-classic-overland-class`: 8 biome entries to MM2 terrain classes, an index table only.
- MM2's environment ranges in `games-mm.ts` (`MM2_ENV_BY_RANGE`, with TODO `mm2-env-from-attrib`) are themselves partly unconfirmed. Use attrib `tilesetId` once that TODO lands.

### 5.4 What a committed mapping table may hold, and where

- **Location:** `tools/mm-classic/maps/mm1-to-mm2-art.json`, committed, plus a generator `tools/mm-classic/art-map.ts` that re-derives the candidates from the user's files and fails on any disagreement with the reviewed table (the pattern of `export-events.ts`).
- **Contents:** integers and grades only:
  - `{ v: 1, monsters: { [mm1ImgNum]: { picture: number | null, grade: 'strong' | 'reviewed' | 'weak' | 'none' } }, walls: { [wallpixEntry]: { family: number, layer?: number } }, biomes: { [wallpixEntry]: terrainClass } }`;
  - a fingerprint of the evidence: record counts and file sizes, no hashes of retail content.
- **Never in it:** monster, item or spell names; strings; pixels; palette values.
- A `reviewed` grade records that a human picked the row by eye. The generator keeps such rows and reports drift.

## 6. "Two worlds": one party between VARN and CRON (optional, non-canonical)

> **Superseded in part (2026-12-04):** MM2's DOS build does import MM1 characters (1MENU2.OVL CODE 0x913A, harness-verified, `tools/mm2/import-mm1.ts`); the Amiga build has none. The "no import found" finding and the conversion table below are replaced by `docs/mm-classic-two-worlds.md` (the revised design: canonical MM1 -> MM2, invented return) and `docs/mm1/mm1-vs-mm2.md` (the converter field by field, the MM1 ending and the Gates). MM1 has no portrait byte: +0x7E is the roster index.

### 6.1 What is faithful and what is invented

| Part | Status | Evidence |
|---|---|---|
| Each world's rules, maps, events, quests and endings | **faithful** | each title's verified rules (`docs/mm1/dosega/game-rules.md`, `docs/mm2/amiga/game-rules.md`) |
| MM1 ends with a gated departure from VARN | **faithful (narrative)** | MM1's endgame screen (MAZEDATA index 54) carries a gated departure message, refused until the final quest is done (`ovr-text.json`; not quoted) |
| MM2 knows VARN as part of CRON | **faithful (narrative)** | six of MM2's 71 `event.dat` location records name CRON, and the endgame text names VARNs as part of it (`str.dat`, `event.dat`; not quoted) |
| A character import from MM1 into MM2 | **not found** | zero import or transfer strings in either executable; no import routine in either rules doc; MM2 builds parties from its own roster (14.2, 15.6). Treat it as absent unless code says otherwise (proposed check `mm2-import-census`) |
| Crossing gates, the converter, a return trip, the combined save, the stash | **invented** | new design, graded `stub` in `coverage()` with a note "non-canonical crossing" |

The mode is labelled **non-canonical** in the launcher and is off unless chosen. It needs both titles' files.

### 6.2 Crossing points

- **VARN to CRON (canonical direction).** The departure cell on MM1's endgame screen (index 54), once MM1's own condition for that message is met: the MM1 engine runs the screen's handler bytes, and the handler's own success path is the trigger. The arrival is MM2's start: the town of the roster's town byte, at the engine's start position. The crossing happens only after MM1's own ending has played.
- **CRON to VARN (invented, optional).** A gate placed on a cell with **no** event record (checked at load against `event.dat` and the MM1 special-cell table) in MM2's starting town, and a matching gate in MM1's first town. They are drawn as a distinct remaster-only object and listed in a committed table of `{ screen, x, y, facing }` integers.
- **Early crossing (sandbox toggle).** The same invented gates, usable before MM1's ending. Off by default, labelled "breaks progression balance".
- **Never** on MM2's elemental-plane or time-travel screens, or on any screen whose attrib flags forbid teleport (+0x1A bit 4), so that MM2's own gating is respected.

### 6.3 Converting a character

Numbers only. MM1 values are the record's 1-based codes and MM2's are 0-based, as each title's docs state.

| Field | MM1 to MM2 | MM2 to MM1 | Lossy? |
|---|---|---|---|
| Class | `c -> c - 1` for 1..6 | `0..5 -> +1`; **6 and 7 have no MM1 class**: crossing is refused for them, or (toggle) they travel as MM2 `6 -> ` MM1 `6` and MM2 `7 -> ` MM1 `1` (nearest class, 1-based), with the shadow keeping the real class | MM2 to MM1 for classes 6 and 7 |
| Race | `r -> r - 1` for 1..5 (same order in both docs) | `+1` | no |
| Sex, alignment | by identity; numbering checked in the converter round (open) | same | no |
| 7 stats | by identity, through the layer's fixed order (MM1 `INT MIG PER END SPD ACC LCK` order -> MM2 offsets per `tools/mm2/roster.ts`), clamped to the target's byte range | same | only on clamp |
| Level, XP | carried | carried | no; thresholds agree to level 8 and diverge above it (study 1.2b), so the next training follows the target's table |
| HP, SP | current and max carried, clamped; SP level from the target's own spell-level rule | same | clamp only |
| Gold, gems, food | carried, clamped to the target width (MM1 24-bit gold) | same | clamp only |
| Age | carried | carried | no |
| Conditions | by identity table (bit to bit); unmapped bits cleared and kept in the shadow | same | in-world, until the return |
| Spells known | name-identity table, 55 of 94 shared (index pairs only); unshared spells stay in the shadow | same | until the return |
| Items | identity table (40 exact; base-name rows only after review); unmapped items go to the **stash** | same | no (stash) |
| Equipped state | re-equipped through the target's **verified equip rule** (MM2 13.6 / 12.1, MM1 6.2); refusals go to the pack | same | no |
| Quest, award and guild bytes | **never translated**; they stay in the home world's shadow | same | no |
| Derived bytes (AC, weapon dice) | recomputed by the target's verified routines | same | no |

The policy is **shadow plus stash**.

- Every character has a home world. Crossing writes a guest record in the target world and keeps the full home record (shadow) and the unmapped items (stash) in the combined save.
- Crossing back merges the fields with an identity mapping from the guest into the shadow. Everything else is restored from the shadow.
- So a round trip loses nothing that the player did not change.
- The conversion table is committed as integers (`tools/mm-classic/worlds/convert.json`: class, race, condition-bit, spell and item index pairs, grades). It never holds names.

### 6.4 Handing the party over between engines

- **A wrapper engine `mm-worlds`** implements the unchanged `Engine` contract over two inner states: `{ active: 'mm1' | 'mm2', mm1: Mm1State, mm2: Mm2State, home: Map<member, ...>, stash, crossings }`.
- `step` forwards to the active engine only. A world's rules never touch the other world's state.
- **The crossing is the only cross-world operation.** When the active engine emits the crossing event (the canonical MM1 success path, or an invented gate cell reached), the wrapper:
  1. reads the party from the source state through the source title's record reader;
  2. runs the converter;
  3. writes the guest records into the target state through the target's roster or party writer (MM2 roster party toggle 15.6; MM1 party table, after `mm1-party-memory`);
  4. places the party at the arrival point;
  5. switches `active`.
- The inactive world is frozen: no clock, no ageing. Ageing across worlds is a per-character carry, not a shared clock.
- **Detection** needs both titles' files: shell change 7.2b, a joined `FileSet` with `mm1/` and `mm2/` name prefixes.

### 6.5 Saves

- `save()` holds both inner saves (MM1 as an image diff against its base, per the study; MM2 as its current window), the shadows, the stash, `active`, and the crossing log.
- The slot envelope is the shell's unchanged one. Its fingerprint lists both titles' evidence.
- Each inner save restores with its own title's `restore`. A save never contains retail bytes beyond what each engine's own save already holds.

### 6.6 Quest and progression gating

- Each world's quest bytes stay in that world's records (shadow); neither game's ending reads the other's state.
- MM1's ending still plays in full before the canonical crossing. MM2's ending is untouched: a guest party finishing MM2 ends the combined game, as MM2 would.
- **Balance.** A party that finished MM1 is high level and lands at MM2's start. That is a known non-canonical consequence. The early-crossing toggle and a "start MM2 fresh, import later" option are the only mitigations; no rule is altered to rebalance.
- MM2's calendar (year-dependent events, attrib era gate) keeps its own clock. Time spent in VARN does not advance CRON's year.

### 6.7 Presentation of both worlds

- In remaster mode both worlds use one theme and the same screens.
- A world badge and the world's own clock sit in the status bar.
- The automap is per world.
- Item and spell names are each world's own (resolved from that title's files). An item in the stash shows as "held in the other world".
- Original mode in two-worlds play shows each world in its own title's original presentation, switching at the crossing.

## 7. Where the code lives and how it fits the shell

### 7.1 Layout

```
tools/mm-classic/                 family presentation layer (MM1 + MM2 only)
  model.ts                        MmClassicView, MmAction, icon ids (types only)
  dispatch.ts                     key / click -> MmAction -> cmd (one function for both)
  screens/                        explore, sheet, spell, service, chest, roster, automap, battle, prompt (pure: view -> draw ops)
  paint.ts                        draw ops -> canvas (as BC's panel-canvas.ts)
  regions.ts                      the hit-test regions the painter drew (pick, tests)
  artpack.ts                      ArtPack interface + fallback chain
  maps/mm1-to-mm2-art.json        integers only (section 5.4)
  art-map.ts                      re-derives candidates from the user's files, checks the table
  worlds/                         two-worlds wrapper engine, converter, convert.json (integers), shell entry
tools/mm2/remake/ui-model.ts      MM2 adapter: Mm2View -> MmClassicView (title owned; written after the MM2 agent is done)
tools/mm1/remake/ui-model.ts      MM1 adapter (with the MM1 engine)
tools/mm2/remake/artpack.ts       MM2 art pack (.32 / .anm decoders)
tools/mm1/remake/artpack.ts       MM1 art pack (WALLPIX / MONPIX)
```

**Per title:** the engine, its rules, its adapter, its art pack, its original-mode layout and key policy, its coverage.
**Shared:** the view model, dispatch, the screen drawers (parameterised by title labels and optional fields), regions and the remaster theme.
**Not in `tools/remake/`:** the layer knows MM concepts, and the shell stays title-blind.

**Shell fit.** Each title's `shell-entry.ts` keeps `hints.viewFactory`. The factory builds:

- the walker surface (`createWalkerSurface`, unchanged) for the 3D view;
- the layer's surface for everything around it, with `render`, `pointer`, `key`, `pick` and `dispose`.

A presentation choice in `ViewContext.store` selects original or remaster; changing it rebuilds the surface. Audio goes through `ViewContext.audio` (MM2 sound is not yet decoded for the remake; **open**).

### 7.2 Shell changes needed (additive; only after the MM2 agent is done)

- **a. Larger backing store.** `hints.viewWidth` beside `viewHeight` (default 320), or a per-surface request. Pointer coordinates then map into that space (`toSurface` already scales). Needed for the remaster's native-resolution UI. The original mode stays at 320 x 200.
- **b. A second title's data.** An optional `EngineEntry.joinDirs` (or `requires: [{ engine, as }]`) that gives `detect` / `load` a joined `FileSet` with prefixes, and `ViewContext.files(prefix)` for art packs. Needed for MM1 with MM2 art (runtime decode) and for `mm-worlds`.
- Neither change touches the `Engine` contract.

## 8. Phased plan

**Status (2026-12-04):** phase A's MM2 slice is in `tools/mm-classic/` (model, dispatch, MM2 adapter, original-mode screen as the shell default). The explore screen is harness-verified (MM2 game-rules 18); the sheet, battle, event and service layouts are provisional, listed in `mm-ui-layout-capture` (docs/mm2/TODO.md). The adapter dispatches the game's own keys (code-read key map, game-rules 18.3) rather than the `Mm2Keys` policy; the policy keys stay as aliases.

**Status (2026-12-05): phase A2, first round (MM2).** The remaster is selectable (`?mmui=remaster`, title store `mmui`, F9 / an on-screen switch in play); the original stays the default and its surface is unchanged (`view.ts` only gained the switch and an `createMm2OriginalSurface` export).

- Code: `tools/mm-classic/remaster/` (`scene.ts` draw ops + hit regions, `icons.ts` original vector icons, `canvas.ts` browser back end, `raster.ts` Node back end) and `tools/mm-classic/mm2/` (`remaster.ts` the DOM-free MM2 composer and pointer logic, `remaster-view.ts` the surface, `remaster-frame.ts` the original frame without a DOM for Node renders).
- Choices made where the design left one:
  - **No shell change (7.2a not needed):** the remaster sets its own 960 x 600 backing store, the same 16:10 shape the shell lays out for 320 x 200, so `layout.ts` and the pointer mapping (`toSurface` uses the canvas size) work unchanged; the canvas is drawn smoothed while the remaster is up.
  - **The original surface runs inside the remaster** on its own canvas: its sound, its 3D view (the game's own redraw), the walker fallback and the control room's clock are not duplicated; the remaster crops the view window (explore) or shows the whole frame at 2 x (fallback modes) or 3 x (front end, control room; pointer forwarded).
  - **Keys** go to the original surface unchanged (principle 1: same keys everywhere); only F9 is added.
  - **Fonts:** a monospaced system font stack in the browser, no network font (the design's OFL web font is optional later); the Node back end stretches the user's own `fonts/mm2/8` to the same cell, so layouts match.
  - **Regions** are `action:<id>` (one listed action), `seq:` (actions in order, each checked), `ui:` (presentation only) and `drop:` (drag targets). A drag in the sheet is the game's own key sequence (pack -> equipped: E + letter; equipped -> pack: R + digit; pack -> bin: D + letter), sent into the waiting sheet routine (game-rules 24.3), whose command mode lists every key; trade, use, cast, share and gather are buttons that send the routine's key, the routine's own question is shown as its drawn rows (2 x) under the sheet.
  - **Item icons** by the game's equip classes (rules4 `equipClass`, harness: one-handed, two-handed, missile, shield, body armour, helm; other items a pouch); "cannot use" tint from `items.dat` +0x0D (data). Cursed flags, charges and use powers are not shown (the game does not show them on the sheet).
  - **Battle and services:** the original frame at 2 x plus buttons for the adapter's listed actions, the monster list (rows = the target letters when the menu asks for a target) and the shop's stock (rows = the service's letter keys, prices from the routine). Every other mode: the same with the common keys as buttons.
  - The composer reads `Mm2View` for MM2-only parts (the sheet routine's working party, the shop stock); moving them onto `MmClassicView` waits for the MM1 remaster (C2).
- Tests (`tools/mm-classic/mm2/remaster.test.ts`, 8): every region on the explore, encounter, battle, sheet and shop screens is a listed action whose click sends what its first key sends; null controls (an unlisted action, a stale region after a mode change, a drag dropped nowhere, a `seq:` with no routine waiting); the sheet's drags leave the same command log and save bytes as the keys; a click script equals a key script byte for byte. Renders: `build/mm2-remaster/` (gitignored).
- Open after round 1 (closed in round 2 below except where named): automap view (`mm2-remaster-automap`), tweens with the off switch and their parity test, a remaster battle layout, the spell list, trade / use / cast as drags, a browser check of the canvas back end, MM1 (C2).

**Status (2026-12-05): phase A2, second round (MM2).** Same visual style; the four round-1 gaps that change no rule are closed and the canvas back end was checked in a browser.

- **Battle layout** (`tools/mm-classic/mm2/remaster-battle.ts`): the encounter prompt and every battle key wait the view describes (the menu's prompts `menu`, `target`, `level`, `spell`, `cast`, `item`, `place`, and no prompt) are a remaster screen instead of the 2 x frame: the game's own 96 x 96 encounter box, cropped from the original frame where the game places it (game-rules 26.3) and drawn at 3 x; the round and who the menu asks in the remake's words; monster rows (letter, name, HP, the reach mark for slots under the melee count A4-1316, an 'affected' pill for a non-zero condition byte; the groups and the ones waiting in a line); the acting member's card tagged; the listed actions as buttons (the round button first). In the target prompts the monster rows are the letters (`action:menu.letter.i`); in the cast and position prompts the party cards are the member digits; at the item prompt the actor's items are the slot keys (an empty slot has no button: the use command ignores it). The menu's own screens (the character sheet, the spell book page, options, protection) stay the original frame at 2 x: the view has nothing more to describe them with.
- **Spell list:** at the level prompt the caster's book is shown per level 1..+0x72 (the picker's level key range) with the level table A4-29662 / -29653 and the book bits (`spells`); one click on a known spell is `seq:menu.digit.L|menu.digit.N`, the picker's own two keys. At the spell prompt only the chosen level's spells are buttons; the level is the key after the last C in the round's script (`battle.keyLog`; a target letter C cannot come between the menu's C and the spell digit). Spells have **no names** in the remaster: the remake labels them by level and number and shows the user's `spells.dat` record as data (where it may be cast, gems). Choosing a spell the game will refuse (outside combat only, too few gems) is left to the game's own gates and messages.
- **Automap** (`remaster-map.ts`): a panel drawn from the game's own marks, through the additive `view().automap` (`seen`: A4-20300 for the current screen tested against the bit words A4-30190; `cells`: the visual page A4-21946). Only marked squares are drawn (walls, doors, torch walls from the visual byte indoors only, as the M routine), the party arrow by facing, north up (row 0 is the south edge; checked: a step north is y + 1). It opens with a `ui:automap` switch beside the explore status line (the map left, the 3D view at 1.2 x beside it, its thirds still clickable) and replaces the frame while the game's M routine (`command` 'mkey') waits. Marked squares are `ui:map.x.y` regions with a tooltip; unmarked ones have none. The start party has no member with the skill the redraw checks, so nothing is marked in a fresh game (the panel says so).
- **Tweens:** view-only turn (slide) and step (zoom) animations of the 3D view, 180 ms, drawn from the frame before the change (`prev`) and the new one with source-rectangle crops (no clip op). `observe(state, now)` starts one on a one-square or quarter-turn pose change in explore; a key or click cancels it and goes on unchanged. Off switch: the `anim on/off` button (`ui:tweens`), the title store's `mmtween`, `?tweens=0|1`.
- **Engine additions (view only, `tools/mm2/remake/engine.ts`):** `Mm2Member.spellCap` (+0x72), `view().spellTable`, `view().battle.keyLog`, `view().automap`. No rule, state or save change.
- **Browser check:** one headless Chromium run of `/tools/remake/index.html?launch=mm2&mmui=remaster&front=0` on a temporary dev server (explore, the map switch, a step, an encounter, a battle): no console error, the canvas back end draws the same layout as the Node raster. Shots `build/mm2-remaster/browser-*.png` (gitignored).
- Tests (`remaster.test.ts`, 15): the round-1 eight plus: pose -> tween mapping; the battle layout (no 2 x frame, one row per monster, every menu action a button, target rows, a stale row after the target is given sends nothing); a short battle by clicks = by keys (command log and save bytes); a cast by clicks (the spell list has one button per spell in the book, one click takes both digits, then the target) = by keys; the spell prompt shows only the chosen level; the automap (33 marked squares = 33 regions, a click on an unmarked square sends nothing and leaves the bytes, M shows the same panel); tweens on and off give the same regions, command log, key codes and save bytes for a movement script with clicks arriving mid-animation. Renders: `battle-r2`, `battle-target`, `encounter-r2`, `spells`, `automap`, `automap-m`.
- Open: trade / use / cast flows in the explore sheet (its routine reads raw keys; the prompt it waits at is not in the view), the menu's own sub-screens in battle (sheet, book page, options, protection: frame), spell names (only if read from the user's executable at run time), monster HP bars (no maximum in the view), `mm2-remaster-sheet-restore`, MM1 (C2).

**Status (2026-12-05): phase C2, first round (MM1 remaster on the shared layer, EGA art only).** Same visual style and screen plan as MM2's remaster; optional (`?mmui=remaster`, the title store's `mmui`, F9 / the on-screen switch); the original EGA mode stays the default and its surface is unchanged (`view.ts` only gained the switch and a `createMm1OriginalSurface` export). The design's "MM2 art for MM1" is **not** in this round: every picture is the game's own EGA screen (open item `mm1-remaster-mm2-art`, with `mm-classic-art-map` and shell change 7.2b).

- Code: `tools/mm-classic/mm1/` `remaster.ts` (the DOM-free composer and pointer logic), `remaster-view.ts` (the shell surface: the original surface on its own canvas, the remaster drawn around its picture, keys to the original unchanged), `remaster-data.ts` (what the view lacks, read from the running image at run time), `screen-text.ts` (the screen's text read back with the game's own font). Shared, title-blind code moved to `tools/mm-classic/remaster/`: `widgets.ts` (key names, panel, button, button grid, tooltip, condition pills, the pointer core, region -> actions) and `prefs.ts` (`wantsRemaster`, `wantsTweens`); MM2's composer delegates its panel / button / grid / tooltip / pills to them and re-exports `keyName`, `wantsRemaster`, `wantsTweens` (no output change: its 15 tests pass unchanged).
- Choices made where the design left one:
  - **No engine change.** `Mm1View` was enough with what the presenter already reads from the image; the rest is read at run time from the state (all addresses code-documented): item names and the class byte from `getinfo`'s two record tables (DS:0x917A / 0x9972, game-rules 6.3), the item category from `equip`'s id groups (1-0x3C weapon, -0x55 missile, -0x78 two-handed, -0x9B armour, -0xAA shield, the rest other; game-rules 6.2, harness), monster names from the encounter records (DS:0x2E80 + 32 x slot, in the order table DS:0x3C58), the member a battle or sheet is about (DS:0x3BD6), the battle's option letters (`poption`, DS:0x38B4..0x38B7), and which of the sheet's key waits the run stopped at (the `wait_` return addresses: command 0x6E49, equip 0x7A9F, remove 0x7EB3, discard 0x7460, trade 0x82E4 / 0x806B, use 0x863A, share 0x7782, gather 0x74DB; code, read off engine runs) and the encounter menu's (0x32E9).
  - **The screen's text** (`screen-text.ts`): each 8 x 8 cell of the EGA planes is matched against the game's font (DS:0x4D0C, 65 glyphs, read from the image), any colour on colour 0 counting as ink. Keys the screen offers in the game's own notation (`'X'`, ranges `'A'-'F'`, `'ESC'`, list markers `N)`) become buttons labelled with the words beside them and click regions over the 2 x frame where they are drawn. Nothing read this way is stored.
  - **Explore:** the game's view window (240 x 128, its `draw` from WALLPIX.DTA) at 2.6 x with clickable thirds, the movement pad, the game's own command list (`pcomand` rows, already parsed by the adapter) as buttons plus Cast (C, an explore key the list does not print), party cards (a click is the member's digit: the sheet), the status line (the screen's name from MM.EXE, square, facing; MM1's view has no clock), the message log from the texts the game printed (`Mm1State.lines`).
  - **Encounter and battle:** the encounter menu shows the game's view window with its MONPIX picture at 2 x, the monsters by name and Attack / Bribe / Retreat / Surrender. The battle (every site but `view`): monster rows in the game's lettering (level, HP, condition), the acting member tagged on its card, the game's own battle screen at 1 x beside them; at `command` the options as buttons, an option the game's option line leaves blank greyed with no region; at the target prompts the rows are the letters; exchange / delay / cast take digit buttons; use shows the actor's items with their keys. MM1's battle has no picture of its own (the game draws text), so none is invented.
  - **Character sheet** (the game's sheet routine waiting): the remaster sheet (class badge, stats in the record's order, HP / SP bars, AC, gold, gems, food, condition pills) with the equipped (digits) and backpack (letters) lists in the order the game letters them (filled slots, as `equip` counts), item icons by category, a "cannot use" tint from the class bit (alignment is not shown), and the game's bottom text rows (its legend or its question) read off its screen. At the command wait items are drag sources: backpack -> equipped = E + letter, equipped -> backpack = R + digit, backpack -> the bin = D + letter (game-rules 6.2's commands; the drop is checked against the sheet still waiting for a command); at a question that asks for an item the item rows are its keys. All commands (equip, remove, discard, trade, use, cast, share, gather, quick ref, back) are buttons.
  - **Everything else** (main menu, inn, shops, temple, events, creation, quick reference, the death screen): the game's frame at 2 x with its offered keys clickable where drawn, and the same keys plus Esc / Enter / Space / Y / N / 1-6 as buttons (at the inn's list the digits say "add / drop" and the letter: the engine's Ctrl+letter mapping). While the game's timed delays play back (`Mm1Presenter.advance`) the picture is the delay's frame at 2 x and a click ends that delay (`keyDuring(null)`, as the original).
  - **A click acts on what is on screen now:** on release the screen is composed again for the current state and must still have the pressed region there. This is needed for MM1 because its adapter lists every game key at every wait, so a stale target row would otherwise send its letter to the next prompt.
  - Not in this round: tweens and an automap (MM1 has no seen bits in the view; `mm1-automap` stays open), spell names (the cast prompt is digits).
- Tests (`tools/mm-classic/mm1/remaster.test.ts`, 11; retail-gated, 2 pure): every region on the explore, encounter, battle (command and target), sheet (command and a question), main menu and inn screens is a listed action whose click sends what its first key sends; null controls (an unlisted action, a stale view region after the mode changed, a stale target row after the target was given by key: nothing sent and the save bytes unchanged, a drag dropped nowhere, drop sequences to the wrong target); explore moves by the view's thirds and the pad = by arrow keys, and a command-list button = its key (commands and save bytes); a battle round by clicks (Fight, a target row, Block for the rest) = by keys; the sheet opened by a party card, an item removed and equipped back by drags, closed by Back = the key script; the delay playback's skip region. Renders: `build/mm1-remaster/` (gitignored): `explore`, `encounter`, `battle`, `battle-target`, `sheet`, `sheet-remove`, `menu`, `inn`, `delay`.
- **Browser check:** one headless Chromium run of `/tools/remake/index.html?launch=mm1&mmui=remaster&mm1start=town&delays=0` on a temporary dev server (explore, a click on the view's centre third and on the pad, an encounter, F9 back to the 320 x 200 original): no console error, the canvas back end draws the same layout as the Node raster. Shots `build/mm1-remaster/browser-*.png` (gitignored).
- Open: `mm1-remaster-mm2-art` (MM2 art in MM1's view: the art pack, `art-map.ts` and the reviewed table, the overland terrain classes, shell change 7.2b, the "MM2 art: found / not found" line), `mm1-remaster-polish` (tweens with the off switch, an automap from a seen record, spell names read from the image, monster HP bars (no maximum in the view), the battle's `view` site and the quick reference as remaster screens, the use prompt's prompt-specific labels), moving the MM2 pointer onto the shared `PointerCore`.

**Status (2026-12-05): remaster polish round (r3, MM2 phase A2 and MM1 phase C2).** Same visual style; no engine, rule or save change.

- **Shared layer:** the step / turn tweens moved out of MM2's composer into `tools/mm-classic/remaster/tween.ts` (`poseTween`, the `Tweens` state, `drawTweenView`, the `anim` switch); both titles use the same off switch (the `ui:tweens` button, the title store's `mmtween`, `?tweens=0|1`). MM2's pointer runs on the shared `PointerCore` (`widgets.ts`). Checked: MM2's round-2 scenes (explore, a step mid-tween, the sheet, its trade and cast prompts, the encounter) hash the same before and after the move.
- **MM1 tweens:** the same view-only animations over the game's view window (240 x 128); the surface keeps the last frame as `prev`; a key or click cancels; MM1's poses follow MM2's convention (north = y + 1, east = x + 1, checked on the engine from the Sorpigal start).
- **MM2 explore sheet flows.** Which key wait the sheet routine CODE+0x907A is at is not in the view, so it is read off the routine itself, view only: `tools/mm-classic/mm2/sheet-wait.ts` runs it again on the 68000 interpreter on a copy of the memory the engine started it from, with the keys so far and no picture, and at the key reader with no answer reads the return addresses above it off the stack (JSR / BSR returns). The sites (code, read off engine runs): the command wait 0x8D54; trade what 0xE684 / whom 0xE72A / which item 0xE4D4; use 0xE972; cast level 0x7A20 / number 0x7A70 (the picker CODE+0x79C6) / confirm 0xCD32; share 0x7E2E; gather 0x80A8; equip 0xEDC8; remove 0xEAF4; drop 0xF030 (all under the sheet's call 0x90E2). At each question the remaster offers its answers (`remaster-sheet.ts`): trade = drag a backpack item onto another member's card, or the what / whom (party cards) / which (backpack rows) answers; use = the item rows; cast = the caster's book in the picker's layout, one click = level and spell digits, then Enter; share / gather buttons; equip / drop / remove rows highlighted. The prompt strip (the game's own rows 20-23 at 2 x) stays.
  - **Guarded key plans** (`plan:<id>@<site>|...` regions and the trade drop): unlike round 1's `seq:` (all keys at once), each key of a plan goes out only when the engine has taken the previous one and the routine waits at the question the next key answers; anything else (a key typed in between, a refusal, another wait) ends the plan with nothing sent. The shell's surface calls `resume` once a frame (the shell queues commands for its next tick); a key on the keyboard clears the plan.
  - Gold / gems / food trades ask a typed amount, which the engine's `command` mode cannot answer (`mm2-remake-cmd-line`, found this round: the routine waits there for good); the remaster offers only the item trade.
- **MM2 battle sub-screens:** the menu's character sheet (which member: the digit its row 1 starts with, read off the presenter's text screen at run time), its spell book page and quick reference, and the options screen (values from the live memory A4-31152..-31149) are remaster screens; the party cards are the sheet's member digits. The protection screen stays the frame at 2 x (the view has nothing to describe it).
- **MM1 screens:** the battle's member sheet (`doview`, wait 0xC1F1; a member digit at the option line, so the party cards are digits at the battle's command wait too) is the remaster sheet read only; the quick reference (explore 0x4D10, sheet 0x6EB2, battle 0xC19E) is a party table from the view; at the sheet's item questions (use, equip, remove, discard, trade item) the slot buttons carry the items' names.
- **Spell names: none, for both.** MM2's own guild screen labels spells by level and number (the same notation the remaster uses; no name table was found in the code that prints spells); MM1's MM.EXE has no spell-name table (data-structure "Spells"), its cast prompt is digits. The remake's neutral labels stay.
- Tests: `tools/mm-classic/mm2/remaster.test.ts` 21 (+6: plan ids, the sheet's sites and their regions, a trade by drag = T 4 digit letter by keys with commands and save bytes plus null controls for a broken plan and a drop away from the command wait, use by clicks = keys, cast by the book = keys, the battle sub-screens by clicks = keys); `tools/mm-classic/mm1/remaster.test.ts` 15 (+4: the tween state, tweens on / off parity with clicks mid-animation, the battle's member sheet and quick reference by clicks = keys, the use prompt's named buttons = keys). Renders (gitignored, suffix `-r3`): `build/mm2-remaster/` `sheet-trade-with`, `sheet-trade-drag`, `sheet-use`, `sheet-cast`, `battle-sheet`, `battle-book`, `battle-quickref`, `battle-options`; `build/mm1-remaster/` `explore-tween`, `battle-view`, `battle-quickref`, `sheet-use`. No browser run this round (Node renders only).
- Open: `mm2-remake-cmd-line` (typed amounts in the sheet), the battle protection screen, `mm2-remaster-sheet-restore`, monster HP bars (no maximum in either view), MM1's automap (`mm1-automap`), `mm1-remaster-mm2-art`, a browser check of this round's screens.

**Status (2026-12-05): r4, the MM2 front end and control room by mouse; a mouse-only fuzz check for both titles.** No engine or rule change.

- **MM2 front end** (`tools/mm-classic/mm2/remaster-front.ts`): the title, text pages, roster screen, viewer, creation, the inn's roster after a game over
  and the control room show the original frame at 2 x with the keys each screen offers as buttons and click regions, read off the cells in the game's own
  notation (no key table per screen); the title's six items as buttons; roster entries as party-pane rows; an on-screen keyboard (auto where a typed line is
  asked, a switch elsewhere). Battle protection stays the frame inside the battle layout (its keys are the battle's buttons).
- **Mouse-only reachability** (`tools/mm-classic/fuzz.ts --mouse`, `mouseCheck`): at a wait, apply each clickable region's actions on a copy; at least one
  must change the engine's state or picture. Runs: MM2 3,668 waits, 0 dead; MM1 (seeds 7, 9; 1,001 waits) found one class (a battle sub-screen the engine calls 'command' got the
  option buttons, none of which it takes), fixed by showing the option buttons only at the option line 0x980C; rerun 0 dead.
- Tests: `remaster.test.ts` (MM2) +5, MM1 +1, `fuzz.test.ts` +2.

| Phase | Work | Size (agent rounds; LOC) | Depends on | Risks |
|---|---|---|---|---|
| **A** MM2 original screens on the layer | `model.ts`, `dispatch.ts`, MM2 adapter, original-mode explore / sheet / prompt / battle screens with the provisional layout, `mm-ui-layout-capture` from the user's screenshots, keys = `Mm2Keys` policy through `actions`; tests: adapter on retail fixtures (skip without data), keys-vs-clicks command-log parity, `pick` regions | ~1 round; ~1,500-2,000 LOC + ~25 tests | the current MM2 round landed; some `view()` additions from 2.3 (stats, item ids, race / alignment) made by whoever owns `tools/mm2/remake/` | layout unknown until captured; the party command menu is not harnessed (14.7), so the original screen's command area is `hyp` |
| **A2** MM2 remaster mode | the mouse-first UI of section 4, vector icon set, web font, automap, tweens with an off switch, shell change 7.2a; item give / drop / use commands once MM2 censuses them | 1-1.5 rounds; ~2,000 LOC + ~20 tests | A; `mm2-remake-events` for service panels (otherwise those panels are greyed) | new icon art scope; a remaster automap needs MM2's seen bits (open) or the layer's own visited record |
| **B** MM1 engine | per `docs/mm1/mm2-engine-port-study.md` 4.4: `mm1-combat-loop` harness, `mm1-party-memory`, `Mm1Mem`, runtime `x86.ts` fetch, then `Mm1Engine` with town and chest modes | 3-4 rounds (study: 1 harness + 1-2 engine + 1 events / town) | none from this layer | as in the study (x86 runtime paths, party memory) |
| **C1** MM1 on the layer, original mode | MM1 adapter, MM1 original layout (EGA art, MM1 font, location open), `Mm1Keys` | ~0.5-1 round; ~800 LOC | B, A | MM1 font location; MM1 automap existence |
| **C2** MM1 remaster with MM2 art (round 1 done 2026-12-05 with EGA art only; MM2 art open) | MM2 art pack in MM1's view, `art-map.ts` + the reviewed integer table, overland terrain-class table, fallback chain, shell change 7.2b | ~1 round; ~900 LOC + table review by the user | C1, A2, 7.2b | weak-row review needs the user's eyes; the MM1 overland on MM2's outdoor renderer may look wrong where biomes have no counterpart (lava) |
| **D** Two worlds | `mm-worlds` wrapper engine, converter with shadow and stash, conversion table (integers), gates table, combined save, launcher label, `mm2-import-census`; tests: round-trip conversion is lossless, a crossing changes no byte of the inactive world, each inner engine's own tests unchanged | 2-2.5 rounds; ~1,800 LOC + ~30 tests | B, C1, A2; MM1 ending path run by the engine (the endgame screen's handler at runtime); MM2 party writer | non-canonical balance; MM2 alignment / condition numbering for the converter (open); MM2's year-gated content with a guest party; scope creep into rule rebalancing (forbidden by principle 2) |

Order: **A -> A2** while **B** proceeds independently, then **C1 -> C2**, then **D**. MM3+ is out of scope; if it ever gets a layer, that is a separate family layer.

Proposed TODO ids:

- **Layer:** `mm-ui-layout-capture`, `mm-classic-model`, `mm-classic-remaster`, `mm-classic-art-map`, `mm-classic-overland-class`, `mm-worlds`.
- **MM2:** `mm2-view-sheet-fields` (2.3), `mm2-item-give-drop-census`, `mm2-automap-seen`, `mm2-import-census`.
- **MM1:** `mm1-font`, `mm1-automap`.

**Assist (2026-12-23, phase 0 of `docs/remake-ui-design.md`).** The remasters now show by default only what the game's own screens show; monster HP and level, base stats, class restrictions, spell data, screen numbers and the other items listed in remake-ui-design.md 4.1 (including the dim darkness above) are behind the assist switch, off by default. Statements above about monster HP or those items describe the screen with assist on.

## 9. Open questions

- The MM2 and MM1 screen geometry and fonts (`mm-ui-layout-capture`).
- Where MM2 keeps automap seen bits, if anywhere; whether MM1 has an automap.
- The role of `nwcp.32` and `throw.32`.
- MM2 give and drop rules for items between members (census).
- MM1 roster default-portrait bytes: what they index.
- Alignment and condition numbering for the converter (6.3).
- Whether shell change 7.2b should be a general "requires another title" mechanism (it would also serve any future cross-title pack) or stay MM-specific.
