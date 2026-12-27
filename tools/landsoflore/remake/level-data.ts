/** what `npm run lol:extract` writes under `public/assets/landsoflore/dosvga/engine/` (from the user's files; gitignored) */
import { itemKinds } from './kinds.ts';
import type { BlitShape } from '../blit.ts';
import type { TextAssets } from './talk.ts';

export interface LevelJson { level: number; wallSet: string; /** base64: the unpacked grid, the wall table, the level script */ cmz: string; wll: string; inf: string; ini: string; tlc?: string }
export interface LevelsJson { levels: LevelJson[] }
export interface LevelFiles { level: number; wallSet: string; cmz: Uint8Array; wll: Uint8Array; inf: Uint8Array; ini: Uint8Array; /** `.TLC`: the two tables of a see-through monster */ tlc?: Uint8Array }

const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFiles[] =>
  j.levels.map(l => ({ level: l.level, wallSet: l.wallSet, cmz: unb64(l.cmz), wll: unb64(l.wll), inf: unb64(l.inf), ini: unb64(l.ini), tlc: l.tlc ? unb64(l.tlc) : undefined }));

/** a wall set's decoration files: the records (`.DAT`) and the pictures (`.SHP`), by file name */
export interface DecoJson { dats: Record<string, string>; shps: Record<string, { w: number; h: number; /** the picture's colour table */ t?: string; /** the pixel stream */ d: string }[]> }
export interface Decos { dats: Record<string, Uint8Array>; shps: Record<string, BlitShape[]> }
export const parseDecos = (j: DecoJson): Decos => ({
  // a `.DAT` file is a count word and the records; the program keeps the records only (`2d2c:0130`)
  dats: Object.fromEntries(Object.entries(j.dats).map(([n, d]) => [n, unb64(d).subarray(2)])),
  shps: Object.fromEntries(Object.entries(j.shps).map(([n, l]) => [n, l.map(s => ({ width: s.w, height: s.h, table: s.t === undefined ? null : unb64(s.t), data: unb64(s.d) }))])),
});

/** a wall set as extracted: tiles, palette and the map's words */
export interface SetJson { numTiles: number; palette: [number, number, number][]; tiles: string[]; vmp: string }
export const vmpWords = (b: string) => { const a = unb64(b); return Uint16Array.from({ length: a.length >> 1 }, (_, i) => a[2 * i]! | (a[2 * i + 1]! << 8)); };

/** the strings of the game and of each level (packed), the dialogue font and the play screen's colours */
export interface TextJson { global: string; levels: Record<string, string>; font: string; palette: string; ice?: string }
export const parseText = (j: TextJson): TextAssets => ({
  global: unb64(j.global), levels: Object.fromEntries(Object.entries(j.levels).map(([n, d]) => [n, unb64(d)])), font: unb64(j.font), palette: unb64(j.palette), ice: j.ice ? unb64(j.ice) : undefined,
});

/** files by name (the timed scripts and their pictures) */
export const parseFiles = (j: Record<string, string>): Record<string, Uint8Array> => Object.fromEntries(Object.entries(j).map(([n, d]) => [n, unb64(d)]));

/** everything the engine reads besides the user's program */
export interface ShapeJson { w: number; h: number; t?: string; d: string }
export interface PartyJson { faces: ShapeJson[][]; icons: ShapeJson[]; /** base64: the program's start-up script */ onetime: string; /** the things' own scripts */ itemScript: string; /** `invent1..6.cps` */ pages: string[] }

export async function loadAssets(json: <T>(path: string) => Promise<T | null | undefined>) {
  const lj = await json<LevelsJson>('levels.json'), dj = await json<DecoJson>('deco.json');
  if (!lj || !dj) return null;
  const levels = parseLevels(lj), vmps: Record<string, Uint16Array> = {};
  // a set with a number has a second one beside it that a level script changes to (level 22)
  const sets = levels.flatMap(l => (/\d$/.test(l.wallSet) && l.wallSet.startsWith('yvel') ? ['yvel1', 'yvel2'] : [l.wallSet]));
  for (const set of new Set(sets)) {
    const s = await json<SetJson>(`wallsets/${set}.json`);
    if (!s) return null;
    vmps[set] = vmpWords(s.vmp);
  }
  const tj = await json<TextJson>('text.json');
  if (!tj) return null;
  const sj = await json<Record<string, string>>('tim.json');
  if (!sj) return null;
  const pj = await json<PartyJson>('party.json');
  if (!pj) return null;
  return { levels, decos: parseDecos(dj), vmps, text: parseText(tj), tims: parseFiles(sj), kinds: itemKinds(unb64(pj.onetime)), faces: pj.faces, itemScript: unb64(pj.itemScript), pages: pj.pages.map(unb64) };
}
