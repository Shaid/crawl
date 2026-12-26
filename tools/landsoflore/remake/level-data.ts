/** what `npm run lol:extract` writes under `public/assets/landsoflore/dosvga/engine/` (from the user's files; gitignored) */
export interface LevelJson { level: number; wallSet: string; /** base64: the unpacked grid, the wall table, the level script */ cmz: string; wll: string; inf: string }
export interface LevelsJson { levels: LevelJson[] }
export interface LevelFiles { level: number; wallSet: string; cmz: Uint8Array; wll: Uint8Array; inf: Uint8Array }

const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFiles[] =>
  j.levels.map(l => ({ level: l.level, wallSet: l.wallSet, cmz: unb64(l.cmz), wll: unb64(l.wll), inf: unb64(l.inf) }));
