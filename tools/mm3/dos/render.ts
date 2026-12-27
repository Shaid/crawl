/**
 * `npx tsx tools/mm3/dos/render.ts [shots]`: the engine's views painted with the DOS pictures.
 * Without `shots`: over every third square and facing of the user's maps, how the engine's list painted this way differs,
 * pixel by pixel in the view window, from the DOS game's own composition of the same walls (the tables of
 * scripts/mm3lib); and which pictures fell back to the Amiga's. With `shots`: whole play screens, Amiga beside DOS,
 * into build/mm3-dos/*.ppm. Needs `npm run mm3:extract` and `mm3:extract:vga`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Mm3State } from '../remake/engine';
import { viewOf } from '../remake/engine';
import { frameSheet, paintList, paintView, sheetName, type ScreenJson } from '../remake/draw';
import { g } from '../rules-mem';
import { redrawIndoor, redrawOutdoor } from '../view';
import { W, wallAt } from '../walk';
import { VgaPainter, WATER, type VgaArt } from './compose';
import { paintDos, SEGMENT } from './paint';
import { dosList, maps, sceneAt, type Item, type Scene } from './listcompare';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
const files = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, bytes(v)]));

const sheets = json('public/assets/mm3/amiga/engine/sheets.json') as ScreenJson;
const dos = json('public/assets/mm3/dosvga/engine/sheets.json') as { palette: number[][]; patterns: number[]; files: Record<string, string> };
export const art: VgaArt = {
  amiga: { palette: sheets.palette, files: files(sheets.files), tables: bytes(sheets.tables) },
  dos: { palette: dos.palette, patterns: dos.patterns, files: files(dos.files) },
  map: json('public/assets/mm3/dosvga/engine/map.json'),
};

/** the DOS game's composition: sky, floor (indoors) or water (outdoors), then its own list */
function dosOwn(s: Scene, alt: number, torch: number): Uint8Array {
  const screen = new Uint8Array(SEGMENT);
  const put = (d: Item) => { const f = art.dos.files.get(d.sheet); if (f) paintDos(screen, f, d.frame, d.x, d.y, d.flags, art.dos.patterns); };
  const sky = s.list.map(d => ({ d, name: sheetName(d.sheet, s) })).find(e => e.name && /^(day|night)\.vga$|\.sky$/.test(e.name));
  if (sky) put({ sheet: sky.name!, frame: sky.d.frame, x: sky.d.x, y: sky.d.y, flags: 0 });
  put(s.ground ? { sheet: WATER, frame: 0, x: 8, y: 67, flags: 0 } : { sheet: `${s.series}wl4.vga`, frame: 29, x: 8, y: 67, flags: 0 });
  for (const d of dosList(s.m, s.series, s.ground, alt, torch)) put(d);
  return screen;
}

function census() {
  const painter = new VgaPainter(art);
  const tally = { indoor: { views: 0, equal: 0, under1: 0, under10: 0, more: 0, pixels: 0, different: 0 }, outdoor: { views: 0, equal: 0, under1: 0, under10: 0, more: 0, pixels: 0, different: 0 } };
  const rgba = new Uint8ClampedArray(64000 * 4);
  let missed = 0, control = 0, controlViews = 0;
  const count = (screen: Uint8Array) => {
    let different = 0, total = 0;
    for (let y = 8; y < 140; y++) {
      for (let x = 8; x < 224; x++) {
        const at = y * 320 + x, c = art.dos.palette[screen[at]!]!;
        total++;
        if (rgba[at * 4] !== c[0] || rgba[at * 4 + 1] !== c[1] || rgba[at * 4 + 2] !== c[2]) different++;
      }
    }
    return { different, total };
  };
  // every seventh square is enough to tell (a sixth of the run time of every third)
  for (const { st, map } of maps()) {
    for (let at = 0; at < 256; at += 7) {
      for (let facing = 0; facing < 4; facing++) {
        const s = sceneAt(st, map, at & 15, at >> 4, facing), t = s.ground ? tally.outdoor : tally.indoor;
        // only walls and ground: the DOS composer's tables here hold no objects or monsters
        const list = s.list.filter(d => { const n = sheetName(d.sheet, s); return n !== null && /\.(vga|sky)$/.test(n); });
        rgba.fill(0);
        missed += painter.paintList(rgba, list, d => sheetName(d.sheet, s)).length;
        let best = { different: Infinity, total: 0 }, screen: Uint8Array = new Uint8Array(0);
        for (let alt = 0; alt < 2; alt++) {
          for (let torch = 0; torch < 3; torch++) {
            const own = dosOwn(s, alt, torch), c = count(own);
            if (c.different < best.different) { best = c; screen = own; }
          }
        }
        t.views++;
        t.pixels += best.total; t.different += best.different;
        t[best.different === 0 ? 'equal' : best.different < best.total / 100 ? 'under1' : best.different < best.total / 10 ? 'under10' : 'more']++;
        // null control: the same composition against the list of the next facing
        if (at % 56 === 0) {
          const other = sceneAt(st, map, at & 15, at >> 4, (facing + 1) % 4);
          rgba.fill(0);
          painter.paintList(rgba, other.list.filter(d => /\.(vga|sky)$/.test(sheetName(d.sheet, other) ?? '')), d => sheetName(d.sheet, other));
          control += count(screen).different / best.total;
          controlViews++;
        }
      }
    }
  }
  console.log(JSON.stringify(tally));
  console.log(`null control (engine list of the next facing): ${(100 * control / controlViews).toFixed(1)}% of pixels differ over ${controlViews} views`);
  console.log(`items without a picture ${missed}; painted with the Amiga's instead: ${[...painter.fallbacks].join(' ') || 'none'}`);
}

