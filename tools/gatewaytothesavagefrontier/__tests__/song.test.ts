/**
 * The songs against the game's call 0x3B82E and sequencer 0x47E3C under
 * Unicorn (oracle/song.py): made-up songs in full, the user's own by hash; and
 * the dungeon's sounds of a command (oracle/dungeon_sound.py).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { moveSounds, readPeriods, readSongs, SamplePlayer, SONG_STEP, type Request, type SongData } from '../sound.ts';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), 'utf8'));
type Rows = [number, (string | number)[][]][];
interface Run { call: number; then: Record<string, number>; steps: number; rows: Rows; on: boolean; songs: string[] }
const file: { synthetic: Run[]; retail: { call: number; steps: number; hash: string }[] | null } = load('song.json');
const sha = (s: string) => createHash('sha1').update(s).digest('hex');

const row = (q: Request) => q.op === 'tone' ? ['tone', q.voice, q.wave, q.period, q.volume, [9, 27, 54][q.wave]]
  : q.op === 'off' ? ['off', q.voice] : [q.op];

/** a call and the steps after it, as the oracle drives them */
function run(data: SongData, call: number, then: Record<string, number> = {}, on = true, limit = 40000) {
  const p = new SamplePlayer([], [], data);
  p.on = on;
  const rows: Rows = [[-1, p.call(call).map(row)]];
  let steps = 0;
  for (; p.song!.playing && steps < limit; steps++) {
    p.now = 1 + SONG_STEP * steps;
    const out = then[steps] === undefined ? [] : p.call(then[steps]);
    out.push(...p.song!.step(p.now));
    if (out.length) rows.push([steps, out.map(row)]);
  }
  return { steps, rows };
}

const made = (songs: string[], periods: number[]): SongData => ({ songs: songs.map((s) => Uint8Array.from(Buffer.from(s, 'hex'))), periods });
const EXE = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const SLB = resolve('data/ssi/GatewayToSavageFrontier/data/DiskA/GateWay.slb');

describe.skipIf(!existsSync(EXE))('the songs against the game', () => {
  // the twelve periods are the user's
  const periods = () => readPeriods(hunkData(readFileSync(EXE))[1]);

  it('play made-up songs as the game does', () => {
    const table = periods();
    let notes = 0;
    for (const c of file.synthetic) {
      const got = run(made(c.songs, table), c.call, c.then, c.on, 1500);
      expect(got).toEqual({ steps: c.steps, rows: c.rows });
      notes += c.rows.length;
    }
    expect(notes).toBeGreaterThan(1000);
  });

  it('differ with another song’s tempo', () => {
    const table = periods();
    const differ = file.synthetic.filter((c) => {
      const data = made(c.songs, table);
      for (const s of data.songs) s[1] ^= 0x80;
      return JSON.stringify(run(data, c.call, c.then, c.on, 1500).rows) !== JSON.stringify(c.rows);
    });
    expect(differ.length).toBeGreaterThan(file.synthetic.length / 4);
  });

  it.skipIf(!existsSync(SLB))('and play the user’s three (hashes)', () => {
    const data = { songs: readSongs(readFileSync(SLB)), periods: periods() };
    expect(data.songs).toHaveLength(3);
    for (const c of file.retail!) {
      const got = run(data, c.call);
      expect([got.steps, sha(JSON.stringify(got.rows))]).toEqual([c.steps, c.hash]);
    }
  });
});

describe('the sounds of a command in the dungeon', () => {
  const loop: { facing: number; open: boolean; script: [number, number]; moved: boolean; out: [string, number][] }[] = load('sound-loop.json').loop;

  it('are the game’s: a step twice, 50 ms apart', () => {
    const got = (c: (typeof loop)[number], stepped: boolean) => moveSounds(stepped, c.moved)
      .flatMap((s) => [['sound', s.n], ...(s.after ? [['delay', s.after * 1000]] : [])]);
    for (const c of loop) expect(got(c, c.open)).toEqual(c.out);
    expect(loop.filter((c) => c.out.length === 3).length).toBeGreaterThan(50);
    expect(loop.filter((c) => JSON.stringify(got(c, false)) !== JSON.stringify(c.out)).length).toBeGreaterThan(50);
  });
});
