/**
 * MM1 on the MM2 engine, run-time rule phase A1 (`rt-port-m1m2-art-cache`): the extractor's library. Tooling only (Node): it renders the other platforms'
 * art with the console renderers of art-console.ts (NES 6502 view routine, SNES 65816 view routines, JP picture decoder) and writes the files the play path
 * reads (art-assets.ts) to the gitignored public/assets/mm1-on-mm2/art/. The command line is art-extract.ts (`npm run m1m2:art-extract`).
 *
 * Views are rendered for **every** square (16 x 16) and facing of every screen of the picked area row and deduplicated by their pixels (SHA-1 of the RGBA
 * bytes), so the cache holds exactly the renderer's output for each pose; no geometry key is assumed (docs/mm1-on-mm2/design.md, A1 note, records what a
 * geometry key would have saved and why the extractor does not use one).
 */
import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import type { NesRom } from '../mm1/nes/rom.ts';
import { EurViewer } from '../mm2/snes/eurview.ts';
import { JpViewer } from '../mm2/snes/jpview.ts';
import { nesMonsterPicture, nesViewPicture, jpMonsterPicture, eurViewPicture, jpViewPicture } from './art-console.ts';
import type { Rgba } from './art-pictures.ts';
import { ART_AREA, ART_MONSTER, JP_VIEW_SCREENS, gate, screensOfRow, isChoice, nesOf, jpOf, snesOf, ART_NES, ART_JP, ART_SNES, type ArtRow } from './art.ts';
import { ART_INDEX_VERSION, SHEET_FRAMES, SHEET_COLS, POSES, poseIndex, frameCell, sheetSize, fnv, screenMap, pictureKey, viewKey, type ArtIndex, type ArtViewSet } from './art-assets.ts';

export interface ExtractRoms { nes: NesRom | null; jp: Uint8Array | null; eur: Uint8Array | null }
/** what to extract: monster picture keys and area view keys with their screens */
export interface ExtractJob { pictures: string[]; views: { key: string; screens: number[] }[] }

/** the job of a table: every reviewed row's NES / JP / SNES pick; `all` = every such candidate of every row (long: every view set of every area row) */
export function jobOf(rows: readonly ArtRow[], all = false): ExtractJob {
  const pictures = new Set<string>(), views = new Map<string, Set<number>>();
  const addView = (key: string, row: number) => { const s = views.get(key) ?? new Set<number>(); for (const x of screensOfRow(row)) s.add(x); views.set(key, s); };
  for (const r of rows) {
    const picks: number[] = all ? [...nesOf(r).map(v => ART_NES + v), ...jpOf(r).map(v => ART_JP + v), ...snesOf(r).map(v => ART_SNES + v)].filter(p => isChoice(r, p)) : [];
    if (!all) { const c = gate(rows, r.kind, r.index); if (c.src === 'nes' || c.src === 'jp' || c.src === 'snes') picks.push(r.pick); }
    for (const p of picks) {
      const c = gate([{ ...r, pick: p, reviewed: true }], r.kind, r.index);
      if (c.src !== 'nes' && c.src !== 'jp' && c.src !== 'snes') continue;
      if (r.kind === ART_MONSTER && c.src !== 'snes') pictures.add(pictureKey(c.src, c.value));
      if (r.kind === ART_AREA) addView(viewKey(c.src, c.value), r.index);
    }
  }
  return { pictures: [...pictures].sort(), views: [...views].map(([key, s]) => ({ key, screens: [...s].sort((a, b) => a - b) })) };
}

/** a monster picture key rendered from the ROMs (null: no ROM, or no picture for the value) */
export function renderPictureKey(key: string, roms: ExtractRoms): Rgba | null {
  const m = /^(nes|jp)(\d+)$/.exec(key);
  if (!m) return null;
  const v = Number(m[2]);
  return m[1] === 'nes' ? (roms.nes ? nesMonsterPicture(roms.nes, v) : null) : roms.jp ? jpMonsterPicture(roms.jp, v) : null;
}

/** a view key's renderer (boots the SNES harness once); null without the ROM. `map` = the built world's map (512 bytes a screen) */
export function viewRenderer(key: string, roms: ExtractRoms, map: Uint8Array): { render(s: number, x: number, y: number, f: number): Rgba | null; usesMap: boolean } | null {
  if (key === 'nes') return roms.nes ? { render: (s, x, y, f) => nesViewPicture(roms.nes!, s, x, y, f), usesMap: false } : null;
  const eu = /^eu(\d+)$/.exec(key), jv = /^jpv(\d+)$/.exec(key);
  if (eu && roms.eur) { const v = new EurViewer(roms.eur), t = Number(eu[1]); return { render: (s, x, y, f) => eurViewPicture(v, t, screenMap(map, s), x, y, f), usesMap: true }; }
  if (jv && roms.jp) { const v = new JpViewer(roms.jp), g = Number(jv[1]); return { render: (s, x, y, f) => jpViewPicture(v, JP_VIEW_SCREENS[g] ?? 0, screenMap(map, s), x, y, f), usesMap: true }; }
  return null;
}

