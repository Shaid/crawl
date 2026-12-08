/**
 * MM1's sound, recorded once (`npm run mm1:sound`, `rt-port-mm1-sound`, decision 2026-12-08). Each of the game's ten sounds is run through the game's own PC-speaker
 * player on the 8086 interpreter (`remake/sound-image.ts`: `dosound` -> `Sound_` -> the timer interrupt handler, with the existing timing model of `remake/sound.ts`)
 * from the user's own MM.EXE, and the speaker writes it makes are rendered by the PC-speaker model of `remake/speaker.ts` (square wave of the PIT divisor, gate
 * bits 0 and 1, amplitude AMP) to a mono 16-bit WAV at 44.1 kHz:
 *
 *   public/assets/mm1/dosega/sound/NNN.wav   (gitignored: derived from the user's files)
 *   public/assets/mm1/dosega/sound/index.json  id -> file, ticks, ms, the table's pair durations, the notes, what depends on the length
 *
 * The play path (the engine, `remake/sound.ts` `ClipSink`) reads the index for the durations; the shell's view plays the WAVs. Offline tooling only: this file and
 * `sound-image.ts` run the original code, the play path never does. Run from the repo root: `npx tsx tools/mm1/sound-extract.ts [dataDir] [outDir]`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { X86 } from './x86.ts';
import { imageFetch } from './ovr.ts';
import { Mm1Mem, image } from './remake/image.ts';
import { SOUND, TICK_CLOCKS, CLOCKS_PER_MS, TICK_MS, type ClipEntry, type ClipIndex, type PortWrite, type SoundStream } from './remake/sound.ts';
import { SoundSink, newSoundState, tail } from './remake/sound-image.ts';
import { renderStream, AMP } from './remake/speaker.ts';
import { wavBytes } from '../remake/audio.ts';

export const SOUND_COUNT = 10, RATE = 44100;

/** the pairs of sound `id` from the code segment's table (duration in ticks, divisor; the terminator is a zero duration; the title's loop point is CS:0x16AE) */
export function tablePairs(cs: Uint8Array, id: number): { durs: number[]; divs: number[]; table: number; loops: boolean } {
  const r16 = (a: number) => cs[a] | (cs[a + 1] << 8);
  const table = r16(SOUND.TABLE + 2 * id), durs: number[] = [], divs: number[] = [];
  let p = table;
  for (; ; p += 4) { const d = r16(p); if (d === 0) break; durs.push(d); divs.push(r16(p + 2)); }
  return { durs, divs, table, loops: p === 0x16ae };
}

/** run sound `id` through the game's player from idle and return the speaker writes from the first note (clocks relative to it), as the engine's old stream had them */
export function recordWrites(exe: Uint8Array, id: number): PortWrite[] {
  const m = Mm1Mem.fromImage(image(exe));
  const sink = new SoundSink(newSoundState());
  const cs = m.cs, wrap = imageFetch(a => cs[a]);
  const mem = { r8: (a: number) => (a < 0x10000 ? m.ds[a] : cs[a - 0x10000]), r16: (a: number) => mem.r8(a) | (mem.r8(a + 1) << 8),
    w8: (a: number, v: number) => { if (a >= 0x10000) cs[(a - 0x10000) & 0xffff] = v & 255; else m.ds[a] = v & 255; }, w16: (a: number, v: number) => { mem.w8(a, v); mem.w8(a + 1, v >> 8); } };
  const x = new X86({ mem, fetch: ip => (ip <= 0xfff8 ? cs.subarray(ip, ip + 8) as unknown as number[] : wrap(ip)), stubs: new Map(), stops: [], timer: sink.t, port: (p, v) => sink.out(p, v), portIn: p => sink.in(p) });
  x.ax = id;
  x.run(SOUND.DOSOUND, 1_000_000);                                         // idle: no wait, Sound_ at once
  if (!m.cs[SOUND.FLAG]) throw new Error(`sound ${id}: the player did not start`);
  const ts = new SoundSink(newSoundState());
  tail(m, sink.state(), ts);                                               // the handler run on, tick by tick, until the flag clears
  const t1 = TICK_CLOCKS;                                                  // the first tick after the call
  return ts.writes.filter(w => w.clk >= t1).map(w => ({ ...w, clk: w.clk - t1 }));
}

