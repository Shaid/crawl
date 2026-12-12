# Might and Magic I on the Might and Magic II engine, rebalanced (design, 2026-12-05)

This page designs an **optional, non-canonical** mode. In it, MM1's world (DOS/EGA, `MM.EXE` + 55 `.OVR` + `MAZEDATA.DTA`) runs on the MM2 (Amiga) remake engine (`tools/mm2/remake/`). It uses MM2's verified rules, MM2's character system and MM2's art.

Round R0 was design plus small probes. Round R1 (the world, 2026-12-05) built `tools/mm1-on-mm2/world.ts`, the reachability report, a dev shell entry and the two approved hooks; see the R1 note in section 8. Round R2 (the event translator core, 2026-12-05) built `tools/mm1-on-mm2/translate/` and `ext.ts` and hooks H1 / H2; see the R2 note in section 8. Probe scripts: `tools/mm1-on-mm2/probes/`. Open items: `docs/mm1-on-mm2/TODO.md` (`m1m2-*`).

The user's decisions are fixed. They are restated here so that the rest of the page can build on them:

1. MM1's map events are **rewritten as MM2 event scripts** by an **automatic translator** that runs at load time on the user's `MM.EXE` / `.OVR`.
   - Committed: translator code, integer tables and per-handler integer overrides.
   - Never committed: text or copied code bytes.
   - The scripts run on MM2's harness-verified interpreter (`tools/mm2/rules7.ts`, MM2 game-rules §16). What MM2's 51 opcodes cannot say becomes **remake-only extension opcodes**, clearly marked.
2. **Rebalance target:** each MM1 area should feel as hard under MM2's rules as it did under MM1's. This is calibrated by simulating fights with both titles' verified rules.
3. Characters: **MM2's system, all 8 classes** (creation, skills, spells, training).
4. Art: **MM2's Amiga art**, chosen through an MM1 -> MM2 picture table that **the user reviews before use**. MM1's EGA art is the fallback.
5. The faithful MM1 remake (`tools/mm1/remake/`) and the two-worlds design (`docs/mm-classic-two-worlds.md`) are unchanged.

Relation to the earlier study (`docs/mm1/mm2-engine-port-study.md`): its finding still holds. No rule code is shared, and neither title's vectors can pass the other's port. This mode is not a rules port. It is a **content port onto MM2's rules**. Only MM1 *content* moves: maps, events, monsters, items, text by reference, and the shape of each area's difficulty. Every rule that runs is MM2's verified code.

## 0. Answer in short

- **The engine stays MM2's.** A **world builder** (`tools/mm1-on-mm2/world.ts`, R1) turns the user's MM1 files into the byte buffers MM2's engine already loads: map, attrib, monsters, items and an event file in `event.dat` layout. It also patches its *copy* of MM2's data image (area-type ranges, town service tables, hall tables). Everything is built in memory at load time.
  - MM2's rule files (`tools/mm2/rules*.ts`) stay byte-for-byte unchanged.
  - `tools/mm2/remake/engine.ts` takes small optional hooks, with no effect when they are absent (section 7.2; approved; R1 added the map-load callback and the solid-edge passability hook).
- **Screen numbers stay MM1's.** MM1 has 55 screens and MM2 has 60 slots. The area type comes from seven screen ranges in MM2's data image, which the builder rewrites in its copy, so MM1 screen *n* is engine screen *n*. Probe (a) shows MM2's own layout. MM1's 20 overland sectors happen to equal MM2's 20 overland slots, but the range rewrite makes slot matching unnecessary.
- **The event translator lifts the 8086 handlers.** The handlers are small and hand-written. Probe 2.2 shows they call **34 distinct MM.EXE helpers from 1,962 static call / jump sites**. Seven helpers cover 76% of the sites: text, key wait, clear, print, erase, random, encounter.
  - Nearly everything maps to MM2 opcodes.
  - The rest becomes extension calls encoded as `0D <id >= 0x80>`. Opcode 0x0D (sound) is a two-byte token the interpreter already skips correctly. Its host call is the hook. MM2's retail scripts use only sound ids 0, 1 and 9.
- **A differential check grades each translation.** The original handler runs on MM1's x86 interpreter and the translation runs on MM2's interpreter. Both start from one bridged state with one shared, scripted random stream. Their observable effects are compared.
- **Typed-word, letter and combination gates are never translated.** At run time an extension op hands the typed keys to the *original* handler bytes in the user's overlay (`x86.ts`, image fetch) and reads back only the outcome. No translator code decodes, stores or knows an answer.
- **Text is shown from the user's files.** At load, MM1 strings are copied into the in-memory event records. The probe estimates every screen's record fits MM2's 2,220-byte buffer: largest 1,890 B, median 940 B. An extension text op is the overflow path.
- **Balance is calibrated by simulation.** For each area, sample encounters with MM1's verified generator and fight them with MM1's verified battle rules, for an MM1 reference party. Then fight the converted encounters with MM2's rules for an MM2 reference party. Fit per-band monster scale factors and per-area attrib knobs. Probe 4.6 sizes the gap: MM2's tiers run about 1.2x to 3x MM1's bands in HP, AC and damage. MM2's packed codes hold 180/189 non-zero MM1 HP values exactly.
- **The art table is reviewed first.** Shape: integers and grades only. A generated side-by-side review sheet goes into gitignored `build/`. Nothing is drawn with MM2 art until a row is reviewed.
- **First build round:** the world only. MM1's 55 screens, their links and edges walkable on the MM2 engine, with no events.

## 1. Content inventory and mapping

"Builder" = the world builder at load time. "Lost" = MM1 behaviour the mode drops. "Invented" = something the mode adds that neither game has.

### 1.1 Screens, links and per-screen bytes

