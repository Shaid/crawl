/**
 * The optional CRT / LCD display simulation on the shell's picture (view only: no engine state, input meaning or save is touched). DOM-free, so it is tested
 * (`display.test.ts`); the WebGL part is `crt-view.ts`, which draws through the user's seer package `@seer-project/retro-display`.
 *
 * - Settings: a profile ('none' = off, the default) plus slider overrides over the package's per-profile presets, kept in the shell settings (global), with an optional
 *   per-title override (`byTitle[engine]`). `?crt=<profile>` overrides the profile for the page (not saved).
 * - Picture plan: the source canvas is upscaled (nearest) to `2 x lines` rows before the shader, because the package's scanline term has `height / 2` periods over its input:
 *   one scanline per game line needs exactly two input rows per line. Columns go up by a whole factor that brings the output near the displayed device width, so the
 *   mask triads sit on screen pixels.
 * - Pointer: the shader samples the source at `curveUv(screen uv)` (the package's barrel remap), so the game pixel under the pointer is found by applying that same
 *   remap to the pointer's place on the displayed picture (no numerical inverse is needed: the remap goes from the screen to the source). Outside the curved picture
 *   (black border) there is no game pixel.
 */
import type { DisplayProfile, RetroDisplayOptions } from '@seer-project/retro-display';

export type { DisplayProfile };
export const PROFILES: readonly DisplayProfile[] = ['none', 'crt-shadow-mask', 'crt-aperture-grille', 'crt-slot-mask', 'lcd-subpixel'];
export const PROFILE_LABELS: Record<DisplayProfile, string> = { none: 'off', 'crt-shadow-mask': 'CRT shadow mask', 'crt-aperture-grille': 'CRT aperture grille', 'crt-slot-mask': 'CRT slot mask', 'lcd-subpixel': 'LCD subpixel' };

/** the sliders (all `RetroDisplayOptions` numbers) with their ranges */
export type DisplayKnob = 'scanlineIntensity' | 'maskIntensity' | 'curvature' | 'vignette' | 'glow' | 'chromaticAberration' | 'brightness';
export const KNOBS: readonly { key: DisplayKnob; label: string; min: number; max: number; step: number }[] = [
  { key: 'scanlineIntensity', label: 'scanlines', min: 0, max: 1, step: 0.01 },
  { key: 'maskIntensity', label: 'mask', min: 0, max: 1, step: 0.01 },
  { key: 'curvature', label: 'curvature', min: 0, max: 1, step: 0.01 },
  { key: 'vignette', label: 'vignette', min: 0, max: 1, step: 0.01 },
  { key: 'glow', label: 'glow', min: 0, max: 1, step: 0.01 },
  { key: 'chromaticAberration', label: 'colour fringe', min: 0, max: 1, step: 0.01 },
  { key: 'brightness', label: 'brightness', min: 0.5, max: 2, step: 0.01 },
];

/** one display choice: a profile and the sliders the player moved (the rest come from the profile's preset in the package) */
export interface DisplayChoice { profile: DisplayProfile; knobs: Partial<Record<DisplayKnob, number>> }
/** the shell setting: the global choice and optional per-title overrides (engine id -> choice) */
export interface DisplaySettings { global: DisplayChoice; byTitle: Record<string, DisplayChoice> }
export const OFF: DisplayChoice = { profile: 'none', knobs: {} };
export const DEFAULT_DISPLAY: DisplaySettings = { global: OFF, byTitle: {} };

export const isProfile = (v: unknown): v is DisplayProfile => typeof v === 'string' && (PROFILES as readonly string[]).includes(v);

/** a stored choice, checked field by field (unknown profile = off, knobs clamped to their ranges, unknown keys dropped) */
export function parseChoice(j: unknown): DisplayChoice {
  if (!j || typeof j !== 'object') return { ...OFF, knobs: {} };
  const o = j as { profile?: unknown; knobs?: unknown };
  const knobs: DisplayChoice['knobs'] = {};
  if (o.knobs && typeof o.knobs === 'object') {
    for (const k of KNOBS) { const v = (o.knobs as Record<string, unknown>)[k.key]; if (typeof v === 'number' && Number.isFinite(v)) knobs[k.key] = Math.min(k.max, Math.max(k.min, v)); }
  }
  return { profile: isProfile(o.profile) ? o.profile : 'none', knobs };
}
export function parseDisplay(j: unknown): DisplaySettings {
  if (!j || typeof j !== 'object') return { global: { ...OFF, knobs: {} }, byTitle: {} };
  const o = j as { global?: unknown; byTitle?: unknown };
  const byTitle: Record<string, DisplayChoice> = {};
  if (o.byTitle && typeof o.byTitle === 'object') for (const [k, v] of Object.entries(o.byTitle as Record<string, unknown>)) byTitle[k] = parseChoice(v);
  return { global: parseChoice(o.global), byTitle };
}