export function writePng(file: string, p: Rgba): void {
  const out = new PNG({ width: p.w, height: p.h });
  out.data.set(p.data);
  writeFileSync(file, PNG.sync.write(out));
}
export function readPng(buf: Buffer): Rgba {
  const p = PNG.sync.read(buf);
  return { w: p.width, h: p.height, data: new Uint8ClampedArray(p.data) };
}
/** a frame cut from a sheet (the play path does the same with a canvas) */
export function cutFrame(sheet: Rgba, v: Pick<ArtViewSet, 'w' | 'h' | 'per' | 'cols'>, f: number): Rgba {
  const c = frameCell(v, f), data = new Uint8ClampedArray(v.w * v.h * 4);
  for (let y = 0; y < v.h; y++) data.set(sheet.data.subarray(4 * ((c.y + y) * sheet.w + c.x), 4 * ((c.y + y) * sheet.w + c.x + v.w)), 4 * y * v.w);
  return { w: v.w, h: v.h, data };
}

/** render one view set: every pose of `screens`, deduplicated, written as sheets `view-<key>-<n>.png` under `out` */
export function extractViewSet(key: string, screens: readonly number[], r: NonNullable<ReturnType<typeof viewRenderer>>, map: Uint8Array, out: string,
  log: (s: string) => void = () => {}, only?: (x: number, y: number, f: number) => boolean): ArtViewSet | null {
  const seen = new Map<string, number>();
  let w = 0, h = 0, pending: Rgba[] = [];
  const sheets: string[] = [];
  const set = () => ({ w, h, per: SHEET_FRAMES, cols: SHEET_COLS });
  const flush = () => {
    if (!pending.length) return;
    const sz = sheetSize(set(), pending.length), data = new Uint8ClampedArray(sz.w * sz.h * 4);
    pending.forEach((p, i) => { const c = frameCell(set(), i); for (let y = 0; y < h; y++) data.set(p.data.subarray(4 * y * w, 4 * (y + 1) * w), 4 * ((c.y + y) * sz.w + c.x)); });
    const name = `view-${key}-${sheets.length}.png`;
    writePng(resolve(out, name), { w: sz.w, h: sz.h, data });
    sheets.push(name); pending = [];
  };
  const byScreen: Record<string, number[]> = {}, maps: Record<string, string> = {};
  const t0 = Date.now();
  for (const s of screens) {
    const fr = new Array<number>(POSES).fill(-1);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) for (let f = 0; f < 4; f++) {
      if (only && !only(x, y, f)) continue;
      const p = r.render(s, x, y, f);
      if (!p) continue;
      if (!w) { w = p.w; h = p.h; }
      if (p.w !== w || p.h !== h) throw new Error(`${key}: frame size ${p.w}x${p.h}, not ${w}x${h}`);
      const hash = createHash('sha1').update(p.data).digest('hex');
      let id = seen.get(hash);
      if (id === undefined) { id = seen.size; seen.set(hash, id); pending.push(p); if (pending.length === SHEET_FRAMES) flush(); }
      fr[poseIndex(x, y, f)] = id;
    }
    byScreen[String(s)] = fr;
    if (r.usesMap) maps[String(s)] = fnv(screenMap(map, s));
    log(`  ${key}: screen ${s} done, ${seen.size} distinct frames so far (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  flush();
  if (!w) return null;
  return { ...set(), sheets, frames: seen.size, screens: byScreen, ...(r.usesMap ? { maps } : {}) };
}

/** run a job: writes PNGs and index.json under `out` (old files of this extractor there are removed first) and returns the index */
export function extract(job: ExtractJob, roms: ExtractRoms, map: Uint8Array, out: string, log: (s: string) => void = () => {}): ArtIndex {
  mkdirSync(out, { recursive: true });
  if (existsSync(out)) for (const f of readdirSync(out)) if (/^(pic-|view-).*\.png$|^index\.json$/.test(f)) rmSync(resolve(out, f));
  const index: ArtIndex = { version: ART_INDEX_VERSION, pictures: {}, views: {} };
  for (const k of job.pictures) {
    const p = renderPictureKey(k, roms);
    if (!p) { log(`picture ${k}: no ROM or no picture, skipped (the row draws MM1 EGA)`); continue; }
    writePng(resolve(out, `pic-${k}.png`), p);
    index.pictures[k] = `pic-${k}.png`;
  }
  for (const v of job.views) {
    const r = viewRenderer(v.key, roms, map);
    if (!r) { log(`view ${v.key}: no ROM, skipped (the row draws MM1 EGA)`); continue; }
    log(`view ${v.key}: ${v.screens.length} screens x ${POSES} poses`);
    const set = extractViewSet(v.key, v.screens, r, map, out, log);
    if (set) index.views[v.key] = set;
  }
  writeFileSync(resolve(out, 'index.json'), JSON.stringify(index));
  return index;
}
