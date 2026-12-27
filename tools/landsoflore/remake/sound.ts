/**
 * The sounds in play: clips of `npm run lol:sound` mixed into one stream. An effect starts at once, at full volume (the
 * program's loudness by distance and its voices and priorities are not ported); one piece of music repeats until another
 * is asked for. Without the clips nothing sounds. Presentation only: none of this is in the game state.
 */
export interface LolSoundIndex { effects: Record<number, string>; music: Record<number, string> }
interface Clip { pcm: Float32Array; rate: number }

/** how many effects sound at once (the oldest gives way); our own number */
const VOICES = 6;

export class LolMixer {
  private voices: { clip: Clip; at: number }[] = [];
  private piece: { clip: Clip; at: number; name: string } | null = null;
  private clips = new Map<string, Promise<Clip | null>>();
  private wanted = '';
  /** what was started (the browser check reads it) */
  readonly started: string[] = [];
  private index: LolSoundIndex;
  private load: (file: string) => Promise<Clip | null>;
  constructor(index: LolSoundIndex, load: (file: string) => Promise<Clip | null>) { this.index = index; this.load = load; }

  private clip(file: string): Promise<Clip | null> {
    return this.clips.get(file) ?? this.clips.set(file, this.load(file)).get(file)!;
  }

  private note(file: string): void { this.started.push(file); if (this.started.length > 64) this.started.shift(); }

  effect(id: number): void {
    const file = this.index.effects[id];
    if (!file) return;
    void this.clip(file).then(clip => {
      if (!clip) return;
      this.voices.push({ clip, at: 0 });
      if (this.voices.length > VOICES) this.voices.shift();
      this.note(file);
    });
  }

  music(n: number): void {
    const file = this.index.music[n] ?? '';
    if (file === this.wanted) return;
    this.wanted = file;
    this.piece = null;
    if (file) void this.clip(file).then(clip => { if (clip && this.wanted === file) { this.piece = { clip, at: 0, name: file }; this.note(file); } });
  }

  /** the audio service pulls the next frames */
  render(left: Float32Array, right: Float32Array, rate: number): void {
    left.fill(0);
    const add = (v: { clip: Clip; at: number }, loop: boolean): boolean => {
      const { pcm } = v.clip, step = v.clip.rate / rate;
      for (let i = 0; i < left.length; i++, v.at += step) {
        if (v.at >= pcm.length - 1) { if (!loop || pcm.length < 2) return false; v.at = 0; }
        const j = v.at | 0, f = v.at - j;
        left[i]! += pcm[j]! * (1 - f) + pcm[j + 1]! * f;
      }
      return true;
    };
    if (this.piece) add(this.piece, true);
    this.voices = this.voices.filter(v => add(v, false));
    for (let i = 0; i < left.length; i++) left[i] = Math.max(-1, Math.min(1, left[i]!));
    right.set(left);
  }
}

/** a 16-bit mono WAV as `wavBytes` writes it */
export function wavClip(bytes: ArrayBuffer): Clip | null {
  if (bytes.byteLength < 46) return null;
  const d = new DataView(bytes), n = (bytes.byteLength - 44) >> 1;
  return { rate: d.getUint32(24, true), pcm: Float32Array.from({ length: n }, (_, i) => d.getInt16(44 + 2 * i, true) / 32768) };
}

/** the mixer over the rendered clips, or null when they have not been made */
export async function loadSounds(base: string): Promise<LolMixer | null> {
  const index = await fetch(`${base}/index.json`).then(r => (r.ok ? r.json() as Promise<LolSoundIndex> : null)).catch(() => null);
  if (!index?.effects) return null;
  return new LolMixer(index, file => fetch(`${base}/${file}`).then(async r => (r.ok ? wavClip(await r.arrayBuffer()) : null)).catch(() => null));
}
