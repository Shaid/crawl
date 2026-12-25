/** What amiga/export-engine.ts writes, and the decoded form the engine uses. */
import type { TuneStep } from '../sound.ts';
import type { ViewData } from '../level-view.ts';

import type { Ending } from '../amiga/ending.ts';

export interface PictureJson { width: number; height: number; pixels: string; palette?: number[][] }

export interface GameJson {
  /** the samples (DiskA/Sounds.glb), the tune's waves and steps (the executable); absent in an older export: no sound */
  sounds?: { samples: { rate: number; data: string }[]; waves: string[]; tune: TuneStep[]; songs?: string[]; periods?: number[] };
  /** script block number -> bytes (loaded at script address 0x8000) */
  scripts: Record<number, string>;
  monsters: { cha: Record<string, string>; itm: Record<string, string>; spc: Record<string, string> };
  items: Record<string, string>;
  itemTypes: string;
  /** the executable's data hunk: the fight's tables are read out of it */
  exeData: string;
  /** combat pictures by number: ground (DungCom 0.., RandCom 34.., WildCom 100..), monsters (Cpic), party heads and bodies */
  combat: { ground: Record<string, PictureJson>; monsters: Record<string, PictureJson>; heads: Record<string, PictureJson>; bodies: Record<string, PictureJson> };
  /** the game's closing pages (amiga/ending.ts) */
  ending: Ending;
  /** the spell table of the executable, 16 bytes a spell */
  spells: string;
  strings: Record<string, string>;
  /** the game's word lists (from the executable's own tables) */
  words: Words;
  /** the frame's 8x8 images (64 palette indices each, by image number) and the font (8 bytes a character) */
  screen: { tiles: string; font: string };
  pictures: { pic: Record<string, PictureJson>; big: Record<string, PictureJson>; head: Record<string, PictureJson>; body: Record<string, PictureJson> };
}

export interface Words {
  classes: string[];
  races: string[];
  alignments: string[];
  sexes: string[];
  coins: string[];
  status: string[];
  items: string[];
  spells: string[];
}

export interface GameData { json: GameJson; view: ViewData }

export function fromBase64(s: string): Uint8Array {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
