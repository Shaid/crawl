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
| cd-record-lists | open | Triggers ported and confirmed (`triggers.ts`). Left: item-on-plate and alcove callers (`+0x10B0C`, `+0x1AF8E`, `+0x1C43E`), item-use locks (kinds 0, 2), wall launchers `+0x1DA3A`, noise `+0x10B40`, tick rate; other records behind `2292..2336(A5)` and the level tail | data-structure.md § "View, cells and movement" | 2026-12-25 game-re |
| cd-dynamic-view | open | Floor items, door phases and blank-without-light done and confirmed. Left: monsters (`+0x20720`..`+0x2109C`), alcove items (`+0x2018E`), magic darkness at light 0-10, picking items up | data-structure.md § "View, cells and movement" | 2026-12-25 game-re |
