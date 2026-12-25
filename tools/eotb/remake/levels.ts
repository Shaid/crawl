/** `engine/levels.json` (written by extract.ts) -> the engine's level files */
import type { LevelFile } from './engine';
export interface LevelsJson { levels: { inf: string; maz: string }[] }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFile[] => j.levels.map(l => ({ inf: unb64(l.inf), maze: unb64(l.maz) }));

import type { CreateTables } from '../create-draw.ts';
/** `engine/gfx.json` */
export interface Gfx { pages: Record<string, Uint8Array>; dats: Record<string, Uint8Array>; items: Uint8Array; itemTypes: Uint8Array; text: GameText; font: Uint8Array | null; meetings: MeetingData; font8?: Uint8Array | null; create?: CreateTables | null; /** the camp's buttons */ camp?: number[][] | null }
export interface GfxJson { pages: Record<string, string>; dats: Record<string, string>; items: string; itemTypes: string; text?: GameText; font?: string; meetings?: MeetingData; font8?: string; create?: CreateTables; camp?: number[][] }
/** the camp's messages by the game's numbers, and the formats of what is learnt and healed while resting */
export interface MeetingData { story: string[]; cells: number[] }
export interface GameText { messages: string[]; prayed: string; memorised: string; healed: string; camped: string }
const all = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, unb64(v)]));
export const parseGfx = (j: GfxJson): Gfx => ({ pages: all(j.pages), dats: all(j.dats), items: unb64(j.items), itemTypes: unb64(j.itemTypes),
  meetings: j.meetings ?? { story: [], cells: [] },
  text: j.text ?? { messages: [], prayed: '', memorised: '', healed: '', camped: '' },
  font: j.font ? unb64(j.font) : null, font8: j.font8 ? unb64(j.font8) : null, create: j.create ?? null, camp: j.camp ?? null });
