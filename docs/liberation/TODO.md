# Liberation: Captive II — open work

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| lib-world-seed-origin | partial | New game (+0x22756) sets zone 8 and leaves `world` (A5+0x1D7A) at its BSS 0 unless the `(12944,A5)` restore record supplies one; how `world` advances during play (PlotGen missions) is open — the walker exports world 0 only | cd32/data-structure.md § "City generation oracle" | 2026-11-21 walker |
| lib-o3dg-chunks | partial | EXVL is u16 n + n x 16 bytes (words 0-2 read as coordinates, hypothesis); PLST, VSPR, VFTX, OFFS and the EXVL tail are not decoded (the walker does not need them; an own renderer would) | cd32/data-structure.md § `FORM O3DG` | 2026-12-25 |
| lib-imga | open | Decode ImgA sprite-bank entries (MainSp, 3dView, taxi, backpack) | cd32/data-structure.md § `ImgA` | 2026-11-21 recon |
| lib-walker-objects | partial | Building interiors draw the objects (layers, 1,200/1,200 views equal); open: street doors and signs (+0x27C5C, city table +0x26C16), people, droids, and running export-objects for the rest of world 0 (about half a minute per building) | cd32/data-structure.md § "Vector objects indoors" | 2026-12-25 |
| lib-walker-anim | open | Motion frames (banks 1-3, slot tables +0x2BC62/+0x2C58A/+0x2CC84) and the type-6 texture animation `(2836,A5)` | § "City view composer" | 2026-11-21 walker |
| lib-vgm-banks123 | open | Confirm banks 1-3 are the move/turn transition art (only bank 0 is used by the walker) | § `AmSp` | 2026-11-21 walker |
| lib-zone-edges | open | Walker does not change zone at a map edge (neighbour table +0x29CBA, 9 x 4; rule read from code) | cd32/data-structure.md § "Party movement and height layers" | 2026-12-25 |
| lib-lift-cell | open | Value flags bit 9 (+0x29AFA) rewrites the cell to 0x12 and touches the droids; what it is (lift, trap, transporter) is not established | § "Party movement and height layers" | 2026-12-25 |
| lib-generators-ts | open | Port CityGen, PlotGen and BuildingGen to our own TypeScript and check them against the harness over many seeds (CityGen first, not started; today the harness generates at export) | cd32/data-structure.md § "Building interiors" | 2026-12-25 |
| lib-buildinggen-hang | open | Two entrances (w0 zone 2 at 5,28; zone 5 at 32,16) do not finish generating in the harness; w1 zone 0 at 34,54 generates but its indoor view/move run does not finish | § "Building interiors" | 2026-12-25 |
| lib-door-locks | open | Keys, lock messages and door-opening timing (`+0x35956..`, `+0x230D6`); an opening door does not animate | § "Building interiors" | 2026-12-25 |
| lib-blitter-check | open | The harness blitter emulation (area and line modes) behind the object pictures is not compared with a real machine or screenshot; one close object shows as a flat red panel | cd32/data-structure.md § "Vector objects indoors" | 2026-12-25 |
