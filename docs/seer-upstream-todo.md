# Upstream seer sync — outstanding items

Tracks capability added to the shared `~/Development/seer` packages/scaffold
that this project has not yet adopted. Not urgent, but worth knowing about
before independently re-solving a problem seer has already solved generically.

## `create-seer` scaffold viewer generalization (not yet adopted)

The `tools/viewer/` template this project was scaffolded from has since
gained, upstream: data-driven game/platform selectors (from a build-emitted
`games.json`, not hardcoded HTML), asset-type filter tabs derived from the
manifest rather than a fixed union, animation autoplay, and a generic
indexed-texture + palette WebGL2 shader with a live palette editor and
color-cycling control (built on a new `cyclePalette()` utility in
`@seer/core`). See `seer/docs/viewer.md` for the full writeup.

This project's own `tools/viewer/` predates that work and has diverged from
the scaffold in its own direction — it already has a real game/platform
selector (`#game-select`/`#platform-select` in `tools/viewer/viewer.ts`),
but it's driven from the hardcoded `GAME_IDS`/`GAME_DISPLAY_NAMES` tables in
`src/game-id.ts`, not a build-emitted `games.json`. There is no palette
color-cycling control here. Adopting the new pattern (or not) is an open
decision, not started.

## `AtlasMeta` consolidation (done, this session)

Was previously redeclared locally in both `src/data/GameData.ts` and
`tools/viewer/shared.ts`. Both files now import the canonical
`AtlasMeta`/`AtlasFrame` from `@seer/core` instead. See `@seer/core`'s
`packages/core/src/atlas.ts`.

## `@seer-project/retro-display`: gaps found by the remake shell (2026-12-08)

The remake shell (`tools/remake/display.ts`, `crt-view.ts`) uses the package unchanged and works around these; an upstream option would let it drop the workarounds:

- **Scanline count independent of the input height.** The fragment shader's scanline term is `sin(uv.y * uResolution.y * PI)` with `uResolution` = the input size, i.e. `height / 2` periods. To get one scanline per game line the shell upscales the source to exactly `2 x lines` rows before the pass. A `scanlineCount` (or `sourceLines`) option would let the input be any height.
- **Output size independent of the input size.** The output canvas always takes the input's size, and the mask triads are laid out in output pixels (`gl_FragCoord`). Rendering at the displayed device resolution needs an upscale canvas in front of the pass (the shell picks a whole column factor) and then CSS scaling of the output. An `outputSize` / `render(source, width, height)` would render straight at the display size.
- **Export the curvature map.** Hit-testing a curved picture needs the shader's barrel remap (`applyCurvature`: `cc = uv*2-1; cc *= 1 + amount*0.3*dot(cc,cc)`). The shell keeps a copy (`curveUv`) that must track the shader; an exported `curveUv(u, v, amount)` (and maybe its inverse) would keep the two in one place.
- **Brightness.** With the presets, white comes out at about mid grey (mask x scanline darkening outweighs `brightness: 1.1`); the presets may want a higher default brightness, or a mask normalised to keep the average level.

