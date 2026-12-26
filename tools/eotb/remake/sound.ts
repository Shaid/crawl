/**
 * The dungeon's sounds in play: clips rendered by `npm run eotb:sound`, mixed into one stream, with what the game and
 * its driver do about them as far as whole clips can follow it:
 *
 * - a plain request (177d:0070) sounds at once;
 * - a request by distance (177d:0106) only stores the sound, and sounds the one the request before it stored, with that
 *   one's distance (the original's order, run under the emulator); from 16 squares nothing is heard. The game's main
 *   loop ends every pass with a request for sound 0 (file 0xE42F), so a stored sound waits for the pass's end only: `flush`;
 * - the distance turns the sound down as the driver's level parameter would, and gives it the priority 20h - distance;
 * - a sound takes a voice from what runs there unless that ranks higher; a clip that has lost all its voices stops.
 *
 * Without the clips nothing sounds. Presentation only: none of this is in the game state.
 */
export interface SoundEntry { file: string | null; ms: number; channels: Record<number, number>; top: number; priority: number; level: number }
export interface SoundIndex { rate: number; sounds: Record<number, SoundEntry> }
export interface Clip { entry: SoundEntry; pcm: Float32Array }

interface Voice { sound: number; pcm: Float32Array; at: number; gain: number; holds: Map<number, number> }

/** the gain of a sound heard from `distance` squares: the level parameter raised towards 3Fh, 0.75 dB a step */
export const distanceGain = (distance: number, level: number) => (distance > 1 ? 10 ** (-0.75 * ((Math.max(0, 0x3f - level) * (distance - 1)) >> 4) / 20) : 1);

export class EotbMixer {
  readonly voices: Voice[] = [];
  private pending: { sound: number; distance: number } | null = null;
  /** what was started (the browser check reads it) */
  readonly started: { sound: number; gain: number }[] = [];
  readonly rate: number;
  protected clips: Map<number, Clip>;
  constructor(rate: number, clips: Map<number, Clip>) { this.rate = rate; this.clips = clips; }

  /** one request of the engine; `distance` is set for a request by distance */
  request(sound: number, distance?: number): void {
    if (distance === undefined) { this.start(sound, 0); return; }
    const before = this.pending;
    this.pending = { sound, distance };
    if (before && before.distance < 16) this.start(before.sound, before.distance);
  }

  /** the end of a pass of the main loop: a request for sound 0 at the party's square, which lets a stored sound out */
  flush(): void { this.request(0, 0); }

  private start(sound: number, distance: number): void {
    const e = this.clips.get(sound)?.entry;
    if (e) this.voice(sound, distance > 0 ? distanceGain(distance, e.level) : 1, distance > 0 ? 0x20 - distance : null);
  }

  /** a sound takes its voices at `gain`; `topPriority` is the rank of its first voice when the request set one */
  protected voice(sound: number, gain: number, topPriority: number | null): void {
    const clip = this.clips.get(sound);
    if (!clip) return;
    const e = clip.entry, mine = new Map(Object.entries(e.channels).map(([c, p]) => [Number(c), p]));
    if (topPriority !== null && mine.has(e.top)) mine.set(e.top, topPriority);
    for (const [c, priority] of [...mine]) {
      const holder = this.voices.find(v => v.holds.has(c));
      if (!holder) continue;
      if (priority < holder.holds.get(c)!) mine.delete(c);
      else holder.holds.delete(c);
    }
    for (let i = this.voices.length - 1; i >= 0; i--) if (!this.voices[i]!.holds.size) this.voices.splice(i, 1);
    if (!mine.size) return;
    this.voices.push({ sound, pcm: clip.pcm, at: 0, gain, holds: mine });
    this.started.push({ sound, gain });
    if (this.started.length > 64) this.started.shift();
  }

  /** the audio service pulls the next frames */
  render(left: Float32Array, right: Float32Array, rate: number): void {
    const step = this.rate / rate;
    left.fill(0);
    for (let k = this.voices.length - 1; k >= 0; k--) {
      const v = this.voices[k]!;
      for (let i = 0; i < left.length && v.at < v.pcm.length - 1; i++, v.at += step) {
        const j = v.at | 0, f = v.at - j;
        left[i]! += (v.pcm[j]! * (1 - f) + v.pcm[j + 1]! * f) * v.gain;
      }
      if (v.at >= v.pcm.length - 1) this.voices.splice(k, 1);
    }
    for (let i = 0; i < left.length; i++) left[i] = Math.max(-1, Math.min(1, left[i]!));
    right.set(left);
  }
}

/** a 16-bit mono WAV as `wavBytes` writes it */
export function wavSamples(bytes: ArrayBuffer): Float32Array {
  const d = new DataView(bytes), n = Math.max(0, (bytes.byteLength - 44) >> 1);
  return Float32Array.from({ length: n }, (_, i) => d.getInt16(44 + 2 * i, true) / 32768);
}

/** the rendered clips, or null when they have not been made */
export async function loadClips(base: string): Promise<EotbMixer | null> {
  const index = await fetch(`${base}/index.json`).then(r => (r.ok ? r.json() as Promise<SoundIndex> : null)).catch(() => null);
  if (!index?.sounds) return null;
  const files = new Map<string, Promise<Float32Array>>();
  const clips = new Map<number, Clip>();
  await Promise.all(Object.entries(index.sounds).map(async ([n, entry]) => {
    if (!entry.file) return;
    if (!files.has(entry.file)) files.set(entry.file, fetch(`${base}/${entry.file}`).then(r => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0))).then(wavSamples));
    clips.set(Number(n), { entry, pcm: await files.get(entry.file)! });
  }));
  return new EotbMixer(index.rate, clips);
}
