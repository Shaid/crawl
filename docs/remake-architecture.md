# Remake architecture (decided 2026-11-26)

Home: `crawl`. Seer stays the cross-platform RE toolkit (formats, extractors); the remake shell and engines live here.
Model: a ScummVM-style host. Concept only; no code from ScummVM or any other GPL project is used (see AGENTS.md, no-ports rule).

## Shape

- **Host shell** (one app): launcher, game detection, input, video/canvas, audio, save slots, settings, event/message log, debug overlays. Knows nothing about any game's rules.
- **Engines** (one per title or family): implement the `Engine` contract below. Each wraps that title's harness-verified rules (`tools/<game>/rules*.ts`), which remain the ground truth and are not merged across titles.
- **Detection**: the user supplies their own retail files. Detection fingerprints files (names, sizes, hashes of structure, never committed retail data) and selects the engine and platform variant. No retail data is shipped or committed; tables and assets are generated at load from the user's data.
- **Data tables**: typed shared schema (monsters, spells, items, classes, map events) with title-specific extension fields, generated at load. Tables hold ids; strings are resolved from the user's files.
- **Shared primitives**: only what a parity test proves identical, or what is deliberately parameterised (grid/facing, bit helpers, event log, condition/effect model, vector-test runner). Each title keeps its own exact RNG behind a common interface.

## Engine contract (settled by the Black Crypt engine; code: `tools/remake/engine.ts`)

```ts
interface Engine<World, State, Cmd, Ev, View> {
  id: string;
  timing: { tickMs: number; mode?: 'realtime' | 'turn' };   // BC: 160 (8 PAL vblanks); MM2: mode 'turn'
  detect(files: FileSet): Detection | null;         // sync; FileSet = has/read/size by name, bytes supplied by the shell
  load(files: FileSet, variant: string): World | Promise<World>;   // immutable per-install data (maps, kit)
  newGame(world: World, seed: number, opts?: unknown): State;
  step(state: State, cmds: Cmd[]): Ev[];            // ONE tick, mutates state in place, returns this tick's events
  view(state: State): View;                         // plain data for the shell; no engine internals
  save(state: State): Uint8Array;  restore(world: World, bytes: Uint8Array): State;
  coverage(): CoverageRow[];                        // harness / code / hyp / open / stub per area, for the shell
}
```

Changes from the first draft, and why:

