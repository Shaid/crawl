# MM1 NES - plan

Spec: `data-structure.md` (this folder). Open work: `docs/mm1/TODO.md` rows `mm1-nes-*`.

Round 1 (2026-12-07): ROM layout, CHR-ROM tile sheets, 94 monster + 78 NPC/scene pictures, 55 area records, first-person
view backgrounds and wall pieces, contact sheet. Next: finish the view (attributes, z-order, type/tileset pairing), find the monster
stat table and picture ids, UI frames / fonts / title screen, then web assets under `public/assets/mm1/nes/` through `buildAssets`.

Round 2 (2026-12-07): text charset (plain, code = font tile), monster table with picture ids (harness-verified), item table, area record map,
55 mazes (= DOS MAZEDATA, 20 areas reordered), class / race / spell-label lists, first-person views from the game's own routine for all areas
and wall types, NES vs DOS comparison (`tools/mm1/nes/dos-compare.ts`), exports to `build/mm1-nes/` (`export-data.ts`). Next: event scripts,
spell label mapping, UI screens / title, a reference-screenshot palette check, then web assets through `buildAssets`.
