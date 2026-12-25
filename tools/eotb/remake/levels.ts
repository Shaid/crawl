/** `engine/levels.json` (written by extract.ts) -> the engine's level files */
import type { LevelFile } from './engine';
export interface LevelsJson { levels: { inf: string; maz: string }[] }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFile[] => j.levels.map(l => ({ inf: unb64(l.inf), maze: unb64(l.maz) }));