/** the notes of a write list: a tick offset and the divisor in force when the gate (port 0x61 bits 0-1) opens; a closed gate is a rest (divisor 0) */
export function notesOf(writes: PortWrite[]): { tick: number; div: number }[] {
  const out: { tick: number; div: number }[] = [];
  let lo = 0, hi = false, div = 0x10000;
  for (const w of writes) {
    const tick = Math.round(w.clk / TICK_CLOCKS);
    if (w.port === 0x43) hi = false;
    else if (w.port === 0x42) { if (!hi) { lo = w.v; hi = true; } else { div = ((w.v << 8) | lo) || 0x10000; hi = false; } }
    else if (w.port === 0x61) out.push({ tick, div: (w.v & 3) === 3 ? div : 0 });
  }
  return out;
}

/** a clip's stream: the writes in ms from the first note, cut at `ms` (a looping sound's one pass) */
export function streamFrom(writes: PortWrite[], ms: number): SoundStream {
  return { events: writes.map(w => ({ ms: w.clk / CLOCKS_PER_MS, port: w.port, v: w.v })).filter(e => e.ms < ms), starts: [0] };
}

export interface ClipBank { index: ClipIndex; wavs: Map<number, Uint8Array>; samples: Map<number, Float32Array>; streams: Map<number, SoundStream> }
export function extractAll(exe: Uint8Array): ClipBank {
  const cs = image(exe);
  const sounds: ClipEntry[] = [], wavs = new Map<number, Uint8Array>(), samples = new Map<number, Float32Array>(), streams = new Map<number, SoundStream>();
  for (let id = 0; id < SOUND_COUNT; id++) {
    const { durs, table, loops } = tablePairs(cs, id), sum = durs.reduce((a, b) => a + b, 0);
    const writes = recordWrites(exe, id);
    const ticks = loops ? sum : Math.round(writes[writes.length - 1].clk / TICK_CLOCKS);
    if (ticks !== sum) throw new Error(`sound ${id}: the player ended at tick ${ticks}, the table sums to ${sum}`);
    const ms = ticks * TICK_MS, stream = streamFrom(writes, ms);
    const pcm = renderStream(stream, ms, RATE);
    const file = `${String(id).padStart(3, '0')}.wav`;
    wavs.set(id, wavBytes(pcm, RATE)); samples.set(id, pcm); streams.set(id, stream);
    const e: ClipEntry = { id, file, ticks, ms, table, durs, notes: notesOf(writes.filter(w => w.clk < ticks * TICK_CLOCKS + 1)), dependsOn: ['dosound-wait', 'victory-wait', 'tail'] };
    if (loops) { e.loops = true; e.loopPair = 4; e.loopFromTick = durs.slice(0, 4).reduce((a, b) => a + b, 0); }
    sounds.push(e);
  }
  return { index: { version: 1, rate: RATE, amp: AMP, tickClocks: TICK_CLOCKS, clocksPerMs: CLOCKS_PER_MS, tickMs: TICK_MS, sounds }, wavs, samples, streams };
}

export function writeBank(bank: ClipBank, outDir: string) {
  mkdirSync(outDir, { recursive: true });
  for (const e of bank.index.sounds) writeFileSync(resolve(outDir, e.file), bank.wavs.get(e.id)!);
  writeFileSync(resolve(outDir, 'index.json'), JSON.stringify(bank.index, null, 1));
}

if (process.argv[1] && /sound-extract\.ts$/.test(process.argv[1])) {
  const dataDir = resolve(process.argv[2] ?? 'data/mm1/dosega'), outDir = resolve(process.argv[3] ?? 'public/assets/mm1/dosega/sound');
  const exe = resolve(dataDir, 'MM.EXE');
  if (!existsSync(exe)) { console.error(`mm1:sound: ${exe} not found`); process.exit(1); }
  const bank = extractAll(new Uint8Array(readFileSync(exe)));
  writeBank(bank, outDir);
  for (const e of bank.index.sounds) console.log(`${e.file}  ${e.ticks} ticks  ${e.ms.toFixed(1)} ms${e.loops ? '  (loops from tick ' + e.loopFromTick + ')' : ''}  ${e.notes!.length} notes`);
  console.log(`wrote ${bank.index.sounds.length} clips + index.json to ${outDir}`);
}
