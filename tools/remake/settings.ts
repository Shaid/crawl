/** Shell settings: plain data + load/save over a KV; no DOM. Volume and mute drive the audio service (audio.ts). */
import type { KV } from './slots';
import type { Region } from './registry';
import type { PictureScale } from './layout';
import { DEFAULT_DISPLAY, parseDisplay, type DisplaySettings } from './display';

export interface Settings { region: Region; /** master volume 0..1 (audio.ts) */ volume: number; /** audio muted */ muted: boolean; /** seconds between autosaves, 0 = off */ autosaveSec: number; /** how the picture fills the page (layout.ts) */ scale: PictureScale; /** CRT / LCD simulation on the picture (display.ts; view only) */ display: DisplaySettings; /** UI text size in percent: the shell's own text and a title's remaster UI (not the game's own screens) */ textSize: TextSize }
export const TEXT_SIZES = [100, 125, 150] as const;
export type TextSize = typeof TEXT_SIZES[number];
export const DEFAULT_SETTINGS: Settings = { region: 'PAL', volume: 0.8, muted: false, autosaveSec: 60, scale: 'fit', display: DEFAULT_DISPLAY, textSize: 100 };
const KEY = 'crawl.shell.settings';

export function loadSettings(kv: KV): Settings {
  try {
    const j = JSON.parse(kv.get(KEY) ?? '{}') as Partial<Settings>;
    return {
      region: j.region === 'NTSC' ? 'NTSC' : 'PAL',
      volume: typeof j.volume === 'number' ? Math.min(1, Math.max(0, j.volume)) : DEFAULT_SETTINGS.volume,
      muted: j.muted === true,
      autosaveSec: typeof j.autosaveSec === 'number' && j.autosaveSec >= 0 ? j.autosaveSec : DEFAULT_SETTINGS.autosaveSec,
      scale: j.scale === 'integer' ? 'integer' : 'fit',
      display: parseDisplay(j.display),
      textSize: TEXT_SIZES.find(t => t === j.textSize) ?? 100,
    };
  } catch { return { ...DEFAULT_SETTINGS, display: parseDisplay(null) }; }
}
export const saveSettings = (kv: KV, s: Settings) => kv.set(KEY, JSON.stringify(s));

/**
 * A title's own persistent settings (e.g. Black Crypt's Configuration.Dat as its configuration menu saves it): string values under keys of the title's choosing, kept in the
 * shell's KV under `crawl.title.<engine>.<key>`, so titles cannot read each other's. Values are small; a title encodes its own bytes.
 */
export interface TitleStore { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void }
export function titleStore(kv: KV, engine: string): TitleStore {
  const k = (key: string) => `crawl.title.${engine}.${encodeURIComponent(key)}`;
  return { get: key => kv.get(k(key)), set: (key, v) => kv.set(k(key), v), remove: key => kv.remove(k(key)) };
}