/** every item of every view, objects and monsters included, painted; which pictures had to be the Amiga's */
function everything() {
  const painter = new VgaPainter(art), rgba = new Uint8ClampedArray(64000 * 4);
  let views = 0, items = 0, missed = 0;
  for (const { st, map } of maps()) {
    for (let at = 0; at < 256; at += 3) {
      for (let facing = 0; facing < 4; facing++) {
        const s = sceneAt(st, map, at & 15, at >> 4, facing);
        missed += painter.paintList(rgba, s.list, d => sheetName(d.sheet, s)).length;
        views++;
        items += s.list.length;
      }
    }
  }
  console.log(`all items: ${views} views, ${items} items, ${missed} without a picture; Amiga pictures used for: ${[...painter.fallbacks].join(' ') || 'none'}`);
}

/** one whole play screen, both ways */
function screens(st: Mm3State): { amiga: Uint8Array; vga: Uint8ClampedArray } {
  const v = viewOf(st), indices = new Uint8Array(64000);
  indices.set(bytes(sheets.back));
  paintView(indices, sheets, v);
  paintList(indices, sheets, [...v.frame.panel, ...v.frame.strip], d => frameSheet(d.sheet, v.frame.roster, sheets.faces));
  const vga = new Uint8ClampedArray(64000 * 4), back = art.dos.files.get('back.raw')!;
  for (let at = 0; at < 64000; at++) vga.set([...art.dos.palette[back[at]!]!, 255], at * 4);
  const painter = new VgaPainter(art);
  painter.paintList(vga, v.draws, d => sheetName(d.sheet, v));
  painter.paintList(vga, [...v.frame.panel, ...v.frame.strip], d => frameSheet(d.sheet, v.frame.roster, sheets.faces));
  return { amiga: indices, vga };
}

function write(name: string, st: Mm3State) {
  const { amiga, vga } = screens(st), gap = 4, width = 640 + gap, out = Buffer.alloc(width * 200 * 3);
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 320; x++) {
      const a = y * 320 + x;
      out.set(sheets.palette[amiga[a]!]!, (y * width + x) * 3);
      out.set(vga.subarray(a * 4, a * 4 + 3), (y * width + 320 + gap + x) * 3);
    }
  }
  writeFileSync(`build/mm3-dos/${name}.ppm`, Buffer.concat([Buffer.from(`P6\n${width} 200\n255\n`), out]));
}

/** squares whose view holds the most wall, object or monster items of its map: somewhere worth looking at */
function shots() {
  mkdirSync('build/mm3-dos', { recursive: true });
  const all = maps();
  for (const { st, map } of all) {
    if (![1, 6, 41, 45, 52].includes(map)) continue;
    // the party's start on its own map; elsewhere the richest view on a coarse grid
    let best = { score: -1, x: st.m.r8(g(W.x)), y: st.m.r8(g(W.y)), facing: st.m.r8(g(W.facing)) };
    for (let y = 1; y < 16; y += 3) {
      for (let x = 1; x < 16; x += 3) {
        for (let facing = 0; facing < 4; facing++) {
          const s = sceneAt(st, map, x, y, facing);
          if (!s.ground && wallAt(s.m, x, y, 0xffff) === 0x1111) continue;
          const names = new Set(s.list.map(d => `${sheetName(d.sheet, s)}:${d.frame}`)).size;
          if (names > best.score) best = { score: names, x, y, facing };
        }
      }
    }
    st.m.w8(g(W.x), best.x); st.m.w8(g(W.y), best.y); st.m.w8(g(W.facing), best.facing);
    // the view is made from the list in memory: compose it for where the party has just been put
    if (st.m.r8(g(W.outdoors))) redrawOutdoor(st.m); else redrawIndoor(st.m);
    write(`map${map}`, { ...st });
  }
}

if (process.argv[1]?.endsWith('render.ts')) { if (process.argv[2] === 'shots') shots(); else { census(); everything(); } }