- **`step` mutates and takes `Cmd[]`** instead of `(state, cmd) -> {state, events}`. The verified rules run on one large mutable memory image (Black Crypt's A4 layout), so copying per tick is wrong in cost and in fidelity; snapshots are `save`/`restore`. A tick takes zero or more commands because the game processes a command batch per tick.
- **`step` returns the events array**, not `{state, events}`.
- **`restore(world, bytes)`** needs the `world` (the maps and tables are never in a save).
- **`load` takes extra engine-specific inputs without changing the shell side**: Black Crypt binds its rules tables (generated from the user's data, or the committed vector tables in tests) with `BcEngine.withRules(rules)`, so the shell still calls `load(files, variant)`. Variant-specific rule data therefore lives in the engine factory, not in `FileSet`.
- **`newGame` has optional engine-specific options** (map, pose) as a third argument; the shell may ignore them.
- **Seed is a number**; each engine maps it onto its own exact RNG (`seedToRng`).
- **`FileSet`, `Detection`, `CoverageRow` defined** (the draft left them open). `detect` is synchronous and needs file sizes and a structural check only.
- **`coverage()` added** per the "report coverage" rule.
- The core has **no UI knowledge**: `describeEvent` is a text helper beside the engine; `view` is data. The first shell piece is `tools/blackcrypt/remake/browser.ts` (tick clock + keys + HUD) on the walker page.

## Rules of the road

- Verified rule modules stay per title and untouched by shell work; engines call them, never copy them.
- A rule is shared across titles only after the same function passes both titles' vector sets.
- No rules DSL until 3-4 engines exist and real overlap is visible.
- Every engine reports its coverage (harness / code / hyp / open) from its game-rules status block, so the shell can show it.

## Original code at run time (rule, 2026-12-08)

- Reimplementation is the target. A remake's play path runs TypeScript ports of the game's routines, each equal
  to the original on recorded vectors (read/write footprint, pictures where recorded) with null controls.
- Interpreters and harnesses (`tools/mm2/m68k.ts` / `cpu.ts`, `tools/mm1/x86.ts`, the 6502 / 65816 cores,
  Unicorn, musashi) are test oracles: they produce and replay vectors and grade ports. They are not the
  shipped engine.
- Run-time execution of original code in the browser path is allowed only as a listed, justified, temporary
  exception with a TODO id, in `docs/remake-runtime-interpreter-inventory.md` (inventory and replacement plan).
- New work must not add run-time interpreter use without first adding an exception entry there (site, routine,
  reason, vectors that pin it, TODO id). Art from other platforms' ROMs is extracted by
  offline tooling (an `npm run` extractor the user runs over their own files, output to gitignored
  `public/assets/<title>/<platform>/`), like every other asset; the remake neither boots a console nor
  extracts art at load or during play. Extractors may use the interpreters (they are tooling, not the engine).

## Shell (built 2026-11-27, `tools/remake/`)

One browser app: `tools/remake/index.html` (dev server: `npm run dev`, open `/tools/remake/index.html`; `?launch=<engine id>` starts a detected game directly). Logic is in DOM-free modules, tested by `tools/remake/shell.test.ts` with a fake engine; `shell.ts` is the thin DOM layer.

- `registry.ts` / `engines.ts`: the engine registry. An `EngineEntry` is data plus pure hooks: `{ id, title, dataDirs, assetBase?, engine, bind?, hints }`. `hints` = key map (`KeyMap`), help text, `describeEvent`, `hud(view)` lines, per-region tick ms, `newGameOptions`, optional `viewUrl`. `bind(assets)` returns the runtime engine when it needs more than `(files, variant)` (Black Crypt binds its rules tables). The shell imports no game rules.
- `detect.ts`: a `DataSource` (list + read) supplies names and sizes; a `LazyFileSet` per candidate directory answers `has`/`size` from the listing and fetches bytes only when `detect`/`load` call `read` (sync contract, retried after the fetch). A throwing `detect` counts as not detected. Nothing is hashed or copied. In the dev server the source is `/data-index.json` (names and sizes, `vite.config.ts`) plus the existing `/data/*` middleware.
- `session.ts`: `GameSession` = engine + world + state + `ShellLoop` + event log + slots + autosave. The world is re-loaded from the user's files on every restore.
- `loop.ts`: the generic pacing (tick clock, tap protection, held-key repeat, command budget, catch-up cap), generalised from Black Crypt's `PlayLoop`, which is now a thin subclass.
- `slots.ts`: save slots. Envelope (JSON, version 1): `{ format: 'crawl-slot', version, engine, variant, fingerprint, name, savedAt, tick, seed, data: base64(engine.save()) }`. `fingerprint` = `engine/variant/sorted detection evidence` (file names and sizes, no hashes). Stored in localStorage as `crawl.slot.<engine>.<name>` (autosave = slot `autosave`; IndexedDB would only be needed for very large saves). Export/import is the same envelope as a `.crawlsave` file. Restore checks engine, variant and fingerprint, re-loads the world, calls `engine.restore` and reports any throw as a `SlotError`, leaving the running game untouched.
- `settings.ts`: region (PAL/NTSC, applied where an entry declares `regions`), master volume and mute (the audio service), autosave interval; localStorage `crawl.shell.settings`.
  Per-title settings (2026-12-04): `titleStore(kv, engine)` gives a title its own string store under `crawl.title.<engine>.<key>`, handed to views as the optional `ViewContext.store` (Black Crypt keeps its configuration menu's Configuration.Dat there, game-rules 31). Not part of a save slot.
- Coverage: the launcher shows a grade bar and per-area table from `engine.coverage()` for every registered engine, detected or not (missing-data games are greyed).

**Register an engine:** export an `EngineEntry` from the title's folder (Black Crypt: `tools/blackcrypt/remake/shell-entry.ts`) and add one line to the `Registry` list in `tools/remake/engines.ts`.

**In-shell 3D view (2026-11-28).** An entry may supply `hints.viewFactory(ctx) -> ViewSurface` (types in `registry.ts`). The shell owns the canvas (320x200 backing store, CSS-scaled, `image-rendering: pixelated`), a panel area beside it and the animation-frame loop; `ViewHost` (`viewhost.ts`, DOM-free, tested with a fake factory) runs the factory: it builds the surface lazily (async), calls `surface.render(view, { dtMs, ticks, events })` every frame with `engine.view(state)` now (events only on frames where ticks ran), and calls `dispose()` exactly once on exit and whenever the session's state is replaced (slot load, import, new game: it rebuilds a fresh surface on the new state). A factory or render that throws, or an entry without a factory, leaves the text HUD with the reason shown. The context hands the factory `canvas`, `side`, `assetBase`, `state()`, `command(c)` (click -> a command on the next tick) and `setStatus`. Layout (`shell.css`, since 2026-12-04): the picture column and one 340 px sidebar (HUD, event log, help, save slots, the coverage folded into a details panel); one column on a phone. The canvas keeps its native backing store and is sized in `shell.ts` by `layout.ts` `pictureScale` to the column's width and the window height left under it (a ResizeObserver): `fit` (aspect-correct, the default) or `integer` (whole multiples, fit below 1x), the `Picture` setting (`Settings.scale`); `image-rendering: pixelated`, the frame an outline so pointer mapping stays exact. The status line (`setStatus`) sits under the picture and is cleared when `ViewHost` rebuilds the surface for a replaced state (slot load, import, new game); `ctx.side` (the walker's mini map / strip canvases) is folded under a "walker debug views" label. `hints.describeEvent(e, state)` gets the session's state after the tick as a second, read-only argument (Black Crypt names its party from it); titles that ignore it are unchanged.

How a title opts in: `viewFactory: async ctx => (await import('./view-factory')).createXView(ctx)` in its `shell-entry.ts` (the dynamic import keeps the registry light). The walker renderers are reused, not copied: `tools/remake/walker-surface.ts` (`createWalkerSurface`) mounts a walker `GameView` on the shell's canvases through `tools/walker/mount.ts` (`WalkerMount`: the same composite / `renderCanvas` pipeline, minimap and automap window as the walker page) and keeps it in step with the engine's pose (setPose on a move, a new load on a map change). A title supplies only `poseOf(view)`, `load(level, pose)` and optionally `attach(gameView)` (per-frame hook). Black Crypt (`tools/blackcrypt/remake/view-factory.ts`) loads `BlackCryptView` through `tools/walker/bc-loader.ts` (the loader moved out of `walker.ts` unchanged and is imported back; the walker page behaves as before) and attaches `createBcLive` (monsters, doors, floor items, hit effects, door click -> `openDoor`). MM2 (`tools/mm2/remake/view-factory.ts`) drives `MM2View` from `view().pose`. The walker pages `?game=blackcrypt&play=1` / `?game=mm2&play=1` still work as separate sessions; `viewUrl` is shown only for entries with no factory.

**Pointer and key input (2026-11-29).** The `Engine` contract is unchanged. `ViewSurface` (in `registry.ts`, not `engine.ts`) gained three optional, title-blind hooks: `pointer(e)` (raw `SurfacePointer`: down / up, x / y in the picture's 320x200 backing-store space, button name, modifiers), `key(e)` (raw `SurfaceKey`: DOM code, down / up, OS repeat flag, modifiers; returns true when the title consumed it) and `pick(x, y)` (what is clickable there in the last frame, title-defined, for overlays and tests). `ViewHost` forwards them (`pointer`, `key`, `pick`; a throwing hook is reported in `error` and the surface stays) and exports the pure `toSurface` (client px -> picture px) and `buttonName`. The shell page sends canvas `pointerdown` / `pointerup` and every window key to the host first; a key the surface does not consume falls to the entry's `keymap` / `ShellLoop` as before; the context menu is suppressed on the picture (right button is a game button). Why on the surface and not a new `hints.input`: a title's hit test needs what was drawn this frame (Black Crypt's hotspots exist only as drawn), and the surface already owns that and its lifetime. Tests: `viewhost.test.ts` (forwarding, consumed keys, pick, null control without hooks, throwing hook, client -> picture mapping). Black Crypt's mapping is `tools/blackcrypt/remake/ui.ts` (see `docs/blackcrypt/remake-plan.md` "Input").

**Panels around the 3D view (2026-11-29, Black Crypt).** A title draws its own screen furniture on the same canvas from its `render` hook, after the walker surface has drawn: no shell change and no contract change. Black Crypt's surface paints `panel.ts`'s draw operations (pure: View + its input state words -> sprites, text in palette colours, fills) with `panel-canvas.ts` (atlases, the game font tinted per colour, a per-row palette for the copper gradient) every frame; the walker only re-presents when its draw list changes, so the painter blacks out the panel area first. Layout data are generated from the user's files at asset time (art by blit descriptor, positions from the draw tables), never embedded; the input surface (`ui.ts`) and the painter share the same region lists, so what is clickable is what is drawn.

**Audio (2026-11-29).** `audio.ts` (`ShellAudio`, DOM-free, tested with a fake AudioContext in `audio.test.ts`) is the shell's one audio service: it plays **signed 8-bit PCM** handed in by a title (the user's own sample bytes, loaded by the title at runtime; the shell fetches nothing) on a fixed set of channels (4 by default) with **per-channel voice stealing** (a new voice on a channel stops the one there, as Paula does), a per-voice volume 0..1 and pan -1..1, an optional start delay, a **master volume and mute** (persisted with the other settings; header controls), and a bounded debug log (`window.__crawlAudio.log` on the shell page). The AudioContext is created and resumed on the **first user gesture** (pointer / key on the window); voices before that are logged as `locked` and dropped. The PCM is held sample-for-sample into a buffer at the context's own rate (zero-order hold, so the result does not depend on the browser's resampler; no Amiga output filter). Helpers: `paulaRate(period, region)` = clock / period (PAL 3,546,895 Hz, NTSC 3,579,545 Hz; the service's `region` follows the setting), `paulaPan(ch)` (0 / 3 left, 1 / 2 right), `holdPcm`, `wavBytes` (offline checks). It reaches a title as the optional `ViewContext.audio` member (absent in headless hosts and tests; the Engine contract is unchanged); `ViewHost` passes it through untouched. The shell stops every channel when a session ends. Black Crypt is the first user (`tools/blackcrypt/remake/sound.ts`, `docs/blackcrypt/remake-plan.md` "Sound").

**Audio streams (2026-12-04).** Beside the voice channels, `ShellAudio.stream(source, { leadMs, chunk, tag })` plays a continuous stereo stream from a title's pull source (`StreamSource.render(left, right, rate)`, e.g. a title's music player rendering its own Paula registers): the service pulls `chunk` frames at the context's rate and schedules the buffers back to back `leadMs` (250) ahead of the context clock, through the master gain, so volume and mute apply; nothing is pulled while the context is locked (the source keeps its own time and may catch up), and an underrun resumes 20 ms ahead. A pump timer (40 ms, injectable as `every`; `pump()` for tests) runs while a stream is open; the handle's `stop()` ends it and its scheduled chunks, and `dispose()` ends all. Tests: `audio.test.ts` with the fake context. First user: Black Crypt's epilogue music (`tools/blackcrypt/remake/music.ts`, game-rules 30).

Not in the in-shell view yet: touch controls (pointer events are forwarded, but no on-screen pad), the BC message log and the inventory / spell-book click handlers (`bc-remake-ui-panel`, `bc-input-mode24-handlers`; the screens themselves are drawn), automap zoom, BC spell keys (walker page only), MM2 live scene (`mm2-remake-view`: static map, no monsters, doors not drawn open).

## What the second engine (Might & Magic II, 2026-11-27) taught the contract

`tools/mm2/remake/`, plan in `docs/mm2/remake-plan.md`. A turn-based title on a different memory layout (the 68k DATA hunk of the user's executable) with a rules core that is a set of single routines rather than one simulation. The contract held; three small, additive edits to `tools/remake/engine.ts` and some lessons that are not code:

- **Time is optional.** `timing` gained `mode?: 'realtime' | 'turn'` (absent = realtime, so Black Crypt is unchanged). A `'turn'` engine only advances when a command is given: one command = one `step`, `step(st, [])` is a no-op that returns `[]` and changes no byte, and `tickMs` is only a polling period. A shell must not drive such an engine from a clock (a clock-driven shell that ignores `mode` is harmless because empty steps do nothing). The event `tick` field then counts commands.
- **`newGame` takes `opts?: unknown`** in the contract type (Black Crypt already had it as an engine-specific third argument; the shell passes `hints.newGameOptions`). Typed as `unknown` so each engine narrows it.
- **The "tick" abstraction is a command batch, not a frame**: both engines take `Cmd[]` and return `Ev[]`; nothing else about real time leaked into the contract. Real-time pacing stays in the shell (`ShellLoop`), where it belongs; a turn-based session simply has none.
- **A state that is one memory image is the norm, not an accident.** Both engines run the verified rules on a mutable image of the game's own globals (BC's A4 sim, MM2's DATA hunk + BSS built at load from the user's executable, with its constant tables), so `step` mutates, `save` is the image plus a few engine fields, and `restore(world, bytes)` needs the immutable world. The "mutate in place" decision made for Black Crypt was right for the second title as well.
- **Rules cores come in two shapes, and the engine absorbs the difference.** BC's rules are one simulation (`bc-sim`); MM2's are ~100 harness-verified single routines whose UI-facing callees (the party command menu, the monster action leaves, key prompts) were stubbed in the oracle. The engine therefore owns a thin *action layer* that calls those routines in the order the game's own routines do. Two techniques worth reusing: (1) where a verified routine reports a callee as a logged call (`dmgMon`, `killMon`, `applyHit`), the engine answers it with the real verified rule (the `kills` list of `partyEffect` becomes an oracle backed by `damage_monster`; a write hook on the flag the routine sets becomes `monster_dies`); (2) where a verified loop is monolithic (`roundLoop`), the engine cuts it at the player-input boundary and **proves the cut equal** to the original with a byte-for-byte parity test (same memory, same scripted effects), instead of trusting a re-implementation.
- **Previewing a choice without paying for it.** A prompt that depends on a draw (MM2's encounter: monster list, surprise) can show its result before the player answers by running the verified routine on a *copy* of memory with a default answer, then replaying the real answer on the real memory from the same RNG state. This needed no new rule and no change to the rules code.
- **Coverage honesty matters more with a UI-less rules core.** About a third of MM2's coverage rows are `stub` / `hyp` / `open` because the game's glue (the menu, the step handler, event scripts) is not harnessed; the engine says so in `coverage()` and the plan, and its own policies (reward hand-over, retreat) are marked `hyp`.
- **Detection by names and sizes worked unchanged**, including a structural magic check (the AmigaDOS hunk header) on the one file that needs it.
- **Not forced yet:** a second engine is still too few to justify a shared rules DSL or shared parity helpers; the two parity tests (BC `BcSim`, MM2 `roundLoop` / direct rule calls) have the same shape and are the candidate for a shared test helper when a third engine arrives.

## What the third engine (Wizardry 6, 2026-11-28) taught the contract

`tools/wizardry6/remake/`, plan in `docs/wizardry6/remake-plan.md`. Turn based like MM2, but with a rules core that is a verified *simulator* (`combat-sim.ts`) plus ~40 single routines, a party of six with large inventories, and loot / chest sub-states. **No change to `tools/remake/engine.ts` was needed** (no contract edits at all); what it confirmed or taught:

- **Simultaneous actions fit the existing `Cmd[]` batch.** W6 collects every member's order, then resolves the whole round (100-tick initiative loop, monsters planned by the game's own planner). The engine takes `plan` / `planAll` commands (collect) and `round` (resolve); a shell may send them as one batch (`step(st, [planAll, round])`, tested) or one key at a time. A turn-based session therefore needs no "orders" concept in the contract: the Cmd union carries it.
- **Modes are the engine's, the shell stays mode-blind.** The engine has `explore | combat | loot | chest | over` and refuses a command sent in the wrong mode (`refused` event, no state change), so the shell's static key map can be the union of all modes' keys (same trick as MM2). Mode-aware key policy lives in the title's `keys.ts` for the walker-page hook.
- **Big state: save a diff, not the memory.** The party (6 x 432 bytes with 22-slot inventories), the monster groups and all 14 levels' mutable blocks make the image tens of KB. `image.ts` builds a *base image* from the user's own files at load (DATA hunk, header, maze blocks) and a save is only the runs of bytes that differ from it (a few KB, well inside localStorage). `restore(world, bytes)` rebuilds the base from the files: the same "retail data is never in a save" rule, now with a cheap mechanism. MM2's save (the whole 32 KB window as base64) and BC's could adopt the same diff; the candidate shared helper is `diffRuns` / `applyRuns` over any byte-map memory.
- **Reuse a verified simulator by adopting it over the engine's own memory.** `CombatWorld` owns its `Mem` and generator, but its methods only touch fields; the engine builds one with `Object.create(CombatWorld.prototype)` + `Object.assign({ mem, rng, ... })` per round, so the verified `gameRound` / `hasFled` / `finishFight` run on the engine's real party records and the real monster records with no copy and no re-implementation. The parity test then drives a *second* adopted world on a copy of the same memory and compares bytes and generator after every round: the third instance of the "prove the glue equals the rules" test (BC `BcSim`, MM2 `roundLoop`, W6 `CombatWorld`). Still too few distinct shapes for a shared helper, but the three now share the idea: parity is the test, not a re-derivation.
- **Assets the engine needs beyond the user's files.** W6 needs the walker's generated level files and the decoded message text. The existing `bind(assets)` hook (BC's) carried it unchanged: the entry's `bind` fetches the 14 level files and `messages-full.json` and returns `makeEngine(assets)`; `load(files, variant)` stays as the contract says. `load` throws a clear message when the assets are not bound. (7 MB of level JSON is fetched on launch; a lazy per-level load would need an async `step` or a pre-announced level list: not needed yet.)
- **Detection by names and sizes worked again** (three files, plus the hunk magic of `Bane`). A variant is a different file set, so the SNES release (different level and map formats) is naturally a separate `detect` branch / engine selected by `variant`; it was not attempted (not cheap: the rules are the Amiga executable's).
- **Coverage honesty, again.** About a third of the rows are `stub` / `hyp` / `open` (new-game party, chest placement, loot-screen input, entity kinds 2, 8-13, 21-25, level-up timing, turn tick): the engine says so in `coverage()` and the plan.
- **`viewFactory` worked first time** for a title whose walker renderer already existed: `createWalkerSurface` with a pose reader and a loader (a copy of the walker page's `loadWizardry6` without its DOM; `walker.ts` itself untouched).

## Input and UI styles across the titles (survey 2026-11-29)

Evidence is from the repo's own docs; what a title does that we have not decoded is marked open. The `Engine` contract does not change: it takes `Cmd`s, and UI stays outside it.

| Title | Style | Evidence |
|---|---|---|
| Black Crypt | Mouse first. Two kinds of click: **view hotspots** written per frame by the draw handlers (codes `0x64` door switch, `0x69` alcove, `0x6A`/`0x6F` plaque, `0x6B` door lock, `0x6D` switch, `0x6E` fountain; `walker-plan.md`) and **2D panel regions** (spell-book memorise `+0xF548`, party-member target, cursor item) routed by the input dispatcher `+0xD6D8` (event-code jump table `A4+0x1EB2`, clicked-region id `A4+0x1EB4`, screen mode `A4+0x174A`). | game-rules 14.x, 16.2 (region table: TODO `bc-input-dispatcher`) |
| Ishar 1-3 | Mouse is a game entity (`SOURIS`); doors and levers open from an empty-hand click on the thing in the 3D view. | `docs/ishar/TODO.md` 2026-11-23/25 |
| Eye of the Beholder, Dungeon Master | Map data carries per-wall click events. Screen UI not surveyed here. | `eotb-maze-spec.md`, `eotb2-formats-research.md` |
| MM2 | Keyboard only: one key read per member turn through a subtract chain (A, B, C cast, D, E party order, F, P, Q/V view, R, S, U; ESC = member picker). Handler names per key are hyp. | game-rules 14.7 |
| Wizardry 6 | Not documented in the repo (menus are marked UI, not harnessed). | game-rules 7-12 |

**What this asks of the shell, without touching the engine contract**
- A title supplies its own input mapping (a `ui.ts` beside `keys.ts`): raw key and pointer events (surface coordinates, button, modifiers) to `Cmd[]`. The shell forwards events and stays blind to the game.
- Two hit-test sources: the **view** (`ViewSurface` gains an optional `pick(x, y)` returning a hotspot code, because BC's hotspots exist only as drawn) and **panel regions** (a static table per screen mode, decoded from the game's dispatcher, not invented).
- Keys and mouse are both offered where the original had both; a keyboard-only title (MM2) needs nothing new.
- Held or modal states (BC's "party held") are the engine's `view()` data; the mapping reads them, it does not reimplement them.

Order of work: decode BC's dispatcher (region table, held whitelist), then pointer support for the BC view and panels in the shell, then check whether the same hook fits Ishar or EOB before generalising.

## Status

Engines: Black Crypt (`docs/blackcrypt/remake-plan.md`), Might & Magic II (`docs/mm2/remake-plan.md`, turn based) and Wizardry 6 (`docs/wizardry6/remake-plan.md`, turn based). The contract is settled by those three (the third needed no edit) and stays open to change when a fourth title implements it; shared parity / diff-save helpers become worth extracting then.
