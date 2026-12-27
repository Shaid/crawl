/** The ending film's two painters against ours, by pixels (rules_oracle/rules24.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { paintCell, prepare } from '../paint';
import { dataHunkOf } from '../remake/data-hunk';
import { EXE } from './retail';

interface V { routine: string; sheet: string; frame: number; x: number; y: number; flags: number; fill: number; sha: string }
const load = (path: string) => JSON.parse(gunzipSync(readFileSync(new URL(path, import.meta.url))).toString()) as V[];
const FILM = 'public/assets/mm3/amiga/engine/film.json', PIXELS = new URL('../rules_oracle/generated/film-pixels.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 ending film painting', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const differing = (rows: V[], sheetOf: (v: V) => Uint8Array, dx = 0) => rows.filter(v => {
    const screen = new Uint8Array(64000).fill(v.fill);
    const cell = prepare(sheetOf(v), v.frame, v.flags, data);
    if (cell) paintCell(screen, cell, v.x + dx, v.y, v.flags);
    return createHash('sha1').update(screen).digest('hex').slice(0, 16) !== v.sha;
  }).length;
  const made = (v: V) => new Uint8Array(Buffer.from(v.sheet, 'base64'));

  it('paints made-up pictures the same', () => {
    const rows = load('../rules_oracle/vectors/film-paint.json.gz');
    expect(rows.length).toBeGreaterThan(150);
    expect(new Set(rows.map(r => r.routine)).size).toBe(2);
    expect(differing(rows, made)).toBe(0);
    expect(differing(rows, made, 1)).toBeGreaterThan(rows.length * 0.8);
  });

  it.skipIf(process.env.MM3_COMMITTED === '1' || !existsSync(FILM) || !existsSync(PIXELS))("paints every picture of the user's film the same", () => {
    const files = (JSON.parse(readFileSync(FILM, 'utf8')) as { files: Record<string, string> }).files;
    const rows = load('../rules_oracle/generated/film-pixels.json.gz');
    expect(rows.length).toBeGreaterThan(100);
    expect(differing(rows, v => new Uint8Array(Buffer.from(files[v.sheet]!, 'base64')))).toBe(0);
  });
});