| MM1 content | Count / where | Goes to (MM2 world model) | Lost / invented |
|---|---|---|---|
| Screens: `MAZEDATA.DTA` 55 x 512 B (page 0 walls, page 1 collision) | 55 | `map.dat`-shaped buffer, 60 x 512 B; screen *n* = MM1 *n*; slots 55..59 are empty, unreachable screens. The formats are the same (MM1's `map.ts` already uses MM2's cell decoder) | Indoor: nothing lost. Overland: see 1.2 |
| Cell bits: page-1 0x80 special, 0x20 dark, 0x08 no rest, 0x02 anti-magic, wall bits 0x55 | per cell | 0x20, 0x08 and 0x02 are copied and mean the same in MM2: dark, no rest (MM2 §20.4, rest refuses on collision bit 3), **antimagic** (MM2's cast pickers in rules4 / rules5 refuse on collision bit 0x02 with sound 9). 0x80 is kept where the cell has no handler and the overlay's miss path is the standard `erase` + `encountr` (24 overlays): MM2's no-triplet path is then the same random fight (R1: 353 cells kept, 2,737 cleared until the translator). R2 also keeps it on every cell with a dispatcher entry (its triplets run the translated or logging script); cells of overlays with their own miss path and no entry stay cleared (R3) | **Correction (R1):** 0x02 is *not* lost; hook H3 is not needed |
| Edge exits (overlay data +0x08..+0x13: N / E / S / W id + section) | 55 x 4 | attrib neighbours +0x05..+0x08. Interiors point to themselves, as in both games. The 5 x 4 overland grid is copied | `pp1`'s unresolved exit id (data-structure.md) becomes "self" |
| `loadnext` key tables (`DS:0x173` / `0x17B`, `screenKey`) | 55 keys | Resolved **at translation time** to screen numbers (opcode 0x0C operand). No table at run time | - |
| Area class (overlay +0x00 map id, +0x01 wall-area table, +0x25 map type) | per screen | The builder writes the seven area-type ranges in its image copy (`A4-30292` low, `-30285` high, `-30299` type; rules10 `areaType`): towns -> 0, caves -> 1, overland -> 3, castles and dungeons -> 5 (or 2). The overland flag follows (types 3 / 4 / 6) | - |
| `getod(0x1D)` wandering 1-in-n | per screen | attrib +0x09 (MM2: `rand(1, +0x09) == 1`, §20.2): same shape, value copied | **Timing differs (MM2 rule):** MM2 voids the roll after a move, MM1 rolls per step. Most of MM1's fights come from flagged cells (1.3), which carry over exactly; calibration (4.5) covers the rest |
| `getod(0x21)` / `getod(0x2F)` monster level ceiling / floor | per screen | attrib +0x0B tier ceiling / +0x0C tier floor (MM2 §14.3). Bands are remapped by calibration (4.4) | MM1's level formula (top/2 + modifier) becomes MM2's (half level + difficulty + roll) |
| `getod(0x22)` max monsters | per screen | attrib +0x0A monster limit | - |
| `getod(0x16..0x1B)` flee / surrender thresholds and squares | per screen | attrib +0x0D run chance (MM2's run rule); retreat goes to attrib +0x0E, the entry square | **Surrender is lost.** MM2's prompt has Attack / Bribe / Hide / Run |
| `getod(0x1C)` bribe threshold | per screen | attrib +0x11 bribe threshold | MM2's bribe (food / gold / gems) replaces MM1's |
| `getod(0x2D)` bash might, `getod(0x30)` door trap level, `getod(0x1E + code)` doors that open | per screen | attrib +0x12 door strength, +0x13 door trap (min(100, getod(0x30)); **correction (R1):** the door trap is 0x30, not 0x31). MM1 can unlock / bash a face iff its wall bit is set, its wall code is non-zero and `getod(0x1E + kind) == 1`; MM2 only for wall code 2 with the wall bit. The builder rewrites the face's wall code: MM1-openable faces become code 2 (475 faces), code-2 faces MM1 cannot open become code 1 (154). Test: MM2's lock set equals MM1's openable set on all 899 indoor door faces | MM1's lock-pick roll and door-trap table become MM2's |
| `getod(0x2E)` bit 0 screen dark | per screen | attrib +0x1A bit 7 (the map dark flag MM2's loop reads, §20.1) | - |
| MM2 travel spells (none in MM1) | per screen | attrib +0x1A bits 0x40 (Lloyd's Beacon, Fly, Town Portal, Surface, Nature's Gate), 0x20 (Etherealize), 0x10 (Teleport) set on **every** screen in R1 (`TRAVEL_BITS`, per-screen exceptions `TRAVEL_EXCEPTIONS`, empty). Every MM1 screen has a door, wall or region gate a hop could skip, and Fly / Town Portal / Nature's Gate still name MM2 destinations until R4 patches their tables | invented refusals (the user's decision 6) |
| MM1's step back (none in MM2) | per face | MM1 refuses a step back through **any** face with a wall code, wall bit or not; MM2 only through a wall bit. The builder lists such faces as back-solid (6,907) for the solid-edge hook | - |
| Era (MM2 only) | - | every screen's era byte (+0x0F) = the present era, so the interpreter's era gate always passes | MM2's time travel is never offered (service 207 is not placed) |
| Start squares (towns: `retfmaze` / town starts; others: `starts.ts`) | 55 | attrib +0x0E entry square | - |

### 1.2 Overland (the one structural mismatch)

MM1's overland pages use **wall codes**. A blocked face is drawn with a biome picked per wall code by overlay +0x02..+0x07; cells whose four faces are all code 3 are border cells. MM2's overland visual byte is a **terrain id** (low five bits, class table `A4-29194`).

On MM2's overland a set wall bit does *not* block by itself (§20.3). It triggers a class check on the forward cell, then the current cell:

| Class | Terrain | What the party needs |
|---|---|---|
| 1 | mountain | Mountaineering x2 |
| 3 | forest | Pathfinding x2 |
| 4 | water | Walk on Water, and only on graphics set 10 |
| other | - | nothing: any other class lets the party through |

Two options. **This is a decision for the user** (question 1).

**The user chose a hybrid (2026-12-05); it is built in R1 (below, "Hybrid overland as built"). Options A and B are kept for the record.**

- **(A) MM2 overland (recommended, because it matches decisions 3 and 4).**
  - Each MM1 cell gets an MM2 terrain id. The id comes from the biome of the faces that block entry to the cell: mountains -> class 1, trees and thick forest -> class 3, water -> class 4, swamp and lava -> nearest by the art review. Open cells get class 0 ground.
  - Collision bits are copied, so a blocked face still triggers the class check.
  - Effect: MM2's movement skills cross what MM1 walled off. This can open MM1's overland routes early. The calibration and the area gates (questions 2 and 6) must account for it.
  - The conversion table is `biomeClass[wallpixEntry] -> terrain id`, integers only (the `mm-classic-overland-class` table of the UI design).
- **(B) Interior rules on the overland.** Area type 1 for the 20 sectors: walls block exactly as in MM1, drawn with indoor sheets mapped to outdoor-looking art. Faithful movement, wrong look.

#### Hybrid overland as built (R1)

MM2 terrain plus its movement skills on the overland, **plus a remake-only solid edge** that always blocks. The solid edge is the world's `blocked` hook (7.2): it wraps the harnessed passability CODE+0x9424 and can only add a refusal.

- **Cell classes.** Every MM1 face that refuses entry to a cell votes the biome of its lane (overlay `od[2 * code]`, WALLPIX entries 6..13, `tables/overland.ts`): mountains -> class 1, trees / thick forest -> class 3, water -> class 4, lava / swamp -> none. The majority sets the cell's terrain id (the first id of that class in the user's MM2 class table A4-29194). A sector with a water cell gets graphics set 10 (7 sectors: 15, 16, 17, 20, 21, 25, 29), so Walk on Water applies there; the other 13 keep set 12.
- **MM1's own wall pass.** MM1 lets a step through a wall whose `getod(0x1E + kind)` is 4 when DS:3C9F is set (by the non-combat spell handler CODE+0x8C77). On the overland such walls are exactly the water lanes, so MM1 water maps onto MM2 Walk on Water faithfully.
- **Face classification** (8,081 refused overland faces). A refused face stays **terrain** (a skill opens it) when its biome has a class, MM2's check (the square ahead, then this one) is decided by that same class, it does not cross the overland's outer edge, and it is not a gate. Otherwise it is **solid**: 90 no-skill biome (lava / swamp), 435 class mismatch (MM2 would decide by the other cell's class), 137 border (steps off the overland that MM1 wraps back to the same sector), 103 gates. MM2-would-pass: 0. Terrain: 7,316 (2,710 mountain, 1,387 forest, 3,219 water).
- **Gates.** MM1's walking regions (union-find over MM1's open steps) on the overland: 41 "land" regions (two or more squares, or an MM1 arrival) and 785 one-square pockets (closed terrain squares MM1 never enters). A terrain face that ends on land of a region other than the one it comes from (directly or through pockets) is a gate, **unless** MM1 itself walks into that region from Sorpigal's exit using its own wall pass (`home`), or the user opened it (`OPEN_GATES`, a list of region ids, empty). Gates are solid by default; the report shows what opening each would do.

#### Reachability report (R1)

`npx tsx tools/mm1-on-mm2/reach-report.ts` writes `build/m1m2-reach/report.{txt,json}` (gitignored): a breadth-first walk from screen 23 (10, 10) for MM1, MM1 with its wall pass, and the hybrid with each skill set (none, M, P, W, M+P, M+P+W), gates solid and gates open. Regions are named by their lowest square (screen x 256 + 16 y + x). Summary (2026-12-05, 5,120 overland squares):

| Mode | Skills | Squares reached | Sectors | Land regions | New land vs MM1 |
|---|---|---:|---:|---:|---|
| MM1 | - | 3,733 | 18 | 1 | - |
| MM1 + its wall pass | - | 4,817 | 20 | 33 | 32 (first at step 37) |
| hybrid, gates solid | none | 3,733 | 18 | 1 | 0 (= MM1) |
| hybrid, gates solid | M | 3,966 | 19 | 4 | 3 (6616, 3889, 3888) |
| hybrid, gates solid | P | 3,949 | 19 | 1 | 0 |
| hybrid, gates solid | W | 4,814 | 20 | 29 | 28 |
| hybrid, gates solid | M+P+W | 5,011 | 20 | 33 | 32 |
| hybrid, gates open | M+P+W | 5,120 | 20 | 41 | 40 |

With the gates solid, every land region a skill set reaches is one MM1 reaches with its own wall pass (tested). The 8 gated regions, by the step at which all skills with the gates open reach them: 4621 (54 squares, sectors 18/22, step 17), 5092 (2, sector 19, step 26), 6272 (3, 20/24, 26), 3983 (2, 15/19, 29), 7697 (25, sector 30, 30), 3887 (2, 15/19, 34), 8270 (17, sector 32, 52), 4374 (4, sector 17, 76). The largest three (4621, 7697, 8270) are walled-off land MM1 reaches only by events (R2); opening any of them is the user's call (`OPEN_GATES`).

### 1.3 Events

| MM1 content | Count | Goes to | Lost / invented |
|---|---|---|---|
| Dispatcher tables: cell, facing mask, handler | 54 overlays, 821 entries, 816 distinct cells | `event.dat` triplets `(y<<4)|x, handler, cond`. MM1's facing mask maps one-to-one onto MM2's facing bits 0x10..0x80 (N 0xC0, E 0x30, S 0x0C, W 0x03 -> the interpreter's `A4-27622` bits). PP4's junk entries and AREAE2's two dead entries are dropped, as the real dispatcher would never reach them | - |
| Handlers | 611 distinct entry addresses in the tables (probe 2.2; game-rules 5.2 explores 628) | MM2 scripts, one segment per handler (section 2) | see section 2 |
| Miss path: flagged cell with no entry -> `erase` + `encountr` (the standard shape, 24 overlays) | 2,277 flagged cells have no entry across the 54 overlays; the standard-shape share is not split out by the probe | **Nothing to emit.** MM2's interpreter does exactly this for an event cell with no triplet: random fight, then the cell's event bit is cleared (§16) | identical semantics |
| Custom miss paths (18 jump, 10 inline; e.g. desert "lost" rules on the cell's page-0 byte 0xFF) | 28 overlays | Translated like a handler. One triplet per flagged, untabled cell the custom path applies to (in the 0xFF-test shape: 3 overlays, 256 cells, at most 136 on one screen) | Record space: 3 B per triplet. The overflow path is section 3 |
| Per-visit overlay data (`getod` / `putod`: 152 static reads, 279 writes; reloaded on every `loadnext`) | 54 | **Screen scratch:** an extension block per screen, refilled from the user's overlay data at each screen load (hook H4), read and written by extension ops | Same semantics as MM1 |
| Story state in the character record (+0x6D..+0x7D: quests, pit counters, Black Knight flags, the ending's +0x7D) | per character | **Quest shadow:** 18 bytes per character in the extension state (saved with the game; hook H2), mirrored from MM1 offsets | Invented storage for faithful data. MM2's own quest bytes stay MM2's |
| Statues (`statue`, 8 handlers) | 8 | text + key + turn back (opcodes 01 / 07 + extension `TURN_BACK`) | - |
| Teleports (`loadnext` 91 static sites; 206 executed destinations, 175 register-computed) | 101 handlers | opcode 0x0C. Table-driven destinations are expanded at translation time into one 0x0C per table entry behind a selector (section 2.3) | - |
| Within-screen moves (write x / y then `jmp draw`, 50 sites) | - | 0x0C to the same screen (MM2's loader does only the position and redraw for the same screen, §22.2) | - |
| Fixed fights (monster table written, then `encounter`) | part of 195 encounter handlers | 0x12 with up to ten converted monster ids | MM1 groups of more than ten monsters are capped at ten plus slot 10's queued count, as MM2 does |
| Random fights (`encountr`) | 102 static sites | 0x13 | - |
| Town services: food, `blacks`, temple, tavern, training (5 each), inn (`retfmaze`, 5) | 30 | opcode 0x0E selectors: tavern 3 (food included), blacksmith 6, temple 4, training 2, inn 1. MM2's per-town tables are indexed by screen 0..4, so MM1 towns 0..4 get table rows the builder fills (section 5) | MM1's food shop folds into MM2's tavern |
| The Gates cell (AREAB1 handler 0xF534) | 1 | Translated (text; the "gates open" path tests the quest shadow +0x7D bit 7) | Narrative only, as in MM1 |
| The ending (ASTRAL: five projectors, the key-card door, the worthy test, the rating) | 7 handlers | Translated. Projectors: quest-shadow OR plus 0x0C to Sorpigal (8,5). Door: item test 0x16 plus the shadow test. Worthy: shadow tests, XP add (op 1F on MM2 +0x62), the rating via the extension `RATING` | The +500,000 XP is MM1's number on MM2's XP scale (question 5) |
| DEMON (table-less typed-word gate) | 1 | The entry cell runs the extension `X86_GATE` on DEMON's handler by reference (2.5). The success effects are a per-handler override: the documented integers (+0x7D bit 6 for the party, `loadnext` to Sorpigal 8,5) | Nothing about the word, ever |
| Typed-word / letter / combination gates (game-rules 15.1: 6 words, CAVE7's letter pair, CAVE8's nine digits) | 8 | `X86_GATE` by reference; the after-match effects are translated normally | - |
| `GACARD.DTA` (copy-protection state) | 1 B | not used | - |

### 1.4 Monsters, items, spells, treasure, economy

| MM1 content | Goes to | Notes |
|---|---|---|
| Monsters `MM.EXE`+0x1B312, 195 x 32 B, index `(level-1)*16 + type` | The `monsters.dat` buffer, 256 x 26 B, built at load. MM1 band *b*, type *t* sits at MM2 index `16*tier(b) + t`; `tier()` is the calibrated band -> tier map. Names are copied from the user's `MM.EXE` at load (bit 7 set, 14 bytes, never committed) | Section 4.1. MM2's encounter generator picks a tier, then `rand(1,16)` inside it, so every slot of a used tier must hold a monster (band 12 has 3 records; the rest of tier 12 repeats them) |
| Items `MM.EXE`+0x19B2A, 255 x 24 B | The `items.dat` buffer, 256 x 20 B. MM2's equip rules classify by **id range** (A melee 1..0x41, B two-handed 0x42..0x5B, R ranged 0x5C..0x72, C shield 0x73..0x7E, D armour 0x7F..0x9A, E 0x9B..0x9F, misc 0xA0..; §12.1, §13.6), so MM1 ids are **permuted** into MM2 class ranges by an integer table (`itemId[mm1] -> mm2`) | MM1 has more items in some classes than MM2 has ids: two-handed 35 vs 26, missile 25 vs 23, armour 35 vs 28, shields 15 vs 12. The surplus merges into the nearest same-class record (damage / AC, then price), a stated loss (question 3). **R4b:** the surplus owns records 256+ through the engine's item page (H6), keyed by the same (id, flags) pairs |
| Item fields | name (copied at load), MM2 forbidden-class mask from MM1's disablement byte (6 classes; Ninja = Robber's bit, Barbarian = Knight's bit: invented), alignment, bonus nibble (MM1 stat id -> MM2 type), use power (MM1 spell -> MM2 flat spell index, 4.2), damage / AC, price | - |
| Spells | **MM2's 96, unchanged** (MM2 character system). MM1 spell ids appear only in item use powers and in a few handler checks; those go through a 94 -> 96 integer table (55 names match; the rest by effect, reviewed) | - |
| Treasure after fights (`victory` / `treas`) | MM2's treasure and kill reward (§4.6, §12.3), keyed on the record index and its tier, hence on the calibrated placement | Gold and XP per fight are calibration targets (4.5) |
| Chest contents written by handlers (DS:0x3C7A..0x3C7F; 58 static writes) | opcode 0x2A (found-item buffer: gold, gems, three items) | MM1's chest trap / level becomes MM2's richness-based chest |
| Item gifts / takes in handlers | 0x19 give, 0x28 remove, 0x16 scan | - |
| Encounter tables | MM2's generator (§10.1) with the per-screen attrib bytes of 1.1 | - |
| Shops' stock (`DS:0x1538..0x154C`: 3 lists x 6 ids x 5 towns) | MM2 blacksmith rows for screens 0..4 (4 lists x 6), filled from MM1 lists through `itemId`; list 4 takes MM2's charged-items rule | The 4th list is invented (question 2) |
| Food, temple, tavern, training prices | MM2's tables (MM2 rules) for rows 0..4; values are calibration outputs (5.3) | - |

## 2. The event translator

### 2.1 Pipeline

```
user's MM.EXE + 54 .OVR ──► decode (static, per overlay) ──► lift to IR (symbolic, helper vocabulary)
                                                     │                          │ fails / unsafe
                                                     │                          ▼
                                                     │                per-handler override (integers)
                                                     ▼
                                     emit MM2 opcodes + extension calls ──► event-file buffer (load time)
                                                     │
                                     differential check (tests, with the user's files) ──► grade per handler
```

All of it runs at load time from the user's files. Code: `tools/mm1-on-mm2/translate/` (planned). Committed: the translator, `overrides.ts` (integer records keyed by overlay index and handler address) and the integer tables (screen, item, monster, spell, sound maps).

- **Decode.** Recursive descent from each table handler and the miss path. The instruction decoder must agree with `tools/mm1/x86.ts`. That decoder lives inside the interpreter's `step()`, so the translator gets a small **static length / operand decoder** (`x86-decode.ts`). A test checks it against `x86.ts` in image-fetch mode on every instruction start the census reaches: same lengths, same operands. The probe used capstone as a stand-in; the committed code must not depend on Python.
- **Lift.** Hand-written 8086 in a small idiom set. Probe 2.2 lists them:
  - text pointer + `stanp` / `ph2`;
  - `wait_` + compare loops (Y / N, digits, Space);
  - `mov bp, field / mov di, [3BD6] / op [bp+di]` (member field);
  - party loops over `DS:3CA8` with the counter against `DS:3BC0`;
  - `random(n)` + compare;
  - x / y stores + `jmp draw` / `loadnext`;
  - `pop ax` return-discard (259 sites: the "leave the handler" idiom).

  The lifter is a symbolic executor over the decoded code. Registers and flags hold symbolic values: constants, `rand_k`, `key_k`, `field(member, off)`, `od(off)`. Helpers are atoms with known effects (2.2). The IR is a structured tree: `seq`, `if (cond) A else B`, `party-each`, `goto-exit`, effects. The lifter refuses (the handler goes to the override list) on: a backward branch it cannot bound, self-modifying writes into the overlay code, a call to an unknown helper, or an indirect transfer. Probe 2.2 found **0 indirect transfers** in handler code. The dispatcher's own `call di` is not part of the scan.
- **Emit.** IR -> MM2 opcodes:
  - **Conditions** become MM2's condition byte with the forward token skips 0x10 / 0x11 (`skip n if cond / !cond`).
  - **Loops.** MM2 scripts have **no backward jumps**. Bounded loops (party scans) become member spec 0 = everyone (ops 0x15 / 0x18 / 0x1F / 0x20 / 0x31). Key-wait loops become 07 / 09. Anything else is unrolled up to 6 members, or becomes an extension op.
  - **Comparisons.** MM2's vocabulary is thin: 0x15 field-and-mask test, 0x1B `cond < n -> 0`, 0x22 range, 0x2D class / race / sex. Equality to a constant k compiles to two thresholds; a variable against a variable compiles to the extension `TEST`.

### 2.2 Helper vocabulary (probe, numbers only)

`tools/mm1-on-mm2/probes/helper_census.py` (capstone, MM.RSM names). Scope: 54 table overlays (DEMON skipped on purpose), recursive descent from 611 handler entries + the miss path. Result: 13,170 distinct instruction starts, 82 overlay-local subroutines, **1,962 static helper sites, 34 distinct helpers**, 0 indirect transfers.

| Helper (MM.EXE) | Sites | Overlays | MM2 translation |
|---|---|---|---|
| `stanp` (sound + text at `DS:3BD4`) | 377 | 54 | 0D (sound) + 01-03 text |
| `wait_` (key) | 368 | 54 | 07 (Space), 09 (Y / N), 26 (member digit), extension `KEY` for other keys |
| `clrbtm2` | 231 | 53 | none (UI; the text window is MM2's) |
| `ph2` (positioned print) | 152 | 43 | 01-06 (MM2 has no row / column: concatenated with `@` breaks) |
| `erase` (clear the special bit) | 151 | 53 | 0x14 at the end; mid-script, extension `ERASE` |
| `random` | 121 | 33 | 0x1C `cond = rand(1, n)` + thresholds |
| `encountr` (jmp) | 102 | 53 | 0x13 |
| `loadnext` (jmp) | 91 | 45 | 0x0C |
| `noises` / `dosound` | 54 / 12 | 33 / 6 | 0x0D through an MM1 -> MM2 sound map (integers) |
| `draw` (jmp, after x / y writes) | 50 | 35 | 0x0C same screen |
| `setgraph`, `pnames`, `clrall7`, `resgrph`, `home` | 41, 40, 28, 10, 1 | - | none (UI) |
| `inwait` (jmp; AL = a movement key) | 31 | 23 | extension `MOVE` (forward / back / turn) |
| `ph2one` / `ptext` / `pdec` / `stanp2` | 26 / 4 / 7 / 2 | - | text ops; `pdec` (a number) -> extension `NUMBER` |
| `wait1` (jmp) | 11 | 9 | 0x0F end |
| `treaspix`, `loadcas` | 5, 5 | - | 0x0B sign picture through the art table (section 6), else none |
| `training`, `food`, `temple`, `blacks`, `tavern` (jmp) | 5 each | 5 | 0x0E selectors 2, 3, 4, 6, 3 |
| `retfmaze` (jmp) + `loadgo` | 5 + 5 | 5 | 0x0E selector 1 (inn) |
| `mykbhit` | 4 | 4 | extension `PEEK` (a key ends a wait, as `kbk` does today) |
| `getinfo` | 2 | 2 | none at run time (item facts come from the converted table) |
| `statue` (jmp) | 1 | 1 | 01 + 07 + extension `TURN_BACK` |

Seven helpers (`stanp`, `wait_`, `clrbtm2`, `ph2`, `erase`, `random`, `encountr`) make 1,502 of the 1,962 sites (76.6%).

Character-record fields used through the `[bp+di]` idiom (594 sites; offset: reads / writes):

| MM1 offset(s) | Reads / writes | Meaning | Goes to |
|---|---|---|---|
| 0x27 | 44 / 46 | XP, 32-bit | MM2 +0x62 |
| 0x34 | 34 / 35 | HP word, high byte | MM2 +0x5E |
| 0x40 | 31 / 2 | first equip slot (item tests) | MM2 +0x28.. (through `itemId`) |
| 0x39 / 0x3B | 19 / 21, 6 / 2 | gold, 24-bit | MM2 +0x66 |
| 0x3F | 15 / 18 | condition | MM2 +0x26 (condition map) |
| 0x31 | 10 / 8 | gems | MM2 gems field |
| 0x3E | 5 / 5 | food | MM2 +0x25 |
| 0x46 | 6 / 6 | pack | MM2 +0x3A.. |
| 0x12 | 6 / 0 | alignment | MM2 +0x6A |
| 0x24 | 4 / 0 | level | MM2 level byte +0x71 |
| 0x10..0x25 | small | sex, race, class, stats | 0x2D / fields |
| 0x6D..0x7D | 110 together | quest / story bytes | quest shadow (extension) |

The DS globals the handlers touch are, by count:

- the current-member pointer `DS:3BD6` (223 reads, 153 writes);
- the party size `DS:3BC0` (150);
- the text pointer `DS:3BD4` (558 writes);
- the party position `DS:3C38` / `3C39` (about 120 writes each);
- the print row / column `DS:3BC3` / `3BC4`;
- the monster count and table `DS:3C1C..3C21` (fixed fights);
- the chest bytes `DS:3C7A..3C7F`;
- the facing `DS:3C3D`.

All of them have MM2 counterparts or extension state.

### 2.3 Hard cases and how each is handled

| Case | Handling |
|---|---|
| Register-computed teleports (175 of the 206 executed destinations) | The lifter finds the table load (`table[k]` in the overlay data, with `k` = a cell index, a key or a random value), reads the table **from the user's overlay at load**, and emits a selector chain: `cond = k` via the matching op (0x1C, 0x26, or extension `LOAD`), then for each entry `skip-if-not-equal; 0x0C dest`. The table bytes are not committed; the translator stores only *where* the table is (an address, an integer), and only when the lifter cannot find it itself |
| Facing-dependent text (`DS:3C3D` tests) | split into separate triplets per facing bit when the handler starts by branching on facing; otherwise extension `FACING` loads it into cond |
| Bounce back one square (door refusals: `y--` relative to facing) | extension `STEP_BACK` |
| Party loops with per-member random rolls | `party-each` with ops on member spec 0 when the body is one op; otherwise unrolled six times with member spec 1..6 and a party-size guard |
| `pop ax` / return-address tricks (CAVE3's Y / N helper pops its own return address) | idiom matcher: "helper returns to the handler's caller" = end of script |
| Code no lift covers (the 29 gated handlers, odd shapes) | per-handler override: either a hand-written IR (integers: opcodes and operands, no text) or extension `X86_RUN` (below) |
| `X86_RUN` (fallback, last resort) | runs the original handler on `x86.ts` (image fetch, runtime stub set 6) over a bridged MM1 memory, then bridges the result back (2.4). Graded `fallback`; used only where translation is not worth it |

### 2.4 The differential check

Goal: a translated handler does on MM2 state what the original does on MM1 state, for every behaviour the old exploration found (game-rules 5.2), as far as the bridge can see.

**State bridge** `bridge.ts`. Both directions, for the observable state O:

- Party per member, mapped field by field (2.2 table): HP, condition (mapped classes: MM1 `0x3F` bits <-> MM2 `+0x26` bits; the unmapped bits are masked and listed), gold, gems, food, XP, level, items (through `itemId`), the quest shadow.
- Position: screen, x, y, facing.
- Screen scratch: the per-visit overlay data.
- Cell event bits.
- The found-item buffer, which is MM1's chest bytes.

**Trace.** The ordered events:

- text ids (MM1: the string's overlay-data offset; MM2: which record string was shown);
- key requests;
- sounds through the sound map;
- fights: fixed with converted ids, or random;
- services by selector;
- teleports: screen, x, y;
- the end kind.

**Procedure** (`tools/mm1-on-mm2/__tests__/diff.test.ts`, skips without data):

1. For each handler, take test states and key scripts. Reuse the exploration of `ovr_events.py`:
   - random party and map state;
   - the bytes the handler reads, mutated toward its compare immediates;
   - its key menus.

   Generated in TypeScript with a fixed seed. The committed test holds seeds and integer state recipes, never retail bytes.
2. **MM1 side.** `x86.ts` on the image (runtime stub set 6) from the dispatcher with the cell and facing. The `random` routine 0x451B is stubbed as a leaf that returns values from a scripted stream (`r_1, r_2, ...`). Run to a terminal: the main-loop key wait, `draw`, `loadnext`, `encounter`, a service entry, `alldead`. Collect O1 and trace E1.
3. **MM2 side.** Bridge the initial state into an MM2 FlatMem with the translated event file resident. Run `cellEvents` (rules7) with an `EventIo` that feeds the same key script, and with MM2's `randRange` fed the same stream: an `rng` hook in the test, not in rules7, done by setting the LCG state per draw. That works because rules7 draws through `randRange` on memory state, so the test can preload the seed that yields `r_k` for `rand(1, n)`; the MM1 rtgate's RNG steering already does the same trick. The extension host runs the extension calls. Collect O2 and E2.
4. **Compare** `bridge(O2)` with O1 on the mapped fields, and E2 with E1 on order and payload. Differences in masked fields are reported, not failed. Every handler gets a grade:
   - `translated-equal`: all explored behaviours equal;
   - `translated-masked`: equal up to the listed lossy fields;
   - `override`: hand IR, also checked;
   - `fallback`: `X86_RUN`;
   - `untested`.
5. **Null controls:** a translation with one skip count off by one, and one text id swapped, must fail.

**Grade wording.** None of this is harness grade. The translated content is labelled **non-canonical, translation-checked**. The engine's coverage rows say so (7.4).

### 2.5 Typed-word, letter, combination and DEMON gates

- They are identified by handler address: the game-rules 15.1 list plus DEMON's table-less handler. The addresses are code constants that `__tests__/vector-scrub.test.ts` already holds.
- The translator emits, at the point where the original asks for the input:
  1. `2F` (MM2's own line reader, up to 10 characters). DEMON's 15 keys and CAVE8's 9 digits use the extension `LINE n` instead.
  2. Extension `X86_GATE(overlay, handler, matchAddrs)`.
- At run time `X86_GATE` builds a minimal MM1 memory:
  - the user's `MM.EXE` image;
  - the user's overlay at CS:0xF48F and DS:0xC940;
  - the bridged party.

  It then runs the original handler on `x86.ts` with the typed keys as the `wait_` script, until the handler reaches either a match address or the wrong path. It sets MM2's condition byte to 1 or 0, and nothing else. The translated script continues with the effects after the match, from the override or the lift.
- **What is stored:** handler addresses and the match / mismatch addresses (integers, already in the repo's guard). Never the word, its length beyond what the line reader needs, its encoding, or a transform.
- **Tests run only wrong paths.** As in `rtgate`, a run that reaches a match address fails the test. The guard test is extended to the translator's tables and overrides: no stored integer may fall in the gate word ranges.
- MM2's own 0x30 compare is **not** used for MM1 gates. It would need the answer in the record.

### 2.6 Extension opcodes (remake-only, clearly marked)

Encoding: `0D x` with `x >= 0x80` = extension call number `x - 0x80` into the **screen's extension table** (built at load next to the event record, not inside it). A table entry is `{ op, a, b, c }` (integers). Up to 128 per screen.

The token-skip length table counts `0D x` as one two-byte token, so skips over extension calls are correct with no interpreter change. The host runs the call synchronously inside `io.onCall('sound', [x])` (hook H1). There it can:

- read and write the condition byte `A4-31057`, member fields, the extension state and the position;
- throw `NeedInput` to wait for a key (the engine already replays the interpreter from its snapshot with the answers so far);
- throw `ServiceBattle` to fight.

| Ext op | Meaning |
|---|---|
| `TEXT ref` | show an MM1 string by (overlay, offset), when it is not in the record (overflow) |
| `QGET m off mask` / `QSET m off val mask` / `QOR` | quest shadow test / write for member spec m |
| `ODGET off` / `ODSET off val` | screen scratch (per-visit overlay data) |
| `LOAD src` / `TEST src op imm` | cond from a source (field, scratch, facing, party size), or a comparison into cond |
| `KEY set` / `PEEK` / `LINE n` | wait for a key from a set (cond = its index) / a non-blocking key / an n-key line |
| `MOVE k` / `STEP_BACK` / `TURN_BACK` / `FACING` | the movement key a handler returns (`inwait`), bounce, turn 180 degrees, facing into cond |
| `ERASE` | clear this cell's event bit without ending the script |
| `NUMBER src` | print a number |
| `RATING` | the ending's rating number (sum of bytes as ASTRAL does, over the bridged records) |
| `X86_GATE ref` / `X86_RUN ref` | by-reference gate / fallback run (2.3, 2.5) |

Extension calls show in the event log as `ext-*` events. The view marks them in debug only.

## 3. Text

- **Never committed.** At load the builder reads each referenced string from the user's overlay data (or `MM.EXE`'s string pool for shared strings) by **offset**. The translator emits only text ids: the index in the record's string table, plus, in `overrides.ts`, an offset where the lifter could not see the pointer.
- **Conversion at load:**
  - `\r\n` -> `@` (MM2's line break);
  - NUL -> 0xFF (terminator);
  - bit 7 cleared;
  - characters outside MM2's font -> `?`;
  - MM1's positioned prints (`ph2` row / column) -> concatenation with `@`;
  - optional re-flow to MM2's text window width, dropping MM1's hard breaks inside a paragraph. **The width is open:** measure MM2's event text window from its routines (TODO `m1m2-text-window`).
- **Record budget.** MM2's buffer is 2,220 bytes (`A4-18376`; the found-item slots follow at `A4-16156`, so it cannot grow). Probe (c), 54 overlays:
  - text bytes min / median / max: **132 / 463 / 1,225**;
  - estimated record (triplets + string word + 27 B a handler, twice MM2's retail mean of 13.3, + text): median **940**, max **1,890**;
  - **0 screens over 2,220.**

  MM2's own retail records are 619 / 1,395 / 1,502 (min / median / max). Overflow (custom miss paths with many triplets, a longer script than estimated) moves the longest strings to `TEXT ref` extension calls. The builder fails loudly if a record still does not fit.
- **Display.** MM2's text window shows the strings through MM2's own text path (rules7 ops 01-06 -> `A4-23868`, the engine's `event-text`). In remaster mode the same text goes to the log panel. Upper case is kept as MM1 has it.

## 4. Monsters, items, spells, treasure, XP, economy

### 4.1 Monster record conversion (MM1 32 B -> MM2 26 B)

| MM2 byte | From MM1 | Rule |
|---|---|---|
| 0x00 name | +0x00 (15 B) | first 14 bytes, each `| 0x80` (copied at load) |
| 0x0E HP code | +0x11 default HP (MM1 rolls d8 + it, `movemond`) | nearest code to `s_hp(band) * (hp + 4.5)`, where `s_hp` is the calibrated factor |
| 0x0F XP code | +0x16 XP | nearest code to `s_xp(band) * xp` |
| 0x10 treasure | +0x18 loot | MM2 reward pack bits from MM1's loot flags (gold / gems / items), integer table |
| 0x11 group attack | +0x1C special ability | MM1's 32 abilities -> MM2's 32 group verbs, integer table (nearest effect); none -> 0 |
| 0x12 single attack | +0x1B touch effect (bit 7 = a no-op that costs one draw in MM1) | MM1's 25 touch handlers -> MM2's 30 effects; bit 7 -> 0 |
| 0x13 reinforcements / flee | +0x0F count, +0x10 flee threshold | count -> low nibble; flee tier from the threshold |
| 0x14 | +0x14 attacks, +0x1E low nibble uses | **corrected (R4):** low nibble + 1 = attacks per round, high nibble + 1 = ability uses (game-rules 10.1); +0x1D (ability chance %) goes to the chance tier of 0x11 |
| 0x15 picture | +0x1F imgNum | **the reviewed art table** (section 6); unreviewed -> MM2 picture with fallback flag (EGA portrait drawn) |
| 0x16 AC | +0x12 | `s_ac(band) * ac` -> code |
| 0x17 damage | +0x13 max damage | `s_dmg(band) * maxDamage` -> code (capped 250); **corrected (R4):** MM2 does have several attacks a round (byte 0x14), so attacks are not folded into the die |
| 0x18 initiative | +0x15 speed | `s_spd(band) * speed` -> code |
| 0x19 resistances | +0x19 / +0x1A | bit map (integer table) |

The `s_*` factors come from calibration (4.5). Before calibration they are 1.

### 4.2 Items, spells

See 1.4. One more rule: an MM1 item with a spell use power maps through the 94 -> 96 table. When MM2 has no equivalent spell, the item gets a stat-boost power, or none (graded in the table).

### 4.3 Treasure, XP and economy

These are MM2's rules throughout. They are calibrated through what the content controls:

- monster XP codes and tier placement (kill reward and treasure are keyed on the record index);
- `0x2A` chest contents from handlers (amounts scaled by the per-area gold factor);
- the town price rows the builder writes.

### 4.4 Probe: where the two scales stand (numbers only)

`tools/mm1-on-mm2/probes/world-probe.ts` (d). Medians per MM1 band / MM2 tier (index >> 4). Bands 10 and 12 are small special groups, so their medians are noisy.

| Band / tier | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MM1 HP field (+ d8 at spawn) | 1 | 8 | 16 | 28 | 40 | 40 | 50 | 70 | 70 | 130 | 30 | 200 | 80 |
| MM2 HP | 6 | 12 | 25 | 40 | 50 | 60 | 70 | 90 | 120 | 200 | 200 | 300 | 500 |
| MM1 AC | 3 | 4 | 5 | 6 | 7 | 7 | 8 | 10 | 12 | 13 | 6 | 12 | 11 |
| MM2 AC | 5 | 6 | 7 | 8 | 10 | 13 | 16 | 17 | 20 | 22 | 24 | 24 | 40 |
| MM1 max damage | 4 | 6 | 8 | 10 | 10 | 8 | 12 | 12 | 15 | 40 | 10 | 50 | 12 |
| MM1 attacks | 1 | 2 | 2 | 2 | 3 | 3 | 2 | 2 | 3 | 3 | 2 | 2 | 3 |
| MM2 damage | 6 | 8 | 8 | 15 | 15 | 30 | 30 | 30 | 30 | 40 | 50 | 70 | 50 |
| MM1 speed | 12 | 11 | 14 | 14 | 15 | 14 | 14 | 14 | 18 | 20 | 15 | 20 | 15 |
| MM2 initiative | 15 | 16 | 17 | 18 | 20 | 19 | 20 | 23 | 23 | 23 | 40 | 40 | 50 |
| MM1 XP | 75 | 100 | 200 | 400 | 700 | 900 | 3000 | 5000 | 10000 | 20000 | 500 | 12000 | 5000 |
| MM2 XP | 200 | 300 | 600 | 800 | 1100 | 2100 | 3200 | 6000 | 9000 | 20000 | 30000 | 70000 | 230000 |

Encodability of MM1 values in MM2's packed codes:

| Field | Exact | Max relative error | Zero values (MM2 minimum is 1) |
|---|---|---|---|
| HP | 180 / 189 non-zero | 6.7% | 6 |
| XP | 182 / 195 | 8.6% | - |
| AC | 191 / 191 non-zero | 0% | 4 |
| damage | 194 / 195 | 8.6% | - |
| speed | 193 / 195 | 8.6% | - |

The packing is not the problem. The scale is: MM2's tiers sit about 1.2x to 3x above MM1's bands in HP, AC and damage. This matches the UI design's finding that same-named monsters sit higher in MM2. MM1's multiple attacks fold into one MM2 damage roll. These are static numbers only. Whether MM2's own melee and saves cancel part of the gap is exactly what 4.5 measures.

### 4.5 The balance calibration method

The target, per MM1 area *a* (a screen, or a group of screens with one encounter band): fights in *a* under MM2 rules should feel as they did under MM1 rules.

- **Reference parties.**
  - MM1: six characters, one of each MM1 class, at the area's intended level `L_a`. `L_a` comes from the area's band range: `getod(0x21)`, `getod(0x2F)` and MM1's own formula, giving the party level at which the area's typical draw is the band median. Gear: the best items of MM1's town stock and the area's treasure tables at that point (integer recipe).
  - MM2: six MM2 characters (K, P, A, C, S, R by default; a variant with N and B) at the MM2 level of equal **progress**. That level is the one whose XP-to-next ratio matches MM1's: both curves agree to level 8 (study probe 1.2b), then MM2's table. Gear: the converted items of the same recipe (`itemId`).
- **Sampling.** N = 400 encounters per area per side (fixed seeds).
  - MM1: `encGen` + `combatInit` + `CombatLoop` (`tools/mm1/round.ts`; harness-verified).
  - MM2: §10.1 generation on the built attrib bytes and the converted monsters, then `battleRound` / `roundLoop` (`tools/mm2/remake/round.ts`).
  - Both are driven by one scripted **policy**: fighters attack the front monster; casters cast the strongest affordable damage spell, then heal when a member's HP is under 40%; no running. The policy is the same in kind, written per title against each title's command set. **As built (R5b, `balance/policy.ts`):** one title-blind decision per round from its opening state: run when the standing members' HP is under 25% of the party's maximum; heal members under 40% (lowest first, strongest affordable heal); cast the affordable damage spell with the largest expected damage when the fight is hard (monsters >= standing members, or the party under 60% HP); else attack. Spells that must be aimed past the melee line are left out on both sides (R5b note).
- **Metrics** per fight: win (party alive, monsters gone), rounds, party HP lost as a fraction of max, members down, spell points spent, XP and gold gained as a fraction of XP-to-next / of the area's typical shop prices.
- **Fit.**
  - Unknowns: per-band factors `s_hp, s_ac, s_dmg, s_spd, s_xp` (5 x 13), plus per-area attrib knobs (tier floor / ceiling, monster limit, wander rate +0x09). **R5f:** plus the tier-base shift and a level cap on the monster limit (hook H8), R5f note. **R5c:** scored over a level grid, knobs only as loose bounds around MM1's own bytes (limit never below 8) so MM2's own scaling to the party (game-rules 10.1) is kept, and the difficulty byte A4-31150 as a fit output (R5c note).
  - Objective: the weighted squared difference of the metric means (win rate x 4, HP lost x 2, rounds x 1, XP / gold pace x 1) summed over areas.
  - Method: coordinate descent over the encodable code values (the codes are discrete), bands from low to high. Per-area knobs are fitted after the band factors, so one monster record serves every area it appears in.
  - Stop when every area's win rate is within 5 points and HP lost within 10% of MM1's, or after a fixed budget.
- **Output.** `tools/mm1-on-mm2/tables/balance.json`, committed, integers only:
  - factors in percent per band;
  - knob values per area;
  - the fit report's metrics (aggregates, no retail values).

  A test re-runs a small sample and checks the committed table is still a local fit.
- **Wandering timing.** MM2 rolls only after non-moving commands (§20.2), so MM1's per-step wandering fights mostly vanish. The fit measures *fights per explored square* on both sides with a scripted walk over each area's open cells, and compensates through +0x09 and, if needed, by flagging extra no-triplet event cells (each fights once). Which compensation is used is a fit output, reported per area.

## 5. Characters

- **MM2's system, unchanged:** MM2's creation (front end OVL+0x277E, harness), 8 classes, skills (the +0x50 nibbles), spells (guild and temple purchase), training (§5.4, halls).
- **Start.** A new game opens MM2's front end. After creation the party starts in MM1's Sorpigal (screen 0) at the town start square, through MM2's `newGameState(world, seed, { screen: 0, x, y })`. The MM2 roster file is not used. The mode starts with an empty roster, and MM2's hirelings (roster 24..47) are not loaded (question 4).
- **Services by town** (MM1 towns 0..4 = MM2 table rows 0..4; builder-written rows):
  - **Inn** (selector 1): MM1's inn cells. MM2 inn rules: home town, roster save.
  - **Training** (selector 2): MM1's training cells. ~~MM2 halls have per-row level limits~~ **Corrected (R4):** MM2's halls have no level limit (eligibility is XP only, game-rules 17.2); the rows (cost multiplier / divisor / class die) are kept. A per-area level ceiling would need a new rule (R5 balance, if wanted).
  - **Temple** (selector 4): MM1's temple cells; MM2 prices by row rate (calibrated); the three clerical spells per town come from MM2's table, reassigned per row in MM1's town order.
  - **Tavern** (selector 3): MM1's tavern and food cells (two triplets, one selector).
  - **Blacksmith** (selector 6): MM1's general store cells; stock from MM1's lists (1.4).
  - **Mage guild** (selector 5): **invented placement.** MM1 has no guild, but MM2's Sorcerers and Archers buy spells there. Proposed: a guild door on one unused square next to each MM1 inn. The script and its text are written by this project, in its own words, committed, and marked as invented. Membership follows MM2's rule (+0x79 town bit), sold by the guild itself (question 2).
  - **Secondary skills** (Mountaineering, Pathfinding, swimming and the others MM2 teaches through event scripts): **invented placement** of MM2's own skill sales (op 0x18 masked writes to +0x50, MM2 prices). Needed if overland option A is chosen, since without them class 1 and 3 terrain never opens (question 2).
- **Level ranges per area** come from 4.5's `L_a`. They are shown to the player only through the training-hall limits, as in MM2.

## 6. Art table

Per decision 4: nothing draws with MM2 art until the user has reviewed the row.

> **As built (R6, 2026-12-05; see the R6 note in section 8):** the table is `tools/mm1-on-mm2/tables/art.ts` (integers and booleans, no string
> literal), not `art-map.json`; rows are MM1 monster pictures and the world's five area kinds (walls and land), not WALLPIX entries; candidates are ranked by
> structure (monster numbers and abilities converted with R4's own rule; area families by the world's area type and the user files' clip layouts), not by
> name; the sheet is `build/m1m2-art/index.html`; picks go back with `art-apply.ts`. Signs and sounds have no rows yet (open). The text below is the design.

**Table shape.** `tools/mm1-on-mm2/tables/art-map.json`, committed. It **extends** the UI design's `tools/mm-classic/maps/mm1-to-mm2-art.json` (section 5.4 there), and both modes share one reviewed table:

```json
{
  "v": 1,
  "fingerprint": { "mm1": { "MONPIX.DTA": 0, "WALLPIX.DTA": 0 }, "mm2": { "anm": 72, "sheets": 0 } },
  "monsters": { "<mm1ImgNum 0..75>": { "picture": 0, "grade": "strong|weak|none|reviewed", "fallback": false } },
  "walls":    { "<wallpixEntry 0..17>": { "sheet": 0, "family": 0, "grade": "...", "fallback": false } },
  "biomes":   { "<wallpixEntry 6..13>": { "terrain": 0, "grade": "...", "fallback": false } },
  "signs":    { "<mm1 picture ref: treaspix/loadcas arg>": { "sign": 0, "grade": "...", "fallback": true } },
  "sounds":   { "<mm1 noise/dosound id>": { "sound": 0, "grade": "..." } }
}
```

- Every value is an integer index or a grade. The fingerprint holds file sizes and counts only. No names, no pixels, no palettes, no hashes of retail content.
- `fallback: true` = draw MM1's EGA picture.
- `reviewed` = a human chose the row by eye. The generator keeps reviewed rows and reports drift.
- Sounds are not art, but they need the same review and use the same table.

**Candidates.** `tools/mm1-on-mm2/art-candidates.ts` re-derives the candidates from the user's files with the UI design's 5.2 method:

- name match for monsters (counts only printed: 38 strong, 22 weak and 9 none of the 69 portraits in use, per that study);
- the role mapping of 5.3 for walls;
- biome to terrain class for the overland.

**Review sheet.** `npm run m1m2:art-review` writes `build/m1m2-art-review/index.html` (gitignored) from the user's files. Per row:

- MM1's EGA picture (decoded at generation time);
- the candidate MM2 picture: first `.anm` frame or sheet clip;
- two alternatives;
- the grade;
- a select box.

"Save" writes a small integer JSON the user copies into `art-map.json`, or a `--accept build/...json` flag merges it. The sheet is never committed.

**Use.** `ArtPack` lookups go through the table. A row that is not `reviewed` draws the EGA fallback (decision 4), with a status line ("MM2 art: n of m rows reviewed").

## 7. Engine wiring

### 7.1 World builder, not a new engine

```
tools/mm1-on-mm2/
  world.ts            buildWorld(mm1Files, mm2Files) -> Mm2World (+ ext): map, attrib, monsters, items, evf buffers; image patches
  translate/          decode, lift, emit, overrides.ts, bridge.ts
  ext.ts              the extension-call host (state: quest shadow, screen scratch; ops of 2.6)
  tables/             screen/item/monster/spell/sound maps, balance.json, art-map.json (integers)
  shell-entry.ts      the `mm1-on-mm2` registry entry (detect both file sets; load = buildWorld)
  probes/             this round's probes
  __tests__/          world, walk parity, translator, diff, guard
```

`Mm2World` is a bag of byte buffers (`engine.ts:50`). `buildWorld` fills it:

| Field | Built from |
|---|---|
| `img` | MM2's data image, copied and patched: area-type ranges, service rows 0..4, hall rows, the screen-41..44 terrain table |
| `map` | MAZEDATA (+ overland terrain conversion) |
| `attribRaw` | 1.1 |
| `monstersRaw` | 4.1 |
| `itemsRaw` | 1.4 |
| `evf` | the translated event file in `event.dat` layout |
| `spellsRaw`, `exe`, `strdat`, `globe` | MM2's own |
| `rosterRaw` | an empty roster |

MM2's engine then runs unchanged: map loader, main loop, interpreter, battles, services, front end.

**MM2 behaviour tied to screen numbers** must be checked against MM1's content (TODO `m1m2-mm2-screen-census`):

- the rest's era return to screen 0;
- graphics set 10's water monsters `0xE1+`;
- screens 41..44's terrain table;
- service 7's skill take-back on screen 0;
- selector 254 on screen 23.

The builder neutralises each one by data where it can: era always present, the 41..44 table never read (indoor screens). Set 10 is used on the 7 water sectors (R1, for Walk on Water); see the census in the R1 note (section 8).

### 7.2 Hooks needed in `tools/mm2/remake/engine.ts`

All are optional and additive, with no behaviour change when absent. To be made only with the user's approval and after the MM2 agent is done.

| Hook | What | Why |
|---|---|---|
| H1 `world.ext?.call(id, ctx)` | in the event `io.onCall`: `name === 'sound' && args[0] >= 0x80` -> the extension host (instead of an `event-sound`) | extension opcodes (2.6). **Done (R2)**: `Mm2WorldExt.call(id, Mm2ExtCtx)`; ctx = memory, state, screen, key (the engine's replayed wait), goto, log (`event-ext` event). MM2's own event.dat uses sound ids 0, 1 and 9 only (census) |
| H2 `ext` state in `Mm2State` (opaque, saved and restored with the game) | quest shadow, screen scratch, translator version | saves (7.3). **Done (R2)**: `Mm2WorldExt.initState()` at a new game, `Mm2State.ext`, snapshot with the event wait (`EvWait.extSnap`, restored before each replay), save / restore (b64; a save without it gets a fresh state); H4 now passes the state |
| H3 `world.ext?.castAllowed(ctx)` before a cast | anti-magic cells (MM1 page-1 bit 0x02) | **not needed** (R1 correction: MM2's collision bit 0x02 is already an antimagic flag, 1.1) |
| H4 `world.ext?.onScreen(screen)` after every map load | refill the screen scratch from the overlay | per-visit overlay data. **Done (R1)**: `Mm2World.ext.onScreen`, called at the end of `enterScreen` and after the map loader in a goto |
| H5 `world.ext?.blocked({ screen, x, y, dir, back })` (R1) | the solid edge: overland borders / gates and MM1's step-back rule | **Done (R1)**: in `movement`, before the harnessed step; forward it refuses only when the harnessed passability CODE+0x9424 would pass, back it refuses always; the refusal is MM2's own wall bump (sound 1 on a forward step) |

| H7 `world.ext?.trainHp(gain, state)` (R5e) | the player's HP-per-level setting (`m1m2-hp-option`) | **Done (R5e)**: after a Hall of Training's `train` (rules.ts, harness) raised a member a level (the service's next key, and the debug `train` command), the HP it added goes to the hook and the engine moves +0x5E / +0x60 / +0x74 by the difference; see the R5e note |
| H6 `world.xitems` (R4b) | item records past 256 (the item page) | **Done (R4b)**: `Mm2World.xitems = { raw, keys, names }`; records 256 + k selected by an item's (id, flags) pair at every items.dat record read (TS ports through rules-mem `itemRecAt`, the interpreter through cpu.ts `ITEM_SITES`); see the R4b note |
| H8 `world.ext?.encounterLimit(limit, level, state)` (R5f) | the encounter's monster limit by party level (`m1m2-balance-low`) | **Done (R5f)**: around each run of MM2's generator (rules2 `encounter`: the prompt's preview, its replays and the real run), the map's limit A4-22032 is lowered to the hook's value (never raised, at least 1; `level` = the highest member's +0x71) and restored after; only the budget CODE+0x12072 reads the byte. See the R5f note |
| H9 `world.ext?.afterFront(mem, snap)` (R8) | the start kit (`m1m2-start-kit`) | **Done (R8)**: after every replay of a front-end screen (front.ts `playFront`, from the screen's start `snap`) and before its host calls are acted on (the roster save among them); this mode gives a record that was empty at the screen's start and holds a character now the kit's gold. See the R8 note |

Approved by the user (2026-12-05): H1-H4, made only when a round needs them. R1 added H4 and H5; R2 added H1 and H2. H6 (R4b) on the user's decision
to extend the item table, accepting an optional wider-id path in MM2's rule files and interpreter used only by this mode. H7 (R5e) on the user's decision to offer reduced HP growth as a player setting; the hall rates need no hook (the world's data image). H8 (R5f) under the
R5f brief (a new optional hook allowed when clearly needed and additive): no world byte can vary the monster limit with the party's level; the tier-base
shift of the same round needs no hook (the world's data image). Approved by the user 2026-12-06, with the tier-base shift (difficulty 2 kept on the menu; difficulty levels then differ by party power only).

MM2's rule files are untouched. MM2's existing tests, unchanged, are the proof that the hooks change nothing when absent.

### 7.3 Shell entry and saves

- **Entry `mm1-on-mm2`** (`tools/mm1-on-mm2/shell-entry.ts`, one line in `tools/remake/engines.ts`, R1, dev). It needs **both** file sets: MM1 DOS (`MM1_REQUIRED` sizes plus the overlays) and MM2 Amiga (`REQUIRED` of `engine.ts`).
  - R1 uses `dataDirs: ['', 'mm1-on-mm2']`: the data root itself (MM1 under `mm1/dosega/` or `mm1/`, MM2 under `mm2/amiga/data/` or `mm2/`), or a combined `data/mm1-on-mm2/` with `mm1/` and `mm2/` links. The shell's second-directory access (UI design 7.2b `joinDirs`) can replace this later.
  - The R1 view is MM1's own EGA walker picture driven by the MM2 engine's pose (`view.ts`); no MM2 art before the art review (R6).
- The launcher labels it **"Might and Magic I on the MM2 engine (non-canonical, rebalanced)"**.
- **Saves** are MM2's save plus `ext` (H2) plus a world fingerprint:
  - both file sets' sizes;
  - the translator version;
  - the hashes of the committed tables (not of retail data).

  A save from another translator version loads only when the event file's handler layout is unchanged. Otherwise the save is refused with a clear message, because event records are rebuilt at load.

### 7.4 Coverage grades

The entry's `coverage()` rows separate four things:

| What | Grade |
|---|---|
| MM2's rules | their own grades (harness) |
| The world builder's conversions | `code` |
| Translated events | per handler: `translated-equal` / `translated-masked` / `override` / `fallback` / `untested`, from the diff check |
| Calibration | `fit`, with the report |

The view's debug HUD shows "non-canonical" on every screen of the mode.

## 8. Phased plan

Each round ends with tests green (`npx vitest run tools/mm1-on-mm2 --maxWorkers=2`), `npx tsc --noEmit -p .` clean, and a short note in this page.

| Round | Deliverable | Tests |
|---|---|---|
| **R0** (this) | design, probes (`helper_census.py`, `world-probe.ts`), TODO | - |
| **R1 World** (done 2026-12-05; note below) | `world.ts`: map buffer, attrib from `getod` bytes, area-type range patch, neighbours / edges, entry squares, door locks, overland conversion (option per question 1), empty event file; `shell-entry.ts` dev-only; MM2 monsters / items untouched | every screen loads through `mapLoader` (rules13) on the built world; **walk parity**: for all indoor screens x 256 cells x 4 facings, MM2's passability (rules10 0x9424) on the built world equals MM1's harnessed `Step` blocked / open, with the door-lock difference listed; edges: every MM1 edge crossing (yplus / xplus / ymin / xmin) lands where MM2's border test lands; null controls: a swapped neighbour, a wrong area range; the screen-number census (`m1m2-mm2-screen-census`) |
| **R2 Translator core** (done 2026-12-05; note below) | `x86-decode.ts` (checked against `x86.ts`), lifter for the top idioms (text, key, Y / N, teleport, same-screen move, random fight, erase, services, statue), emitter, event-file builder, text conversion, the bridge, the diff harness | decoder vs `x86.ts` on every census instruction; diff check on the 298 text / flag / sound + 101 teleport + 195 encounter + 30 service handlers; null controls (2.4) |
| **R3 Translator full** (done 2026-12-05 except the open list; note below) | fields and quest shadow, screen scratch, party loops, register-computed teleports, fixed fights, chest contents, item give / take, custom miss paths, extension host (H1, H2, H4 behind a local wrapper until the hooks land), `X86_GATE`, `X86_RUN` fallback, overrides for the rest; the ending and the Gates cell | diff check on all 611 handlers, a grade table; the gate guard (no stored integer in the word ranges; no test reaches a match address); record budget check per screen |
| **R4 Content** | monsters (4.1, factors 1), items (permutation + merge), spell / sound / effect tables, service rows, hall rows, invented guild / skill scripts (own text), new game in Sorpigal through MM2's front end | table round-trips (every MM1 record lands in an MM2 record of the right class / tier); a new game walks Sorpigal and fights; saves round-trip with `ext` |
| **R5 Balance** (done 2026-12-05, tolerance reported not met; notes below: R5, R5b, R5c, R5d, R5e, R5f) | policy drivers for both titles' battle loops, the sampler, the fit, `balance.json` (**corrected:** `tables/balance.ts`), a report page section | the committed table is a local fit on a small resample; per-area metrics within the tolerance listed in 4.5 or reported |
| **R6 Art** (done 2026-12-05; note below) | candidates generator, review sheet into `build/`, the reviewed-row gate in the art pack (shared with `mm1-remaster-mm2-art`) | table shape and no-names guard; unreviewed rows draw EGA; generator drift test |
| **R7 Play audit** | end-to-end in the shell (both file sets): start, towns, a cave, the overland, a gate (wrong path only), the ending; coverage rows | audit notes, fixes |

### R1 note (2026-12-05)

Built: `tools/mm1-on-mm2/world.ts` (`buildWorld`: map, attrib, area ranges, town starts, exits, entry squares, door locks, special cells, hybrid overland, solid / back-solid faces, empty event file), `tables/overland.ts` (integers), `reach.ts` + `reach-report.ts`, `shell-entry.ts` + `view.ts`, `node-files.ts`, hooks H4 / H5 in the MM2 engine. Tests `tools/mm1-on-mm2/__tests__/world.test.ts` (skip without both titles' files), all against the user's files:

- all 60 screens load through MM2's map loader (rules13) with the built attrib, area type, overland flag and entry square;
- indoor walk parity: 35 screens x 256 squares x 4 facings x forward / back = 71,680 steps, MM2's passability (rules10) plus the hook vs MM1's `Step` (harness): 0 differences; null control (MM1's step with the door layer ignored) differs;
- overland, no skill: 40,960 steps, 0 differences; with each skill set the report's step model equals MM2's rule plus hook on every face, no solid face ever opens, all 7,316 terrain faces open with all three skills;
- edges: 459 MM1 edge crossings land where MM2's border test (stepForward's goto) lands; one per overland sector also through the engine; null control (a swapped neighbour) differs;
- doors (899 faces equal; null control: no door fix), special cells, the back-solid hook through the engine (and the same step taken without the hook), the reachability invariant, the shell entry's detection under one root.

MM2 screen census (`m1m2-mm2-screen-census`): screens 41..44's set table (MM1 41..44 are indoor: never read); the era (+0x0F = the present on every screen); Town Portal to 0..4 and the Fly table (MM2 screens; refused by bit 0x40 in R1); the home town A4-31148 and the town start tables (patched with MM1's inn exits); training / hall tables by screen < 10 and services per town (R4); selector 254 on screen 23 and service 7 on screen 0 (event-only: inert until R2 places events); set-10 water monsters 0xE1+ (on the 7 water sectors: MM2's wandering there only on water cells, to calibrate in R5); era-travel service 207 (never placed).

Open after R1 (kept): the wandering-on-water behaviour of set 10 vs MM1 (R5), `pp1`'s unresolved exit (self), the castle / dungeon area-type split (an art choice), the user's review of the 8 gated regions.

### R2 note (2026-12-05)

Built (`tools/mm1-on-mm2/translate/`, `ext.ts`, hooks H1 / H2; evidence grade `code`, every translated handler checked by the differential harness):

- `x86-decode.ts`: a static decoder for the opcode forms `tools/mm1/x86.ts` runs. It is checked against the interpreter in two ways:
  - one step of `x86.ts` on every instruction the static walk reaches from every non-gate handler gives the same length;
  - every differential run executes with the overlay code handed to `x86.ts` as instructions cut at our lengths, and `x86.ts` throws if its own length differs.
- `lift.ts`: a path-forking symbolic executor that starts at the handler entry with the dispatcher's state (BX = 2 x index, DI = handler, two return addresses).
  - Values are bytes: a constant, a 256-entry function of one input, half of a party-member pointer, half of a return address, or unknown.
  - Inputs:
    - a key (`wait_`);
    - a draw (`random`, 1..n);
    - the party size;
    - a screen-scratch byte: an overlay data byte that some handler of the overlay writes (other overlay bytes are constants of the user's file);
    - a member's quest byte, +0x6D..+0x7D.
  - A branch on an input splits that input's domain. A value that must be constant (a text pointer, a `loadnext` key, a square) forks once per value.
  - A key wait reached again with only text or sound since is a retry; MM2's key loops do the same.
  - A read of the facing or the square re-lifts the handler once per (cell, facing) of its dispatcher entries.
  - Helpers are atoms:
    - text: `stanp`, `stanp2`, `ph2`, `ptext`, and `ph2one` with a constant character;
    - sound, `wait_`, `random`, `erase`;
    - `encountr`, `loadnext`, `draw`, `wait1`, `inwait`;
    - the services.
  - The dispatcher passes the handler's AL to `inwait` as a pending command. A handler that leaves a constant command (a back step and the like) is refused (13 handlers, R3).
- IR: a tree of nodes `{effects, end}`.
  - Effects: text, load, sound, erase, scratch write, quest write.
  - Ends: end, goto (screen and square), move, fight, service, retry, or a test of one input against a set of values.
- `emit.ts`: native opcodes plus extension calls.
  - Native opcodes:
    - 01, 07, and 09 when a key's accepted set is exactly Y / N;
    - 0C, and 0E for the services (training 2, tavern / food 3, temple 4, blacksmith 6, inn 1);
    - 0F, and 10 / 11 (the skips count **tokens**, not bytes);
    - 13: a random fight with ten zero bytes, which is MM2's no-triplet fight;
    - 14: end and clear the cell bit, used when the path ends with `erase`;
    - 1B, 1C.
  - Extension calls `0D x`:
    - KEY: an accepted set with codes;
    - STORE / TEST: a value kept across opcodes that change the condition byte;
    - LOAD: the party size;
    - ODGET / ODSET, QGET / QSET;
    - ERASE before a terminal;
    - GOTO for a square byte of 0xFF;
    - RAND for n = 255;
    - LOG.
  - Dry passes choose the registers, and nothing a failed emit added stays in the record.
  - Every build checks the user's MM2 skip table (A4-27848, words) against the emitter's token lengths.
- `events.ts`: one record per screen.
  - Each record holds the first dispatcher entry per cell. MM1 facing masks become MM2 facing bits: N 0x80, E 0x40, S 0x20, W 0x10. A specialised handler gets one triplet per (cell, facing).
  - Identical scripts are shared.
  - Strings are copied from the user's overlays at load and never committed: CR -> `@`, bit 7 cleared, `@` and non-printables -> `?`, NUL -> 0xFF.
  - Records are at most 0x8AC bytes. The largest is 1,373; the over-budget demotion never fired.
  - Cells with a dispatcher entry keep page-1 bit 0x80 (814 cells).
  - An untranslated handler's script is `LOG; 0F`: no effect and a log line, and no random fight.
- `ext.ts`: the extension host and its state:
  - 16 registers;
  - a quest shadow of 48 roster records x 17 bytes;
  - the screen scratch, refilled from the user's overlay by H4 on a screen change.
- `diff.ts`: the differential harness.
  - MM1 side: the game's dispatcher CS:0xF4A1 runs on `x86.ts` with the user's MM.EXE and overlay.
    - Helpers are stubbed: text is logged as MM2 would show it, keys and draws come from the script, and `erase` is logged.
    - The run stops at the terminal helpers.
  - MM2 side: rules7 `cellEvents` runs on a state from the MM2 engine (`newGameState` on the built world) with the world's extension table. The LCG seed A4-24802 is set before each draw, so MM2's own `randRange` returns the stream's value.
  - Bridge: party size; quest bytes <-> quest shadow, by roster index; overlay data <-> scratch; square; facing.
  - Compared: texts in order; the end (nothing / pending command / goto with square / fight / service); the cell bit; the scratch; the quest bytes; keys and draws consumed.
  - Scenarios: one per tree path, with a representative input per domain, at every dispatcher entry of the handler.

Results on the user's files (609 handlers in 54 overlays; DEMON has no table):

| | handlers |
|---|---|
| translated, differential `same` | 304 (645 runs, 0 `diff`) |
| untranslated (no effect + log) | 294 |
| gate: never lifted. The 8 listed handlers, plus 3 that touch the word ranges and are refused at the guard (the letter squares) | 11 |

By overlay: 2 overlays are fully `same` (AREAD3, UDRAG2), 51 are partial, and 1 has no translated handler (AREAE2).

Refusal reasons (294 handlers):

| Reason | Handlers | Notes |
|---|---|---|
| fixed fights | 157 | R3: the monster tables |
| member fields other than the quest bytes | 48 | gold +0x39, gems +0x31, HP, condition +0x3F, ... |
| branches on a symbolic flag / condition | 26 | |
| pending `inwait` command | 13 | |
| path budget | 15 | |
| helpers | 14 | `statue` 8, `mykbhit` 4, `pdec` 1, `getinfo` 1 |
| globals | 12 | |
| others | 9 | |

Gold, gems and food: no handler reaches them except through a party loop with 16- or 24-bit borrow chains, which the one-input value model does not carry. All of them are R3 (`m1m2-lift-full`).

Null controls: a skip off by one is caught in 17 handlers; two strings swapped per screen are caught in 91. Tests are in `tools/mm1-on-mm2/__tests__/translate.test.ts`: the synthetic goldens always run, and the retail parts skip without both titles' files.

Known divergences, accepted:

- A key that ends a handler and is an `inwait` movement command moves the party in MM1 but not in the translation. The harness feeds non-command keys.
- MM1 sounds are not mapped yet: the sound table is empty, so no `0D` sound is emitted.
- MM2's "any key" wait (07) waits for Space.

### R3 note (2026-12-05)

Coverage (the differential, 609 handlers): **R2 304 same / 294 untranslated / 11 gate -> R3 522 translated / 76 untranslated / 11 gate**, 0 `diff`. Of the
522, 521 are graded `same` by the differential over 3,352 scenario runs, and 1 (ASTRAL `f5EA`, the ending) is a code-read override (below) that the
differential cannot run. The 11 gate handlers run by reference (2.5) and are never lifted or diffed. Floor in the test: 515.

| R2 refusal class | R2 | R3 left | what closed it |
|---|---|---|---|
| fixed fights (`m1m2-fixed-fights`) | 157 | 0 | opcode 0x12 with provisional ids (`tables/monsters.ts`), the MM1 parameters in the FIGHT block |
| member fields, gold / gems / food (`m1m2-lift-fields`) | 48 | 1 | the field bridge (`tables/fields.ts`), expression values (`translate/expr.ts`), EVAL / FGET / FSET |
| flag branches | 26 | 13 | expression flags (CF / ZF / SF / OF as trees) and `ifx` nodes; dispatcher BX read per overlay |
| path budget, long branches, registers | 15 + 17 | 7 | if-conversion (state merging at the immediate post-dominator), swapped arms for a long skip, 256 registers, MULTI calls |
| pending command | 13 (21 counted with the new model) | 0 | all were the search key 0xD3: extension SEARCH sets A4-31052 = 0xFE, so MM2's own main-loop tail searches after the event |
| globals | 12 | 8 | DS:3BBA (the display loop byte) quiet; the chest bytes 3C78..3C7F mapped (CSET: the found buffer) |
| helpers | 14 | 14 | `pdec` no longer reached; `statue` 8, `mykbhit` 4, `getinfo` 2 stay |
| others (address forks 12, char prints 9, unknown written values 6, record budget 3, ...) | 9 | 33 | the `ph2` column model ended the Gates cell's print loop; most of the 33 were hidden behind earlier refusals in R2 |

Built:

- **Fixed fights.** `encountr` with the fight globals written (DS:3C19 flags, 3C1C level total, 3C1D count, 3C21 given, 3C29.. levels, 3C58.. types) emits
  FIGHT (MM1's parameters into the extension state) then MM2's 0x12 with ten slot ids, slot 10's id and its queued count. Ids are provisional:
  MM1 record index + 1 (index = (level - 1) * 16 + type - 1), injective so the differential reads the group back. The differential compares MM1's
  parameters (ids, count, flags, level total, the raw group), not the battle.
- **Value model.** A byte is a constant, a table over one input, or (new) an expression tree over several inputs (`expr.ts`, postfix integers run by
  `ext.ts` over the registers). A branch on a tree is an `ifx` node: the emitter writes EVAL + a skip; the differential solves each path's constraints by
  a seeded search over the inputs (hot constants first).
- **Field bridge.** MM1 member bytes map to the MM2 record of the same party slot (`tables/fields.ts`: integers `[MM1 offset, MM2 offset, transform]`,
  multi-byte numbers by value). Unmapped fields refuse (`field:<offset>`). Items and the condition byte are provisional (R4 permutes item ids).
- **If-conversion.** At a branch the lifter runs both arms speculatively to the branch's immediate post-dominator (computed over the handler's code);
  arms with only memory / field writes merge into one state with selected values `(a & -c) | (b & (c - 1))`. A merge whose value later reaches a
  constant operand is retried as a fork (`noMerge`).
- **Emitter.** Extension tables are paged (`0D F0+p` selects page p of 0x70 entries; the page is tracked per path); MULTI batches a run of entries into
  one call; INSET tests the condition byte in place; a too-long `yes` arm is swapped under the opposite skip.
- **Search and chest.** The chest bytes a handler writes go to the found buffer (opcode 0x2A's layout) and to a CHEST block; a pending 0xD3 becomes
  SEARCH (A4-31052 = 0xFE: MM2's main-loop tail, rules10 `loopTail`, runs the search).
- **Sound map** (`tables/sounds.ts`, integers, by role): `noises(0/1/2/3)` -> MM2 8 / 1 / 0 / 0, `dosound(1/2/4/5)` -> 2 / 9 / 7 / 9, title and victory
  tunes none.
- **Gates by reference** (`gate-run.ts`, `world.ts`): a gate cell's script is `XGATE; 11 n; <effects after a match>; 0F`. At run time XGATE runs the
  overlay's own dispatcher and handler on the MM1 interpreter over the user's files, with the bridged party and the screen scratch, feeding the player's
  keys (upper-cased, as `wait_`) one by one through the engine's key wait, and sets the condition byte to 1 only when the run reaches the handler's match
  (completion) address. The match addresses are the second of each `forbid` pair of `units_gates.py` (the first, one character matched, is forbidden to
  tests). The effects after a match are lifted from the match address where the overlay has one match path and the lift succeeds (AREAE3, AREAB4,
  RWL1, CAVE8: code, never run); otherwise a LOG entry (CAVE7's two paths, AREAB2's too-long arm, AREAD4's refused lift). Nothing about the answer is
  stored, printed or tested: tests run made-up non-letter keys and fail on any `forbid` address; a guard test checks that no word-range, match or
  forbid address appears as an integer in any extension table or as a byte pair in any script. DEMON stays outside (its overlay has no dispatcher; not run).
- **The ending.** ASTRAL `f5EA` is a code-read override: the stanp sound and texts in the game's order, extension ENDING, then the count-dependent text and
  MM1's `loadnext` to Sorpigal (8, 5). ENDING: per member, +0x7D bit 7 set -> counted; else bit 6 set -> XP award, +0x7D = 0xFF, counted; the rating
  (MM1's 24-bit sum of each member's bytes +0x10..+0x7D, +1 to the high byte per member with +0x7D != 0) is kept in the extension state.
  **XP scale rule:** MM1 awards 500,000 XP. MM1's training (CODE+0x2A92) asks 656,000 XP for level 11 of its slower class row (2000 * 2^7 + 2 * 200,000);
  the MM2 award keeps the same proportion of what MM2 asks for level 11 (`xpNeeded` CODE+0x20796, first row: table entry for level 10 + 0x2EE00), read
  from the user's MM2 image at run time: `award = floor(500,000 * need2(11) / 656,000)` (`ext.ts endingXp`).
- **The Gates cell** (AREAB1 `f534`): translated as MM1 has it, narrative only (text, the marked-party picture, a row of characters, a sound, a key).
- **Dispatcher BX** (correction to R2): some overlays reload BX (`mov bx, 0`) between the table read and `call di`; the lifter now reads the value from the
  overlay's own dispatcher instead of assuming 2 * index.

Accepted divergences (R3):

- A fixed fight: MM1's `encGen` tops the group up with random monsters while the level total is below the party's budget; MM2's 0x12 does not. The
  parameters stay in the FIGHT block for R4's conversion. Groups over 10 are MM2's slot 10 repeated (MM1's monsters 11..15 become copies of the 11th).
- Monster ids, item ids and the condition byte are provisional (R4).
- `noises(3)` (three tones) is one MM2 sound; MM2 has no victory or title tune for MM1's.
- The `ph2` column rule (column + string length, no line break) is a model shared by the lifter and the differential's stub (hyp, as ovr.py's FAST
  stub), not the real `ph2`.
- A gate's prompt and wrong-path texts are not shown (the by-reference run draws nothing; `m1m2-gate-text`); the effects after a match are code-read.
- The ending's rating number is computed but not shown (MM2 scripts print no numbers; R4 UI).
- The MM2 "any key" wait (07) waits for Space (R2).
- Unmapped member fields refuse.

Open (`TODO.md`): `statue` (8 handlers: MM1's statue screen), `mykbhit` (4), `getinfo` (2), CAVE8's digit echo (`many-values:char`, 9), address forks
over a computed table (9), flag branches on unmodelled flags (8), DEMON, gate texts, the ending's other cells (ASTRAL `f4DF` over the record budget).

### R4 note (2026-12-05)

Round R4 "content": MM1's monsters and items as MM2 records, the town services, the invented guild and skill squares, and the new game.

**Monsters (`m1m2-monsters`).** `tables/monsters.ts` + `content.ts`. MM2's random pick is record (tier - 1) * 16 + rand(1, 16) - 1 and MM1's index is
(level - 1) * 16 + type - 1, so tier = MM1 level and record = MM1 index (0..0xC2): wandering fights read the same bands with no table. MM1's missing slots
(tier 13 types 4..16, tier 14) hold copies of the level-10 monster of the same type (MM1 substitutes level 10). 0xE0 mirrors record 0 for opcode 0x12
(id 0 = empty). The water ids 0xE2..0xE6 hold MM1 level 1..5 type 1 (hyp placeholder). Conversion: HP code nearest 4.5 x MM1's hit dice; XP, AC,
damage die and speed nearest codes; byte 0x14 = attacks / uses (**correction** to 4.1: MM2 has several attacks a round); touch -> effect (25-entry
table, luck save where MM1 rolls one), ability -> verb (32-entry table; curse and blindness have no MM2 verb: 3 monsters lose their ability), undead and
missile bits, magic resistance and flee tiers, MM1's gems / gold loot bits. The picture stays MM2's (decision 4). Factor 1 (no calibration yet).
Fixed-fight top-up (MM1 `encountr` fills the group to the budget): **not translated**; a fixed fight is the handler's group (open `m1m2-fight-topup`).

**Items (`m1m2-items`).** `tables/items.ts` (generated by `gen-items.ts` from the user's MM.EXE, integers only) + `content.ts`. Each MM1 class goes in MM1
order into MM2's range of the same class. MM2's id is a byte and the game's own code (rules files, the routines run on the 68000 interpreter) reads the
record at A4-16126 + 20 * id: **a table beyond 256 records (the user's choice) cannot be reached without rule / engine changes** (since done: R4b note, the item page). Interim: the 21 overflow
items (R 2, B 9, D 7, C 3) are **folded** onto a sibling record of the same damage die (weapons) or class (armour) and carry their difference in MM2's
instance flags (enchantment = MM1's extra damage / AC difference; alignment tag; 0xFF = cursed). 17 folds lose only name and price, 3 a constant bonus,
1 a use power. All 256 MM1 ids map to distinct (id, flags) pairs, so the bridge is exact. Class masks: the ninja follows the robber, the barbarian the
knight. Bonus types by record offset (constant bonuses above 15 are clamped to MM2's nibble: 42 items); use powers: spells through a 94 -> 96 table
(matched by spell; 14 item spells have no MM2 equivalent and are dropped), stat boosts by selector (11 dropped). MM2's enchantment also adds to the stat
bonus (MM2's own rule). Weapons and armour without a bonus get 0x00 (0xF0 = not equippable, misc only). Loot rows are scaled to the ids MM1 fills and
the helm row is never picked.

**Bridge.** `tables/fields.ts` transform 2 (item: id plus the flags byte 12 bytes on) and 3 (condition bijection: MM1 0x10 poisoned -> 0x08, 0x08 ->
0x04, 0x04 -> 0x02, 0x02 blinded -> 0x01 cursed, 0x01 asleep -> 0x10; dead 0xC0 <-> 0x81, stone 0xA0 <-> 0x82). CSET writes the item's flags into the
found buffer. The differential stays at 521 `same` + 1 override (522 of 598 non-gate translated).

**Services (`m1m2-services`).** `town.ts`: blacksmith lists 1 / 2 = MM1 weapons, 3 = armour, 4 = misc (counts = MM1 charges); temple rate = MM1's heal
price ratio; food = MM1 per-member price x 6; halls kept (no level limits, see the correction in 5); Fly = MM1 sector of that letter / number; Nature's
Gate = MM1 overland arrivals; Town Portal unchanged. `translate/services.ts`: beside each inn (breadth first from the inn exit over MM1's refusals, first
squares with no dispatcher entry) a guild (500 gold from the pool, the town's bit on every member, then MM2's guild) and two teachers (mountaineering,
pathfinding: MM2's own skill-sale shape, 2000 gold), MM2 opcodes only, texts in the project's own words. MM1's translations keep priority in the record
budget. **Change (user, 2026-12-05):** the two teachers are in Sorpigal only, as MM2 sells these skills in its starting town only; the other towns keep a guild door (5 guilds + 2 teachers). Scripts must hold no 0xFF byte (segments are 0xFF-terminated). MM2's tavern rumours stay.

**New game (`m1m2-newgame`).** The roster is empty (no hirelings); the shell starts at MM2's front end (title, creation with the 8 classes, roster screen)
and Z sets out from Sorpigal's inn exit (A4-31148 = 0 on a fresh start = MM1 screen 0). The view hands front mode to MM2's original-mode surface (the
front end's own art: the user's choice of MM2's front end overrides decision 4 there only). Saves add `m1m2` = a fingerprint of the built buffers and
the builder version; another build refuses the save. No engine change this round.

Accepted divergences (R4): folded items share a name and price; MM2's loot rolls MM2-style enchantments (a pair no MM1 item has reads back as the id's
MM1 item); clamped bonuses; dropped spells / boosts / 3 abilities; monster pictures are MM2's of the slot; no fight top-up.

### R5 note (2026-12-05)

Round R5 "balance": a sampler for both titles' fights and a fit of the converted monsters and area bytes against MM1. **Correction to 4.5:** the output
is `tools/mm1-on-mm2/tables/balance.ts` (integers only, typed), not `balance.json`; `content.ts` and `world.ts` read it (`BuildOption.balance`,
default `BALANCE`; `IDENTITY` = factor 1, no knobs = R4's world).

**Sampler (`m1m2-balance-sim`).** `balance/party.ts`, `balance/sim.ts`.
- Parties: MM1 = the engine's new game (K, P, A, R, C, S), raised with MM1's own `levelUp` to level L and equipped through MM1's own equip keys; MM2 =
  K, P, A, C, S, R trained with MM2's `train` to the same L and equipped with `equipCommand`. Gear (both sides the same items, MM2's through `itemId`):
  per class, the best weapon / missile / armour / shield of the town shops open by L (towns 0 at L <= 2, 0/1/4 at L <= 5, 0/1/2/4 at L <= 8, all
  five above), no alignment-locked items. Same level number on both sides (the XP curves agree to 8, 4.5); the N / B variant and gold pace are not run.
- Fights: MM1 = `encGen` on the area's getod bytes, the greeting `Surprise` (keys Y, A), `combatInit`, `CombatLoop` with a policy key queue,
  `victory`; MM2 = the engine's `encounter` -> `prompt` attack -> `round` (every member `attack` the first target), the monster table and attrib bytes
  of the built world. **Policy: attack only, no casting, no running** (4.5 asked for casting and heals: not driven; open). MM2 fights stop at 100 rounds.
- Metrics: win, wipe, rounds, HP lost as a fraction of max (a member down counts all of their HP), members down, XP as a fraction of XP-to-next, the
  band of each monster met. Common random numbers: fight k of area a uses `fightSeed(a, k, salt)` on both sides and every candidate.
- `L_a` (**correction to 4.5**, which wanted the band median): the lowest level 1..20 at which MM1's policy party wins >= 80% of 60 fights. MM1's
  generator adapts to the party's level (`random(min(mod + highest / 2, getod 0x21))`), so towns and several early areas reach 80% at L = 1, and the
  hardest areas (doom, udrag3, demon, alamar, pp4, astral) never do and sit at L = 20 with MM1 winning 0.29..0.56.

**Fit (`m1m2-balance-fit`).** `balance/fit.ts`, run by hand (`npx tsx tools/mm1-on-mm2/balance/fit.ts --n 400 --nfit 80 --nlev 60 --sweeps 2
--write`, 13 min on this machine); report in `build/m1m2-balance/report.{txt,json}` (gitignored).
- Area loss = 4 dWin^2 + 2 dHpLost^2 + (dRounds / (MM1 rounds + 5))^2; tolerance |dWin| <= 0.05 and |dHpLost| <= 0.10 (absolute fractions).
- Band factors (percent; HP, damage, AC on the grid 20..400) by coordinate descent, 2 sweeps, each band scored on the areas where it is >= 3% of the
  monsters met, with a regulariser 0.01 n sum log2(f / 100)^2. A first run without it went to the grid's edges (HP 20%, damage 400%) for 10 / 55 areas
  in tolerance; the committed run keeps factors near 1 at a small cost (below).
- XP factor in closed form per band (MM1 XP pace / MM2 XP pace, 10..1000%, rounded to 5); speed factor kept at 100 (not fitted).
- Per-area knobs, each kept only if the area's loss drops by more than 0.002: monster limit +0x0A (40 areas), tier ceiling +0x0B (36), floor +0x0C (17).
- Committed band factors (HP / AC / damage / XP, MM1 level 1..12): 1: 100/100/115/105, 2: 40/100/100/175, 3: 70/100/100/350, 4: 60/100/250/935,
  5: 100/90/115/765, 6: 60/90/150/1000, 7: 115/100/130/1000, 8: 100/100/175/1000, 9: 115/90/150/1000, 10: 100/90/115/1000, 11-12: 100/100/100/1000.
  MM1 level 13 (records 0xC0..0xC2) has no row: factor 1.

**Wandering (`m1m2-set10-wandering`).** `balance/wander.ts`: a seeded random walk per screen (forward 0.75 when open, else a turn) from the entry
square, or from the square of largest reach when the entry's reach is under 16, until 95% of the reachable squares (or 600 idle actions). MM1 rolls 1 / n
per step, MM2 `rand(1, +0x09)` after a non-moving command off an event square, so +0x09 = round(n x turns off events / steps), clamped 1..255 (MM1's
byte kept when the walk has under 20 steps). Set-10 sectors roll only on water: the walk's land steps / n extra no-triplet event squares (each fights
once; `world.ts` `wanderCells` + `pickSpread`, `ScreenInfo.extraCells`) on 5 sectors (2..8 squares). The walk is a model (hyp), not a recorded play.

**Result** (400 fights a side per area, a fresh salt; win / HP lost / rounds):

| aggregate | before (factor 1, R4) | after |
|---|---|---|
| areas within tolerance | 7 / 55 | 6 / 55 |
| mean abs win difference | 0.22 | 0.09 |
| mean abs HP-lost difference | 0.17 | 0.14 |
| mean abs rounds difference | 3.8 | 1.9 |

| area | L | MM1 | before | after | in tol. |
|---|---|---|---|---|---|
| 0 sorpigal | 1 | 0.93 / 0.24 / 4.0 | 0.62 / 0.47 / 10.3 | 0.71 / 0.35 / 8.7 | n |
| 1 portsmit | 1 | 0.73 / 0.44 / 4.6 | 0.20 / 0.85 / 7.9 | 0.73 / 0.33 / 8.5 | n |
| 2 algary | 1 | 0.77 / 0.41 / 4.7 | 0.17 / 0.86 / 7.6 | 0.34 / 0.72 / 5.8 | n |
| 3 dusk | 18 | 0.85 / 0.45 / 4.0 | 0.80 / 0.35 / 6.8 | 0.86 / 0.39 / 6.6 | y |
| 4 erliquin | 1 | 0.75 / 0.42 / 4.6 | 0.22 / 0.85 / 8.3 | 0.71 / 0.34 / 8.9 | y |
| 5 cave1 | 4 | 0.71 / 0.50 / 5.4 | 0.14 / 0.86 / 12.2 | 0.66 / 0.39 / 11.4 | n |
| 6 cave2 | 1 | 0.76 / 0.43 / 4.6 | 0.22 / 0.85 / 8.4 | 0.63 / 0.47 / 6.2 | n |
| 7 cave3 | 9 | 0.85 / 0.42 / 4.7 | 0.62 / 0.46 / 12.7 | 0.90 / 0.22 / 4.4 | n |
| 8 cave4 | 9 | 0.86 / 0.41 / 4.5 | 0.65 / 0.44 / 10.5 | 0.85 / 0.27 / 5.0 | n |
| 9 cave5 | 9 | 0.75 / 0.54 / 4.7 | 0.69 / 0.49 / 8.2 | 0.87 / 0.26 / 5.0 | n |
| 10 cave6 | 8 | 0.72 / 0.56 / 6.0 | 0.68 / 0.49 / 8.2 | 0.81 / 0.40 / 6.0 | n |
| 11 cave7 | 15 | 0.78 / 0.58 / 5.1 | 0.62 / 0.52 / 8.8 | 0.73 / 0.42 / 8.1 | n |
| 12 cave8 | 9 | 0.76 / 0.50 / 5.1 | 0.84 / 0.32 / 8.1 | 0.89 / 0.26 / 5.3 | n |
| 13 cave9 | 17 | 0.83 / 0.51 / 4.4 | 0.73 / 0.45 / 8.1 | 0.79 / 0.46 / 7.5 | y |
| 14 areaa1 | 14 | 0.67 / 0.69 / 4.6 | 0.57 / 0.54 / 10.8 | 0.81 / 0.35 / 5.8 | n |
| 15 areaa2 | 15 | 0.71 / 0.63 / 4.7 | 0.73 / 0.47 / 8.1 | 0.72 / 0.49 / 6.7 | n |
| 16 areaa3 | 20 | 0.86 / 0.43 / 4.0 | 0.84 / 0.35 / 5.9 | 0.85 / 0.43 / 5.6 | y |
| 17 areaa4 | 18 | 0.83 / 0.47 / 3.7 | 0.78 / 0.37 / 7.1 | 0.74 / 0.45 / 7.0 | n |
| 18 areab1 | 9 | 0.86 / 0.45 / 4.6 | 0.63 / 0.46 / 12.7 | 0.80 / 0.30 / 6.7 | n |
| 19 areab2 | 1 | 0.73 / 0.44 / 4.3 | 0.20 / 0.84 / 7.2 | 0.60 / 0.48 / 6.7 | n |
| 20 areab3 | 9 | 0.98 / 0.25 / 3.8 | 0.73 / 0.44 / 7.8 | 0.92 / 0.16 / 4.7 | n |
| 21 areab4 | 19 | 0.92 / 0.41 / 4.0 | 0.72 / 0.48 / 8.6 | 0.85 / 0.26 / 6.5 | n |
| 22 areac1 | 1 | 0.76 / 0.41 / 4.2 | 0.22 / 0.84 / 7.2 | 0.75 / 0.31 / 7.6 | n |
| 23 areac2 | 9 | 0.99 / 0.25 / 3.8 | 0.70 / 0.44 / 8.5 | 0.87 / 0.18 / 4.2 | n |
| 24 areac3 | 1 | 0.81 / 0.39 / 4.3 | 0.23 / 0.86 / 7.7 | 0.69 / 0.35 / 9.4 | n |
| 25 areac4 | 14 | 0.92 / 0.54 / 4.7 | 0.56 / 0.61 / 10.0 | 0.78 / 0.36 / 6.9 | n |
| 26 aread1 | 14 | 0.91 / 0.50 / 4.6 | 0.69 / 0.50 / 9.1 | 0.83 / 0.35 / 5.1 | n |
| 27 aread2 | 15 | 0.79 / 0.59 / 5.0 | 0.71 / 0.48 / 9.2 | 0.78 / 0.40 / 6.8 | n |
| 28 aread3 | 12 | 0.81 / 0.47 / 5.0 | 0.85 / 0.30 / 7.7 | 0.61 / 0.54 / 6.8 | n |
| 29 aread4 | 9 | 0.88 / 0.44 / 4.5 | 0.61 / 0.50 / 11.4 | 0.81 / 0.31 / 5.0 | n |
| 30 areae1 | 14 | 0.74 / 0.63 / 4.6 | 0.76 / 0.43 / 8.5 | 0.72 / 0.48 / 6.6 | n |
| 31 areae2 | 14 | 0.90 / 0.47 / 4.5 | 0.69 / 0.53 / 8.8 | 0.78 / 0.42 / 6.7 | n |
| 32 areae3 | 11 | 0.70 / 0.59 / 5.0 | 0.62 / 0.57 / 9.2 | 0.80 / 0.36 / 5.9 | n |
| 33 areae4 | 14 | 0.89 / 0.47 / 4.2 | 0.68 / 0.51 / 9.0 | 0.80 / 0.34 / 6.6 | n |
| 34 doom | 20 | 0.52 / 0.72 / 4.8 | 0.78 / 0.43 / 5.3 | 0.64 / 0.48 / 6.2 | n |
| 35 blackrn | 9 | 0.98 / 0.24 / 4.0 | 0.74 / 0.43 / 7.5 | 0.88 / 0.20 / 5.3 | n |
| 36 blackrs | 9 | 0.98 / 0.24 / 3.9 | 0.71 / 0.44 / 8.6 | 0.91 / 0.17 / 4.7 | n |
| 37 qvl1 | 17 | 0.87 / 0.45 / 4.6 | 0.77 / 0.42 / 8.0 | 0.78 / 0.39 / 6.3 | n |
| 38 qvl2 | 19 | 0.76 / 0.53 / 4.4 | 0.77 / 0.47 / 9.0 | 0.62 / 0.49 / 7.6 | n |
| 39 rwl1 | 14 | 0.96 / 0.35 / 4.7 | 0.92 / 0.26 / 6.9 | 0.91 / 0.28 / 6.4 | y |
| 40 rwl2 | 9 | 0.68 / 0.59 / 4.9 | 0.64 / 0.51 / 8.8 | 0.72 / 0.44 / 7.2 | n |
| 41 enf1 | 14 | 0.91 / 0.45 / 4.5 | 0.72 / 0.46 / 9.0 | 0.88 / 0.25 / 4.3 | n |
| 42 enf2 | 19 | 0.72 / 0.54 / 4.3 | 0.78 / 0.45 / 7.9 | 0.86 / 0.32 / 5.8 | n |
| 43 whitew | 1 | 0.72 / 0.45 / 4.5 | 0.15 / 0.87 / 7.9 | 0.42 / 0.64 / 7.1 | n |
| 44 dragad | 14 | 0.91 / 0.46 / 4.6 | 0.70 / 0.53 / 9.8 | 0.90 / 0.21 / 4.6 | n |
| 45 udrag1 | 14 | 0.79 / 0.57 / 4.5 | 0.77 / 0.42 / 7.0 | 0.83 / 0.32 / 6.3 | n |
| 46 udrag2 | 18 | 0.81 / 0.49 / 4.1 | 0.77 / 0.41 / 7.9 | 0.73 / 0.45 / 7.0 | n |
| 47 udrag3 | 20 | 0.54 / 0.71 / 4.6 | 0.70 / 0.47 / 7.3 | 0.59 / 0.57 / 6.7 | n |
| 48 demon | 20 | 0.29 / 0.86 / 4.7 | 0.70 / 0.54 / 5.0 | 0.56 / 0.63 / 4.7 | n |
| 49 alamar | 20 | 0.55 / 0.66 / 4.6 | 0.79 / 0.41 / 6.4 | 0.79 / 0.45 / 5.6 | n |
| 50 pp1 | 17 | 0.81 / 0.49 / 4.6 | 0.76 / 0.42 / 7.3 | 0.76 / 0.47 / 6.7 | n |
| 51 pp2 | 18 | 0.80 / 0.51 / 4.0 | 0.71 / 0.44 / 8.5 | 0.89 / 0.24 / 5.5 | n |
| 52 pp3 | 20 | 0.73 / 0.58 / 4.6 | 0.84 / 0.40 / 7.0 | 0.69 / 0.50 / 6.3 | y |
| 53 pp4 | 20 | 0.49 / 0.74 / 5.0 | 0.83 / 0.42 / 5.3 | 0.58 / 0.57 / 6.5 | n |
| 54 astral | 20 | 0.56 / 0.72 / 4.4 | 0.75 / 0.53 / 5.0 | 0.65 / 0.55 / 4.6 | n |

Reading: before the fit MM2's rules lost most early fights MM1 wins (towns, caves 1..2, the L = 1 areas: win 0.15..0.23 vs 0.7..0.8) and won most
late fights MM1 loses (L = 20: 0.70..0.84 vs 0.29..0.56). After it, win rates are mostly within 0.1 and fights still last 1..4 rounds longer; the HP
difference is the main tolerance miss (MM2's parties lose less HP in the mid areas, more in Algary / whitew).

Accepted divergences (R5): attack-only policy (no spells, no heals, no running) on both sides; equal level numbers; 49 of 55 areas outside the
5 / 10-point tolerance (reported, as 4.5 allows); fixed fights not calibrated and no top-up (`m1m2-fight-topup` not attempted); speed not fitted; XP
factors large (MM2 monsters give far less XP per party level: bands 6..12 sit at the 1000% cap); the water monster ids stay placeholders; the walk
model is hyp; a test re-runs 40 fights on two areas and checks the table beats factor 1 and is a local fit on band 1's HP factor (x 0.5 / x 2).
No engine or rule file changed.

### R5b note (2026-12-05): casting policy, refit, and why per-band factors stop at about 7 of 55

Round R5b (`m1m2-balance-cast`): a cast / heal / run policy on both sides, the speed factor in the fit, a refit, and an analysis of what the fit cannot
reach. Files: `balance/policy.ts` (new), `balance/sim.ts`, `balance/party.ts`, `balance/fit.ts`, `tables/balance.ts` (version 2).

**Policy (`balance/policy.ts` `decide`).** One title-blind decision per round, made at the round's first question (MM1: the round driver's first command
wait; MM2: the engine plays a new round up to its first menu question before the orders are given), then written in each title's commands:
- run when the standing members' HP is under 25% of the party's maximum (MM1 `R`: the first success takes the party out, `after.ts` `flee`; MM2 `R`:
  each member that gets away leaves, rules2 `characterFlee`);
- heal each member under 40% of their maximum, lowest first, with the strongest affordable heal of a caster not yet given an order;
- when the fight is hard (monsters >= standing members, or the party under 60% HP), each remaining caster casts the affordable damage spell with the
  largest expected damage on the group (per-target mean x monsters reached), aimed at monster A;
- everyone else attacks the first monster (R5's policy). `--policy attack` reproduces R5.

Spell catalogues are code-derived numbers, no names: MM1 by the combat handler the spell's DS:0x39E2 entry points to (read from the user's executable at
run time; gates and costs from DS:0xC5DC / 0xC63A as `ComCast` reads them: not-in-combat, outdoors-only, member / group pick, SP = level or caster level,
gems); MM2 by spell number (rules4 `castCombat` / `castNonCombat` handlers), level from the book table A4-29662, cost and gems through the game's own
`spellSpCost` / `spellGemGate`. MM1 casts are the cast menu's keys (`C`, level, slot, then the member digit or monster letter; a confirmation is `A`),
told apart inside the menu by the text pointer each prompt sets (the round driver's `site` stays `command` there). MM2 casts are `cast` orders; a round
with a heal is played through the menu's own key waits instead (`mm2KeyRound`), keyed by character, not place (below). Both reference parties have no
gems, so gem-cost spells never come up on either side.

Left out on both sides: spells that must be aimed past the melee line (MM1 0xD87C, and 0xD11B / 0xD6D4 which hurt the party when aimed at the melee
group; MM2's `chk` spells: 18, 22, 26, 33, 62, 68) and condition-only spells.

**Two hangs found in MM2's order path (fixed 2026-12-06 in the engine's order feed, rules unchanged, `m1m2-order-target`: orders by character, an out-of-range group letter answered with the prompt's last letter, any prompt answered at most 4 times then Esc; the balance sim's workarounds below stay until a refit).**
1. A `cast` order's target letter is answered again and again until the spell's prompt accepts it (engine.ts `playRound` `pull`, rules4 `pickGroup` loops
   on a letter past the monster count). Orders are fixed at the round's start, so a target past the melee line turns invalid once enough monsters die
   earlier in the round: the fight loops forever. Hence every damage spell is aimed at A.
2. A monster spell verb shuffles the party's places mid-round (rules16 `v141B`), and orders are by place: a heal order (member digit 3) reached a
   Sorcerer, whose spell of the same number is a monster pick, and the digit as a letter was past the count: a hang (seen on Algary at L = 1, fight 263 of
   the resample). Rounds with a heal therefore go through `battleKey` keyed by character; other rounds keep the orders (target A or none is valid for
   whoever receives them). A player's real party menu does not have either problem (the player answers the prompt); only the remake's `round` shortcut does.

**Party corrections.** MM1: R5's casters kept their creation spell points (5; Paladin and Archer 0) because the training commit does not raise +0x2D;
the game does at the next rest. The party builder now runs the rest's own `maxSp` (CODE+0x71CD, world.ts `Rest`, harness) per member and fills current SP
(L9: Cleric / Sorcerer 45, Paladin / Archer 12). MM2: the spell book holds every spell of the caster's levels (the guild beside each inn sells them;
`book: 'trained'` keeps only hall training's). The N / B variant (`variant: 'NB'`: roster slot 0 trained as a Barbarian with the Knight's recipe, slot 5 as
a Ninja with the Robber's; the user's roster has no N / B character) is measured at the fitted table only.

**Reference levels.** R5's search (lowest level winning >= 80%) collapses under casting: 23 areas, alamar and enf1 among them, pass at L = 1, because
MM1's generator scales the group to the party (below). The fit keeps R5's levels (`--levels prior`, default) so the areas compare with R5 one to one.

**Fit.** `npx tsx tools/mm1-on-mm2/balance/fit.ts --n 400 --nfit 80 --nlev 60 --sweeps 2 --write` (by hand, 31 min on this machine; R5's 13 min plus
casting, the speed factor in the descent and two more resamples). The speed factor joins HP / damage / AC in the band descent (same grid and
regulariser). The report adds, per area, the committed table at start (R5's) under the cast policy ("prior") and the N / B variant. A second run with the
factor grid bounded to 50..200% (`--fmin 50 --fmax 200`) did worse on every aggregate (4 / 55 in tolerance, win gap 0.10, HP gap 0.15) and was not kept;
the committed run uses R5's grid 20..400, where band 3's HP went to 20% (the grid's edge; R5 had 70%).

| aggregate (400 fights a side, fresh salt) | factor 1 | R5 table | R5b table | R5b, N / B party |
|---|---|---|---|---|
| areas within tolerance | 1 / 55 | 6 / 55 | 7 / 55 | 7 / 55 |
| mean abs win difference | 0.24 | 0.10 | 0.09 | 0.09 |
| mean abs HP-lost difference | 0.16 | 0.12 | 0.13 | 0.13 |
| mean abs rounds difference | 3.8 | 2.0 | 1.7 | 1.8 |
| mean signed MM2 - MM1 (R5b): win -0.01, HP lost -0.11, rounds +1.7 | | | | |

(R5's own attack-only result was 6 / 55, win 0.09, HP 0.14, rounds 1.9.) Committed band factors (HP / AC / damage / speed / XP, MM1 level 1..12):
1: 70/100/150/100/95, 2: 40/100/100/90/165, 3: 20/100/100/115/195, 4: 70/100/250/100/580, 5: 100/115/115/100/555, 6: 50/90/130/100/1000,
7: 115/100/100/115/1000, 8: 130/100/100/100/1000, 9: 130/80/150/100/1000, 10: 100/90/115/100/1000, 11-12: 100/100/100/100/1000. The wandering walk
re-ran: 3 areas' +0x09 bytes differ from R5 (the world build changed in R4b after R5, hyp).

Per area (win / HP lost / rounds; L = R5's reference level; tolerance as in 4.5):

| area | L | MM1 (cast) | R5 table, cast | R5b after | in tol. R5 (attack) / R5b |
|---|---|---|---|---|---|
| 0 sorpigal | 1 | 0.95 / 0.19 / 3.8 | 0.92 / 0.20 / 10.8 | 0.93 / 0.19 / 8.4 | n / y |
| 1 portsmit | 1 | 0.81 / 0.34 / 4.5 | 0.91 / 0.20 / 9.7 | 0.92 / 0.19 / 8.0 | n / n |
| 2 algary | 1 | 0.83 / 0.32 / 4.4 | 0.37 / 0.66 / 6.5 | 0.53 / 0.53 / 6.5 | n / n |
| 3 dusk | 18 | 0.80 / 0.44 / 4.3 | 0.83 / 0.34 / 6.2 | 0.78 / 0.31 / 5.4 | y / n |
| 4 erliquin | 1 | 0.80 / 0.35 / 4.4 | 0.91 / 0.20 / 10.9 | 0.91 / 0.20 / 8.6 | y / n |
| 5 cave1 | 4 | 0.90 / 0.31 / 4.9 | 0.85 / 0.26 / 12.0 | 0.84 / 0.26 / 11.9 | n / n |
| 6 cave2 | 1 | 0.83 / 0.33 / 4.4 | 0.71 / 0.38 / 7.2 | 0.72 / 0.37 / 6.5 | n / n |
| 7 cave3 | 9 | 0.91 / 0.33 / 4.7 | 0.90 / 0.20 / 4.1 | 0.91 / 0.19 / 4.3 | n / n |
| 8 cave4 | 9 | 0.87 / 0.35 / 4.5 | 0.86 / 0.23 / 4.8 | 0.88 / 0.21 / 4.6 | n / n |
| 9 cave5 | 9 | 0.77 / 0.46 / 4.7 | 0.89 / 0.23 / 5.0 | 0.92 / 0.17 / 4.3 | n / n |
| 10 cave6 | 8 | 0.87 / 0.38 / 5.3 | 0.81 / 0.32 / 5.7 | 0.86 / 0.25 / 4.9 | n / n |
| 11 cave7 | 15 | 0.79 / 0.50 / 5.3 | 0.71 / 0.39 / 7.4 | 0.65 / 0.44 / 7.3 | n / n |
| 12 cave8 | 9 | 0.82 / 0.41 / 5.0 | 0.89 / 0.22 / 5.1 | 0.92 / 0.16 / 4.4 | n / n |
| 13 cave9 | 17 | 0.79 / 0.48 / 4.7 | 0.76 / 0.43 / 7.8 | 0.75 / 0.41 / 7.0 | y / y |
| 14 areaa1 | 14 | 0.62 / 0.63 / 4.4 | 0.81 / 0.34 / 6.3 | 0.72 / 0.42 / 7.3 | n / n |
| 15 areaa2 | 15 | 0.73 / 0.54 / 4.2 | 0.67 / 0.44 / 6.3 | 0.74 / 0.38 / 6.2 | n / n |
| 16 areaa3 | 20 | 0.84 / 0.39 / 3.8 | 0.81 / 0.37 / 5.2 | 0.82 / 0.33 / 4.8 | y / y |
| 17 areaa4 | 18 | 0.82 / 0.43 / 3.8 | 0.74 / 0.44 / 6.5 | 0.76 / 0.40 / 6.3 | n / n |
| 18 areab1 | 9 | 0.93 / 0.30 / 3.6 | 0.82 / 0.25 / 5.7 | 0.88 / 0.18 / 5.1 | n / n |
| 19 areab2 | 1 | 0.81 / 0.34 / 4.1 | 0.69 / 0.39 / 7.9 | 0.60 / 0.45 / 7.2 | n / n |
| 20 areab3 | 9 | 0.99 / 0.16 / 2.7 | 0.89 / 0.16 / 4.2 | 0.90 / 0.14 / 3.9 | n / n |
| 21 areab4 | 19 | 0.90 / 0.36 / 3.8 | 0.88 / 0.24 / 5.5 | 0.74 / 0.40 / 6.1 | n / n |
| 22 areac1 | 1 | 0.80 / 0.34 / 4.2 | 0.90 / 0.19 / 9.0 | 0.88 / 0.20 / 7.7 | n / n |
| 23 areac2 | 9 | 0.99 / 0.15 / 2.6 | 0.86 / 0.16 / 4.2 | 0.96 / 0.08 / 3.1 | n / y |
| 24 areac3 | 1 | 0.84 / 0.33 / 4.3 | 0.87 / 0.22 / 11.4 | 0.84 / 0.23 / 9.4 | n / y |
| 25 areac4 | 14 | 0.93 / 0.40 / 4.0 | 0.72 / 0.34 / 6.3 | 0.75 / 0.32 / 6.5 | n / n |
| 26 aread1 | 14 | 0.90 / 0.39 / 3.7 | 0.81 / 0.31 / 5.3 | 0.88 / 0.26 / 6.5 | n / n |
| 27 aread2 | 15 | 0.80 / 0.49 / 4.4 | 0.78 / 0.37 / 6.8 | 0.69 / 0.49 / 7.5 | n / n |
| 28 aread3 | 12 | 0.92 / 0.33 / 4.1 | 0.65 / 0.48 / 6.6 | 0.76 / 0.35 / 5.5 | n / n |
| 29 aread4 | 9 | 0.93 / 0.31 / 3.5 | 0.81 / 0.28 / 4.9 | 0.86 / 0.17 / 3.9 | n / n |
| 30 areae1 | 14 | 0.73 / 0.53 / 3.9 | 0.68 / 0.42 / 5.5 | 0.83 / 0.24 / 4.9 | n / n |
| 31 areae2 | 14 | 0.90 / 0.37 / 3.7 | 0.76 / 0.37 / 6.3 | 0.75 / 0.36 / 5.9 | n / n |
| 32 areae3 | 11 | 0.79 / 0.46 / 4.2 | 0.79 / 0.31 / 5.7 | 0.84 / 0.25 / 5.3 | n / n |
| 33 areae4 | 14 | 0.90 / 0.37 / 3.6 | 0.82 / 0.31 / 6.1 | 0.88 / 0.24 / 5.4 | n / n |
| 34 doom | 20 | 0.47 / 0.70 / 5.0 | 0.62 / 0.46 / 5.8 | 0.57 / 0.51 / 5.8 | n / n |
| 35 blackrn | 9 | 0.98 / 0.20 / 3.9 | 0.91 / 0.16 / 5.3 | 0.96 / 0.11 / 3.7 | n / y |
| 36 blackrs | 9 | 0.98 / 0.21 / 3.9 | 0.91 / 0.15 / 4.4 | 0.90 / 0.19 / 4.8 | n / n |
| 37 qvl1 | 17 | 0.81 / 0.45 / 4.7 | 0.70 / 0.39 / 5.8 | 0.69 / 0.37 / 6.3 | n / n |
| 38 qvl2 | 19 | 0.71 / 0.52 / 4.6 | 0.61 / 0.46 / 7.2 | 0.65 / 0.48 / 8.1 | n / n |
| 39 rwl1 | 14 | 0.98 / 0.29 / 4.5 | 0.89 / 0.24 / 5.9 | 0.90 / 0.23 / 5.8 | y / n |
| 40 rwl2 | 9 | 0.78 / 0.48 / 5.0 | 0.69 / 0.41 / 6.6 | 0.77 / 0.33 / 6.0 | n / n |
| 41 enf1 | 14 | 0.91 / 0.39 / 4.4 | 0.84 / 0.23 / 4.4 | 0.89 / 0.19 / 4.3 | n / n |
| 42 enf2 | 19 | 0.69 / 0.53 / 4.6 | 0.87 / 0.28 / 5.6 | 0.75 / 0.40 / 6.2 | n / n |
| 43 whitew | 1 | 0.80 / 0.35 / 4.4 | 0.49 / 0.54 / 8.1 | 0.54 / 0.50 / 6.8 | n / n |
| 44 dragad | 14 | 0.92 / 0.38 / 4.6 | 0.90 / 0.20 / 4.7 | 0.90 / 0.22 / 6.2 | n / n |
| 45 udrag1 | 14 | 0.77 / 0.51 / 4.8 | 0.82 / 0.28 / 5.7 | 0.89 / 0.26 / 5.3 | n / n |
| 46 udrag2 | 18 | 0.79 / 0.48 / 4.4 | 0.70 / 0.41 / 7.0 | 0.75 / 0.44 / 7.1 | n / y |
| 47 udrag3 | 20 | 0.49 / 0.70 / 5.1 | 0.60 / 0.53 / 6.4 | 0.61 / 0.51 / 6.0 | n / n |
| 48 demon | 20 | 0.25 / 0.85 / 4.7 | 0.49 / 0.59 / 4.3 | 0.57 / 0.51 / 4.6 | n / n |
| 49 alamar | 20 | 0.52 / 0.64 / 4.9 | 0.73 / 0.41 / 5.1 | 0.66 / 0.45 / 5.1 | n / n |
| 50 pp1 | 17 | 0.77 / 0.48 / 4.8 | 0.71 / 0.43 / 5.9 | 0.79 / 0.32 / 5.9 | n / n |
| 51 pp2 | 18 | 0.78 / 0.49 / 4.4 | 0.86 / 0.22 / 5.0 | 0.81 / 0.27 / 5.1 | n / n |
| 52 pp3 | 20 | 0.68 / 0.55 / 4.9 | 0.67 / 0.48 / 6.1 | 0.76 / 0.41 / 5.9 | y / n |
| 53 pp4 | 20 | 0.46 / 0.72 / 5.0 | 0.56 / 0.53 / 5.9 | 0.56 / 0.53 / 5.8 | n / n |
| 54 astral | 20 | 0.50 / 0.70 / 4.6 | 0.59 / 0.54 / 4.5 | 0.60 / 0.53 / 4.5 | n / n |

**Why per-band factors stop here (structural).** The policy change moved the MM1 reference as much as the MM2 side (MM1 now wins 0.77..0.99 in most
areas with HP lost 0.15..0.5), and the refit lands where R5 did: about 7 of 55 inside a 5-point / 10-point box, with the HP gap the main miss and a
signed bias (MM2 parties lose 11 points less HP on average while winning as often). A sweep of the party level on four areas (80 fights a side, the
committed table) shows why:

| area | L | MM1 win / HP / monsters met / mean MM1 band | MM2 win / HP / monsters / band |
|---|---|---|---|
| 9 cave5 | 1 / 5 / 9 / 14 / 20 | win 0.60 / 0.69 / 0.79 / 0.89 / 1.00; HP 0.58 / 0.50 / 0.43 / 0.44 / 0.20; monsters 5.0 / 8.7 / 11.1 / 12.9 / 14.8; band 2.1 -> 3.6 | win 0.41 / 0.57 / 0.99 / 0.93 / 1.00; HP 0.66 / 0.52 / 0.14 / 0.16 / 0.05; monsters 5.4 / 5.1 / 5.1 / 4.8 / 4.8 |
| 2 algary | 1 / 5 / 9 / 14 / 20 | win 0.84 / 0.75 / 0.88 / 0.75 / 0.95; monsters 5.6 -> 10.0 | win 0.49 / 0.56 / 0.96 / 0.94 / 0.99; HP 0.55 -> 0.05; monsters 4.5 -> 3.6 |
| 28 aread3 | 1 / 5 / 9 / 14 / 20 | win 0.76 / 0.70 / 0.91 / 0.96 / 1.00; HP 0.36 -> 0.13; monsters 5.6 -> 15.0 | win 0.33 / 0.24 / 0.80 / 0.76 / 0.82; HP 0.68 -> 0.29; monsters 5.4 -> 11.9 |
| 48 demon | 1 / 5 / 9 / 14 / 20 | win 0.04 / 0.03 / 0.09 / 0.24 / 0.25; HP 0.97 -> 0.85 | win 0.01 / 0.00 / 0.75 / 0.51 / 0.57; HP 0.79 -> 0.49 |

1. **(Corrected in the R5c note: MM2's generator does scale the group to the party; the R5 knobs clamped it.)** **MM1's difficulty is level-flat by design; MM2's is not.** MM1's generator sizes and levels the group from the party (`encGen`: `random(min(mod +
   highest / 2, getod 0x21))`, more monsters as the party rises: 5 -> 15 in cave5), so an area stays about as hard at every level. MM2's generator draws
   from fixed attrib bytes (tier floor / ceiling / limit), so a party that out-levels an area wins everything (cave5 L9: MM2 0.99 vs MM1 0.79). A per-area
   knob or a per-band factor fits one party level; the table is tuned at L_a and is wrong above and below it, and the player will not be at L_a.
2. **MM2 parties have about twice MM1's hit points at the same level** (L9 Knight 88 vs 41, L15 142 vs 60) and more casting per fight, while MM2's
   monster damage scales the same for both. HP lost is a fraction of the party's maximum, so MM2's fraction is structurally lower (the signed -0.11). A
   damage factor large enough to close it breaks the win rate (the descent and its regulariser trade one for the other; band 4's damage 250% is that trade).
3. **Fight length:** MM2 fights still last 1.7 rounds more; neither speed (now fitted: 90..115%) nor AC moves it much. MM2's monster groups act through
   MM2's turn order and melee-group size (A4-1316), which no record byte changes.
4. **Low levels (L = 1 areas: Algary, whitew, cave2, areab2):** MM2's lowest tiers plus its L1 party lose half their fights where MM1 wins 0.8; band 1-3
   factors are shared with every other area that meets those monsters, so fixing Algary breaks Sorpigal / Portsmith (both already at 0.92).
5. **Top areas (L = 20: doom, demon, alamar, udrag3, pp4, astral):** MM1 wins 0.25..0.52 even at L20 by design (the group grows with the party); MM2's
   fixed bands can only match that at one level and the tier ceiling 12 is already in use.
6. XP: bands 6..12 sit at the 1000% cap again (MM2 monsters give far less XP per party level), so XP pace is not matched above MM1 level 5.

**Options for the user** (none taken; each is a design decision):
- (a) (R5c: moot, MM2 already does; see the R5c note) **Scale MM2's encounter to the party, as MM1 does:** a remake-only hook at MM2's generator (CODE+0x11F0A, after the group is drawn: an extension
  of the H4 kind) that applies MM1's own formula to the group size and tier window from the party's highest level. This is the one change that removes
  cause 1; the band factors would then be refitted against a level sweep (several L per area) instead of one L_a. Needs an engine hook (approved kind,
  additive), no rule change.
- (b) (R5c: done, with the clamps removed) **Fit across levels without a hook:** score each area at several party levels (e.g. L_a - 4, L_a, L_a + 4) and accept a compromise; cheap, but the
  sweep above says the compromise is loose (MM2 swings 0.4 -> 1.0 where MM1 swings 0.6 -> 1.0).
- (c) **Party-side scaling:** reduce MM2's HP gain per level for the converted world (a remake-only factor on the hall's training result) to close cause
  2; touches characters, not monsters; changes the feel of MM2's classes.
- (d) **Accept and report:** keep the committed table (closest on win and rounds), treat the 5 / 10-point box as a target only for the reference level,
  and tune by play (`m1m2-play-audit`).
- (e) **Wider tolerance on HP lost** (e.g. 15 points, or relative to the party's HP per level): 4.5's 10 points assumes equal HP pools.

Accepted divergences (R5b): policy decisions once a round on both sides; past-the-line spells and condition spells not used; no gems; MM2 spell book =
all spells of the caster's levels; R5's reference levels kept; 48 of 55 areas outside the tolerance; band 3 HP at the grid's 20% edge; fixed fights
still not calibrated (`m1m2-fight-topup`). No engine or rule file changed.

### R5c note (2026-12-06): MM2 does scale to the party; the R5 knobs clamped it

**Correction to the R5b analysis (cause 1 and options a / b).** R5b said MM2's generator "draws from fixed attrib bytes" and does not scale the group
to the party. That is wrong by MM2's verified rules (game-rules 4.8, 10.1): CODE+0x1213E adds groups until the tier sum (each monster `(index >> 4) + 1`)
reaches the party power (sum of the members' effective max HP / 8, then by the difficulty byte A4-31150: 0 -> / 4, 1 -> / 2, 3 -> x 2), and each
group's tier is `rand(1, min(14, base[A4-31150] + half the highest level + 1 + roll))` clamped to the map's [floor, ceiling]; only the map's monster
limit A4-22032 (attrib +0x0A) stops it early. MM1's `encGen` does the same in kind (budget = the party's levels / 2, tier window from the highest level,
count cap getod 0x22). What made MM2 "level-flat" in R5 / R5b was the fit's own per-area knobs: a monster limit of 2..6 on 40 areas (MM1's own byte
is 5..15), fitted at one reference level.

**Sweep** (80 fights a side per cell, cast policy, R5b band factors; win / HP lost / monsters met; "R5b" = the committed R5b table, "natural" = the
same band factors with MM1's own limit / ceiling / floor bytes, difficulty 2):

| area (R5b limit) | L | MM1 | MM2, R5b knobs | MM2, natural |
|---|---|---|---|---|
| 2 algary (2) | 1 / 6 / 12 / 20 | 0.76 0.39 5.1 / 0.63 0.57 8.8 / 0.68 0.49 9.3 / 0.97 0.22 10.0 | 0.53 0.56 5.0 / 0.57 0.45 4.3 / 0.97 0.07 4.0 / 0.99 0.05 3.8 | 0.34 0.71 6.8 / 0.24 0.76 11.7 / 0.74 0.34 12.4 / 0.91 0.17 12.3 |
| 9 cave5 (3) | 1 / 6 / 12 / 20 | 0.53 0.64 5.6 / 0.57 0.62 9.9 / 0.72 0.50 12.5 / 0.99 0.23 14.8 | 0.41 0.66 5.3 / 0.50 0.57 5.2 / 0.96 0.13 5.0 / 0.97 0.08 4.9 | 0.36 0.68 5.9 / 0.10 0.85 12.2 / 0.69 0.43 16.1 / 0.85 0.34 16.5 |
| 43 whitew (2) | 1 / 6 / 12 / 20 | 0.71 0.40 5.5 / 0.46 0.66 10.1 / 0.66 0.54 12.5 / 0.99 0.20 14.8 | 0.51 0.55 4.8 / 0.59 0.44 4.0 / 0.96 0.13 4.0 / 0.99 0.03 4.0 | 0.36 0.67 6.8 / 0.11 0.82 13.4 / 0.79 0.41 15.6 / 0.88 0.23 17.1 |
| 28 aread3 (10) | 1 / 6 / 12 / 20 | 0.86 0.31 5.6 / 0.55 0.63 10.6 / 0.99 0.27 13.8 / 1.00 0.13 15.0 | 0.38 0.64 5.5 / 0.17 0.79 11.3 / 0.74 0.39 12.8 / 0.80 0.35 12.5 | 0.45 0.61 6.6 / 0.14 0.81 12.8 / 0.79 0.32 16.2 / 0.90 0.19 16.3 |
| 16 areaa3 (12) | 1 / 6 / 12 / 20 | 0.78 0.37 5.5 / 0.46 0.70 10.2 / 0.69 0.56 12.4 / 0.88 0.38 14.3 | 0.31 0.72 6.8 / 0.14 0.82 10.9 / 0.70 0.38 13.4 / 0.79 0.36 12.9 | 0.31 0.72 6.8 / 0.13 0.82 11.4 / 0.57 0.40 14.4 / 0.79 0.30 16.3 |
| 48 demon (none) | 1 / 6 / 12 / 20 | 0.06 0.96 2.2 / 0.01 0.99 4.1 / 0.00 0.99 7.0 / 0.23 0.87 9.4 | 0.00 0.77 2.1 / 0.00 0.68 6.0 / 0.74 0.34 9.3 / 0.54 0.50 14.1 | 0.00 0.89 3.3 / 0.01 0.87 5.9 / 0.71 0.40 10.2 / 0.61 0.55 14.7 |

**Verdict: confirmed where the knob clamps.** Under a limit of 2..3 MM2's group stays at 4..5 monsters from L1 to L20 (algary, cave5, whitew), so an
over-levelled party wins 0.96..0.99 losing 3..13% HP where MM1 wins 0.66..0.99 losing 20..54%. With MM1's own bytes the group grows 6 -> 12..17 like
MM1's 5 -> 10..15, and the over-levelled cells come back near MM1 (algary L12 0.74 / 0.34 vs 0.68 / 0.49). Where the knob was loose (aread3 10,
areaa3 12) or absent (demon), R5b and natural behave alike: those areas' gaps are not the clamp. Natural at difficulty 2 overshoots in the middle
(tier sum about 1.5..1.6 x MM1's at L6..L20, MM2's party has about twice MM1's HP: cause 2 of R5b), which the difficulty byte answers (below).
The rest of R5b's analysis stands: the HP pool (cause 2), fight length (3), the low-level gap (4) and the top areas (5: MM2 wins 0.7..0.9 at doom,
demon, alamar, pp4, astral at L9+, where MM1 wins 0.0..0.5).

**Fit changes (`balance/fit.ts`, R5c).**
- Each area is scored over a level set, not at L_a only: `--spread 6,3` (L_a +- 6, +- 3, weights 1 / 2 / 4) or `--grid 1,3,6,9,12,15,20` (the grid plus
  L_a, weight 1 + 3 max(0, 1 - |L - L_a| / 6)); levels outside 1..20 are dropped. Band descent, knobs and the XP factor use the weighted loss.
- Knobs are loose bounds from MM1's own area bytes (`--knobs loose`, default): limit = getod 0x22 or, when it lowers the set loss, 8 / 10 / 12 (never
  below 8); ceiling = getod 0x21 +- 1 and floor = getod 0x2F +- 1 (MM1 level b + 1 = MM2 tier b + 1, already R4's mapping); `--knobs r5` keeps R5's
  search for comparison.
- The difficulty byte A4-31150 is a fit output (`--diff fit`: 2, 1, 0 at factor 1 over all sets, the lowest loss kept), stored as
  `BalanceTable.difficulty` (integer). The world carries it (`M1m2World.difficulty`), the shell entry's `newGame` writes it as the new game's start
  value (the player's options screen still steps it), the balance party uses it. No MM1 / MM2 rule file or `tools/mm2/remake/engine.ts` changed
  (`newGameState` already takes `difficulty`).

**Runs** (by hand, one at a time, about an hour each on this machine). A first run with `--spread 6,3` (difficulty 1 chosen, n 200) was not kept:
8 / 55 at L_a against R5b's 6 at the same resample, but on the full level grid below it fell to 44 of 385 cells (R5b 57) because a +- 6 window never
reaches the over-levelled cells and its band factors then traded those away. The committed run is
`npx tsx tools/mm1-on-mm2/balance/fit.ts --n 120 --nfit 30 --sweeps 2 --grid 1,3,6,9,12,15,20 --write` (difficulty loss 47.1 / 36.6 / 32.9 for
2 / 1 / 0: **difficulty 0** kept, party power / 4 and tier base 0; loose limit 8 on 11 areas, ceiling or floor moved by one tier on 44).
Committed band factors (HP / AC / damage / speed / XP): 1: 80/100/300/70/130, 2: 60/100/200/90/235, 3: 60/100/200/100/305, 4: 100/100/250/80/415,
5: 100/100/200/150/1000, 6: 130/100/200/115/295, 7: 115/100/150/100/1000, 8: 150/100/130/90/1000, 9: 100/100/115/100/1000, 10: 100/90/115/100/1000,
11-12: 100/100/100/100/1000. Fewer, stronger monsters: at difficulty 0 MM2 meets 4.1 -> 8.1 monsters from L1 to L20 (MM1 4.6 -> 13.5; R5b 5.1 -> 9.7).

**Result.** Fit report (n 120 a side and level, fresh salt): at L_a 7 / 55 in tolerance (R5b's table under the same resample 4, before 2); weighted
over each area's grid set 7.9 / 55 (R5b 6.1, before 2.7); mean |win diff| over the sets 0.12 (R5b 0.13), HP 0.15 (0.14), rounds 1.4 (1.8); signed
MM2 - MM1 win +0.02, HP -0.13. An independent check over the whole grid (all 55 areas x levels 1, 3, 6, 9, 12, 15, 20 = 385 cells, 80 fights a side,
another salt):

| over 385 cells | R5b table | R5c table | natural (R5b factors, no knobs, difficulty 2) |
|---|---|---|---|
| cells within tolerance | 57 | 60 | 35 |
| mean abs win difference | 0.161 | 0.122 | 0.140 |
| mean abs HP-lost difference | 0.143 | 0.139 | 0.149 |
| mean signed win difference | -0.085 | 0.000 | -0.011 |
| by level, within tolerance (1 / 3 / 6 / 9 / 12 / 15 / 20) | 7 / 3 / 2 / 8 / 7 / 12 / 18 | 10 / 9 / 7 / 4 / 10 / 8 / 12 | 9 / 10 / 6 / 2 / 1 / 2 / 5 |

Reading: R5c removes R5b's signed bias (MM2 losing low-level fights MM1 wins, winning over-levelled fights trivially) and cuts the win gap by a quarter;
the HP gap barely moves (cause 2: MM2 parties carry about twice the HP, so HP lost as a fraction stays lower: signed -0.13). R5b's table fitted the
top areas at L15..L20 better (18 vs 12 cells at L20) because its clamps happened to suit them; the R5c table gives up some of that for the low and
over-levelled cells. The 5 / 10-point box is still met on only about one cell in six.

Accepted divergences (R5c): difficulty start value 0 (a non-canonical start; MM2's own start is 2); loose limit 8 on 11 areas; R5b's reference
levels kept; HP gap (cause 2) and the top areas (cause 5) open; fixed fights not calibrated (`m1m2-fight-topup`); the order-path hangs untouched
(`m1m2-order-target`). Tests: `__tests__/balance.test.ts` adds the difficulty byte's path to a new game (A4-31150; IDENTITY 2; an explicit option wins)
and "the group grows with the party" on Algary (L1 -> L15 count + 1.5 or more; null control: an R5b-style limit 2 keeps it flat).

**R5d note (2026-12-06): start at difficulty 2 (the user's decision).** The user chose MM2's normal start value 2 over the fit's 0, and accepted a wider
HP-lost tolerance (option e) with reduced HP growth offered as a player setting (open, `m1m2-hp-option`). Refit with the difficulty fixed:
`npx tsx tools/mm1-on-mm2/balance/fit.ts --n 120 --nfit 30 --sweeps 2 --grid 1,3,6,9,12,15,20 --diff 2 --write` (5,837 s). Fit report against the R5c
(difficulty 0) table on the same fights: weighted in tolerance 6.0 / 55 (R5c 7.4), at L_a 3 (6); mean |win diff| over the sets 0.16 (0.12), HP 0.13
(0.16), rounds 2.0 (1.4); signed MM2 - MM1 win -0.10, HP -0.02. Reading: at difficulty 2 MM2's budget brings more groups (party power / 2 against / 4),
the fit shrinks band 2-6 monster HP to 20..60% to compensate and still leaves MM2 about 10 points harder on wins, while the HP-lost gap nearly closes
(more monsters wear the larger MM2 party down). Band factors (HP / AC / damage / speed / XP): 1: 90/100/130/100/100, 2: 40/100/100/115/140,
3: 20/100/115/100/140, 4: 45/100/175/100/205, 5: 60/100/90/100/300, 6: 45/100/115/100/95, 7: 115/100/150/90/1000, 8: 130/115/115/... (table).
Training halls: MM2's hall factor is indexed by screen (A4-31218), so MM1's towns inherited Middlegate..Sandsobar's HP rate and price by map number;
the user chose a deliberate assignment by progression (Sorpigal = Middlegate's 1/2 and 1x, Portsmith and Algary 2/3 and 2x, Erliquin 3/4 and 3x, Dusk
= Atlantium's full and 5x; open, `m1m2-halls`). The reference party trains at Sorpigal's row, the lowest rate.

**R5e note (2026-12-06): training halls by MM1's progression, the HP-per-level setting, and their drift (the user's decisions).**
- **Halls** (`m1m2-halls`). MM2's training reads hallMul A4-25838 (HP multiplier and price factor) and hallDiv A4-25828 by the screen byte A4-31218
  (game-rules 5.4, 12.2), so MM1's towns had inherited Middlegate..Sandsobar's rows by map number. The world builder now writes, into its own copy of the
  data image, the user's own row words permuted by MM1 town slug (`hp-option.ts` `HALL_OF_TOWN`, indices only): Sorpigal (screen 0) = Middlegate's 1/2
  and x1, Portsmith (1) = Tundara's 2/3 and x2, Algary (2) = Sandsobar's 2/3 and x2, Dusk (3) = Atlantium's 5/5 and x5, Erliquin (4) = Vulcania's 3/4
  and x3. Only rows 0..4 of each table are written (hallMul 5..9 alias hallDiv 0..4). No hook and no rule change: `train` and `trainingCost` read the
  permuted words. `BuildOptions.halls: 'mm2'` keeps R5d's rows (null control). The world fingerprint changes (build 6), so pre-R5e saves are refused by
  the existing fingerprint check, as for any world change.
- **HP setting** (`m1m2-hp-option`). Normal (100%) / Hardy foes (75%) / MM1 attrition (50%) of a training's HP gain (the hall's die share plus the
  endurance bonus), kept = `floor((gain x pct + 50) / 100)`, never below 1; +0x5E, +0x60 and +0x74 move by the same difference. The engine gains one
  optional hook, H7 `Mm2WorldExt.trainHp(gain, state)` (7.2): in a training service, at the key after `train` raised a member's level byte, and after
  the debug `train` command; absent = MM2 unchanged. The setting is byte `HPOPT` of the extension state (H2), saved with the game; a state one byte
  shorter (made before R5e) loads as Normal. The player picks it at the front end: F7 at MM2's title cycles it (title store `m1m2hp`, so later new
  games keep it); `?m1m2hp=100|75|50` sets it from the page; the `m1m2hp` command is refused once the party has set out. The balance party
  (`balance/party.ts`) takes `hall` (town screen) and `hpPct` options (defaults Sorpigal, 100: the committed fit reproduces).
- **Measurement** (report only, the R5d table unchanged): all 55 areas x levels 1, 3, 6, 9, 12, 15, 20 = 385 cells, 80 fights a side per cell
  (cast policy, salt 0x3c3c3c3c, 1,047 s); MM2 party trained at each hall rate x HP setting; signed differences are MM2 - MM1; "within" = the 4.5
  tolerance; "aborted" = fights the sim drops (round or key cap) out of 30,800.

| hall rate (town) | HP | signed win | abs win | signed HP lost | abs HP lost | cells within | by level 1 / 3 / 6 / 9 / 12 / 15 / 20 (win / HP) | aborted |
|---|---|---|---|---|---|---|---|---|
| 1/2 (Sorpigal) | 100 | -0.116 | 0.175 | -0.002 | 0.133 | 61 | -.25/+.15 -.31/+.15 -.23/+.06 -.00/-.11 +.07/-.16 -.05/-.08 -.04/-.02 | 31 |
| 1/2 (Sorpigal) | 75 | -0.118 | 0.177 | +0.005 | 0.132 | **65** | -.25/+.15 -.31/+.15 -.22/+.06 +.00/-.11 +.06/-.15 -.05/-.07 -.06/+.00 | 19 |
| 1/2 (Sorpigal) | 50 | -0.109 | 0.178 | +0.005 | 0.133 | 63 | -.25/+.15 -.29/+.14 -.20/+.06 +.01/-.11 +.07/-.15 -.04/-.07 -.06/+.01 | 10 |
| 2/3 (Portsmith) | 100 | -0.117 | 0.176 | -0.007 | 0.139 | 59 | -.25/+.15 -.34/+.16 -.23/+.05 -.00/-.11 +.07/-.17 -.04/-.10 -.04/-.03 | 54 |
| 2/3 (Portsmith) | 75 | -0.118 | 0.178 | +0.001 | 0.132 | 60 | -.25/+.15 -.31/+.15 -.23/+.06 +.00/-.11 +.07/-.16 -.06/-.08 -.05/-.01 | 32 |
| 2/3 (Portsmith) | 50 | -0.114 | 0.176 | +0.005 | **0.130** | 63 | -.25/+.15 -.30/+.14 -.22/+.06 +.01/-.11 +.06/-.15 -.05/-.07 -.07/+.01 | 17 |
| 3/4 (Erliquin) | 100 | -0.116 | 0.176 | -0.013 | 0.141 | 56 | -.25/+.15 -.34/+.16 -.22/+.05 -.00/-.12 +.07/-.18 -.04/-.11 -.03/-.04 | 73 |
| 3/4 (Erliquin) | 75 | -0.118 | 0.176 | -0.002 | 0.136 | 62 | -.25/+.15 -.33/+.16 -.23/+.06 -.00/-.11 +.06/-.17 -.04/-.09 -.04/-.02 | 43 |
| 3/4 (Erliquin) | 50 | -0.113 | 0.175 | +0.004 | 0.130 | 58 | -.25/+.15 -.29/+.14 -.22/+.06 +.01/-.11 +.07/-.15 -.05/-.07 -.06/+.01 | 19 |
| full (Dusk) | 100 | -0.110 | 0.176 | -0.023 | 0.147 | 51 | -.25/+.15 -.35/+.16 -.22/+.03 +.00/-.13 +.08/-.19 -.02/-.12 -.02/-.06 | 119 |
| full (Dusk) | 75 | -0.117 | 0.177 | -0.008 | 0.139 | 58 | -.25/+.15 -.34/+.16 -.23/+.05 -.00/-.11 +.07/-.17 -.04/-.10 -.04/-.03 | 60 |
| full (Dusk) | 50 | -0.117 | 0.177 | +0.002 | 0.131 | 61 | -.25/+.15 -.31/+.15 -.22/+.06 -.00/-.11 +.06/-.16 -.06/-.07 -.05/-.01 | 25 |

  Reading: the hall rate and the HP setting move the **HP-lost** gap (more HP per level = a smaller share lost: full x 100% is 2.5 points under
  MM1, any 50% setting about level with it) and barely move the **win** gap: every combination stays 11..12 points under MM1 on wins (mean |win
  diff| 0.175..0.178), so better halls do not offset R5d's win deficit. The win gap is a low-level one (L1..L6: MM2 25..35 points under; level 1 is
  identical in every row because nobody has trained), which halls cannot reach; at L9..L20 MM2 is within a few points or ahead. HP gain changes the
  members' HP but not the monsters met (spot check, L12 on algary / cave5 / aread3: same group sizes at half and full rate), and fights are decided
  by damage output. Closest to MM1: on cells within tolerance 1/2 x 75% (65 of 385; R5d's reference 1/2 x 100%: 61), on the HP gap 2/3 or 3/4 x 50%
  (0.130), on the win gap 1/2 x 100% (0.175); the spread between combinations is within one cell in six and under the sampling noise of 80 fights.
  A player training at better halls (MM1's own route: Portsmith / Algary / Erliquin / Dusk as they progress) at Normal ends with 1..2 points less HP
  lost than the fit assumed; the 75% setting brings it back to the fit's reference. The low-level win gap stays the open item (a refit or the
  band 1-3 factors), not the halls.

### R5f note (2026-12-06): why MM2 was harder at levels 1..6, the tier base and a level cap on the monster limit

**Diagnosis** (`m1m2-balance-low`). Over the 385-cell grid the R5d table (difficulty 2) left MM2 25..31 points under MM1 on wins at L1 / L3 / L6 and
even at L9..L20 (R5e). A targeted sweep (60 fights a side, cast policy, R5d table; Sorpigal 0, Portsmith 1, Algary 2, cave2 6, whitew 43, aread1 26)
showed the two titles' level-1 parties are alike (party HP 63 vs 71, same AC, casters 5 vs 7 SP) and the fights are not:

| L1 (MM1 / MM2) | win | monsters met | mean monster band | monster HP at the start | rounds |
|---|---|---|---|---|---|
| 1 portsmit | 0.75 / 0.40 | 5.5 / 5.7 | 1.24 / 2.36 | 40 / 74 | 4.1 / 5.6 |
| 2 algary | 0.88 / 0.40 | 5.4 / 6.0 | 1.10 / 2.47 | 34 / 107 | 4.5 / 6.3 |
| 6 cave2 | 0.90 / 0.52 | 5.2 / 6.3 | 1.11 / 2.20 | 33 / 71 | 4.7 / 5.5 |
| 43 whitew | 0.80 / 0.42 | 5.5 / 6.0 | 1.14 / 2.31 | 35 / 124 | 4.8 / 7.5 |
| 0 sorpigal (tier 1 only) | 0.98 / 0.83 | 4.3 / 7.8 | 1.00 / 1.00 | 23 / 29 | 3.4 / 11.3 |

Two code-level causes, both in the generators, neither in the band factors:
1. **The tier window.** MM1 (`encGen`): tier = 1 when mod + half the highest level < 2, else random(min(mod + half, getod 0x21)), mod 0..4
   (0 with 51%). MM2 (game-rules 10.1): rand(1, min(14, base[A4-31150] + half + 1 + roll)), roll 0..3; the base row u8[4] at A4-28608 is (0, 1, 2, 5),
   so difficulty 2 adds 2 and MM2 draws about 1.4 tiers above MM1 in the mean at every level. At L9+ both are clamped by the area's ceiling (most
   areas' getod 0x21 is far below the window), so the shift vanishes there; at L1..L6 it is the whole difference (band 2.2..2.5 against 1.1..1.2).
   The fit's band factors are shared by every level, so they could not absorb it. (Algary and Portsmith also had the floor raised to 2 by the R5c
   knob search, which removed band 1 at L1.)
2. **The budget.** MM2 adds groups until the tier sum reaches the party's max HP / 8 at difficulty 2 (4.8), MM1 until the level sum reaches the party's
   levels / 2. With equal HP at level 1 MM2 fills about three times MM1's budget (9 against 3 tier points; L6 34 against 18), and lower tiers make it
   more monsters, not fewer: with the shifted row MM2 met 3.5..10.6 monsters at L1 where MM1 met 2.4..5.9 (same area, same seeds), and the area limits (8..15) only take over from about L9.
   Emulations on the grid (the R5f band factors of a targeted refit, MM2 side only): the tier shift alone moved L1 / L3 / L6 from -0.25 / -0.31 / -0.23
   to -0.13 / -0.18 / -0.17 with L9..L20 unchanged; a level-dependent monster limit then to -0.07 / -0.06 / -0.01.
Not causes: the cast policy at L1 (MM2 casters have more SP and cast slightly more: 2.5..3.7 casts a fight against 1.8..2.6), surprise / turn order (monster initiative 11..13 on both sides' terms, the
party's fastest 15..20), hall rate and HP setting (level 1 is untrained; R5e).

**Changes.**
- `tables/balance.ts`: `tierShift` (integer; the world writes max(0, entry + shift) of the user's own row into its copy of the data image, `world.ts`
  `TIER_BASE`; no hook, no rule change; only the shift is stored) and `limitCap` = [base, from, step] (integers; cap = base + step x max(0, level - from));
  version 4. Difficulty stays 2 (the user's decision): the party power keeps difficulty 2's divisor, only the base row moves (now 0, 0, 0, 3: the
  options screen still steps 0..3, three of them now differ by power only).
- Engine hook **H8** `Mm2WorldExt.encounterLimit(limit, level, state)` (7.2; `tools/mm2/remake/engine.ts` `withEncounterLimit`): around each run of
  the generator (the prompt's preview, its replays, the real run) the map's limit A4-22032 is lowered to the hook's value and restored; absent = MM2
  unchanged (a test compares no hook with a hook that returns the map's limit). The world's hook applies `limitCap`.
- `balance/fit.ts`: `--tiershift`, `--cap b,f,s|none|fit` (fit = chosen at factor 1 among six candidates after the difficulty), `--bands`, `--start
  prior`, `--lowweight` (cells at L <= 6), `--floorup` (default no: a knob may lower the floor, not raise it above MM1's getod 0x2F).
- World build 7 (the data image changed): older saves are refused by the fingerprint check.

**Fit.** `npx tsx tools/mm1-on-mm2/balance/fit.ts --n 120 --nfit 30 --sweeps 2 --grid 1,3,6,9,12,15,20 --diff 2 --tiershift -2 --cap fit --write`
(5,991 s). Cap losses at factor 1: none 37.8, [5,4,1] 32.2, [5,5,2] 32.4, [6,6,3] 33.1, [5,3,1] 33.3, [6,4,2] 34.9: **[5, 4, 1]** (5 at L1..L4, then
+1 a level: 10 at L9, 16 at L15). Fit report against the R5d table on the same fights: weighted in tolerance 9.7 / 55 (R5d 6.0), at L_a 7 (3); mean
|win diff| over the sets 0.11 (0.16), HP 0.11 (0.13), rounds 1.6 (2.0); signed win -0.03, HP -0.07. Band factors (HP / AC / damage / speed / XP):
1: 60/100/250/130/95, 2: 40/100/115/115/160, 3: 35/100/200/90/225, 4: 50/100/250/100/365, 5: 130/100/100/100/1000, 6: 50/100/150/80/125,
7: 100/100/150/100/1000, 8: 115/115/115/100/1000, 9: 115/100/130/100/1000, 10: 100/115/100/115/1000, 11-12: 100 (XP 1000 / 100).

**Result** (independent check: 55 areas x levels 1, 3, 6, 9, 12, 15, 20, 80 fights a side, salt 0x3c3c3c3c, Sorpigal's hall rate, Normal HP; signed =
MM2 - MM1; win / HP lost):

| | R5d table | R5f table |
|---|---|---|
| signed win / abs win | -0.116 / 0.175 | -0.044 / 0.105 |
| signed HP / abs HP | -0.002 / 0.133 | -0.052 / 0.105 |
| cells within tolerance | 61 | 83 |
| fights dropped (round / key cap) | 31 | 13 |
| L1 signed win, HP / abs win / within | -0.246 +0.149 / 0.253 / 7 | -0.101 +0.057 / 0.124 / 11 |
| L3 | -0.307 +0.148 / 0.315 / 4 | -0.100 +0.004 / 0.122 / 9 |
| L6 | -0.231 +0.061 / 0.236 / 5 | -0.117 -0.017 / 0.141 / 10 |
| L9 | -0.003 -0.109 / 0.083 / 11 | +0.008 -0.118 / 0.080 / 13 |
| L12 | +0.067 -0.163 / 0.129 / 9 | +0.067 -0.163 / 0.105 / 8 |
| L15 | -0.049 -0.084 / 0.096 / 10 | -0.039 -0.090 / 0.078 / 15 |
| L20 | -0.044 -0.015 / 0.111 / 15 | -0.030 -0.038 / 0.086 / 17 |

Reading: the low-level win gap is more than halved (25..31 points to 10..12) and the low-level HP gap nearly closes; L9..L20 hold or improve on wins
(abs win 0.080..0.105 against 0.083..0.129) with the HP-lost gap at L9..L12 unchanged (cause 2 of R5b: MM2 parties carry about twice the HP). The full
fit gives back part of what the emulations reached at L1..L6 (-0.05 / -0.03 / -0.06 with the targeted refit's factors and the same cap): with the
grid weights the low-level cells of the 40 areas whose L_a >= 9 weigh little, and band 1's damage went to 250% (band 1 is also drawn by high-level
parties, rand(1, a) being uniform). A refit with `--lowweight 2` or a band-1 split by level is the next step (open, `m1m2-balance-low`).

Accepted divergences (R5f): the tier-base row shifted (non-canonical; difficulties 0..2 differ by power only); the monster limit capped by the party's
level through H8 (non-canonical, remake-only); low-level win gap about 10 points; HP gap at L9..L12 (cause 2) open; fixed fights not calibrated.

### R4b note (2026-12-05): items past 256

The user's decision: extend MM2's item table beyond 256 records for this mode only, so MM1's 21 overflow items stop folding onto a sibling record (R4).
Plain MM2 must not change: every addition is optional and inert without the hook (all MM2 vector tests unchanged).

**Design (the item page).** MM2 stores an item as three parallel bytes, id / charges / flags (+0x28 / +0x2E / +0x34 equipped, +0x3A / +0x40 / +0x46
pack, found buffer A4-16156 / -16150 / -16153, shop slots A4-23052 / -23064 / -23070), and its own code moves the three together everywhere (trade,
discard, compaction, buy, sell, the hand-over). A parallel "page byte" beside them would have to be moved at every one of those sites, many inside
routines the remake runs on the 68000 interpreter. The flags byte already travels with the id, and R4's pairs (id, flags) are already one to one per MM1
item, so **the flags byte is the page**: an overflow item keeps its sibling's byte id (same class range, so every id-range rule: equip classes, melee /
missile / armour, loot rows, is unchanged) and owns record 256 + k, selected wherever the game reads an item's record by the pair. The id and flags
assignment is R4's (no byte moved), so the member-record bridge (fields.ts transform 2), CSET and the differential are unchanged (609 handlers, 11 gate,
522 translated, 522 `same`). The overflow item's own record carries its name, price, class mask, constant bonus, use power and damage; armour's AC base is
its AC minus the enchantment its flags carry (MM2 adds it back).

**Engine (H6, optional).** `Mm2World.xitems = { raw, keys, names }` (records 256 + k, items.dat layout; `keys[k]` = id | flags << 8). The engine maps
the records read only at `XIT_BASE` (0x240000, `image.ts`, shared by snapshots, never saved: rebuilt from the world at load) and installs
`FlatMem.xitem` (rules-mem `ItemPage`). Without `xitems`: no region, no page, no hook (null control in the test).

**Census of every items.dat record read** (A4-16126; the user's CODE scanned for every A4-16126..-16107 displacement: 17 sites, all `MULU id, 20`
then `LEA A4-16126 (+field), An`, plus the overlay's loader):

| Site | Routine | Who runs it in the remake | Handling |
|---|---|---|---|
| CODE+0x37A8 | 0x3730 item list (names, sheet / roster) | TS rules9 `items` + interpreter | page: flags = the id's address + 12 |
| CODE+0xEA52 | 0xE94A use (explore sheet) | interpreter (sheet 0x907A) | page: pack / equipped slot by the key |
| CODE+0xEE6A | 0xED9C equip command (mask, cursed, 0xF0) | TS rules4 `equipCommand` + interpreter | page: pack slot |
| CODE+0xF132 / 0xF1E2 | 0xF110 / 0xF1C0 stat bonus off / on | TS rules3 `itemStatBonus` + interpreter | page: equipped slot (ch, slot args) |
| CODE+0xF2AA / 0xF3A6 | 0xF270 / 0xF36C unequip / equip (damage, AC) | TS rules3 `unequipItem` / `equipItem` + interpreter | page: equipped slot |
| CODE+0x13A68 | 0x1394A use (battle) | TS rules11 `useCommand` (+ rules4 `useItem` through its `rec`) + interpreter | page: pack / equipped slot |
| CODE+0x1AC3E | 0x1AB0C found item to a pack (name) | interpreter (the chest hand-over's picture) | page: the routine's flags local |
| CODE+0x1B6C4 | 0x1B646 shop mirrors the buyer's pack (record pointers A4-23046) | TS rules8 `restock` + engine `shopSell` + interpreter | page: buyer's pack flags; every later read goes through the pointer (price rules5 `shopPrice`, sell rules6, class mask) |
| CODE+0x1C114 | 0x1C00E stock lists (pointers A4-23046) | TS rules8 `restock` + engine `shopBuy` (debug) + interpreter | page: lists 1 and 3 by their plus bytes; list 2 (the day's plus replaces the flags) and list 4 (counts) keep MM2's record |
| CODE+0x122A6 | 0x12206 loot roll (+0x0E / +0x0F before flags exist) | TS rules3 `lootItem` | MM2's record (no flags yet): gap 1 |
| CODE+0xD974 | 0xD89C service 129..131 random item (name) | interpreter (picture) | MM2's record (rolled id, no flags): not an overflow path |
| CODE+0x18E9A / 0x190DA / 0x19358 / 0x196F0 | quests 201 / 202 (gold word, names; quest byte +0x78 holds an id only) | TS rules12 + interpreter | MM2's record (no flags): gap 2 |
| OVL+0x6CA / 0x6E6 | the items.dat loader | not run (the engine loads tables) | n/a |

The 11 page sites are hooks on the interpreter (`M68k.hooks`, null unless a page is installed): at the LEA, D0 = 20 * id becomes the page record's
offset from the table, so the LEA and every pointer made from it reach the page record (cpu.ts `ITEM_SITES`, flags address from the routine's frame).
The TS ports call rules-mem `itemRecAt(m, id, flagsAt)`, which reads the flags byte only when a page is installed (strict footprints unchanged).
View only: `itemName` / `itemRecord` (engine) for the party and found-buffer names and the remaster sheet's class tint.

**Known gaps.** (1) MM2's loot roll picks a byte id and random flags: a roll that lands on an overflow pair yields that item (R4 had the same pair
collision); the roll itself reads the sibling's +0x0E / +0x0F. (2) Quests and service 129..131 read MM2's record by id (MM2 content, unused by MM1's
world). (3) Anything that rewrites an item's flags re-keys it: MM2's enchantment / curse effects on an overflow item turn it into its sibling with
those flags. (4) Shop list 2's calendar plus replaces the flags, so an overflow item stocked there sells as its sibling (`town.ts` stocks MM1's weapon
list in lists 1 and 2: the list-1 copy is the item's own). (5) Event-script item scans (opcode 0x16) and removals (0x28) match the byte id only, so they
cannot tell an overflow item from its sibling (unchanged from R4; MM1 handlers' item ids go through the bridge with flags). (6) View-only emits
(`treasure`, `search`, `loot-taken`, `bought`) and the remaster's shop-list tint name / tint by id.

**Tests.** `tools/mm1-on-mm2/__tests__/items-page.test.ts`: every MM1 item reaches a distinct record (255 addresses; null control without the page:
255 - 21); records 256.. equal each item's own conversion; equip / unequip on the interpreter (0xF36C / 0xF270) equal the ports and the reference
"sibling record overwritten by the item's own" for all 21; the sheet run whole: equip applies the item's own bonus, use spends a charge of an item whose
sibling has no power (null control: none spent); shop mirror and stock lists (port = interpreter, pointers into the page, list 2 not), prices and the
sale equal the reference and differ from the fold; the found-buffer hand-over and the item list print the item's own name; a save round-trips. The world
fingerprint's builder version is 5 and covers the page.

### R6 note (2026-12-05): art

Round R6 "art": a candidates generator, a review sheet for the user and the reviewed-row gate in the mode's view. Decision 4 holds: **nothing draws with
MM2 art until the user has reviewed the row**; the committed table has every row unreviewed, so the mode still shows MM1's EGA art everywhere.

**Table (`m1m2-art-table`).** `tools/mm1-on-mm2/tables/art.ts`: `ART_ROWS` = `{ kind, index, cand[], why[], pick, reviewed }` and `ART_FINGERPRINT` (counts
only: 195 MM1 monsters, 69 MM1 pictures, 72 `NN.anm`, 5 area rows). Integers and booleans only; the file has no string literal (test). 74 rows:

| Kind | Rows | Index | Candidates (up to 5, best first) |
|---|---|---|---|
| 0 monster picture | 69 (the MONPIX entries some MM1 record uses; 7 of 76 are unused) | MM1 picture (record byte +0x1F) | MM2 picture ids (monsters.dat byte 0x15 & 0x7F = `NN.anm`) |
| 1 area | 5: town, cave, castle, dungeon, overland (world.ts `Kind`) | world kind | 1 town / 2 cave / 3 castle files, 4 MM2's overland drawing |

`pick` = a candidate or -1 (keep MM1 EGA); `why` = reason bits per candidate (art.ts `WHY_*`: undead, ranged, same special attack, same spell, tier within 1,
HP within x2, same attacks, R4's slot default; areas: what the world loads, same layout other family, MM2 terrain from MM1 biomes).

**Generator** (`art.ts` `generateArt`, inputs `art-node.ts`). Structure only, never names:
- Monsters: every MM1 record of a picture is converted to MM2's codes by R4's own rule (`content.ts` `mm2MonsterRecord`, factor 1) and compared with each MM2
  record of a candidate picture (MM2's own monsters.dat): undead / ranged mismatches cost most, then spell presence, effect, tier distance, log HP ratio,
  attacks; a picture's score is the members' mean best-pair distance. A ranking for the sheet's order only (hyp). 29 distinct MM2 pictures lead a row, at most
  8 rows share a leader; R4's default (the MM2 picture of the record's own slot) is among the 5 candidates of 29 rows and first in 6.
- Areas: the first candidate is the family the world's area type loads now (`AREA_RANGES`, rules13 `loadAreaImages`); another indoor family is offered only
  when its three files' clip layouts (frame counts and sizes) equal the first's in the user's files. Result: town and cave offer each other; castle's
  files differ in layout, so castle and dungeon offer castle only; the overland offers MM2's own drawing (the world's terrain from MM1's biomes, R1).

**Review sheet.** `npm run m1m2:art-review` writes `build/m1m2-art/index.html` and `png/` (gitignored), ~12 s. Per monster row: MM1's picture as the game's own
`monstpix` CODE+0xDC1C draws it (run from the user's MM.EXE on the MM1 interpreter with video, `readpix_` over MONPIX.DTA; the box (64, 16) 104 x 96 is
measured by a two-fill test) beside the top 3 MM2 `.anm` frame 0 pictures with the reasons in words. Per area row: two screens of the kind, MM1's arrival as the
game's `draw` paints it (`Mm1Engine.newGame({ screen })`, light counter set) beside MM2's view redraw CODE+0x53A0 of the same square on the built world with
each candidate family substituted. Radio buttons per row ("keep the MM1 picture" preselected), choices kept in the browser's local storage, a text box with
`row=choice` lines and "Download picks". `art-apply.ts <picks.txt>` marks the listed rows reviewed (a choice that is not a candidate is refused) and rewrites
the table; `--write-table` on the review script regenerates candidates and keeps reviews whose pick is still a candidate (drift is printed).

**Gate** (`art.ts` `gate`, `monsterArt`, `areaArt`; `view.ts`). A row draws MM2 art only when `reviewed` and `pick` is one of its candidates.
- Encounter / battle picture (new in this mode's view): the group's first monster id -> `MONSTER_SLOTS` -> the MM1 record -> its picture row -> the MM2
  `NN.anm` (animated) or MM1's EGA picture from the game's `monstpix`. MM2's own records past MM1's slots (0xE7..) have no row and draw nothing.
- View: a screen whose area row is reviewed with an MM2 pick draws MM2's view redraw of the square (`viewPicture`) with the picked family's files
  (`familyFile`); otherwise MM1's EGA walker. The status line counts the rows reviewed for MM2.
- **Correction to R4** ("monster pictures are MM2's of the slot"): the monster record's byte 0x15 is still MM2's slot byte (it feeds only the engine's
  encounter load, the screen palette record), but the view never draws it; the picture goes through the gate. Art is presentation only: no row changes a
  byte of the built world (`worldFingerprint` unchanged, builder version 5), so a review never invalidates a save.
- Water slots 0xE1..0xE6: their picture goes through the gate like any slot (the "placeholder until art review" note in `tables/monsters.ts` is replaced).
  The slots' content stays R4's (MM1 level 1..5, type 1): MM1's own aquatic records (the 7 that share MM1's last picture) are all level 11..12, too strong for
  MM2's set-10 rolls (open `m1m2-water-slots`, a content choice for the user).

**Tests** (`__tests__/art.test.ts`): table shape; the no-names guard (no quote character, only the table's own identifiers, the formatter's output too); the
gate (unreviewed rows draw EGA whatever their pick, a reviewed non-candidate draws EGA, null control: a pick without a review); file substitution; the picks
file (refusals, input unchanged, merge keeps reviews and reports drift); with the user's files: the generator drift test (regenerating gives the committed
candidates and reasons), every MM1 slot maps to a row and draws EGA while unreviewed, the `monstpix` box. The EGA pictures agree 97.4% by pixel with the
walker's MONPIX atlas (the same pictures; colour remaps differ on some, the game's own run is the reference). No engine or rule file changed.

Open: signs (MM1 `treaspix` / `loadcas` pictures; this mode's events draw none) and sounds (design 6 wanted them in the same table); per-screen area rows
(a kind is one row now; screen 13's mixed sets follow its kind); an overland pick other than MM2's own drawing; MM2 monster placement by the size flag
(bit 7 of byte 0x15; the view centres the picture); the user's review itself (`m1m2-art-review`).

### R6b note (2026-12-07): the NES version's art as a third choice

Each art row can now pick the NES version's art (MM1 NES ROM under `data/mm1/nes/`, tools/mm1/nes/) beside MM1 EGA and MM2. Table format 2
(`tables/art.ts` `ART_VERSION = 2`, still integers and booleans only): every row gains `nes`, its NES candidates. A monster row lists the NES picture ids
of the DOS monsters that use its DOS picture (the NES monster table is in DOS order, 195 of 195; the two versions group pictures differently, so 49 of the
69 rows list two or more, all shown); an area row lists `[0]` = the NES view. A NES pick is stored as `1000 + id` (`ART_NES`; area rows `1000`); the picks
file writes `nes<id>` / `nes`. Format-1 tables (no `nes`) and old picks files load unchanged; a generation without the ROM keeps the table's NES
candidates. The gate (`art.ts` `gate`) returns `{ src: 'nes' }` for a reviewed NES pick; `view.ts` fetches the ROM only then and draws the NES picture
in the monster box (pictures.ts, transparent pixels black) or the NES game's own view of the square (firstperson.ts `runView`, NES area =
`NES_AREA_TO_DOS` inverted, same x / y / facing) in the 3D window; without the ROM, or while it loads, the row draws MM1 EGA (`withRom`). NES colours are
the NES spec's master palette (hyp).

Review sheet: NES candidates per row (blue frame), plus `review-standalone.html` with every image inline. The three images reported blank: `mm2-52`
really was blank, its `.anm` frame 0 is empty (the picture's animation brings the monster in); stills now use the first frame that draws anything
(`firstShownFrame`). `a3-s37` / `a3-s44` were not blank: MM1's EGA dungeon wall set is two colours (white bricks on black, the game makes no palette call)
and the arrival squares faced a wall at arm's length, so the picture was one white brick face. Previews now stand on the arrival square facing its most
open direction (most floor / ceiling in the EGA view's middle band), the same pose for the MM2 and NES pictures. Presentation only; no engine or rule file
changed.

### R8 note (2026-12-07): gate exit, start kit, MM2's screen in play

Three user decisions after the R7 play audit (`docs/mm1-on-mm2/play-audit-2026-12.md`, findings 5-7, 11), smallest first.

- **Gate exit (`m1m2-gate-exit`).** `gate-run.ts` `runGate` takes `escExit` (world.ts passes it for every XGATE run): once the original was given Esc,
  its next key request ends the run as "no match" (`end: 'esc'`), keeping the overlay scratch written so far; a gate that ends on Esc by itself never asks
  again and is unchanged. Remake-only; CAVE7's typed-word square `f4dd` (7, 11) can now be left: Esc, then the party moves (a turn on the square runs the
  cell again, MM2's rule; Esc again). Tests `__tests__/gate-exit.test.ts`: every gate square with made-up keys ('#', Enter, Space, Esc) ends with no match
  and never reaches a match-path address; runs the original ends by itself are byte-equal with and without `escExit`; null control: without it CAVE7
  keeps asking; in play, Esc and a step. No answer was typed, searched for or recorded.
- **Start kit (`m1m2-start-kit`).** A character made in this mode starts with the gold of MM2's pre-made roster record 0 (`start-kit.ts`
  `START_KIT_SLOT`; slot checked against the user's file: the only pre-made record with gold). The amount is read from the user's roster.dat at load
  (u32 LE +0x66, `M1m2World.startGold`) and never written in code or docs. **Per character**, as MM2's gold field +0x66 is per record (the party pool
  routines share it), so six new characters carry six times the amount. Applied through the new optional hook **H9** `afterFront` (7.2) in
  `tools/mm2/remake/engine.ts` `runFront`: the front end replays from its snapshot at every key, so the change must be part of each replay, before the
  screen's roster save (the copy game over reads back) and the next screen's snapshot. MM2's creation (game-rules 14.2: starting gold 0) and plain MM2 are
  unchanged (null control in `__tests__/start-kit.test.ts`). Balance: the R5-R5f fits used parties equipped from MM1's shops at their level, so the
  kit does not change the fitted tables; it narrows the gap between a fresh party and the fit's level-1 reference (it pays for some shop gear or a
  temple visit, about one guild fee per character), and the town fights a fresh party meets remain harder than the fit assumes. No refit.
- **MM2's screen in play (`m1m2-play-screen`).** The mode's view (`view.ts`) is now MM2's original-mode surface for every mode (front end, explore
  options, event text, services, the encounter prompt, battle, game over; M = MM2's auto-map, CODE+0x223A), not only the front end. The surface
  (`tools/mm-classic/mm2/view.ts` `createMm2OriginalSurface`) takes optional hooks `Mm2OriginalHooks`: `loadWalker` (the fallback walker: MM1's EGA
  view here), `viewPicture` (the 3D window: 'walker', a canvas scaled into the window, or null = MM2's view redraw) and `encounterPicture` (a canvas in the
  game's 96 x 96 box instead of the `.anm`). Absent = plain MM2 unchanged. This mode: the 3D window is MM1's EGA walker (the same 208 x 120 window at
  (8, 8) of the walker canvas as MM2's) or, for a reviewed area row, MM2's view redraw with the picked family (R6 gate); the box holds MM1's monster
  picture (or a reviewed `.anm`; while loading an empty box, never MM2's slot picture byte 0x15). The entry's walker key map loses M (the debug fight);
  F7 (HP setting), `window.__m1m2Shell`, save / load are kept. Tests `__tests__/play-screen.test.ts` (M = the auto-map command in Sorpigal, no fight;
  the screen's Esc leaves the CAVE7 gate; null control: the old key map's M). Browser check: `docs/mm1-on-mm2/play-audit-2026-12.md` "Follow-up R8".

Open: `m1m2-roster-towns` (not done: the inn's roster screen still names MM2's towns), `m1m2-gate-text` (the gate's own prompt is still not shown), the
battle screen's leftover option row over the view (MM2's own composition, hyp), the auto-map is empty without the mapping skill (MM2's rule).

## 9. Risks and open questions

**Risks**

- MM2 code with hard-wired screen numbers or area assumptions beyond the list in 7.1. Mitigation: the census in R1.
- Overland (1.2): either MM1's routes open early through MM2's skills (option A), or the look is wrong (option B).
- Item class overflow in two-handed, missile, armour and shields (1.4) loses some distinct items. **Resolved (R4b):** the overflow items own records 256..276 through the item page (H6); gaps in the R4b note.
- Calibration may not converge for bands where MM2's mechanics differ in kind: MM2's statuses, MM1's 32 monster abilities. The fallback is per-band hand factors, reported as such. **R5b:** confirmed for a deeper reason: MM1's generator scales the group to the party's level and MM2's does not, so per-band factors fit one level per area (8 R5b note, options a-e).
- The lifter's coverage. The fallback `X86_RUN` keeps every handler playable, at the cost of the bridge's round trip.
- MM2's text window width, if MM1's strings need heavy re-flow.

**The user's answers (2026-12-05)** (replacing the open questions)

1. Overland: **hybrid**. MM2 terrain and its movement skills on mountain / forest / water squares (from the biomes of MM1's blocking faces), plus a remake-only solid edge for the map borders and for the walls that gate MM1's progression, chosen from the reachability report (1.2). Built in R1.
2. Invented placements (guild door next to each inn, own words; skill teachers in Sorpigal only, the user's choice 2026-12-05): R4.
3. Items that do not fit MM2's id classes: **extend the item table** (R4; R1 keeps MM2's items and does not preclude it). Done in R4b (the item page, H6).
4. MM2 hirelings: none.
5. The ending's XP: **scaled to MM2's XP curve** at the same progress (`m1m2-ending`).
6. Travel spells: blocked per screen with attrib +0x1A where they would skip MM1's gates. R1 sets the three bits on every screen (1.1); exceptions are a table.
7. Hooks H1-H4: approved, optional and additive, added only when a round needs them (7.2).

### R6c note (2026-12-07): the MM2 Japanese SNES edition's art as a fourth choice

A monster row can pick the Japanese Super Famicom MM2's picture (ROM under `data/mm2/snes-jp/`; format and codec in docs/mm2/snes/data-structure.md §5). Table format 3
(`ART_VERSION = 3`): every row gains `jp`. A monster row lists, in candidate order and at most 8, the JP values `asset * 16 + palette nibble` of the JP monsters whose Amiga picture
id is one of the row's first three MM2 candidates (`art.ts` `jpCandidates`); area rows have none (the JP view is not decoded). A JP pick is stored as `2000 + value` (`ART_JP`); the picks file writes
`jp<value>`. Old tables and picks load unchanged (a row without `jp` has no JP choice); a generation without the ROM keeps the table's JP candidates. The gate returns `{ src: 'jp' }`; `view.ts` fetches the ROM only
for a JP pick and draws the primary pose in the monster box (the game's own decoder, `art-pictures.ts` `jpMonsterPicture`), falling back to MM1 EGA without the ROM (`withRom`). Review sheet: green-frame JP choices,
pose plus whole sheet, labelled with the MM2 monsters whose JP record uses it (exact byte match; generated sheet only). Open: `m1m2-art-jp-more` (browser check, pose rule, area rows).

### R6d note (2026-12-07): the two SNES editions' first-person views as area choices

Area rows gain two choices from the user's SNES ROMs (`ART_VERSION = 4`, new `snes` field): the **EUR** view (`snes` = EUR area types, world kind's type first, indoor {0,1,2,5} / outdoor {3,4,6};
pick `4000 + type`, picks file `eu<type>`; `tools/mm2/snes/eurview.ts`) and the **JP** view (`jp` = `1600 + group`, the four tile-set groups of the JP area ranges 0-4 / 5-32 / 33-54 / 55+; pick `2000 + value`,
picks file `jpv<group>`; `tools/mm2/snes/jpview.ts`). Both run the game's own view routine on the 65816 harness (spec: `docs/mm2/snes/data-structure.md` 4.5 and 5.5) with the built world's
map for the square swapped in (EUR: 256-byte wall half; JP: 512 bytes), same squares and facings as the other previews. The gate returns `{ src: 'snes' }` / `{ src: 'jp', value >= 1600 }`; `view.ts` fetches
the ROM at run time (`data/mm2/snes/`, `data/mm2/snes-jp/`), boots the viewer lazily (EUR about 8M, JP about 22M interpreted steps, a few seconds; the EGA walker shows meanwhile) and falls back to MM1 EGA
without the ROM (`withRom(..., haveJp, haveEur)`). Old tables and picks load unchanged; a generation without a ROM keeps the table's candidates. Review sheet: orange frame = EUR views, green = JP views, one option per
type / group. The 4 JP groups' meaning per screen is not known, so every row offers all four. Open: `m1m2-art-jp-more`.

### A1 note (2026-12-13): other platforms' art as extracted files (`rt-port-m1m2-art-cache`)

Run-time rule phase A1 (docs/remake-runtime-interpreter-inventory.md G4-G6, retired). User decision 2026-12-08: art from other platforms is extracted by offline
tooling, never at load or in play. The R6b-R6d paths above that read a ROM at run time and ran the NES view routine (6502), the SNES view routines and the JP
picture decoder (65816) in the browser are gone from the play path.

- **Extractor.** `npm run m1m2:art-extract` (`art-extract.ts`, library `art-extract-lib.ts`; the npm script bundles it with esbuild and runs it with node,
  because tsx's name-keeping wrappers make the interpreters' per-step closures about 25 times slower). For every reviewed row of `tables/art.ts` whose pick is
  NES, JP or EUR art (`--all`: every such candidate of every row) it writes to the gitignored `public/assets/mm1-on-mm2/art/`: one PNG per monster picture
  (`pic-nes<id>.png`, `pic-jp<value>.png`; the NES pictures too, although `nes/pictures.ts` is plain TypeScript: no other platform's art is decoded in
  play) and, per picked view (`nes`, `eu<type>`, `jpv<group>`), every square (16 x 16) and facing of every screen of the row rendered with the existing
  renderers (now the tooling module `art-console.ts`), deduplicated by pixels (SHA-1) into 64-frame sheets (`view-<key>-<n>.png`), plus `index.json`
  (`art-assets.ts`: frame number per pose, and for the SNES views the FNV-1a of each screen's 512 map bytes they were drawn on). Run it after `art-apply.ts`
  (which now says so). Cost measured on the user's ROMs: NES ~1 ms, EUR ~23 ms, JP ~75 ms a pose (boots 0.5 s / 1.3 s), i.e. 1 s / 24 s / 77 s a screen; the
  largest row (overland, 20 screens) takes about 26 minutes with a JP view. Example run (temporary picks: town = NES view, castle = EUR type 2, two monster
  pictures): 5,120 NES town poses -> 1,851 distinct frames in 29 sheets, 3,072 EUR castle poses -> 123 frames, 175 s, 34 MB (RGBA PNG).
- **Cache key.** The cache is per distinct picture, keyed by pose; no geometry key is assumed. Measured (not proved) for EUR: over 5,120 poses (type 2,
  five screens) the game's own 20 view-cell piece numbers (`$0C37`, `EurViewer.cells`) never map to two different pictures, but they are much finer than the
  pictures (1,737 keys for 222 pictures), so keying by them would save render time only if trusted beyond the poses rendered. A proof would need the
  renderers' read footprint to be independent of x / y; the routines index the map with the party's square, so a read-trace argument does not carry from
  one square to another. Exhaustive rendering is affordable offline, so the extractor renders every pose and the stored output is exactly the renderer's.
- **Play path.** `view.ts` reads only `index.json` and the PNGs (`art-assets.ts` `viewFrame` / `frameCell`); a pick whose file is missing, not yet loaded,
  or a SNES frame drawn on another map draws MM1's EGA art, as an unreviewed row does. No ROM is fetched in play. Guard
  `__tests__/art-assets.test.ts`: the mode's shell entry reaches a CPU core only through `gate-run.ts` (G1) and no module of `tools/mm1/nes/`,
  `tools/mm2/snes/` or the art tooling; the same for the whole shell registry; null controls on the tooling modules. Equality test (skipped without data/):
  NES and JP pictures through `extract()` and `index.json`, one screen per view source (NES every pose, EUR / JP 16 poses) read back through the index equal
  the renderer byte for byte. Browser check (temporary picks under build/, table restored): the town's NES view drawn from the sheets, no ROM request,
  no console error (`build/m1m2-art-a1/`, gitignored).
