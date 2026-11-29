/**
 * Black Crypt's sound in the shell: the engine's `sfx` / `msfx` notes (bc-sim, the game's call sites; the channel requests resolved by the harnessed rules-sound.ts) become
 * shell audio voices (tools/remake/audio.ts) from the user's own sample banks. Pure apart from `loadBcBank` (fetch).
 *
 * The bank is the game's A5+0x28 buffer: bcdfa's effect bank (28,846 B, `audio/bcspeed-sfx-00..09.raw` back to back, the extractor's split of bcdfa 0x6F4D..0xDFFB)
 * at 0, the current level's monster bank (`audio/level<NN>-sfx.raw`, the loader +0x21F88 reads `sfx[level]` bytes) at 0x70AE. A request plays `words * 2` bytes from
 * `offset` once at clock / period (the driver loops a 32-byte silent buffer after it, so the voice simply ends), volume AUDxVOL / 64, on the request's Paula channel
 * (0 / 3 left, 1 / 2 right). The driver starts a request on the vertical blank after the one that saw it (state 2 -> 1), so every voice starts 20 ms after its tick
 * (PAL; 1000 / 60 NTSC). The generated assets are gitignored and never committed.
 */
import { LEVEL_BANK_AT, type ChannelRequest, type SoundRules } from '../rules-sound';
import { paulaRate, paulaPan, type Voice } from '../../remake/audio';
import type { Region } from '../../remake/registry';

/** the game's sample buffer for one level */
export interface BcBank { level: number; bytes: Uint8Array }

/** one note of the engine log that sounds */
export interface SoundNote { what: string; req?: ChannelRequest[] | null; delayMs?: number; after?: string; id?: number; kind?: number; site?: number }

export const isSoundNote = (e: unknown): e is SoundNote => !!e && typeof e === 'object' && ((e as SoundNote).what === 'sfx' || (e as SoundNote).what === 'msfx');

/** the bytes a request plays (clamped to the bank; empty when the bank does not reach) */
export function requestPcm(bank: BcBank, r: ChannelRequest): Int8Array {
  const end = Math.min(bank.bytes.length, r.off + 2 * r.words);
  return r.off >= end ? new Int8Array(0) : new Int8Array(bank.bytes.buffer, bank.bytes.byteOffset + r.off, end - r.off);
}

/** a request as a shell voice; `extraMs` adds a title-side delay (a sound inside an animation) */
export function voiceFor(bank: BcBank, r: ChannelRequest, region: Region, extraMs = 0, tag?: string): Voice {
  const vblank = region === 'NTSC' ? 1000 / 60 : 20;
  return { channel: r.ch, pcm: requestPcm(bank, r), rate: paulaRate(r.period, region), volume: Math.min(64, r.vol) / 64, pan: paulaPan(r.ch), delayMs: vblank + extraMs, tag };
}

/** the voices of one frame's events, in call order (a later request on the same channel steals the earlier one, as the driver's tables do); notes marked `after: 'slide'` are returned apart */
export function voicesFor(events: readonly unknown[], bank: BcBank, region: Region): { now: Voice[]; afterSlide: Voice[] } {
  const now: Voice[] = [], afterSlide: Voice[] = [];
  for (const e of events) {
    if (!isSoundNote(e) || !e.req) continue;
    const tag = e.what === 'sfx' ? `sfx ${e.id}${e.site ? ' +0x' + e.site.toString(16) : ''}` : `msfx kind ${e.kind}`;
    for (const r of e.req) (e.after === 'slide' ? afterSlide : now).push(voiceFor(bank, r, region, e.delayMs ?? 0, tag));
  }
  return { now, afterSlide };
}

/** the door slide's marker sound (`+0x26406` / `+0x26418`: request(2, 0x40, channel 0) and (2, 0x40, channel 1), direct: no positional scaling, not muted while asleep) */
export const slideMarker = (rules: SoundRules): ChannelRequest[] => [rules.request(2, 0x40, 0), rules.request(2, 0x40, 1)];

/** the effect bank's split files (`data/bcspeed-sfx.json`) and the level bank of `level`, fetched from the asset base; null when the extractors have not run */
export async function loadBcBank(assetBase: string, level: number, fx?: Uint8Array | null): Promise<{ bank: BcBank; fx: Uint8Array } | null> {
  try {
    let fxBytes = fx ?? null;
    if (!fxBytes) {
      const meta = (await (await fetch(`${assetBase}/data/bcspeed-sfx.json`)).json()) as { bankStart: number; bankEnd: number; samples: { file: string; bcdfaOffset: number; bytes: number }[] };
      fxBytes = new Uint8Array(meta.bankEnd - meta.bankStart);
      const parts = await Promise.all(meta.samples.map(async s => { const r = await fetch(`${assetBase}/${s.file}`); if (!r.ok) throw new Error(s.file); return { at: s.bcdfaOffset - meta.bankStart, b: new Uint8Array(await r.arrayBuffer()) }; }));
      for (const p of parts) fxBytes.set(p.b.subarray(0, Math.max(0, fxBytes.length - p.at)), p.at);
    }
    const r = await fetch(`${assetBase}/audio/level${String(level).padStart(2, '0')}-sfx.raw`);
    const lv = r.ok ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array(0);
    const bytes = new Uint8Array(Math.max(LEVEL_BANK_AT, fxBytes.length) + lv.length);
    bytes.set(fxBytes, 0); bytes.set(lv, LEVEL_BANK_AT);
    return { bank: { level, bytes }, fx: fxBytes };
  } catch { return null; }
}
