/**
 * Engine registry: what the shell knows about each title. Registering a new engine is ONE line in `engines.ts`; an entry carries no shell logic, only data and small
 * pure hooks (key map, event text, HUD lines). The shell never imports a game's rules.
 */
import type { Engine } from './engine';
import type { KeyMap } from './loop';

export type AnyEngine = Engine<any, any, any, any, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
export type Region = 'PAL' | 'NTSC';

/** read-only access the shell hands an engine factory for generated (non-retail) assets, e.g. rules tables built by the asset pipeline */
export interface AssetAccess { json<T>(path: string): Promise<T | null> }

export interface ShellHints {
  /** key code -> command (+ whether a held key repeats) */
  keymap?: KeyMap<any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
  /** one line of help text under the HUD */
  help?: string;
  /** event -> log line; null / absent = not shown. `state` is the session's engine state after the tick (e.g. for the party's names), read-only */
  describeEvent?(e: any, state?: any): string | null;   // eslint-disable-line @typescript-eslint/no-explicit-any
  /** view -> HUD lines (the shell has no idea what a view contains) */
  hud?(view: any): string[];   // eslint-disable-line @typescript-eslint/no-explicit-any
  /** per-region tick period in ms, when the title has a PAL/NTSC difference; absent = the engine's `timing.tickMs`, no region setting */
  regions?: Partial<Record<Region, number>>;
  /** options for `newGame(world, seed, opts)` */
  newGameOptions?: unknown;
  /** a graphical front end for this title on its own page, if any; the shell links to it only when there is no `viewFactory` */
  viewUrl?: string;
  /**
   * An in-shell graphical view: called once per session (and again after a slot load / new game, which replace the engine state) with the shell's canvas and panel area.
   * Returns a surface the shell calls every animation frame with the engine's current View. Absent = the text HUD only (also the fallback when the factory throws).
   */
  viewFactory?(ctx: ViewContext): Promise<ViewSurface> | ViewSurface;
  /** rows of the picture's backing store (default 200): a title whose display shows more than the 200-row picture (Black Crypt's message line under it) asks for them; the width stays 320 */
  viewHeight?: number;
}

/** What the shell hands a `viewFactory`: the surfaces it owns and read-only access to the running game. The factory never sees the session or the engine's internals beyond `state()`. */
export interface ViewContext {
  /** the main picture: backing store 320 x `hints.viewHeight` (default 200), scaled by CSS; the shell owns its layout */
  canvas: HTMLCanvasElement;
  /** an empty element beside / under the picture for minimap-like panels the factory may fill */
  side: HTMLElement;
  /** the entry's `assetBase` ('' when absent) */
  assetBase: string;
  /** the engine's current state (changes identity only when a new game / slot is loaded, which rebuilds the surface) */
  state(): unknown;
  /** a command from the picture (a click) played on the next tick */
  command(c: unknown): void;
  /** one line of status for the shell to show */
  setStatus(text: string): void;
  /** optional: the shell's audio service (audio.ts: signed 8-bit PCM on 4 channels with stealing, master volume / mute, Paula rates for the session's region); absent in headless hosts and tests */
  audio?: import('./audio').ShellAudio;
  /** optional: put a state in the shell's save slots under `name` (default: the live state); a title's own save screen uses it. `fresh` = the state is a new game of its own, not the running one. Absent in hosts without slots */
  saveSlot?(name: string, state?: unknown, fresh?: boolean): void;
  /** optional: the id of the running game, the same for every save of it: the key for view-only notes in `store` (which is per title). Absent in hosts without sessions */
  gameId?(): string;
  /**
   * optional: load the shell's save slot `name` (a title's own load screen uses it): resolves true once the session runs the loaded state (the surface is then rebuilt for it,
   * as after the shell's own Load button), false when there is no such slot or it cannot be restored (the running game is untouched). Absent in hosts without slots
   */
  loadSlot?(name: string): Promise<boolean>;
  /**
   * optional: the save slots another title has in the shell, newest first, as that engine wrote them (the autosave
   * included): for a title that takes something over from an earlier one. Read only. Absent in hosts without slots
   */
  otherSaves?(engine: string): { name: string; savedAt: number; data: Uint8Array }[];
  /** optional: the title's own persistent settings (`settings.ts` `titleStore`: kept per title in the shell's storage, not in a save slot); absent in hosts without storage */
  store?: import('./settings').TitleStore;
  /** optional: the shell's UI text-size setting now as a factor (1, 1.25, 1.5), for surfaces that draw their own UI text; read it each frame; absent = 1 */
  textScale?(): number;
}

