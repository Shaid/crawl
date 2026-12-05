/**
 * MM1 on the MM2 engine, round R6: the art review sheet and the candidates generator's command line (docs/mm1-on-mm2/design.md 6).
 *
 *   npm run m1m2:art-review                 # writes build/m1m2-art/index.html (+ png/), prints drift against tables/art.ts
 *   npm run m1m2:art-review -- --write-table   # also rewrites tables/art.ts from the generator (reviews kept)
 *
 * Everything is rendered from the user's files under data/ (MM1 DOS and MM2 Amiga); the sheet is written to the gitignored build/ only. The table keeps
 * integers only. Open the page in a browser, choose per row, press "Download picks" (or copy the text box), then apply the file with
 *   npx tsx tools/mm1-on-mm2/art-apply.ts build/m1m2-art/picks.txt
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { generateArt, mergeReviews, formatArtTable, artFingerprint, whyWords, rowId, ART_MONSTER, ART_AREA, ART_EGA, AREA_KINDS, AREA_OVERLAND,
  screensOfRow, type ArtRow } from './art.ts';
import { ART_ROWS } from './tables/art.ts';
import { artInputs, haveArtFiles, mm1File, mm2File } from './art-node.ts';
import { egaMonsterPicture, egaViewPicture, anmPicture, anmFromBytes, mm2ViewPicture, type Rgba } from './art-pictures.ts';
import { builtWorld } from './node-files.ts';
import { Mm1Engine, type Mm1World } from '../mm1/remake/engine.ts';
import { retailFiles as mm1Files } from '../mm1/remake/node-files.ts';
import { X, Y, facingOf } from '../mm1/remake/image.ts';
import { newGameState, viewPicture, Mm2Engine } from '../mm2/remake/engine.ts';
import { g } from '../mm2/rules-mem.ts';
import { decodeImage32, type Image32File } from '../mm2/image32.ts';
import { paintBlits } from '../mm-classic/mm2/view3d.ts';

const OUT = resolve('build/m1m2-art');
const TABLE = resolve('tools/mm1-on-mm2/tables/art.ts');
/** candidates the sheet shows per row */
const SHOWN = 3;
/** light counters set before a preview so dark squares show their walls (MM1 DS:0x3C9C, MM2 A4-31147) */
const MM1_LIGHT = 0x3c9c, MM2_LIGHT = -31147;

