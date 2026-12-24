/**
 * The MM titles' action (docs/remake-game-view-plan.md): the shared layer's, where `cmd` is the exact engine command a key and a click both send, null = UI only. What a screen shows
 * is the shared `GameView` (`tools/remake-ui/model.ts`), filled by each title's `game-view.ts`; the older `MmClassicView` that stood here had no reader left (2026-12-25).
 */
import type { UiAction } from '../remake-ui/model';
export type MmAction = UiAction;