/** Modifier keys held during an input event. */
export interface InputMods { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }
/**
 * A raw pointer event the shell forwards to the surface, title-blind: `x`, `y` in the picture's own 320x200 space (the canvas backing store, so the game's screen pixels),
 * may lie outside it on a drag; `button` as the DOM numbers it mapped to names. The shell never interprets it.
 */
export interface SurfacePointer extends InputMods { type: 'down' | 'up' | 'move'; x: number; y: number; button: 'left' | 'middle' | 'right'; /** a finger or a pen: no hover and no right button */ touch?: boolean }
/** A raw key event (DOM `KeyboardEvent.code`); `repeat` = an OS auto-repeat of a key already down. */
/** `key`: the DOM `KeyboardEvent.key` (the character the user's layout typed, e.g. '!' or '?'), for titles with typed text lines; `code` stays the physical key */
export interface SurfaceKey extends InputMods { type: 'down' | 'up'; code: string; repeat: boolean; key?: string }

/** What a view factory returns. */
export interface SurfaceSwitch { id: string; label: string; tip?: string; on: boolean }
export interface ViewSurface {
  /** once per animation frame. `view` = `engine.view(state)` now; `ticks` = engine ticks that ran since the last frame; `events` = their raw events (empty when none) */
  render(view: unknown, frame: { dtMs: number; ticks: number; events: readonly unknown[] }): void;
  /** optional: a pointer event on the picture. The title maps it to commands (through `ViewContext.command`); absent = the shell ignores pointers */
  pointer?(e: SurfacePointer): void;
  /** optional: a key event while this surface is up. Return true when the title consumed it (the shell then skips its own key map for that event) */
  key?(e: SurfaceKey): boolean;
  /** optional: what is clickable at (x, y) in the frame last drawn (a title-defined hotspot, e.g. Black Crypt's region id), null = nothing; for debug overlays and tests */
  pick?(x: number, y: number): unknown;
  /** optional: the title's own view switches (presentation only), read every frame; the shell shows a button for each under the picture and calls `toggle` when one is pressed */
  switches?(): readonly SurfaceSwitch[];
  toggle?(id: string): void;
  /** called exactly once when the session ends (back to the launcher), or when a slot / new game replaces the state; remove listeners and DOM the factory added */
  dispose(): void;
}

export interface EngineEntry {
  id: string;
  /** shown greyed in the launcher when no data is found */
  title: string;
  /** directories under the data root (relative, no trailing slash) in which this title's retail files may live; detection runs on each */
  dataDirs: string[];
  /** URL prefix of this title's generated (non-retail) assets, for `bind`'s AssetAccess; e.g. '/assets/blackcrypt/amiga' */
  assetBase?: string;
  /** the engine: needs `detect` and `coverage` to work without extra inputs */
  engine: AnyEngine;
  /** optional: produce the runtime engine when `load`/`step` need more than the shell supplies (e.g. BC binds its rules tables) */
  bind?(assets: AssetAccess): Promise<AnyEngine>;
  hints: ShellHints;
}

export class Registry {
  private readonly map = new Map<string, EngineEntry>();
  constructor(entries: EngineEntry[] = []) { for (const e of entries) this.register(e); }
  register(e: EngineEntry) { if (this.map.has(e.id)) throw new Error(`engine ${e.id} registered twice`); if (e.engine.id !== e.id) throw new Error(`entry ${e.id} wraps engine ${e.engine.id}`); this.map.set(e.id, e); return this; }
  get(id: string) { return this.map.get(id); }
  all() { return [...this.map.values()]; }
}
