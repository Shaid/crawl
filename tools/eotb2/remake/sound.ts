/**
 * The dungeon's sounds in play, from the clips of `npm run eotb2:sound`, mixed by the first game's player
 * (`tools/eotb/remake/sound.ts`) with what this program asks of it (*code*):
 *
 * - a plain request (0x2CA9A) sounds at once, as the program has it;
 * - a request by square (0x2A314) stores the sound and sounds the one stored before; from 16 squares nothing is stored.
 *   The main loop ends every pass with a request for sound 0 at the party's square (0x1CAE8): `flush`;
 * - a stored sound comes with a volume, `(15 - distance) << 4`, from which the program rewrites the level byte and the
 *   priority of the driver's program before starting it (0x2CAB1). We turn the clip down by the levels added.
 *
 * Without the clips nothing sounds. Presentation only: none of this is in the game state.
 */
import { EotbMixer, wavSamples, type Clip, type SoundEntry } from '../../eotb/remake/sound.ts';

export interface SoundIndex2 { rate: number; sets: Record<string, Record<number, SoundEntry>> }

/** what 0x2CAB1 makes of a program's level byte and priority for a volume of 0 to 240 */
export function atVolume(level: number, volume: number): { level: number; priority: number } {
  const product = ((((level << 2) & 0xffff) ^ 0xff) * volume) & 0xffff;
  return { level: ((product >> 10) ^ 0x3f) & 0xff, priority: (product >> 11) & 0xff };
}

export class Eotb2Mixer extends EotbMixer {
  private stored = { sound: 0, volume: 0 };
  private set = '';
  private sets: Map<string, Map<number, Clip>>;
  constructor(rate: number, sets: Map<string, Map<number, Clip>>) { super(rate, new Map()); this.sets = sets; }

  /** the level's sound files */
  use(set: string): void {
    if (set === this.set) return;
    this.set = set;
    this.clips = this.sets.get(set) ?? new Map();
  }

  /** one request of the engine; `distance` is set for a request by square */
  override request(sound: number, distance?: number): void {
    if (distance === undefined) { this.voice(sound, 1, null); return; }
    const before = this.stored;
    this.stored = { sound: distance > 15 ? 0 : sound, volume: ((15 - distance) << 4) & 0xffff };
    if (before.sound > 0) this.heard(before.sound, before.volume);
  }

  override flush(): void { this.request(0, 0); }

  private heard(sound: number, volume: number): void {
    const e = this.clips.get(sound)?.entry;
    if (!e) return;
    const v = atVolume(e.level, volume);
    this.voice(sound, 10 ** (-0.75 * Math.max(0, v.level - e.level) / 20), v.priority);
  }
}

/** the rendered clips, or null when they have not been made */
export async function loadSets(base: string): Promise<Eotb2Mixer | null> {
  const index = await fetch(`${base}/index.json`).then(r => (r.ok ? r.json() as Promise<SoundIndex2> : null)).catch(() => null);
  if (!index?.sets) return null;
  const files = new Map<string, Promise<Float32Array>>();
  const sets = new Map<string, Map<number, Clip>>();
  await Promise.all(Object.entries(index.sets).map(async ([name, sounds]) => {
    const clips = new Map<number, Clip>();
    sets.set(name, clips);
    await Promise.all(Object.entries(sounds).map(async ([n, entry]) => {
      if (!entry.file) return;
      if (!files.has(entry.file)) files.set(entry.file, fetch(`${base}/${entry.file}`).then(r => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0))).then(wavSamples));
      clips.set(Number(n), { entry, pcm: await files.get(entry.file)! });
    }));
  }));
  return new Eotb2Mixer(index.rate, sets);
}
