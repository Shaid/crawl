# Elvira, Elvira II, Waxworks (Amiga): other files, and what is open

> **Replaced (2026-12-28).** Sections 1 to 3 of this page (packer, palettes, pictures) were written from
> ScummVM's source (GPL), like the code they described. Both are gone. The format is now described from the
> games' own programs in **[horrorsoft-pkd-format.md](horrorsoft-pkd-format.md)**, and the reader is
> `tools/shared/horrorsoft-vga.ts`, written by someone who had read neither.
>
> **Corrections the new reading brought:** a colour level is the stored 3 bits doubled, so the brightest is
> 238, not 224 (the "times 32" rule this page called confirmed is wrong); Waxworks has 4,377 table pictures,
> not 4,381 (zones 130, 131, 134 and 143 hold full screens without a table); Elvira has 1,655, not 1,654
> (zone 52 uses entry 0).
>
> What follows is the 2026-11-18 audit's list of the other files. It used ScummVM as a reference for what
> the files are; nothing of its code is in it. "simon_decr" below means the packing of the new page.

**Zones without palettes:** 49 zones declare no palette (46 Waxworks, 3 Elvira II); their atlases are drawn
in greys, and where their colours come from is open (`agos-paletteless-zones`). Scripts choose other
palettes than the first one often, so a zone drawn with its first palette may have the wrong colours
(`*-palette-slots`).

## 4. Still open / re-scoped (2026-11-18 audit)

Status of each item is tracked in the per-game `TODO.md`; evidence below.
ScummVM's detection tables list these exact retail files (MD5 + size match),
so ScummVM is a valid reference for all of them.

- **`.out`/`.OUT` sound files — format identified, extractor pending.** No
  compression (they are not `simon_decr` — the earlier "throws on
  `013.out`" observation was correct but incomplete). Per
  `loadVGASoundFile`/`loadSound` (`res_snd.cpp:719-756,894-957`): signed 8-bit
  PCM, default 8000 Hz (`playRawData`, `sound.cpp:613-622`).
  Elvira 1: 12-byte BE records `[u16 0][u16 size][u16 0][u16 id][u32 offset]`.
  Elvira II: 12-byte records `[u32 size][u32 id][u32 offset]` (only one shared
  `013.OUT` exists, because `loadZone` always loads (1,3), `zones.cpp:96-101`).
  Waxworks: a chain of `[LE16 size][u16 ?]` + data; the second u16 (values
  5,7,8,9,10,16) is probably a rate code (open). All 79 files tile exactly to
  EOF (19/19, 1/1, 59/59).
- **`*tune` files — SOLVED format.** All 28 are `simon_decr`-compressed
  ProTracker modules: decompress with full consumption and carry `M.K.` at
  offset 1080; size == `1084 + patterns*1024 + sample bytes` exactly in
  24/28. The other 4 (Waxworks `2tune`/`8tune`/`9tune`/`10tune`) hold more
  than one module: first module ends at 50,980 / 51,156 / 47,244 / 42,054 =
  ScummVM's `amigaWaxworksOffs` sub-tune offsets (`res_snd.cpp:350-379`).
  Song names present ("elvira loader", "catacombs", "pyramid-theme").
  Extractor pending (`*-tune-music`).
- **`gameamiga` is the game database, not the AmigaOS executable** (decoded for Waxworks + Elvira II 2026-11-21: `docs/waxworks/amiga/data-structure.md` §5). It is
  `GAME_BASEFILE` (`res.cpp:107-145,183-209`, `loadGamePcFile` /
  `allocGamePcVars`); headers carry the "runtime database" marker `0x80`
  (Elvira 1 `36b 80 … 2b1`, Elvira II `355 80 … 45c`, Waxworks
  `6df 80 6df 29d`, the Waxworks one `simon_decr`-compressed 43,392 ->
  101,522 B). The text block's NUL-terminated string count equals the
  header's string-table count (689/689, 1,116/1,116, 669/669); strings are
  real game text. This holds items, rooms, exits and subroutines
  (`readItemFromGamePc` / `readSubroutineBlock`) — the room/exit data a
  walker needs (`*-gamepc`). The executable is `runit` (hunk header
  `000003F3`); `start` is `GAME_RESTFILE`; `icon.dat`/`icon.pkd` is
  `GAME_ICONFILE` (Waxworks's is `simon_decr`-compressed); `stripped.txt` is
  the TEXT index (9-byte entries: 8 for Elvira II, 25 for Waxworks);
  `tbllist`/`xtbllist` index `tables*`/`xtable*`.
- **`vga1` is not "object definitions / room text / scripts".** Those live in
  `gameamiga`. `vga1` = palette banks, then the image and animation tables
  (header at `BE16(+10)+20`, `vga.h:85-95`), then VC scripts. Walking the
  scripts with ScummVM's parameter-length tables (`vga.cpp:310-330`) gives
  815 / 1,368 / 3,652 scripts with 0 bad opcodes; id/100 = zone holds for
  5,831/5,835 table entries. Open work is VC script *semantics*
  (`*-vga1-scripts`).
- **Palette banks** — `*-palette-slots` is OPEN, not deferred: see the §2
  correction (`vc22_setPalette`, Elvira 1 13-colour / `extraColors`,
  `paletteMod`, script-selected banks) and `agos-paletteless-zones`.
