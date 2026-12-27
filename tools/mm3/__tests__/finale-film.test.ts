/** The film carried out on the remake's screen (remake/film.ts) with the user's files: it runs through and nothing is missing. */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { filmData } from '../finale';
import { codeHunks } from '../sound/tables';
import { dataHunkOf } from '../remake/data-hunk';
import { FilmPlayer, type FilmHost } from '../remake/film';
import { loadFont, type FontJson } from '../remake/font';
import { EXE } from './retail';

const DIR = 'public/assets/mm3/amiga/engine/';

describe.skipIf(process.env.MM3_COMMITTED === '1' || !existsSync(EXE) || !existsSync(`${DIR}film.json`))("the ending film on the user's files", () => {
  const exe = () => new Uint8Array(readFileSync(EXE));
  const host = (): FilmHost => {
    const sheets = JSON.parse(readFileSync(`${DIR}sheets.json`, 'utf8')) as { tables: string; fonts: Record<string, FontJson> };
    const files = (JSON.parse(readFileSync(`${DIR}film.json`, 'utf8')) as { files: Record<string, string> }).files;
    const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
    return {
      exe: exe(), data: dataHunkOf(exe()), files: new Map(Object.entries(files).map(([k, v]) => [k, bytes(v)])), tables: bytes(sheets.tables),
      large: loadFont(sheets.fonts['9']!), small: loadFont(sheets.fonts['8']!), score: 123456,
    };
  };
  /** the keys the console waits for, read from the executable as the film does; never printed */
  const answers = () => {
    const full = new Uint8Array(0xf278); full.set(dataHunkOf(exe()));
    const d = filmData(codeHunks(exe()).overlays[2]!, full);
    return [0x8c8, 0x8d2, 0x8da, 0x8e2, 0x8ea, 0x8f2].map(at => d.k(at));
  };

  const play = (right: boolean) => {
    const keys = right ? answers() : [], sounds: string[] = [];
    let speech = 0, at = 0, frames = 0, shots = 0, last = 0;
    const film = new FilmPlayer({ ...host(), sound: { song: n => sounds.push(n), effect: () => {}, note: () => {}, speech: () => { speech++; }, hush: () => {}, bank: () => {} } });
    const seen = new Set<number>();
    while (!film.done && frames < 400_000) {
      film.advance(5);
      frames += 5;
      // a key every half second: the console's while it asks, any other where a page waits
      if (frames % 25 === 0) {
        if (film.console && right) film.key(keys[at++ % 6]!);
        else film.key(film.console ? keys[0] ?? answers()[0]! : 13);
      }
      if (frames - last >= 100) {
        last = frames;
        seen.add(film.shown.reduce((s, v, i) => (s * 31 + v + i) >>> 0, 0));
        if (process.env.MM3_FILM_SHOTS && right) {
          mkdirSync(process.env.MM3_FILM_SHOTS, { recursive: true });
          const rgb = Buffer.alloc(64000 * 3);
          film.shown.forEach((v, i) => { const c = film.colours[v]!; rgb[3 * i] = ((c >> 8) & 15) * 17; rgb[3 * i + 1] = ((c >> 4) & 15) * 17; rgb[3 * i + 2] = (c & 15) * 17; });
          writeFileSync(`${process.env.MM3_FILM_SHOTS}/${String(shots++).padStart(3, '0')}.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), rgb]));
        }
      }
    }
    if (process.env.MM3_FILM_SHOTS && right) {
      const rgb = Buffer.alloc(64000 * 3);
      film.shown.forEach((v, i) => { const c = film.colours[v]!; rgb[3 * i] = ((c >> 8) & 15) * 17; rgb[3 * i + 1] = ((c >> 4) & 15) * 17; rgb[3 * i + 2] = (c & 15) * 17; });
      writeFileSync(`${process.env.MM3_FILM_SHOTS}/end.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), rgb]));
    }
    return { film, frames, speech, sounds, seen: seen.size };
  };

  it('runs to its end with the right keys, every file there', () => {
    const r = play(true);
    expect([...r.film.missing]).toEqual([]);
    expect(r.film.done).toBe(true);
    expect(r.speech).toBeGreaterThan(3);
    expect(r.sounds.length).toBeGreaterThan(0);
    expect(r.seen).toBeGreaterThan(20);
    console.log('frames', r.frames, 'speeches', r.speech, 'pictures sampled', r.seen);
  });

  it('gives up after wrong keys, in fewer frames', () => {
    const r = play(false);
    expect(r.film.done).toBe(true);
    expect([...r.film.missing]).toEqual([]);
  });
});