/** `?crt=<profile>` (also `off` / `0` / `none` = off); null = no override or an unknown value */
export function urlProfile(search: string): DisplayProfile | null {
  const v = new URLSearchParams(search).get('crt');
  if (v === null) return null;
  if (v === 'off' || v === '0' || v === '') return 'none';
  return isProfile(v) ? v : null;
}

/** the choice in force for a title: the URL profile (if any) over the title's own override over the global choice; a URL profile keeps the stored sliders */
export function effectiveChoice(d: DisplaySettings, engine: string, url: DisplayProfile | null = null): DisplayChoice {
  const base = d.byTitle[engine] ?? d.global;
  return url ? { profile: url, knobs: url === base.profile ? base.knobs : {} } : base;
}
/** set the choice for a title (`perTitle`) or globally; returns new settings */
export function withChoice(d: DisplaySettings, engine: string, c: DisplayChoice, perTitle: boolean): DisplaySettings {
  if (perTitle) return { ...d, byTitle: { ...d.byTitle, [engine]: c } };
  const { [engine]: _drop, ...rest } = d.byTitle; void _drop;
  return { global: c, byTitle: rest };
}
/** the package's options for a choice (null = off: the plain canvas is shown, nothing goes through WebGL) */
export function rendererOptions(c: DisplayChoice): RetroDisplayOptions | null {
  return c.profile === 'none' ? null : { profile: c.profile, ...c.knobs };
}

/** the package's barrel remap (`applyCurvature` in its fragment shader, which samples the source at this uv for the screen uv given); keep in step with the package */
export function curveUv(u: number, v: number, amount: number): { u: number; v: number } {
  if (amount <= 0) return { u, v };
  const x = u * 2 - 1, y = v * 2 - 1, k = 1 + amount * 0.3 * (x * x + y * y);
  return { u: (x * k + 1) / 2, v: (y * k + 1) / 2 };
}

/**
 * A client (CSS pixel) position on the displayed picture (bounding rect `r`) -> the picture's backing-store pixel (`w` x `h`), through the curvature; null when the point
 * falls on the black border outside the curved picture (`clamp` = the nearest edge pixel instead, for a release or a move that must still arrive). With curvature 0 it is
 * the shell's `toSurface` exactly.
 */
export function toSurfaceCurved(r: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number, w: number, h: number, curvature: number, clamp = false): { x: number; y: number } | null {
  const s = curveUv((clientX - r.left) / (r.width || 1), (clientY - r.top) / (r.height || 1), curvature);
  if (curvature > 0 && (s.u < 0 || s.u > 1 || s.v < 0 || s.v > 1)) {
    if (!clamp) return null;
    return { x: Math.min(w - 1, Math.max(0, Math.floor(s.u * w))), y: Math.min(h - 1, Math.max(0, Math.floor(s.v * h))) };
  }
  return { x: Math.floor(s.u * w), y: Math.floor(s.v * h) };
}

/**
 * The upscale before the shader: `upW` x `upH` input pixels for a `srcW` x `srcH` canvas showing `lines` game lines, displayed at `cssW` x `cssH` CSS px.
 * `upH = 2 * lines` (one scanline period per game line); `upW = srcW * k`, k the whole factor at or just over the displayed device width (rounded down below x.75; at least 1, output capped at 4096).
 * `smoothRows` = the canvas has more rows than 2 x lines (a hi-res surface such as the MM remaster screen at 600 rows over 200 game lines): drawn smoothed, not nearest.
 * `pixelated` = the output reaches the screen at a whole multiple in both directions, so the page can keep `image-rendering: pixelated`; else it is smoothed.
 */
export function upscalePlan(srcW: number, srcH: number, lines: number, cssW: number, cssH: number, dpr = 1) {
  const L = Math.max(1, Math.round(lines || srcH));
  const devW = Math.max(1, cssW * dpr), devH = Math.max(1, cssH * dpr);
  const k = Math.max(1, Math.min(Math.floor(devW / Math.max(1, srcW) + 0.25), Math.floor(4096 / Math.max(1, srcW))));
  const upW = srcW * k, upH = 2 * L;
  const whole = (a: number, b: number) => Math.abs(a / b - Math.round(a / b)) < 1e-6 && Math.round(a / b) >= 1;
  return { upW, upH, smoothRows: srcH > upH, pixelated: whole(devW, upW) && whole(devH, upH) };
}

/** the game lines a canvas shows: its height scaled to 320 columns (the native width of every title so far), so a 960 x 600 remaster screen counts 200 lines */
export const gameLines = (w: number, h: number) => (w > 320 ? Math.max(1, Math.round((h * 320) / w)) : h);
