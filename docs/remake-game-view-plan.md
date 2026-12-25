# Plan: a common "game view" layer for the remakes

> **Status: APPROVED by the user (2026-12-24); phases 1 (1a-1d) and 2 built 2026-12-24, phases 3-5 open.** What was built and where the plan was wrong: section 8. Written by a planning agent (Fable). Main claims checked against the code afterwards; the rest was not re-checked.
>
> **Decisions (section 7's questions, all as recommended):** (1) Black Crypt's shared map opens only while Wizard Sight is active, as in the original; viewing the recorded map at any
> time is an assist. (2) An empty map says what unlocks it, in remake wording, with the game's own name for the spell or skill only when read from the user's files. (3) The walker debug
> views go behind assist or `?debug=1` (phase 2).

All paths are under `/home/ctemplet/Development/crawl` unless they start with `~`.

## 0. Summary

- **Shape.** Each title keeps its engine, state and `view()`. A per-title adapter translates that into one `GameView` (party, items, map, actions, extras). Shared screens draw only `GameView` and send only action ids back to the adapter.
- **Where.** `tools/remake-ui/` (model, action dispatch, kit, shared screens), with adapters in each title's folder. This is the place `docs/remake-ui-design.md` 3.2 already names.
- **Relation to `MmClassicView`.** `GameView` sits above it. `MmAction` becomes an alias of the shared action type. `MmClassicView` is frozen, not extended.
- **Black Crypt actions.** An action carries a region id and button. It goes through the same verified dispatcher as a real click (`BcUi.run`), skipping only the hit test.
- **Map.** What the game records, what unlocks it, and whether the game's map may be opened now are a normal per-title part of the map description. A fill-as-you-walk map is a separate assist, off by default, stored outside engine state.
- **Phase 1.** Black Crypt adapter, shared inventory and shared automap, in four small steps (section 6).

Premises that need correcting:

1. **`MmClassicView` is not really in use as a data model.** Only the two adapters build it (`tools/mm-classic/mm2/adapter.ts:242`, `mm1/adapter.ts:98`). No composer reads `MmMember`, `MmItemRef`, `MmBattle` or `MmService`; a grep finds them only in `model.ts` and the two adapters. The remaster composers draw from `Mm2View`, `Mm2State` and `Mm1View` directly (`mm2/remaster.ts:23`, `remaster-map.ts:10`, `remaster-sheet.ts` `sheetBook(s, st: Mm2State, ...)`). The part that is shared and tested is `MmAction` + `dispatch.ts` + the `remaster/` scene kit.
2. **"A click and the original key do exactly the same thing" cannot be the test for Black Crypt's inventory.** The original has no keys for item moves; only F1-F4 open a character's inventory (`ui.ts:251`). The parity there is: shared click = the original click on that region.
3. **Two stale documents.**
   - `docs/remake-architecture.md:103` says the BC inventory and spell-book click handlers are not in the shell. They are routed (`ui.ts:350-359`, `inv` and `book` commands).
   - `docs/blackcrypt/amiga/game-rules.md` 1.1 calls `+0x3A..+0x43` worn equipment. Section 18.2 and the engine treat them as the five container words (`engine.ts:257`), and the hand words `+0x1A`/`+0x1C` lie inside the 18-word equipment block.
   - (Both fixed or noted 2026-12-24: the architecture document is corrected; game-rules 1.1 is not edited.)
4. **A walked-squares map is already on screen without assist.** The shell's "walker debug views" panel draws a minimap and a fill-as-you-walk automap for BC (`tools/walker/mount.ts:56-63`, `AutomapState.onEnterCell`). See question 3.

## 1. Types

### 1.1 Sketch (`tools/remake-ui/model.ts`, types only, no imports)

```ts
export const GAME_VIEW_VERSION = 1;

/** Text from the user's files at run time, or a remake label; never committed retail text. */
export interface Label { id: number; text: string | null }
/** Art the kit's back end resolves by name; the title registers the atlas. */
export interface ArtRef { atlas: string; frame: string }
export interface Gauge { key: string; label: string; cur: number; max?: number }

export interface CharView {
  id: number;              // title-native index, stable for the session (BC 0..3 = class slot)
  pos: number;             // display position now (BC formation A4+0x1E74; MM/W6 party order)
  name: string;
  cls: Label; race?: Label;
  level: number; xp?: number;
  hp: Gauge;                              // required
  gauges: Gauge[];                        // sp, food, water, energy, stamina: whatever the title has
  stats: { key: string; label: string; cur: number; base?: number; max?: number }[];  // title's own order and count
  ac?: number | number[];
  conditions: { key: string; label: string; icon?: string }[];   // decoded by the adapter
  alive: boolean; able?: boolean;
  portrait?: ArtRef;
  hands?: { slot: string; busy: boolean }[];   // real-time titles only
  extras?: Record<string, unknown>;
}
export interface PartyView { members: CharView[]; selected: number | null; shared?: Gauge[] }

export interface ItemView {
  ref: string;             // handle valid in this snapshot only ('obj:37', 'm2:1:pack:3')
  kind: number;            // title-native item id or class
  name: string | null;     // null when the game shows no name (Black Crypt shows icons)
  icon?: ArtRef;
  charges?: number; count?: number; weight?: number; cursed?: boolean;
  usableBy?: number[];     // CharView ids; present only when the original shows it, or assist is on
  extras?: Record<string, unknown>;
}
export interface SlotView {
  id: string;                         // title-native ('p1.s5', 'box2.c7', 'eq.3')
  role?: string;                      // open hint for layout only: 'hand.main', 'hand.off', 'body', 'legs', 'pack', ...
  label?: string;
  item: ItemView | null;
  blocked?: string;                   // the game's own reason when known, else undefined
  on: { primary?: string; secondary?: string; drop?: string };   // action ids
}
export interface ContainerView {
  id: string; owner: number | 'party' | 'held' | 'floor';
  layout: { kind: 'doll' | 'grid' | 'list'; cols?: number; page?: number; pages?: number };
  slots: SlotView[];
}
export interface ItemsView { containers: ContainerView[]; held: ItemView | null }

export type EdgeKind = 'open' | 'wall' | 'door' | 'unknown';
export interface MapCell {
  x: number; y: number;
  kind: 'floor' | 'wall' | 'door' | 'stairs' | 'feature' | 'dark' | 'unknown';
  tile?: number;                          // title-native tile index, for the title's own tile art
  edges?: [EdgeKind, EdgeKind, EdgeKind, EdgeKind];   // N E S W, only when geometry === 'edges'
  tip?: string;
}
export interface MapKnowledge {
  /** where the cells come from */
  source: 'game' | 'assist-walked';
  /** what the original records */
  persist: 'stored' | 'transient' | 'none';
  /** the title's own rule, in remake wording */
  rule: { id: string; text: string };     // 'bc.wizard-sight', 'mm2.skill3', 'mm1.none', 'w6.wizard-eye'
  recording: boolean;                     // the rule is met now: squares are being recorded
  viewable: boolean;                      // the game's own map may be opened now
  open?: string;                          // action id of the title's own "open map"
  empty?: string;                         // shown when there is nothing to draw
}
export interface MapView {
  area: { id: string; label: string | null; w: number; h: number };
  geometry: 'cells' | 'edges';
  yUp: boolean;
  cells: MapCell[];                       // known cells only
  party: { x: number; y: number; facing: 0 | 1 | 2 | 3 } | null;
  knowledge: MapKnowledge;
}

export interface UiAction {
  id: string;
  cmd: unknown | null;                    // MM: the exact engine command; null = UI-only
  input?: unknown;                        // title-native input (BC: { region, button, x? }); opaque to the kit
  keys: string[];                         // the title's own keys; [] when the original has none
  label: string; icon?: string;
  member?: number;
  target?: { kind: 'monster' | 'member' | 'item' | 'slot'; index: number };
  plan?: { id: string; when: string }[];  // guarded steps: each fires only while its guard holds
  repeat?: boolean;
  disabled?: string;
}

export interface WaitView { kind: 'modal' | 'choice' | 'member' | 'text' | 'key'; id: string; text?: string[]; answers?: string[] }

export interface GameView<X = unknown> {
  v: typeof GAME_VIEW_VERSION;
  title: string;                          // engine id
  tick: number;
  clock: 'realtime' | 'turn';
  party: PartyView;
  items: ItemsView | null;
  map: MapView | null;
  actions: UiAction[];
  wait: WaitView | null;                  // a state the shared screens must yield to
  extras: X;
}

/** What a title implements. Sections are computed on demand: view() runs every animation frame. */
export interface GameViewSource<X = unknown> {
  readonly version: typeof GAME_VIEW_VERSION;
  party(): PartyView;
  items(): ItemsView | null;
  map(): MapView | null;
  actions(): UiAction[];
  wait(): WaitView | null;
  extras(): X;
  snapshot(): GameView<X>;                // all sections; tests and the debug hook
  perform(id: string): boolean;           // THE one dispatch path; false = not legal now
}
```

**Required:** `v`, `title`, `tick`, `clock`, `party.members[].{id, pos, name, cls, level, hp, alive}`, `actions`.
**Optional:** everything else. A screen hides a component whose data is absent (design principle "unknown stays unknown").

**Extras.** A typed generic `X` per title (`BcExtras`: spell book, memorised lines, hurt/hit display, compass; `Mm2Extras`: clock, service, battle), plus `extras?` bags on `CharView` and `ItemView`. Shared screens are typed `GameView<unknown>`, so they cannot read extras; only a title's own panels do.

**Versions.**
- `GameView` is derived and never saved, so there is no migration.
- `v` is a literal. Adding an optional field does not bump it. A rename or a change of meaning does, and a shared screen refuses a source with another version (falls back to the original screen with a status line).
- `tools/remake-ui/check.ts` `checkGameView(v)` validates the required fields and that the snapshot is plain JSON (no functions, no typed arrays, no reference to engine memory). Every adapter test runs it.

**Hidden information.** The adapter is built with `{ assist: boolean }` and leaves hidden values out of the model when assist is off. Shared screens then cannot leak them by mistake. Null-control test per adapter: with assist off, the JSON of `snapshot()` contains no monster HP and no `usableBy`.

### 1.2 Where each field comes from

| Field | Black Crypt (`BcView`, `engine.ts:139`) | MM2 (`Mm2Member`, `engine.ts:1829`) | MM1 (`Mm1Member`, `engine.ts:191`) | Wizardry 6 (`MemberView`, `engine.ts:1704`) |
|---|---|---|---|---|
| name | `party[k].name` | `name` | `name` | `name` |
| class | `cls` (word +0); label from `CLASS_NAMES` | `clsId` + `cls` string | `cls` number | `cls` string, **no id** |
| level, xp | `level`, `xp` | same | same | same |
| hp | `hp`, `maxHp` | `hp`, `maxHp` | same | same |
| other gauges | `food`, `water`, `energy` | `sp`, `maxSp`; gold, gems, food | same | `stamina`, `sp` pairs per realm, gold |
| stats | **not in the view**; record +0x64..+0x68, max +0x6E..+0x72 (game-rules 1.1): 5 stats | `stats.cur` / `base`, 7 | `stats` / `base`, 7, **different order** (intellect first) | **not in the view** |
| conditions | `status` mask; disease +0x97 / poison +0x9A **not in the view** | `conds` strings | `cond` raw (`mm1/adapter.ts` `condFlags`) | `cond` raw; names of the middle values open |
| ac | `ac` | `ac` | `ac` | `armour[8]` |
| position | `order` (A4+0x1E74) | `slot` | index | index |
| items | `pack` (18 words = 3 pages x 6 boxes, hands included), `boxes` (5), `boxItems` (open one only), `cursor`; **ids and gfx only** | `equippedItems`, `packItems` (id, name, charges, flags, cursed, slot) | `equipped`, `pack` ids + charges; names by lookup | `items` **names only**, `carried`, `equipped[{cat,row,name}]` |
| who can use | item byte +4 class bits (`+0x12B8C`, game-rules 18.2), **not in the view** | `equipClass` (`tools/mm2/rules4`), used by `remaster.ts` | not checked | not in the view |
| map pose | `pose {map,x,y,facing}`, 64 x 64, y up | `pose {screen,x,y,facing}`, 16 x 16 | same shape | `pose`, `levelId`, `local` |
| map knowledge | cell bits 20-27 (`rules-picker.ts:101` `mapTiles`); only exposed while a map picker is up (`engine.ts:276`) | `automap {seen, cells}` (`engine.ts:1913`) | none | none stored (section 5) |
| actions | regions + dispatcher (`ui.ts`) | `Mm2Classic.actions()` | `Mm1Classic.actions()` | `menuKey` / `menuClick` + regions in the waits |

Engine `view()` additions needed (view only, as MM2 did with `automap` and `spellCap`):
- **Black Crypt:** stats cur/max, carried weight (+0xA4), disease/poison, per-item details (class +5, usable bits +4, charges +7, weight +8), and the map tiles outside the picker. Add the last two as pure functions beside the engine (`bcItemInfo(st, id)`, `bcMap(st)`), not as `view()` fields: `mapFrame` scans 4,096 cells and `view()` runs every frame.
- **Wizardry 6:** stats, item ids, class id. Not in phase 1.

### 1.3 Fields that do not align, with a decision each

| Mismatch | Decision |
|---|---|
| Equipment slots: BC 3 pages x 6 typed boxes + 5 containers + 16 cells + held item; MM 6 + 6 lettered; W6 list with 8 categories | No common slot enum. `ContainerView` + `SlotView` with a title-native `id` and an optional `role` hint used only for layout. Unknown role = list row. |
| Held item (BC cursor) vs none | `ItemsView.held`; null elsewhere. A drag is always also possible as two clicks. |
| Walls between squares (MM, W6) vs solid squares (BC) | `MapView.geometry` says which; the renderer has two small paths. Never convert: both directions invent data. |
| Stat count, order, names | A list with keys, in the title's own order. The fixed 7-order of `MmMember.stats` stays an MM matter. |
| Real time vs turn | `clock`. Shared screens never pause a real-time world. Where the original itself stops the world (BC's map overview is a modal picker, game-rules 22), the shared screen uses that same action. |
| Multi-step prompts (MM sheet waits, W6 menus, BC picker / reader / plaque / game menu) | `wait` names the state. Phase 1 screens close and hand the picture back to the original whenever `wait !== null`. Guarded `plan` steps cover the rest. |
| Item identity: BC object ids, MM (member, slot), W6 row | `ItemView.ref` is an opaque handle valid for one snapshot. Screens never keep one across frames; they keep slot ids. |
| Item names: MM and W6 have them, BC mostly shows icons | `name: string \| null`, `icon?: ArtRef`. Not verified: exactly which item text BC prints. |
| Who can use: nobody's original screen shows it (MM: `docs/remake-ui-design.md` 4.1; BC refuses with a message) | In the model only with assist on. |
| Monster health | Not in `GameView` at all in v1. Later, a `foes` section, assist only. |
| Text and labels | `Label.text` from the user's files, or remake wording; `null` when neither. |
| Spell systems | Extras only (`docs/remake-ui-design.md` 3.9). |

## 2. Relation to `MmClassicView`

**Sit above; do not extend, do not replace yet.**

- `tools/mm-classic/mm2/game-view.ts` builds a `GameViewSource` from `Mm2View` plus `Mm2Classic.actions()` directly. It does not go through `MmClassicView`, which lacks the automap, `equipClass` and the sheet waits.
- `MmAction` becomes `export type MmAction = UiAction` in `tools/mm-classic/model.ts`. `UiAction` only adds optional fields, so every existing literal still type-checks. `dispatch.ts` stays, re-exporting the shared functions.
- `MmClassicView`, `MmMember` and the rest are frozen: no new fields. Remove them once the MM remaster sheets draw from `GameView` (phase 5) and nothing reads them.
- The kit files move to `tools/remake-ui/kit/` (`scene`, `canvas`, `raster`, `icons`, `widgets`, `tween`). `tools/mm-classic/remaster/*.ts` stay as one-line re-exports, so the 14 importing files and every MM test keep their paths.
- MM tests stay valid because nothing they call changes: `adapter.test.ts`, `remaster.test.ts`, `assist.test.ts`, `fuzz.test.ts` all run unchanged. Add one test per MM title: a recorded action script through `Mm2Classic.apply` and through `GameViewSource.perform` gives the same command log and save bytes.

## 3. Actions

One rule for all titles: a shared screen only ever calls `source.perform(actionId)`, and every region it draws is `action:<id>`, `seq:`, `plan:` or `ui:` (the existing convention, `kit/scene.ts` header).

**MM (listed actions).** `perform(id)` = `Mm2Classic.apply(view, id)`, then `ctx.command(cmd)`. This is today's path. Keys resolve through `actionForKey` on the same list.

**Black Crypt (regions and a held item).**
- Add `BcUi.press(regionId, button, view, drawn, x?)` to `tools/blackcrypt/remake/ui.ts`. It builds the `InputEvent` that `pressEvent` would return for a hit on that region (`{ code: left ? 2 : 4, id, x, y }`, `rules-input.ts:91`) and calls the existing private `run(ev, view, rects)`.
- The adapter lists one action per region that is live in the current mode: `{ id: 'bc.r2.1e.left', input: { region: 0x1e, button: 'left' }, keys: [], cmd: null }`.
- `x` matters for the status-icon regions 0x41-0x44 (`rules-input.ts`, icon index from `ev.x`); the action carries it.
- The verified dispatcher still decides everything: held-party whitelist, busy hand (+0x5F), dead characters, modal dialogs, the key gate.
- `perform` goes through the same gate the surface's `pointer` uses. Input is dropped while `live.animating || fxBusy()` (`view-factory.ts:377`). Factor that into one local function used by both.
- **Opening.** The shared inventory opens through the game's own action (F1-F4 key event, or regions 0x4B-0x4E), which sets `st.cur` and screen mode 2. The inventory regions only route in mode 2 (`rules-input.ts` `otherModeClick`). The shared screen then draws in place of `inventoryOps`. Closing is the game's own "back" (right click on empty space).
- **Drag = two presses.** Press the source slot (the item goes to the cursor), then the target slot. As a `plan`, the second step is guarded by `held.ref === <the item picked>`. The cursor changes on the next tick, so the plan waits one or more frames and cancels on a mismatch, on `wait !== null`, or after a short timeout.
- **Cost.** Every press costs what the original click costs (`AdjustVitals`, game-rules 18.1-18.2). A drag therefore costs exactly two clicks. No "move directly" shortcut.
- **Keys.** BC actions for the arrow pad and F1-F5 carry the game's keys. Inventory and container actions have `keys: []`.

**Wizardry 6 (later).** Its waits already carry regions and take `menuKey` / `menuClick`. Same pattern as BC: an action carries the title-native input.

## 4. Where it lives, and the boundary

```
tools/remake/                 shell: title-blind, unchanged
tools/remake-ui/              knows no game
  model.ts  actions.ts  check.ts
  kit/      scene, canvas, raster, icons, widgets, tween (moved from mm-classic/remaster)
  screens/  inventory.ts  automap.ts  (later: sheet.ts, frame-eob.ts)
  assist-map.ts              walked-squares store (assist only)
  boundary.test.ts
tools/blackcrypt/remake/game-view.ts        BC adapter
tools/mm-classic/mm2/game-view.ts, mm1/game-view.ts
tools/wizardry6/remake/game-view.ts         later
```

**Enforcement: an import test, not a linter.** `package.json` has a `lint` script and there is an `eslint.config.js` (correction 2026-12-24: the plan said there was none). The import test stays the enforcement: it runs with the tests and covers `import type`. The repo already has the pattern: `tools/mm2/remake/runtime-guard.test.ts:26-48` walks imports with a regex, and `tools/mm1-on-mm2/__tests__/play-audit.test.ts:38` guards the shell's import graph.

`tools/remake-ui/boundary.test.ts` checks:

1. Every `.ts` under `tools/remake-ui/` (tests excepted) imports only relative paths that resolve inside `tools/remake-ui/`. `import type` counts; the runtime-guard regex skips type imports, so this test needs its own. No `node:*`, no `@seer-project/*`.
2. No file under `tools/remake-ui/screens/` contains a title id string literal (`'blackcrypt'`, `'mm1'`, `'mm2'`, `'wizardry6'`).
3. No rules module or engine (`tools/*/rules*.ts`, `tools/blackcrypt/bc-sim.ts`, `tools/*/remake/engine.ts`) imports `tools/remake-ui/`. Engines stay ignorant of the layer.
4. `tools/remake/*.ts` does not import `tools/remake-ui/`.
5. Null control: the checker run on a fixture string with a forbidden import reports it.

## 5. Explored squares

What each original does, checked in the code:

| Title | What is recorded | What unlocks recording | Viewing |
|---|---|---|---|
| **Black Crypt** | One tile index per square in cell bits 20-27; 0xFF = not seen. Kept in the per-map store and in saves (game-rules 22-23). | Wizard Sight (A4+0x1E2A non-zero). `RevealAroundParty` writes the party's square and its four neighbours on a step, a door click, and a few relocations. Turning and casting the spell itself reveal nothing. | The overview opens only while Wizard Sight is active: F5, or the status icon gated by that character's counter +0x85 (`bc-sim.ts:826-828`). The world stops while it is up. TELEPORT's map pick shows the same tiles. |
| **MM2** | One bit per square per screen at A4-20300. | A member with skill 3 and condition < 0x81 (`titleCount(m, 3)`, `rules7.ts:676`). The view redraw marks the party's own square only (`viewdraw.ts:308`, `39-41`; same in `rules10.ts:86`). | M opens the map for any party (game-rules 25.5). Unmarked squares draw no tile. |
| **MM1** | Nothing. No map screen in the original (`docs/remake-ui-design.md` 4.1); even screen, square and facing are hidden. | n/a | n/a |
| **Wizardry 6** | Nothing stored that I found. WIZARD EYE draws 3 x 3 (power 1-3) or 5 x 5 cells around the party from the live maze, as a window at a camp cast (game-rules 43). | The spell, each time. | Only that window. |

**MM2, the specific question.** Squares walked before the party has the skill stay unmarked. The only writer of A4-20300 is `automapMark`, which sets the bit of the square the party stands on at that redraw; there is no back-fill. Consequences of the same code:
- The mark is made before the darkness test, so dark squares are marked.
- Turning in place re-marks the same square.
- A member whose condition is 0x81 or more does not count.

Limits of the check: I grepped every use of that address under `tools/` (writers only in `viewdraw.ts` and `rules10.ts`); I did not prove that no event script writes that memory through a generic opcode. The repo calls it "skill 3"; the name "Cartographer" does not appear under `tools/mm2/`.

**Design.**

- **Default (assist off):** `MapView.cells` holds exactly what the game recorded, and `knowledge` says why.
  - BC: `source: 'game'`, `persist: 'stored'`, `recording` = Wizard Sight non-zero, `viewable` = the F5 / icon gate, `open` = the game's `automap` action. The shared map is another drawing of the same tiles as `mapOps`, opened by the same action, with the world stopped as in the original.
  - MM2: `persist: 'stored'`, `recording` = `titleCount(3) != 0`, `viewable: true`, `open` = the M action.
  - MM1: `persist: 'none'`, `viewable: false`.
  - W6: `persist: 'transient'`; the WIZARD EYE window stays the title's own screen.
- **Empty map.** `knowledge.empty` carries the reason in remake wording. MM2 already does this (`remaster-map.ts:60`: "the game marks squares only while a member has its skill 3"). The skill or spell name is taken from the user's files where the adapter can resolve it; otherwise neutral wording.
- **Fill-as-you-walk (assist, off by default):** a separate map with `source: 'assist-walked'`, drawn with a visible "assist" label.
  - It is stored in `tools/remake-ui/assist-map.ts`, in the per-title store, never in engine memory.
  - This is not optional for BC: the teleport check `+0x6B4A` reads the tile field (game-rules 22), so writing tiles would change a rule and the save bytes.
  - ~~Geometry for walked squares comes from the title's static level through the walker's `CellQuery`.~~ As built it is read from the running game (section 8, phase 2).
  - Test: assist on and off give the same command log and the same save bytes.
- **Needs the user's decision** (question 1): in BC, recorded squares exist in memory after Wizard Sight ends, but the original will not open the overview then. Showing them is more than the original shows at that moment.

**Reuse from `~/Development/seer/packages/dungeon/src`.**

| Piece | Verdict |
|---|---|
| `automap/AutomapState.ts` | ~~Reuse for the assist map only.~~ Not used: `tools/remake-ui` may not import the package (section 8, phase 2). It is exactly a walked-cells bitset per unit with `serialize` / `restore`. It is not the game's knowledge. |
| `automap/AutomapRenderer.ts` | Do not use for the game-rule map. `tileForCell` is Black Crypt's tile dispatch over the static level file, without `RevealWalls`' effect on neighbours (its own header says so) and without live state (doors, pits). The engine's cell bits are the truth. Usable as the tile chooser for BC's assist map. |
| `model/CellQuery.ts` | Reuse on the adapter side as the geometry reader for the assist map: `wallAt` already covers BC's bit flags and W6's shared edges. |
| `schema/level.ts` (`DungeonLevelFile`) | Not as `MapView`. It is a per-install file format with title-named planes and raw entity bytes, not a per-frame description of what the player knows. |
| `Dir4`, `Pose` | Keep the same conventions (0 north, 1 east, 2 south, 3 west; BC y grows north). |

`tools/remake-ui/` itself imports none of it (boundary rule 1); adapters may.

## 6. Phases

Each phase ends green on `npm test`, with original mode byte-identical to before.

### Phase 1a: the model, the BC adapter, no pixels
- **New:** `tools/remake-ui/model.ts`, `actions.ts`, `check.ts`, `boundary.test.ts`; `tools/blackcrypt/remake/game-view.ts` + `game-view.test.ts`.
- **Edit:** `tools/blackcrypt/remake/ui.ts` (add `press`); `tools/blackcrypt/remake/engine.ts` (view-only: stats, weight, disease/poison; `bcItemInfo`, `bcMap` as pure functions).
- **Tests:**
  - Click parity: for every region of the mode-1, mode-2 and mode-3 lists, on twin states, `ui.pointer(centre)` and `ui.press(id)` give equal `UiOut.cmds`, equal `InputState`, and equal engine bytes after one `step`.
  - Null control: a region id not in the current list gives no command; a press while the party is held gives none (except 8, 9, 0x5B).
  - `checkGameView` on snapshots from a new game, with a held item, with an open container.
  - Assist off: no `usableBy`, no monster HP in the JSON. Assist on: `usableBy` equals the `+0x12B8C` class-bit test.
  - Map: without Wizard Sight after ten steps, `cells` is empty, `recording` false, `empty` set. With it, the cells equal `mapTiles` square for square.
  - `engine.test.ts` save / restore unchanged.
- **Done:** no visible change; all above pass.

### Phase 1b: the kit moves
- **Move** `tools/mm-classic/remaster/{scene,canvas,raster,icons,widgets,tween}.ts` to `tools/remake-ui/kit/`; leave re-export files behind. `MmAction = UiAction`. `prefs.ts` stays (MM switches), but `wantsAssist` moves to the kit and is re-exported.
- **Tests:** every existing MM test unchanged and green; `assist.test.ts` scene comparisons identical.
- **Done:** `git diff --stat` shows no MM test edited.

### Phase 1c: shared inventory on Black Crypt (milestone, first half)
- **New:** `tools/remake-ui/screens/inventory.ts` (+ test): `(GameView, uiState) -> Scene`. Containers by `layout.kind`, the held item, a member strip, the selected item's line; regions are `action:` / `plan:` only.
- **Edit:** `tools/blackcrypt/remake/view-factory.ts`. A switch (`?ui=enhanced`, F9, kept in the title store, off by default). While it is on and the game is in screen mode 2 with `wait === null`, the backing store becomes 960 x 630 (three times Black Crypt's 320 x 210 picture; the plan said 960 x 600) and the shared scene is drawn; otherwise the original draws as today. Item art through the scene's `image` op from the title's own generated `items` atlas.
- **Tests:**
  - Scene test in Node (`kit/raster`) on a synthetic world.
  - Region audit: every region id of the composed scene names a listed action (as `fuzz.ts` does for MM).
  - Click parity end to end: a script of ten inventory moves played through the original surface (pointer at region centres) and through the shared screen gives the same command log and the same save bytes.
  - Drag = two presses: same bytes as two clicks. Null control: drop on a slot the game refuses changes no byte.
  - Switch off: original-mode picture hash unchanged.
- **Done:** in a browser, open a character's inventory, move an item hand to pack, into a container, eat; the same with the switch off gives the same save.

### Phase 1d: shared automap on Black Crypt and MM2 (milestone, second half)
- **New:** `tools/remake-ui/screens/automap.ts` (+ test): `cells` and `edges` paths, party arrow, the `empty` reason, zoom, pan. `tools/mm-classic/mm2/game-view.ts` (map section first).
- **Edit:** BC `view-factory.ts` (shared map in place of `mapOps` when the switch is on and the picker is the view-only overview); MM2 `remaster-map.ts` becomes a thin call into the shared screen.
- **Tests:**
  - BC: the drawn cells equal `mapTiles`; a click closes it with the same `pickAnswer` as the original; TELEPORT's pick is left to the original screen.
  - MM2: a party without skill 3 walks 20 squares, zero cells, reason shown; with it, the cells equal `view().automap.seen` bit for bit. Null control: a member with the skill but condition 0x81 marks nothing.
  - MM2 `assist.test.ts` map comparisons unchanged (torch walls stay assist).
- **Done:** one renderer draws both titles' maps; each follows its own rule.

### Phase 2: assist map and the debug panel
- `tools/remake-ui/assist-map.ts` (~~wraps `AutomapState`~~ a small store of its own, see section 8; title store). BC and MM1 adapters offer `source: 'assist-walked'` when assist is on.
- Gate the walker's minimap and automap in `ctx.side` behind assist or `?debug=1`. New TODO id `remake-assist-walker-debug` beside `remake-assist-shell-log`.
- Tests: assist on / off gives the same save bytes and command log; with assist off the side panel has no canvases.

### Phase 3: character sheet and party cards, shared
- `screens/sheet.ts`, `kit` party cards (hands with the busy state for real time). BC first, then MM2 behind its remaster switch.
- Tests: scene tests; BC hand click = region 0x3C-0x3F press parity.

### Phase 4: the Eye of the Beholder arrangement
- `screens/frame-eob.ts`: view at the left, party in two columns at the right with both hands on each card, movement pad under the view. Check against real screenshots first (`docs/remake-ui-design.md` "Decided").
- BC only at first; the original picture is an `image` op in the frame.
- Tests: movement pad = arrow-region parity; a ten-minute scripted session, switch on and off, same save bytes.

### Phase 5: MM onto the shared screens; Wizardry 6 adapter
- MM1 / MM2 sheets and inventory from `GameView` (the sheet waits become `plan` guards). Then delete the unused half of `MmClassicView`.
- W6: view additions (stats, item ids), adapter, `menuClick` actions.
- Update `docs/remake-architecture.md`, `docs/remake-ui-design.md` 3.2 / 3.8 and AGENTS.md "Remake layer" at the end of each phase that changes what they say.

## 7. Risks, what to leave out, questions

**Risks.**
- **Backing-store switch in Black Crypt.** MM2 switches between 320 x 200 and 960 x 600 at F9 (`mm2/remaster-view.ts:39-41`). BC's canvas is taller than 200 rows (`viewHeight`), and I did not verify that the shell lays out cleanly when BC switches mid-session. Needs a browser check in 1c.
- **Real time and plans.** A two-step drag spans ticks; monsters act in between. The guard must cancel cleanly, and the UI must show the item in hand meanwhile (it is: `held`).
- **Per-frame cost.** `view()` already runs every frame. Adapter sections must stay lazy; `bcMap` only when the map is open.
- **Region lists absent.** Without the generated `inputRegions` (`fetchRegionLists` returns null) the BC adapter can list no panel actions. The shared screens must then stay off, with the existing status line.
- ~~**Equipment effects.**~~ Outdated when written: `+0x18088` is ported and applied by the sim (game-rules 19.1).
- **Another session is editing the repo.** W6 and BC files changed today; line numbers above may drift.

**Leave out of v1.**
- Foes and combat, spell pickers, shops, creation, save / load screens, gamepad and focus ring, the narrow layout, notes on maps.
- Any shared item or spell table, and any conversion between cell and edge maps.
- Extending `MmClassicView`.
- Changes to the eslint config.

**Not verified.**
- Whether any MM2 event opcode can write the automap bits.
- ~~Which item text Black Crypt prints, and where.~~ Read since (code): the name of an item is printed in the message area when it comes into the hand (`+0x4130`, name reference = record word +2, 0xFFFF = none); no other item text.
- Whether Wizardry 6 keeps any seen-square data (I read game-rules 43 and grepped the engine; no hit).
- MM1 "no map" rests on `docs/remake-ui-design.md` 4.1 and a grep of its game-rules, not on a read of its key handlers.
- No browser or dev server was run.

**Questions for the user (three).**

1. **Black Crypt: may the shared map show squares the game recorded earlier while Wizard Sight is no longer active?** The original keeps them in memory but will not open its overview then.
   Recommendation: no by default (follow the game; show the reason); allow it under assist as "view the recorded map at any time". The same answer then applies to any later title with a gated map screen.

2. **The reason line on an empty map names the unlock (Wizard Sight; MM2's skill 3).** Is naming it acceptable, and with whose words?
   Recommendation: yes, in remake wording, with the game's own name for the spell or skill only when it is read from the user's files at run time; no name committed.

3. **The shell's "walker debug views" panel already shows a walked-squares map and nearby geometry for Black Crypt without assist.** Move it behind assist or `?debug=1`?
   Recommendation: yes, in phase 2, together with the open item `remake-assist-shell-log`, so one rule covers everything outside the game's own picture.

### Critical Files for Implementation
- /home/ctemplet/Development/crawl/tools/blackcrypt/remake/ui.ts
- /home/ctemplet/Development/crawl/tools/blackcrypt/remake/engine.ts
- /home/ctemplet/Development/crawl/tools/blackcrypt/remake/view-factory.ts
- /home/ctemplet/Development/crawl/tools/mm-classic/model.ts
- /home/ctemplet/Development/crawl/tools/mm-classic/remaster/scene.ts

Also read while implementing:
- /home/ctemplet/Development/crawl/tools/blackcrypt/rules-input.ts
- /home/ctemplet/Development/crawl/tools/blackcrypt/rules-picker.ts
- /home/ctemplet/Development/crawl/tools/mm-classic/mm2/remaster-map.ts
- /home/ctemplet/Development/crawl/tools/mm2/viewdraw.ts
- /home/ctemplet/Development/crawl/tools/mm2/remake/runtime-guard.test.ts
- /home/ctemplet/Development/crawl/tools/walker/mount.ts
- /home/ctemplet/Development/crawl/docs/remake-ui-design.md

## 8. As built (phases 1, 2 and 4, 2026-12-24; phase 5 for MM2, 2026-12-25)

| Phase | Status | Where |
|---|---|---|
| 1a | done | `tools/remake-ui/{model,actions,check}.ts`, `boundary.test.ts`; `tools/blackcrypt/remake/game-view.ts` (`BcGameSource`), `BcUi.press`; view-only read-outs in `engine.ts` (`stats`, `statsMax`, `weight`, `disease`, `poison`, `bcItemInfo`, `bcMap`) |
| 1b | done | `tools/remake-ui/kit/` (scene, canvas, raster, icons, widgets, tween, assist); the old files re-export; `MmAction = UiAction` |
| 1c | done | `tools/remake-ui/screens/inventory.ts`, `host.ts` (`SharedScreens`: which screen, pointer, drag, zoom); `tools/blackcrypt/remake/enhanced-view.ts`; switch `?ui=enhanced` / F9, title store key `enhanced`, off by default |
| 1d | done | `tools/remake-ui/screens/automap.ts` (`drawMap`, `mapPanel`, `composeMap`); BC full screen; MM2 `tools/mm-classic/mm2/game-view.ts` (`mm2Map`), `remaster-map.ts` is a thin call |

**How Black Crypt's view is put together.** The original surface runs unchanged on a canvas of its own and is copied to the shell's canvas pixel for pixel. The shared screen is drawn instead only while the switch
is on and the game is on its inventory screen (mode 2) or its overview map. Exploring, questions, menus, the spell book, TELEPORT's pick and the ending stay the original's. The bottom 30 rows show the game's own
message line, cut from the original picture.

**Differences from the plan.**
- *Region meanings.* The portrait is the mouth (region 0x11): food goes onto the face. Region 5 is the spell book (opens it, or learns a page in hand), not the face. The fifth container box takes chests only.
- *A drag starts only where one press takes the item.* A closed container opens at the first press, so it has no `take` action and cannot be dragged until it is open.
- *A drag onto another member's card* is also two presses: take the item, show that member. The item stays in hand.
- *What is hidden without assist.* Item weight, charges, portions, who can use an item, names of items not in hand, and the maximum of a statistic: the game's sheet only colours a value under or over its maximum.
- *Map.* On the shared map a press on a square or the right button closes it, as in the original; Esc and F5 do too (the original reads no key there). With assist, the recorded squares open from the inventory's Map
  button while the world runs on: presentation only, nothing is sent.
- *Model fields added* (all optional, no version bump): `ArtRef` size and offset, `Gauge.coarse`, `CharView.select`, `stats[].shift`, `ItemView.category`, `SlotView.{empty,open}`, `on.take`, `ContainerView.{label,flip}`,
  `ItemsView.close`, `MapCell.art`, `EdgeKind 'torch'`, `MapView.close`, `GameView.picture` (the live 3D view with its click zones), `GameViewSource.busy`.

**Changed on the way.**
- The overview opened under Wizard Sight before any step froze the page: nothing is recorded yet, the frame is inside out and `mapTiles` loops about 65,000 x 65,000 times. The engine's *view* now returns no tiles for
  such a frame. No state, no save byte; whether the original hangs there too was not checked.
- MM2's empty map cut its reason off after "only while"; it is now wrapped inside the empty map. That is the one MM scene whose drawing changed.

**Found (engine state; fixed the same day in its own commit, new games only).** `BcSim.setChar` (`tools/blackcrypt/bc-sim.ts`) writes the maximum statistics +0x6F / +0x70 as INT, WIS while the current ones at +0x65 / +0x66 are WIS, INT. The default party
therefore starts with those two shown as lowered / raised, and RAISE DEAD, which reloads the current values from the maxima, would swap them. TODO `bc-remake-max-stats`.

### Phase 2: the walked map and the debug panel (built 2026-12-24)

| Part | Where |
|---|---|
| Store | `tools/remake-ui/assist-map.ts` `WalkedMap`: one bit per square and area, one record per game in the title store (`walked.<game id>`; the 40 games walked last are kept) |
| Which game | `GameSession.gameId`: a new id for every new game, carried by the slot envelope as the optional field `game` (never in the engine's bytes); `ViewContext.gameId()`, `saveSlot(name, state, fresh)` |
| Model | `GameView.walked` / `GameViewSource.walked()`: a second `MapView` with `source: 'assist-walked'`; absent (not empty) with assist off |
| Screen | `screens/automap.ts`: a band "Assist: squares walked while assist was on. The original game does not show this map."; buttons Game / Walked where a title has both; `host.ts` `MapWindowState` (zoom, pan) is shared |
| Black Crypt | `BcGameSource.record()` / `walked()`; opened from the inventory's Map button, or from the game's overview |
| MM1 | `tools/mm-classic/mm1/game-view.ts` (map section only); a "Map (assist)" button under the 3D view of the remaster; movement keys still walk while it is open |
| Debug panel | `tools/remake/debug-panel.ts`; `WalkerMount` puts its canvases in the page only with assist or `?debug=1`; the shell hides the label when there is nothing under it |

**Decisions.**
- *The store is its own.* `AutomapState` is in `@seer-project/dungeon`, which `tools/remake-ui` may not import. The bitset is a few lines, so the boundary stays.
- *An older save of the same game* keeps the squares walked since, as a player's own notes would. The game's own map goes back with the save, as before.
- *A new game* has its own id and starts empty; so does a party created in Black Crypt's main menu. Every save slot of one game shares that game's squares. A save from before this change gets a steady id made from its
  time and seed: it starts empty, and two such saves of one game are two records. An exported save carries its id, but the squares stay in the browser that made them.
- *Assist switched on later:* steps before that are not known. The band says so on every walked map and the empty map says it in full. While assist is off nothing is noted; what was noted before is kept, but out of the model.
- *Teleports, spinners, map changes:* the square the party stands on in a drawn frame is noted, per level or screen. Nothing is filled in between two squares.
- *Changed doors and walls* are drawn as they are now, not as they were when walked. Black Crypt asks the game's own reveal routine (`+0x382A`, on a copy of the words it writes) what tile the square would get. MM1 reads
  the visual page of the maze in memory: what the 3D view shows, not whether the edge can be passed. Outdoors MM1's codes are terrain, so only the squares are drawn.
- *Only the squares walked* are drawn, not the ones beside them: in Black Crypt a neighbour's tile would give away false walls.

**Open.** MM2 and Wizardry 6 have no walked map (`remake-walked-mm2-w6`). `remake-assist-shell-log` stays open: the shell's HUD and event log are each title's own text, and each line needs its own decision.

### Phases 3 and 4: party cards and the Eye of the Beholder arrangement (built 2026-12-24, Black Crypt)

| Part | Where |
|---|---|
| Screen | `tools/remake-ui/screens/frame-eob.ts` `composeFrame`: the view at three times its size at the top left, the cards in two columns at the right (front row on top), pad, compass and buttons under the view, the memorised spells under the cards, the message line below |
| Model | `GameView.frame` / `GameViewSource.frame()` (`FrameView`: rows, pad or choices, compass, quick list, a text to show, the right button's action); `CharView` gains `active`, `activate`, `move`, `moving`, `hurt`, `badges`, and `hands` with item, actions and hit number. All optional, no version bump |
| Host | `SharedScreens` screen `'frame'`: a press counts when the button goes down, as in the original; only an item that can be dragged waits for the release; `Region.alt` is the right button's action |
| Black Crypt | `BcGameSource.frame()`, the same switch as before (`?ui=enhanced`, F9) |

**Decisions.**
- *Arrangement* checked against the play field picture in the user's own files: name bar on top of a card, face left, hands stacked at the right (the right, weapon hand on top), 3 x 2 pad under the view, the message bar at the bottom. Drawing and colours are ours.
- *Buttons as in that game*, each one press of Black Crypt's own: left on a hand = the hand box, right on either hand = the weapon box's attack button (the game picks the hand: the right one first, then the Fighter's left),
  Shift + right = the box's other button (the magic of the weapon), the face = F1-F4, the name = the game's changing of places. For a pen or a finger a blade and a star beside the hands are the same two presses.
  **Correction (2026-12-24, found by the play-through bot):** the frame first sent the box's right button for the right hand, so a right click on the weapon did nothing; press-for-press parity tests cannot see such a mistake.
- *Camp* is the game's options toggle; Rest, Game menu and Arrows then stand where the pad was, as in the original.
- *The compass* shows a direction only while the game's own does (its spell).
- *A plaque's text* stays in the frame, cut from the original's panel. The spell book, scrolls and the other questions still hand over to the original screen.
- *Phase 3's separate sheet screen was not built*: for Black Crypt the inventory already holds everything the sheet shows. MM2's sheet stays with phase 5.

**Tests.** Every kind of press against the same press on the original, save bytes compared; a 600-press random session; drags; dead and held party as null controls.

**Not checked.** Touch and long press; a real fight and the door slide in the browser (the feedback was forced by hand); text sizes over 100 % in the browser (tested in Node); phone widths (`remake-shared-narrow`).

### Phase 5, Might and Magic II (built 2026-12-25)

| Part | Where |
|---|---|
| Exploring | the Eye of the Beholder frame (`screens/frame-eob.ts`) with small party cards, the title's commands as buttons, two status lines, the message log, and the game's map beside the view on request |
| Character page | **new** `screens/sheet.ts` `composeSheet`: worn and carried items as lists, statistics, purse; the commands or the question asked now under the party; the spell book in place of the lists; the game's own prompt lines below. Also the battle menu's sheet |
| Map M | the shared full-screen map (`composeMap`, 600 rows), a press on a square ends the game's routine as any key does |
| Party cards | **new** `screens/party.ts`: up to eight, two in a row, at the same place on every screen, fights and shops included |
| Model | `GameView.sheet` (`SheetView`); optional fields on `CharView` (`emblem`, `asked`, `drop`, `facts`, `note`, `tip`), `ItemView` (`glyph`, `unfit`, `tip`), `SlotView` (`mark`, `asked`, `drag`), `ContainerView.drop`, `FrameView` (`commands`, `status`, `log`, `pad.noStrafe`), `FrameButton` (`icon`, `hint`). No version bump |
| Adapter | `tools/mm-classic/mm2/game-view.ts` (`mm2Party`, `mm2Frame`, `mm2Sheet`, `mm2Map`); the same switch as before (`?mmui=remaster`, F9) |

**Decisions.**
- *A second character screen, not the inventory of Black Crypt.* MM2 holds no item on the pointer: a command key, then the key of a slot, a member or a spell. `DragPlan` (take, then put) does not fit. A drag carries a payload the title
  resolves into its own keys (`pk:A` onto `equipped` = E, A), as before.
- *`Mm2Remaster` keeps the pointer and the sending.* It draws the shared screens but not through `SharedScreens`, and there is no `GameViewSource` for MM2: its guarded key plans, tweens and the older screens already run through one path, which
  the click = key tests and the fuzzer cover.
- *Not moved:* encounter, battle, services, chest, events and the front end keep their own layouts. They take the shared cards and, by a colour table (`stoneColours`), the stone colours.
- *The right button* opens the selected member's page while exploring, and is Esc on the page and the map.
- *Class signs stand for portraits*: MM2 has none.

**Checked.** Clicks = keys, command for command and save byte for byte (`remaster.test.ts`); 500 fuzzed steps with 167 mouse-only waits, none without a way out; a short browser pass (walk, open the page, remove and trade by drag, map, F9).
**Not checked.** Touch; a full game; eight members on screen; the browser at text sizes over 100 %.

### Phase 5, Might and Magic I (built 2026-12-25)

The same screens as MM2, filled by `tools/mm-classic/mm1/game-view.ts` (`mm1Party`, `mm1Frame`, `mm1Sheet`), for exploring and for the character page (also the battle's). The fight, the encounter, the quick reference and
the game's own frames keep their layouts, with the shared cards and the stone colours.

- *Commands* are the game's own list, read from the running image; without a compass (the game shows no facing) they take its place. The square and the facing stay assist, as a line under the view.
- *The sheet's rows take a press only while the game asks for an item:* elsewhere it reads a digit as another member and a letter as a command. Then they are dragged.
- *The answers of a question* (gems, gold, food) are the ones the game prints, read off its lines. Those lines are drawn as text (`SheetView.lines`), where MM2 shows a piece of its picture.
- *The right button* opens the page of the member looked at last, and is Esc there. The adapter lists every key at every wait, so the screen is composed again first, as for a left click.
- **`MmClassicView` is gone** (section 2): both adapters are now action lists only, `tools/mm-classic/model.ts` holds `MmAction`.

**Checked.** Clicks = keys, commands and save bytes; 400 fuzzed steps with 134 mouse-only waits, none without a way out (no fight was met in them; `remaster.test.ts` plays one); a browser pass (turn, page, remove, equip, trade question, walked map, F9). **Not checked.** Touch; a full game.

### Phase 5, Wizardry 6 (built 2026-12-25)

The exploring screen, the options menu and the character page, off by default (`?ui=enhanced`, F9), as Black Crypt has them. `tools/wizardry6/remake/enhanced-view.ts` keeps the original surface running on a canvas of
its own; `game-view.ts` (`W6GameSource`) fills the sections; `SharedScreens` runs them (it knows a `sheet` screen now).

- *Every press is the original's:* a step, a turn, the options menu, or a `menuClick` in the middle of a region the game's routine waits on. The waits of `sheet.ts` and `options-menu.ts` say what each region stands for
  (`items`, `ask`, `at`: view only), so nothing is worked out from the picture.
- *Several presses are guarded plans* (a card opens a page = options menu, its entry, the member): each goes out only at its question, one per question, and any other input drops the rest.
- *The page is read from the replay's layer*, since the options menu commits only when it ends.
- *Second round (same day):* the spell pick (exploring and on the page), the use pick, the bag, the skill pages, examine and the text pages stand on the character page (`SheetView.choose`, `SheetView.text`).
  The game's pick is one cursor in a short window; here the whole list is open, and a press on a row sends the game's own arrows to it and takes it (`spell.to.<n>`, worked out when the press goes out, so the
  keyboard may have moved the cursor before). The waits say what they show (`PickNote`, view only). A spell or power dearer than the points left takes no press (the game lets it be marked and refuses it).
  The bag stands in the place of what is worn; items are dragged between the two lists or to the well. Examine and the text pages are cut from the live picture.
- *Third round (same day), fights:* the exploring screen with the groups in the pad's place (`FrameView.panel`) and the order menu's options as buttons; the waits of `combat-menu.ts` say what their regions stand for
  (`PickNote.items` / `ask` / `at`). A press on a group, with either button, is the attack order and that group; the right button on nothing goes back to the member before. The spell and item picks stand on the
  character page, targets are the groups or the cards, and a card wears the order it was given. While a round is played (`round-view.ts`) the game's own lines stand under the view, the cards show the members as the
  boxes of that picture do (`RoundFrame.party`; the engine is already past the round), and the log is told afterwards. An equip order's page works too; its spells are only to look at. Hit points of monsters: assist.
- *Fourth round (same day), after a fight and at a treasure:* the victory lines, the chest (commands, who does it, the possible traps as an open list, SPELL on the character page) and the hand-out, a list whose rows are
  pressed or dragged onto a card (`FrameView.panel` with `drag`; the frame now takes a title's own drags). The module's pauses are shown by `chest-view.ts` after the engine has passed them, so cards and log follow
  the memory of the moment shown (`W6Surface.treasure`). The letters found on a trap are the game's own window, cut out; no text of ours says more. The right button never leaves a chest or a hand-out, because that gives
  the rest up. A press that is several commands (cursor moves, mark and take) blocks the next one until the game has taken them all.
- *Fifth round (same day), meetings:* the person stands in the view (the game's picture and slides), the eight options are buttons, a member is chosen on the cards, and the party's gold stands in the pad's place.
  Buying, selling, giving and using stand on the page of the member who does it, with the whole stock or everything carried as an open list; a price above the gold at hand takes no press (the game would refuse it).
  What is said is the game's own window, cut out; TALK's line is typed on the keyboard or on keys under that window (`notice.keys`, the same 40 keys for everybody). Nothing is suggested, no text of the person's goes into
  the log, and no word is ever listed. The waits of `npc.ts` / `npc-trade.ts` / `npc-talk.ts` say what they show (`NpcWait.pick` / `prompt` / `member`, view only). Slides and pauses are played by the shell after the
  engine has passed them, so cards and log follow that moment's memory (`W6Surface.meeting`). The right button never leaves a meeting.
- *Sixth round (same day), rest and level-up:* a rest stays on the exploring screen, with the cards read from the layer the rest runs on (`RestLive.mem`) and one press to end it. A level stands on the member's page: what
  it brought (against the record as it stood), the skills of the page with one less / one more on every row (`choose.rows[].step`: the game's arrows to that row, then its minus or plus) and the page button; new spells as
  the open list, with how many each realm offers. Neither can be left before it is done, as in the game. The game's lines about each gain are not paced in the remake (they were not before).
- *What the shared screens do not lay out stays the original's:* edit, the disk list, WIZARD EYE's map, locks, the endings' full-screen text, the menus of a new game.
- *Messages* are shown in place: the message window over the pad, the line of row 18 and the effect strip above the view are cut from the live picture.
- *Items:* what is worn is not dragged, because the game neither drops nor trades it. Equip has no drag: the game takes everything off first and asks for each place.
- *Assist:* the facing (the game shows it only while its spell works), the square, stamina as numbers.

**Checked.** `enhanced.test.ts`: same commands and save bytes as clicks on the original for walking, a page, drop, trade and search; same commands for equip; gold typed on the pad; looking changes nothing. A browser pass (walk, page,
equip, a message, the wall line, assist, F9; second round: a cast, the bag, skills, examine, and drags into the bag, out of it and onto a card). Second round in the test: casting and using while exploring and the bag
give the same commands and save bytes as clicks; casting on the page the same commands. Fights: a whole round gives the same save bytes as the same clicks on the
original, and so do a chest and a hand-out; fights, a won one with its treasure and a sprung trap in a browser. Meetings: pooling gold, buying, an offer refused, a gift and a talk with made-up letters give the same
commands as the original's clicks and keys, and save bytes at the points compared; in a browser a greeting, buying, a refused sale, stealing, a talk, leaving and a fight. A level with points given and taken back, and one with
new spells, give the same commands and save bytes as the clicks; both and a rest ended by a press in a browser. **Not checked.** Touch, the text pages, a question a person asks on their own, casting in a meeting in a browser, casting and allies in a fight in a browser, a whole game.
