/**
 * `npx tsx tools/mm3/dos/listcompare.ts`: the walls, floor and ground the Amiga engine lists for a view against what the DOS
 * game's own composer lists for the same walls (tables of scripts/mm3lib, traced from the DOS program), over every square
 * and facing of the user's maps. Items are compared as (sheet, frame, x, y, mirrored). Prints counts only.
 */
import { readFileSync } from 'node:fs';
import { fileSetFromMap } from '../../remake/engine';
import { ImageMem } from '../image-mem';
import { makeMm3Engine, putOnMap, type Mm3State, type WorldJson } from '../remake/engine';
import { sheetName } from '../remake/draw';
import { g } from '../rules-mem';
import { drawList, redrawIndoor, redrawOutdoor, type Draw } from '../view';
import { W, wallAt } from '../walk';
import { buildWallList, type IndoorViewTable } from '../../walker/mm3-indoor-view';

const EXE = 'data/mm3/amiga/Might&MagicIII';
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const engine = makeMm3Engine(json('public/assets/mm3/amiga/engine/world.json') as WorldJson);
const world = engine.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]])), 'amiga') as never;
const indoor = json('public/assets/mm3/dosvga/data/indoor-view.json') as IndoorViewTable;
const outdoor = json('public/assets/mm3/dosvga/data/outdoor-view.json') as { terrain: (string | null)[]; dxt: number[][]; dyt: number[][]; records: { slot: number | null; layer: string; x: number; y: number; flags: number | 'ALT'; frame: number | { values: number[] } }[] };

export interface Item { sheet: string; frame: number; x: number; y: number; flags: number }
export const key = (d: Item) => `${d.sheet} f${d.frame} @${d.x},${d.y}${d.flags & 1 ? ' m' : ''}`;

/** what the DOS composer lists for the walls and ground round the party */
export function dosList(m: ImageMem, series: string, ground: string[] | null, alt: number, torch: number): Item[] {
  const x = m.r8(g(W.x)), y = m.r8(g(W.y)), facing = m.r8(g(W.facing));
  if (!ground) {
    const shift: Record<number, number> = { 0x7000: 12, 0x700: 8, 0x70: 4, 7: 0 };
    return buildWallList(indoor, (dx, dy, mask) => wallAt(m, x + dx, y + dy, mask) >> shift[mask]!, facing, alt, torch)
      .map(d => ({ sheet: `${series}${d.sprite}.vga`, frame: d.frame, x: d.x, y: d.y, flags: d.flags }));
  }
  const out: Item[] = [];
  for (const r of outdoor.records) {
    const dx = r.slot === null ? 0 : outdoor.dxt[facing]![r.slot]!, dy = r.slot === null ? 0 : outdoor.dyt[facing]![r.slot]!;
    const w = wallAt(m, x + dx, y + dy, 0xffff), kind = r.layer === 'ground' ? (w >> 4) & 7 : w & 7;
    const sheet = kind ? ground[kind - 1] : '';
    if (sheet) out.push({ sheet, frame: typeof r.frame === 'number' ? r.frame : r.frame.values[alt]!, x: r.x, y: r.y, flags: r.flags === 'ALT' ? alt : r.flags });
  }
  return out;
}

export interface Scene { m: ImageMem; map: number; series: string; night: boolean; ground: string[] | null; list: Draw[]; pictures: string[] }

/** every map the engine can enter, with the memory to redraw it from */
export function* maps(): Generator<{ st: Mm3State; map: number }> {
  const st = engine.newGame(world, 1) as Mm3State;
  for (let map = 1; map <= 64; map++) {
    if (!(st.world.mazes.has(map))) continue;
    putOnMap(st, map);
    yield { st, map };
  }
}

export function sceneAt(st: Mm3State, map: number, x: number, y: number, facing: number): Scene {
  const m = new ImageMem();
  m.bytes.set(st.m.bytes);
  m.w8(g(W.x), x); m.w8(g(W.y), y); m.w8(g(W.facing), facing); m.w8(g(W.map), map);
  const out = m.r8(g(W.outdoors)) !== 0;
  if (out) redrawOutdoor(m); else redrawIndoor(m);
  const ground = out ? [...Array.from({ length: 7 }, (_, i) => st.world.outdoorSheets[String(m.r8(g(-0xde) + 0x300 + i))] ?? ''), 'water'].map(n => (n ? `${n}.vga` : '')) : null;
  return { m, map, series: st.world.series(map), night: false, ground, list: drawList(m), pictures: st.pictures };
}

export const amigaItems = (s: Scene): Item[] => s.list.flatMap(d => {
  const sheet = sheetName(d.sheet, s);
  return sheet && /\.vga$/.test(sheet) ? [{ sheet, frame: d.frame, x: d.x, y: d.y, flags: d.flags }] : [];
});

function main() {
  const tally = { in: { views: 0, same: 0, amiga: 0, dos: 0, onlyAmiga: 0, onlyDos: 0 }, out: { views: 0, same: 0, amiga: 0, dos: 0, onlyAmiga: 0, onlyDos: 0 } };
  const only = { amiga: new Map<string, number>(), dos: new Map<string, number>() };
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  // the sheet's kind without the series or terrain, and the flags whole
  const short = (d: Item) => `${d.sheet.replace(/^(twn|cav|dun|cas|sci)/, '*').replace(/\.vga$/, '')} f${d.frame} @${d.x},${d.y} fl${d.flags.toString(16)}`;
  for (const { st, map } of maps()) {
    for (let at = 0; at < 256; at += 3) {
      for (let facing = 0; facing < 4; facing++) {
        const s = sceneAt(st, map, at & 15, at >> 4, facing), t = s.ground ? tally.out : tally.in;
        // the sky is each composer's own first item and is left out of both
        const a = amigaItems(s).filter(d => !/^(day|night)\.|\.sky/.test(d.sheet) && d.sheet !== '');
        const mine = a.map(key);
        let best: { extra: Item[]; missing: Item[]; d: Item[] } | null = null;
        for (let alt = 0; alt < 2; alt++) {
          for (let torch = 0; torch < 3; torch++) {
            const d = dosList(s.m, s.series, s.ground, alt, torch);
            const theirs = d.map(key), extra = a.filter((_, i) => !theirs.includes(mine[i]!)), missing = d.filter((_, i) => !mine.includes(theirs[i]!));
            if (!best || extra.length + missing.length < best.extra.length + best.missing.length) best = { extra, missing, d };
          }
        }
        t.views++;
        t.amiga += a.length; t.dos += best!.d.length;
        t.onlyAmiga += best!.extra.length; t.onlyDos += best!.missing.length;
        if (!best!.extra.length && !best!.missing.length) t.same++;
        for (const d of best!.extra) bump(only.amiga, short(d));
        for (const d of best!.missing) bump(only.dos, short(d));
      }
    }
  }
  console.log(JSON.stringify(tally));
  for (const [name, m] of Object.entries(only)) console.log(`only ${name} (${m.size} kinds):`, [...m].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${k} x${v}`).join(' | '));
}

if (process.argv[1]?.endsWith('listcompare.ts')) main();