function png(file: string, p: Rgba, scale = 2): void {
  const out = new PNG({ width: p.w * scale, height: p.h * scale });
  for (let y = 0; y < p.h * scale; y++) for (let x = 0; x < p.w * scale; x++) {
    const s = 4 * (Math.floor(y / scale) * p.w + Math.floor(x / scale)), d = 4 * (y * p.w * scale + x);
    out.data[d] = p.data[s]; out.data[d + 1] = p.data[s + 1]; out.data[d + 2] = p.data[s + 2]; out.data[d + 3] = 255;
  }
  writeFileSync(file, PNG.sync.write(out));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const AREA_LABEL: Record<number, string> = { 1: 'MM2 town walls', 2: 'MM2 cave walls', 3: 'MM2 castle walls', [AREA_OVERLAND]: 'MM2 overland drawing' };

function main(): void {
  if (!haveArtFiles()) { console.log('m1m2 art review: needs MM1 (data/mm1/dosega, MONPIX.DTA, WALLPIX.DTA) and MM2 (data/mm2/amiga/data) files; nothing written'); return; }
  const inp = artInputs();
  const gen = generateArt(inp);
  const { rows, drift } = mergeReviews(gen, ART_ROWS as readonly ArtRow[]);
  console.log(`rows: ${rows.filter(r => r.kind === ART_MONSTER).length} monster pictures, ${rows.filter(r => r.kind === ART_AREA).length} area kinds; drift against tables/art.ts: ${drift.length ? drift.join('; ') : 'none'}`);
  if (process.argv.includes('--write-table')) { writeFileSync(TABLE, formatArtTable(rows, artFingerprint(inp, rows))); console.log(`wrote ${TABLE}`); }

  mkdirSync(resolve(OUT, 'png'), { recursive: true });
  const exe = mm1File('MM.EXE'), monpix = mm1File('MONPIX.DTA'), wallpix = mm1File('WALLPIX.DTA');
  // monster pictures
  const anmDone = new Set<number>();
  for (const r of rows.filter(q => q.kind === ART_MONSTER)) {
    png(resolve(OUT, 'png', `m${r.index}.png`), egaMonsterPicture(exe, monpix, wallpix, r.index));
    for (const p of r.cand.slice(0, SHOWN)) if (!anmDone.has(p)) { anmDone.add(p); png(resolve(OUT, 'png', `mm2-${p}.png`), anmPicture(anmFromBytes(mm2File(`${String(p).padStart(2, '0')}.anm`)!))); }
  }
  // areas: two screens per kind, MM1 as the game draws the arrival, MM2 as the view redraw draws the same square on the built world
  const mw = Mm1Engine.load(mm1Files(), 'dosega') as Mm1World;
  const lit = { ...mw, base: mw.base.clone() }; lit.base.w8(MM1_LIGHT, 200);
  const world = builtWorld();
  const pics = new Map<string, Image32File | null>();
  const imageOf = (f: string) => { if (!pics.has(f)) { const b = mm2File(f); pics.set(f, b ? decodeImage32(b) : null); } return pics.get(f)!; };
  const areaShots = new Map<number, number[]>();
  for (const r of rows.filter(q => q.kind === ART_AREA)) {
    const ss = screensOfRow(r.index), shots = [...new Set([ss[0], ss[Math.floor(ss.length / 2)]])];
    areaShots.set(r.index, shots);
    for (const s of shots) {
      const m1 = Mm1Engine.newGame(lit, 1, { screen: s });
      png(resolve(OUT, 'png', `a${r.index}-s${s}.png`), egaViewPicture(m1.video.indices()));
      const st = newGameState(world, 1, { front: false, screen: s, x: m1.mem.r8(X), y: m1.mem.r8(Y), facing: facingOf(m1.mem) });
      st.mem.w8(g(MM2_LIGHT), 200);
      const v3 = viewPicture(st);
      if (Mm2Engine.view(st).pose.screen !== s) console.log(`area preview: screen ${s} did not load in the MM2 engine`);
      for (const c of r.cand.slice(0, SHOWN)) {
        const pic = v3 ? mm2ViewPicture(v3.blits, c === AREA_OVERLAND ? 0 : c, imageOf, (buf, b, im) => { paintBlits(buf, b, im); }) : { w: 1, h: 1, data: new Uint8ClampedArray(4) };
        png(resolve(OUT, 'png', `a${r.index}-s${s}-c${c}.png`), pic);
      }
    }
  }
  writeFileSync(resolve(OUT, 'index.html'), sheet(rows, areaShots));
  console.log(`wrote ${resolve(OUT, 'index.html')} (open it in a browser)`);
}

function sheet(rows: readonly ArtRow[], areaShots: Map<number, number[]>): string {
  const choice = (r: ArtRow, value: number, label: string, img: string) => {
    const id = rowId(r), checked = r.reviewed ? r.pick === value : value === ART_EGA;
    return `<label class="opt"><input type="radio" name="${id}" value="${value === ART_EGA ? 'ega' : value}"${checked ? ' checked' : ''}>${img}<span>${esc(label)}</span></label>`;
  };
  const monster = rows.filter(r => r.kind === ART_MONSTER).map(r => {
    const id = rowId(r);
    const opts = [choice(r, ART_EGA, 'keep the MM1 picture', `<img src="png/m${r.index}.png" alt="">`),
      ...r.cand.slice(0, SHOWN).map((p, i) => choice(r, p, `MM2 picture ${p}: ${whyWords(r.kind, r.why[i]).join(', ') || 'closest by numbers'}`, `<img src="png/mm2-${p}.png" alt="">`))];
    return `<section class="row" id="${id}" data-row="${id}"><h3>Row ${id} <small>MM1 monster picture ${r.index}${r.reviewed ? ' (already reviewed)' : ''}</small></h3><div class="opts">${opts.join('')}</div></section>`;
  }).join('\n');
  const area = rows.filter(r => r.kind === ART_AREA).map(r => {
    const id = rowId(r), shots = areaShots.get(r.index) ?? [];
    const strip = (c: number | null) => shots.map(s => `<img class="wide" src="png/a${r.index}-s${s}${c === null ? '' : `-c${c}`}.png" alt="">`).join('');
    const opts = [choice(r, ART_EGA, 'keep the MM1 walls', strip(null)), ...r.cand.slice(0, SHOWN).map((c, i) => choice(r, c, `${AREA_LABEL[c] ?? c}: ${whyWords(r.kind, r.why[i]).join(', ')}`, strip(c)))];
    return `<section class="row" id="${id}" data-row="${id}"><h3>Row ${id} <small>${esc(AREA_KINDS[r.index])} screens (${screensOfRow(r.index).length}); pictures: screens ${shots.join(' and ')}${r.reviewed ? ' (already reviewed)' : ''}</small></h3><div class="opts">${opts.join('')}</div></section>`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>MM1 on MM2: art review</title>
<style>
body{font:15px/1.4 system-ui,sans-serif;background:#1d1f24;color:#e6e6e6;margin:0;padding:0 24px 160px}
header{position:sticky;top:0;background:#1d1f24;padding:12px 0;border-bottom:1px solid #444;z-index:2}
h1{font-size:20px;margin:4px 0} h2{margin-top:32px} h3{margin:0 0 8px;font-size:16px} small{color:#aaa;font-weight:normal}
.row{border:1px solid #3a3d44;border-radius:8px;padding:12px;margin:14px 0;background:#25282e}
.opts{display:flex;flex-wrap:wrap;gap:12px}
.opt{display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border:2px solid transparent;border-radius:6px;cursor:pointer;max-width:520px;text-align:center}
.opt:has(input:checked){border-color:#e0b040;background:#33363d}
.opt img{image-rendering:pixelated;background:#000;border:1px solid #555}
.opt img.wide{margin:2px}
.opt span{font-size:13px;color:#ccc} input[type=radio]{transform:scale(1.3)}
#out{position:fixed;left:0;right:0;bottom:0;background:#111;border-top:1px solid #444;padding:10px 24px;display:flex;gap:12px;align-items:center}
#out textarea{flex:1;height:70px;background:#000;color:#9f9;font:12px monospace}
button{font-size:14px;padding:8px 14px;border-radius:6px;border:1px solid #777;background:#3a3d44;color:#fff;cursor:pointer}
</style></head><body>
<header><h1>MM1 on the MM2 engine: picture review</h1>
<p>For each row, click the picture you want in the game. "Keep the MM1 picture" is the default and is always safe. Rows you never touch stay unreviewed and keep MM1's own art.
When you are done, press <b>Download picks</b> and save <code>picks.txt</code> (for example into <code>build/m1m2-art/</code>), then run
<code>npx tsx tools/mm1-on-mm2/art-apply.ts build/m1m2-art/picks.txt</code>. Your choices are also remembered by this browser while you work.
<br><label><input type="checkbox" id="onlyTouched" checked> only list the rows I clicked (unclicked rows stay unreviewed)</label></p></header>
<h2>Monster pictures (${rows.filter(r => r.kind === ART_MONSTER).length} rows)</h2>
<p>Left: MM1's picture as the game draws it. Then up to ${SHOWN} MM2 pictures, closest first (matched by monster numbers and abilities, never by name).</p>
${monster}
<h2>Walls and land (${rows.filter(r => r.kind === ART_AREA).length} rows)</h2>
<p>Each option shows the same squares: MM1's walls, then MM2's view of the same square with each wall family.</p>
${area}
<div id="out"><textarea id="picks" readonly></textarea><div><button id="dl">Download picks</button><br><br><button id="copy">Copy</button> <button id="reset">Clear my choices</button></div></div>
<script>
const KEY = 'm1m2-art-picks';
const touched = new Set(JSON.parse(localStorage.getItem(KEY + '-touched') || '[]'));
const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
for (const [id, v] of Object.entries(saved)) { const el = document.querySelector('input[name="' + id + '"][value="' + v + '"]'); if (el) el.checked = true; }
function update() {
  const only = document.getElementById('onlyTouched').checked, lines = ['# MM1 on MM2 art picks: row=choice (ega = keep MM1 art)'], state = {};
  for (const sec of document.querySelectorAll('section.row')) {
    const id = sec.dataset.row, el = sec.querySelector('input:checked');
    if (!el) continue;
    state[id] = el.value;
    if (!only || touched.has(id)) lines.push(id + '=' + el.value);
  }
  document.getElementById('picks').value = lines.join('\\n') + '\\n';
  localStorage.setItem(KEY, JSON.stringify(state)); localStorage.setItem(KEY + '-touched', JSON.stringify([...touched]));
}
document.addEventListener('change', e => { if (e.target.name) touched.add(e.target.name); update(); });
document.getElementById('dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([document.getElementById('picks').value], { type: 'text/plain' })); a.download = 'picks.txt'; a.click(); };
document.getElementById('copy').onclick = () => navigator.clipboard.writeText(document.getElementById('picks').value);
document.getElementById('reset').onclick = () => { if (confirm('Forget the choices saved in this browser?')) { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '-touched'); location.reload(); } };
update();
</script></body></html>
`;
}

main();
