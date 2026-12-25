# Crystal Dragon (Amiga) — open work

Single status surface. Spec: `docs/crystaldragon/amiga/data-structure.md`.
Plan: `docs/crystaldragon/plan.md`.

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| cd-sq-codec | open | Decode `SQ` (`01`/`06`/`0b`; backward bit-stream + delta mode 1-3, `+0x746`) and identify the content | data-structure.md § "Container / compression layer" | 2026-11-21 recon |
| cd-level-ids | open | What are ids `level*9+0xCD … +0xD4` (never shipped)? Save/runtime slots? | data-structure.md § "File naming" | 2026-11-21 recon |
| cd-audio | open | SFX `88`–`91` (id+length+PCM?) and `12` (music?) | data-structure.md § "Raw (unpacked) files" | 2026-11-21 recon |
| cd-overlays | open | Roles of overlays `0a`, `c0`, `c1` and their embedded `SF`/`SA` blocks | data-structure.md § "Executables" | 2026-11-21 recon |
| cd-sp-codec | open | Port the `SP`/`SC` full-screen path (`Unpack` `+0x296`; `09`, `0d`) — same token codec as `SA`, plane-sequential output; verify with `tools/crystaldragon/amiga/emu/` | data-structure.md § "`SA` codec" | 2026-11-21 walker |
| cd-palette-12-15 | open | Dungeon palette is `A5+500` (solved), but colours 12-15 are `$00F` placeholders in the exe: find what fills them (copper, per-level code) or confirm unused | data-structure.md § "First-person renderer" | 2026-11-21 walker |
| cd-walker-live-check | open | Live check of the walker against the game (see the in-game checks in the walker commit message / report) | — | 2026-11-21 walker |
| cd-record-lists | open | Plate and button triggers (`+0x103E0` and its callers) read but not ported or harnessed; other records behind `2292..2336(A5)` and the level tail | data-structure.md § "View, cells and movement" | 2026-12-25 game-re |
| cd-dynamic-view | open | Not ported: floor items, monsters and alcove items (`+0x1FAA0`, `+0x2018E`), door animation, darkness, animation ticks | data-structure.md § "View, cells and movement" | 2026-12-25 game-re |
