/**
 * The music in the browser: the clips `npm run eotb3:sound` rendered, one at a time, on the shell's audio stream. A
 * clip with a loop goes round between its two marks until another is asked for. Without the clips there is silence.
 */
import type { ShellAudio, StreamHandle } from '../../remake/audio.ts';

export interface MusicIndex { rate: number; tracks: Record<string, { loop: [number, number] | null }> }
/** what the engine says should be playing: `id` 0 is silence; `seq` counts the requests */
export interface Music { seq: number; id: number }

/** the samples of a 16-bit mono WAV as `wavBytes` writes it */
function samples(b: ArrayBuffer): Float32Array {
  const pcm = new Int16Array(b, 44, (b.byteLength - 44) >> 1);
  return Float32Array.from(pcm, v => v / 32768);
}

export function musicPlayer(base: string, audio: ShellAudio | undefined): { follow(m: Music | undefined): void; stop(): void } {
  let index: Promise<MusicIndex | null> | null = null, handle: StreamHandle | null = null, asked = 0, playing = 0;
  const stop = (): void => { handle?.stop(); handle = null; playing = 0; };
  return {
    stop,
    follow(m) {
      if (!audio || !m || m.seq === asked) return;
      asked = m.seq;
      stop();
      if (!m.id) return;
      playing = m.id;
      index ??= fetch(`${base}/index.json`).then(r => (r.ok ? r.json() as Promise<MusicIndex> : null)).catch(() => null);
      void index.then(async i => {
        const track = i?.tracks[m.id];
        if (!i || !track) return;
        const r = await fetch(`${base}/${m.id}.wav`);
        if (!r.ok) return;
        const data = samples(await r.arrayBuffer());
        if (asked !== m.seq || playing !== m.id) return;       // another was asked for meanwhile
        let at = 0;
        handle = audio.stream({
          render(left, right, rate) {
            const step = i.rate / rate;
            for (let k = 0; k < left.length; k++, at += step) {
              if (track.loop && at >= track.loop[1]) at -= track.loop[1] - track.loop[0];
              left[k] = right[k] = data[Math.floor(at)] ?? 0;
            }
          },
        }, { tag: 'eob3-music' });
      });
    },
  };
}
