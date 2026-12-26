/** The music player on a made-up clip and a stand-in for the shell's audio: what it starts, loops and stops. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { wavBytes, type ShellAudio, type StreamSource } from '../../remake/audio.ts';
import { musicPlayer } from './music.ts';
import { newSound, playSequence, setSoundStatus } from './sound.ts';

const clip = wavBytes(Float32Array.from([0.5, 0.25, -0.25, -0.5]), 100);
const index = { rate: 100, tracks: { 5: { loop: [2, 4] } } };

function stand() {
  const made: StreamSource[] = [];
  let live = 0;
  const audio = { stream: (src: StreamSource) => { made.push(src); live++; return { stop: () => { live--; } }; } } as unknown as ShellAudio;
  vi.stubGlobal('fetch', (url: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(index), arrayBuffer: () => Promise.resolve(clip.slice().buffer), url }));
  return { audio, made, live: () => live };
}
const settle = () => new Promise(r => setTimeout(r, 5));
afterEach(() => vi.unstubAllGlobals());

describe('EOB3 music', () => {
  it('plays the clip asked for, goes round between the loop marks and stops with the sound', async () => {
    const t = stand(), p = musicPlayer('/m', t.audio), s = newSound();
    playSequence(s, 5);
    p.follow(s.music);
    p.follow(s.music);
    await settle();
    expect(t.made.length).toBe(1);
    const left = new Float32Array(8), right = new Float32Array(8);
    t.made[0]!.render(left, right, 100);
    expect([...left].map(v => Math.round(v * 4))).toEqual([2, 1, -1, -2, -1, -2, -1, -2]);
    setSoundStatus(s, 0);
    p.follow(s.music);
    expect(t.live()).toBe(0);
    playSequence(s, 5); // off: nothing is asked for
    expect(s.music!.id).toBe(0);
  });
  it('is silent without the clips', async () => {
    const t = stand();
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: false }));
    const p = musicPlayer('/m', t.audio);
    p.follow({ seq: 1, id: 5 });
    await settle();
    expect(t.made.length).toBe(0);
  });
});
