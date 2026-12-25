/** What amiga/export-engine.ts writes, and the decoded form the engine uses. */
import type { ViewData } from '../level-view.ts';

export interface PictureJson { width: number; height: number; pixels: string; palette?: number[][] }

export interface GameJson {
  /** script block number -> bytes (loaded at script address 0x8000) */
  scripts: Record<number, string>;
  monsters: { cha: Record<string, string>; itm: Record<string, string>; spc: Record<string, string> };
  items: Record<string, string>;
  itemTypes: string;
  strings: Record<string, string>;
  pictures: { pic: Record<string, PictureJson>; big: Record<string, PictureJson>; head: Record<string, PictureJson>; body: Record<string, PictureJson> };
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
