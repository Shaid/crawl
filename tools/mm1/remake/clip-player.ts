/**
 * MM1's sound in the shell (`rt-port-mm1-sound`, 2026-12-08): the clips `tools/mm1/sound-extract.ts` recorded from the user's own MM.EXE (WAV, mono 16-bit,
 * 44.1 kHz, a square wave of the game's PIT divisors) played on the shell's audio service, one voice per sound the engine started (`Mm1State.clips`).
 * The engine tells which sound starts at which ms of the step (`ClipStream`); this player issues each clip when it falls due, stops the clip a key cut, and
 * leaves out the sound a key kept `dosound` from starting (game-rules 14.6). A new step's stream silences whatever played (the game's `wait_` does at its
 * key). Without the extracted clips nothing is loaded: the game plays silently. No interpreter code here.
 */
import type { ShellAudio, Voice } from '../../remake/audio';
import { mm1Clips, type ClipIndex, type ClipStream, type ClipPlay } from './sound';

/** the decoded bank: per sound the PCM as signed 8-bit at the clip's rate (the shell's voice format; volume carries the square wave's amplitude) */
export interface ClipBank { index: ClipIndex; pcm: Map<number, Int8Array> }
let bank: ClipBank | null = null;
export const loadedBank = (): ClipBank | null => bank;

/** the samples of a mono 16-bit PCM WAV as signed 8-bit scaled so the loudest clip sample is full scale (`amp` is the square wave's amplitude: the voice volume) */
export function wavToInt8(bytes: Uint8Array, amp: number): Int8Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 12, dataAt = -1, n = 0;
  while (p + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]), sz = dv.getUint32(p + 4, true);
    if (id === 'data') { dataAt = p + 8; n = Math.min(sz, bytes.length - dataAt) >> 1; break; }
    p += 8 + sz + (sz & 1);
  }
  const out = new Int8Array(Math.max(0, n));
  const k = amp > 0 ? 127 / (amp * 32768) : 0;
  for (let i = 0; i < n; i++) out[i] = Math.max(-127, Math.min(127, Math.round(dv.getInt16(dataAt + 2 * i, true) * k)));
  return out;
}

/** fetch the index and the clips under `base` (`<base>/sound/index.json`); null and silence when they are not there. Sets the engine's clip index. */
export async function loadClipBank(base: string, fetchFn: (u: string) => Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> }> = u => fetch(u)): Promise<ClipBank | null> {
  bank = null; mm1Clips.index = null;
  try {
    const r = await fetchFn(`${base}/sound/index.json`);
    if (!r.ok) return null;
    const index = JSON.parse(await r.text()) as ClipIndex;
    if (index.version !== 1 || !Array.isArray(index.sounds)) return null;
    const pcm = new Map<number, Int8Array>();
    for (const e of index.sounds) {
      const w = await fetchFn(`${base}/sound/${e.file}`);
      if (!w.ok) return null;
      pcm.set(e.id, wavToInt8(new Uint8Array(await w.arrayBuffer()), index.amp));
    }
    bank = { index, pcm }; mm1Clips.index = index;
    return bank;
  } catch { return null; }
}

/** how far ahead of its start a clip is handed to the audio service (it starts it `delayMs` later; the gap between two sounds is at least one tick, 55 ms) */
const LOOKAHEAD_MS = 40;
interface Live { p: ClipPlay; issued: boolean; stopped: boolean }

export class ClipPlayer {
  private q: Live[] = [];
  private t = 0;
  /** what was issued to the audio service (the browser check reads it; the service keeps its own log too) */
  readonly issued: { id: number; atMs: number; delayMs: number; samples: number }[] = [];
  private readonly audio: ShellAudio;
  private readonly b: ClipBank;
  private readonly channel: number;
  constructor(audio: ShellAudio, b: ClipBank, channel = 0) { this.audio = audio; this.b = b; this.channel = channel; }
  /** a new step's stream from now on: whatever played stops (the key's speaker-off), the step's sounds are queued from ms 0 */
  load(s: ClipStream) { this.cut(); this.t = 0; this.q = s.plays.map(p => ({ p, issued: false, stopped: false })); this.advance(0); }
  /** time passes: clips falling due are issued, a clip a key cut is stopped */
  advance(dtMs: number) {
    this.t += dtMs;
    for (const l of this.q) {
      if (!l.issued && l.p.ms - this.t <= LOOKAHEAD_MS) {
        const pcm = this.b.pcm.get(l.p.id);
        if (pcm?.length) {
          const v: Voice = { channel: this.channel, pcm, rate: this.b.index.rate, volume: this.b.index.amp, delayMs: Math.max(0, l.p.ms - this.t), tag: `mm1 sound ${l.p.id}` };
          this.audio.play(v);
          this.issued.push({ id: l.p.id, atMs: this.t, delayMs: v.delayMs!, samples: pcm.length });
        }
        l.issued = true;
      }
      if (l.issued && !l.stopped && l.p.cutMs !== undefined && this.t >= l.p.cutMs) { l.stopped = true; this.audio.stop(this.channel); }
    }
  }
  /** a key kept `dosound` from starting the sound whose `Sound_` call was at `callMs` of the stream (game-rules 14.6): it is not played */
  drop(callMs: number) {
    const l = this.q.find(x => !x.stopped && Math.abs(x.p.callMs - callMs) < 1e-3);
    if (!l) return;
    if (l.issued) this.audio.stop(this.channel);
    l.stopped = true; l.issued = true;
  }
  /** silence at once */
  cut() { this.q = []; this.audio.stop(this.channel); }
  get busy(): boolean { return this.q.some(l => !l.stopped) || this.audio.busy(this.channel); }
}
