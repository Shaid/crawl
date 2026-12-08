# Remake layer — shared open work

Open work for the shared shell and presentation layer (`tools/remake/`, `tools/mm-classic/remaster/`), used by
more than one title. Per-title work stays in each game's `docs/<game>/TODO.md`. Architecture:
`docs/remake-architecture.md`.

## Open items

| ID | Status | Question (one line) | Evidence | Updated |
|----|--------|---------------------|----------|---------|
| remake-view-3d | open (idea) | An optional, non-canonical first-person viewer with native lighting, for the remaster modes. Two routes, done as phases. **Phase 1, depth-lit 2D:** every engine's view is already a list of blits into known slots (depth row, lateral position, front face or side return), so each blit can write a depth value: a constant z for front faces, z varying across the width for side returns, and z for floor and ceiling strips by screen row. That z-buffer gives distance fog, a torch falloff, coloured lights and the dim-darkness option as one per-pixel multiply. It keeps the original hand-drawn art pixel for pixel, but movement stays one discrete step at a time. **Phase 2, a real 3D viewer (WebGL):** the map as geometry, with the nearest-depth front wall as the texture on every wall (side returns, doors, decorations as extra textures where a title has them), monsters and floor items as billboards, smooth movement and turning, real lighting. It loses the per-depth hand-drawn variants and needs per-title texture extraction by offline tooling (rule: no extraction at load). Both are view-only, opt-in, and labelled non-canonical: no rule, state, save or key change, checked by a state-parity test with the option on and off. Start with phase 1 on MM2 (blit list from `tools/mm2/viewdraw.ts`, with the slot of each piece known), then Black Crypt and Wizardry 6 | user request 2026-12-08; dim darkness (`mm2-view-dark-word` round) | 2026-12-08 |
