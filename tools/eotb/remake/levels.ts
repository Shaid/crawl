/** `engine/levels.json` (written by extract.ts) -> the engine's level files */
import type { LevelFile } from './engine';
export interface LevelsJson { levels: { inf: string; maz: string }[] }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFile[] => j.levels.map(l => ({ inf: unb64(l.inf), maze: unb64(l.maz) }));

/** `engine/gfx.json` */
export interface Gfx { pages: Record<string, Uint8Array>; dats: Record<string, Uint8Array>; items: Uint8Array; itemTypes: Uint8Array }
export interface GfxJson { pages: Record<string, string>; dats: Record<string, string>; items: string; itemTypes: string }
const all = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, unb64(v)]));
export const parseGfx = (j: GfxJson): Gfx => ({ pages: all(j.pages), dats: all(j.dats), items: unb64(j.items), itemTypes: unb64(j.itemTypes) });
