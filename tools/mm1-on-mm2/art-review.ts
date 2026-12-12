/**
 * MM1 on the MM2 engine, round R6: the art review sheet and the candidates generator's command line (docs/mm1-on-mm2/design.md 6).
 *
 *   npm run m1m2:art-review                 # writes build/m1m2-art/index.html (+ png/) and review-standalone.html (images inline), prints drift
 *
 * R6b: each row also shows the NES version's art when the user's MM1 NES ROM is under data/mm1/nes/ (monster rows: every NES picture the row's DOS
 * monsters use; area rows: the NES game's view of the same squares). Area previews stand on the arrival square facing the most open direction (the one
 * whose EGA view shows the most floor and ceiling), so no preview is a wall at arm's length; `.anm` previews use the first frame that draws anything.
 *   npm run m1m2:art-review -- --write-table   # also rewrites tables/art.ts from the generator (reviews kept)
 *
 * R6c: monster rows also show the JP SNES edition's pictures (MM2 Japan ROM under data/mm2/snes-jp/): the JP pictures of the MM2 monsters in the row's first
 * three MM2 candidates, each as its primary pose and the whole sheet, labelled with the MM2 monsters whose JP record uses it (exact byte match against
 * monsters.dat, names from the user's file; labels exist only in the gitignored sheet). Pick word `jp<value>`.
 *
 * Everything is rendered from the user's files under data/ (MM1 DOS and MM2 Amiga); the sheet is written to the gitignored build/ only. The table keeps
 * integers only. Open the page in a browser, choose per row, press "Download picks" (or copy the text box), then apply the file with
 *   npx tsx tools/mm1-on-mm2/art-apply.ts build/m1m2-art/picks.txt
 * and, when a pick is NES / JP / EUR art, extract its files for the game (A1, 2026-12-13: the game never reads a ROM)
 *   npm run m1m2:art-extract
 * The console renderers this sheet uses live in art-console.ts (tooling only).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { generateArt, mergeReviews, formatArtTable, artFingerprint, whyWords, rowId, nesOf, jpOf, snesOf, pickWord, ART_SNES, JP_VIEW, JP_VIEW_SCREENS, ART_MONSTER, ART_AREA, ART_EGA, ART_NES, ART_JP, AREA_KINDS,
  AREA_OVERLAND, screensOfRow, type ArtRow } from './art.ts';
import { ART_ROWS } from './tables/art.ts';
import { artInputs, haveArtFiles, mm1File, mm2File, nesRom, jpRom, jpUsers, eurRom } from './art-node.ts';
import { EurViewer } from '../mm2/snes/eurview.ts';
import { JpViewer } from '../mm2/snes/jpview.ts';
import { egaMonsterPicture, egaViewPicture, anmPicture, anmFromBytes, firstShownFrame, mm2ViewPicture, EGA_VIEW_BOX, type Rgba } from './art-pictures.ts';
import { nesMonsterPicture, nesViewPicture, jpMonsterPicture, eurViewPicture, jpViewPicture } from './art-console.ts';
import { builtWorld } from './node-files.ts';
import { Mm1Engine, type Mm1World } from '../mm1/remake/engine.ts';
import { retailFiles as mm1Files } from '../mm1/remake/node-files.ts';
import { X, Y, facingOf } from '../mm1/remake/image.ts';
import { newGameState, viewPicture, Mm2Engine } from '../mm2/remake/engine.ts';
import { g } from '../mm2/rules-mem.ts';
import { decodeImage32, type Image32File } from '../mm2/image32.ts';
import { paintBlits } from '../mm-classic/mm2/view3d.ts';
import { mm1MonsterRec, MM1_MONSTER_COUNT } from './content.ts';
import { decodeMonsters } from '../mm2/monsters.ts';
import { readMonsters } from '../mm1/nes/tables.ts';
import { MM1_MAP_SLUGS, mm1MapTitle } from '../mm1/map.ts';

const OUT = resolve('build/m1m2-art');
const TABLE = resolve('tools/mm1-on-mm2/tables/art.ts');
/** candidates the sheet shows per row */
const SHOWN = 3;
/** light counters set before a preview so dark squares show their walls (MM1 DS:0x3C9C, MM2 A4-31147) */
const MM1_LIGHT = 0x3c9c, MM2_LIGHT = -31147;

/** every PNG written this run, by its name under png/ (for the standalone page) */
const written = new Map<string, Buffer>();

/** context captions read from the user's files at run time (names are retail text: they go only into the gitignored sheet) */
const ctx = { mm1: new Map<number, string[]>(), mm2: new Map<number, string[]>(), nes: new Map<number, string[]>(), jp: new Map<number, string[]>() };
const push = (m: Map<number, string[]>, k: number, v: string) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
function readContext(exe: Uint8Array, mm2Raw: Uint8Array, rom: ReturnType<typeof nesRom>, jp: Uint8Array | null): void {
  for (let i = 0; i < MM1_MONSTER_COUNT; i++) {
    const r = mm1MonsterRec(exe, i), name = String.fromCharCode(...r.name.map(b => b & 0x7f)).replace(/[\0 ]+$/, '');
    push(ctx.mm1, r.image, `${name} (Lv ${(i >> 4) + 1}, HP ${r.hp}, dmg ${r.damage}, ${r.attacks} att)`);
  }
  for (const m of decodeMonsters(mm2Raw)) if (m.name) push(ctx.mm2, m.picture & 0x7f, `${m.name} (Lv ${(m.index >> 4) + 1}, HP ${m.hp})`);
  if (rom) for (const m of readMonsters(rom)) if (m.name) push(ctx.nes, m.picture, `${m.name} (HP ${m.hp})`);
  if (jp) {
    const mm2 = decodeMonsters(mm2Raw);
    for (const [v, users] of jpUsers(jp, mm2Raw)) for (const u of users) push(ctx.jp, v, u >= 0 ? `${mm2[u]?.name ?? '?'} (MM2 Lv ${(u >> 4) + 1})` : `JP-edited record ${-1 - u}`);
  }
}
const list = (xs: readonly string[] | undefined, max = 8) => !xs?.length ? '' : `<ul class="who">${xs.slice(0, max).map(x => `<li>${esc(x)}</li>`).join('')}${xs.length > max ? `<li>+${xs.length - max} more</li>` : ''}</ul>`;
function png(file: string, p: Rgba, scale = 2): void {
  const out = new PNG({ width: p.w * scale, height: p.h * scale });
  for (let y = 0; y < p.h * scale; y++) for (let x = 0; x < p.w * scale; x++) {
    const s = 4 * (Math.floor(y / scale) * p.w + Math.floor(x / scale)), d = 4 * (y * p.w * scale + x);
    out.data[d] = p.data[s]; out.data[d + 1] = p.data[s + 1]; out.data[d + 2] = p.data[s + 2]; out.data[d + 3] = 255;
  }
  const buf = PNG.sync.write(out);
  writeFileSync(file, buf);
  written.set(file.slice(file.lastIndexOf('/') + 1), buf);
}
/** how open an EGA view is: dark (floor / ceiling) pixels in the middle column band; a wall at arm's length fills it */
function openness(idx: Uint8Array): number {
  let n = 0;
  for (let y = EGA_VIEW_BOX.y; y < EGA_VIEW_BOX.y + EGA_VIEW_BOX.h; y++) for (let x = 100; x < 140; x++) if ((idx[y * 320 + x] & 15) === 0) n++;
  return n;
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
  const rom = nesRom();
  const jp = jpRom();
  readContext(exe, mm2File('monsters.dat')!, rom, jp);
  console.log(rom ? 'NES ROM found: NES candidates shown' : 'no NES ROM under data/mm1/nes/: NES candidates not shown');
  console.log(jp ? 'MM2 JP SNES ROM found: JP candidates shown' : 'no MM2 JP ROM under data/mm2/snes-jp/: JP candidates not shown');
  // monster pictures
  const anmDone = new Set<number>(), nesDone = new Set<number>(), jpDone = new Set<number>();
  for (const r of rows.filter(q => q.kind === ART_MONSTER)) {
    png(resolve(OUT, 'png', `m${r.index}.png`), egaMonsterPicture(exe, monpix, wallpix, r.index));
    for (const p of r.cand.slice(0, SHOWN)) if (!anmDone.has(p)) {
      anmDone.add(p);
      const a = anmFromBytes(mm2File(`${String(p).padStart(2, '0')}.anm`)!);
      png(resolve(OUT, 'png', `mm2-${p}.png`), anmPicture(a, firstShownFrame(a)));
    }
    if (jp) for (const v of jpOf(r)) if (!jpDone.has(v)) {
      jpDone.add(v);
      const a = jpMonsterPicture(jp, v, [0, 0, 0]), w = jpMonsterPicture(jp, v, [0, 0, 0], true);
      if (a) png(resolve(OUT, 'png', `jp-${v}.png`), a, 3);
      if (w) png(resolve(OUT, 'png', `jps-${v}.png`), w, 1);
    }
    if (rom) for (const n of nesOf(r)) if (!nesDone.has(n)) { nesDone.add(n); const q = nesMonsterPicture(rom, n); if (q) png(resolve(OUT, 'png', `nes-${n}.png`), q, 3); }
  }
  const eur = eurRom();
  console.log(eur ? 'MM2 EUR SNES ROM found: EUR views shown (booting the harness)' : 'no MM2 EUR ROM under data/mm2/snes/: EUR views not shown');
  const eurV = eur ? new EurViewer(eur) : null, jpV = jp ? new JpViewer(jp) : null;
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
      // the arrival square, facing its most open direction
      let m1 = Mm1Engine.newGame(lit, 1, { screen: s }), best = openness(m1.video.indices());
      for (let f = 0; f < 4; f++) { const t = Mm1Engine.newGame(lit, 1, { screen: s, facing: f }), o = openness(t.video.indices()); if (o > best) { m1 = t; best = o; } }
      png(resolve(OUT, 'png', `a${r.index}-s${s}.png`), egaViewPicture(m1.video.indices()));
      const st = newGameState(world, 1, { front: false, screen: s, x: m1.mem.r8(X), y: m1.mem.r8(Y), facing: facingOf(m1.mem) });
      st.mem.w8(g(MM2_LIGHT), 200);
      const v3 = viewPicture(st);
      if (Mm2Engine.view(st).pose.screen !== s) console.log(`area preview: screen ${s} did not load in the MM2 engine`);
      for (const c of r.cand.slice(0, SHOWN)) {
        const pic = v3 ? mm2ViewPicture(v3.blits, c === AREA_OVERLAND ? 0 : c, imageOf, (buf, b, im) => { paintBlits(buf, b, im); }) : { w: 1, h: 1, data: new Uint8ClampedArray(4) };
        png(resolve(OUT, 'png', `a${r.index}-s${s}-c${c}.png`), pic);
      }
      const wmap = world.map.subarray(512 * s, 512 * s + 512), px = m1.mem.r8(X), py = m1.mem.r8(Y), pf = facingOf(m1.mem);
      if (eurV) for (const t of snesOf(r)) png(resolve(OUT, 'png', `a${r.index}-s${s}-eu${t}.png`), eurViewPicture(eurV, t, wmap, px, py, pf), 2);
      if (jpV) for (const v of jpOf(r)) png(resolve(OUT, 'png', `a${r.index}-s${s}-jv${v - JP_VIEW}.png`), jpViewPicture(jpV, JP_VIEW_SCREENS[v - JP_VIEW], wmap, px, py, pf), 2);
      if (rom && nesOf(r).length) { const q = nesViewPicture(rom, s, m1.mem.r8(X), m1.mem.r8(Y), facingOf(m1.mem)); if (q) png(resolve(OUT, 'png', `a${r.index}-s${s}-nes.png`), q); }
    }
  }
  writeFileSync(resolve(OUT, 'index.html'), sheet(rows, areaShots, n => `png/${n}`));
  // the same page with every image inline (one file to move or send)
  writeFileSync(resolve(OUT, 'review-standalone.html'), sheet(rows, areaShots, n => { const b = written.get(n); return b ? `data:image/png;base64,${b.toString('base64')}` : `png/${n}`; }));
  console.log(`wrote ${resolve(OUT, 'index.html')} and review-standalone.html (open either in a browser)`);
}

function sheet(rows: readonly ArtRow[], areaShots: Map<number, number[]>, src: (png: string) => string): string {
  const choice = (r: ArtRow, value: number, label: string, img: string) => {
    const id = rowId(r), checked = r.reviewed ? r.pick === value : value === ART_EGA;
    const who = r.kind !== ART_MONSTER ? '' : value === ART_EGA ? list(ctx.mm1.get(r.index), 99) : value >= ART_JP ? list(ctx.jp.get(value - ART_JP)) : value >= ART_NES ? list(ctx.nes.get(value - ART_NES)) : list(ctx.mm2.get(value));
    return `<label class="opt${value >= ART_SNES ? ' eu' : value >= ART_JP ? ' jp' : value >= ART_NES ? ' nes' : ''}"><input type="radio" name="${id}" value="${pickWord(r.kind, value)}"${checked ? ' checked' : ''}>${img}<span>${esc(label)}</span>${who}</label>`;
  };
  const im = (n: string, cls = '') => `<img${cls ? ` class="${cls}"` : ''} src="${src(n)}" alt="">`;
  const monster = rows.filter(r => r.kind === ART_MONSTER).map(r => {
    const id = rowId(r);
    const nes = written.size ? nesOf(r).filter(n => written.has(`nes-${n}.png`)) : [];
    const jpv = written.size ? jpOf(r).filter(v => written.has(`jp-${v}.png`)) : [];
    const opts = [choice(r, ART_EGA, 'keep the MM1 picture', im(`m${r.index}.png`)),
      ...r.cand.slice(0, SHOWN).map((p, i) => choice(r, p, `MM2 picture ${p}: ${whyWords(r.kind, r.why[i]).join(', ') || 'closest by numbers'}`, im(`mm2-${p}.png`))),
      ...jpv.map(v => choice(r, ART_JP + v, `JP SNES picture (sheet ${v >> 4}, palette ${0x10 + (v & 15)}): the Japanese edition's art for a monster the MM2 candidates also show`, im(`jp-${v}.png`) + (written.has(`jps-${v}.png`) ? im(`jps-${v}.png`) : ''))),
      ...nes.map(n => choice(r, ART_NES + n, `NES picture ${n}${nes.length > 1 ? ' (one of the NES pictures these monsters use)' : ' (what the NES version shows for these monsters)'}`, im(`nes-${n}.png`)))];
    return `<section class="row" id="${id}" data-row="${id}"><h3>Row ${id} <small>MM1 monster picture ${r.index}${r.reviewed ? ' (already reviewed)' : ''}</small></h3><div class="opts">${opts.join('')}</div></section>`;
  }).join('\n');
  const area = rows.filter(r => r.kind === ART_AREA).map(r => {
    const id = rowId(r), shots = areaShots.get(r.index) ?? [];
    const strip = (c: number | string | null) => shots.map(s => im(`a${r.index}-s${s}${c === null ? '' : `-${typeof c === 'number' ? `c${c}` : c}`}.png`, 'wide')).join('');
    const hasNes = nesOf(r).length > 0 && shots.every(s => written.has(`a${r.index}-s${s}-nes.png`));
    const opts = [choice(r, ART_EGA, 'keep the MM1 walls', strip(null)), ...r.cand.slice(0, SHOWN).map((c, i) => choice(r, c, `${AREA_LABEL[c] ?? c}: ${whyWords(r.kind, r.why[i]).join(', ')}`, strip(c))),
      ...(hasNes ? [choice(r, ART_NES, 'NES view (the NES game\'s own view of the same squares)', strip('nes'))] : []),
      ...snesOf(r).filter(t => shots.every(s => written.has(`a${r.index}-s${s}-eu${t}.png`))).map(t => choice(r, ART_SNES + t, `EUR SNES view, area type ${t} (the European SNES game's own view routine on these squares)`, strip(`eu${t}`))),
      ...jpOf(r).filter(v => shots.every(s => written.has(`a${r.index}-s${s}-jv${v - JP_VIEW}.png`))).map(v => choice(r, ART_JP + v, `JP SNES view, tile set ${v - JP_VIEW} (the Japanese SNES game's own view routine on these squares)`, strip(`jv${v - JP_VIEW}`)))];
    return `<section class="row" id="${id}" data-row="${id}"><h3>Row ${id} <small>${esc(AREA_KINDS[r.index])} screens (${screensOfRow(r.index).length}); pictures: screens ${shots.join(' and ')}${r.reviewed ? ' (already reviewed)' : ''}</small></h3><p class="areas">MM1 areas: ${esc(screensOfRow(r.index).map(s => `${s} ${mm1MapTitle(MM1_MAP_SLUGS[s] ?? '')}`).join(', '))}</p><div class="opts">${opts.join('')}</div></section>`;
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
.opt.nes{border-color:#2f5d9a}
.opt.eu{border-color:#9a6a2f}
.opt.jp{border-color:#3f8a4f}
.opt:has(input:checked){border-color:#e0b040;background:#33363d}
.opt img{image-rendering:pixelated;background:#000;border:1px solid #555}
.opt img.wide{margin:2px}
.who{margin:0;padding:0 0 0 16px;text-align:left;font-size:12px;color:#bfe3b0}.areas{font-size:13px;color:#bfe3b0;margin:0 0 8px}
.opt span{font-size:13px;color:#ccc} input[type=radio]{transform:scale(1.3)}
#out{position:fixed;left:0;right:0;bottom:0;background:#111;border-top:1px solid #444;padding:10px 24px;display:flex;gap:12px;align-items:center}
#out textarea{flex:1;height:70px;background:#000;color:#9f9;font:12px monospace}
button{font-size:14px;padding:8px 14px;border-radius:6px;border:1px solid #777;background:#3a3d44;color:#fff;cursor:pointer}
</style></head><body>
<header><h1>MM1 on the MM2 engine: picture review</h1>
<p>For each row, click the picture you want in the game. "Keep the MM1 picture" is the default and is always safe. Rows you never touch stay unreviewed and keep MM1's own art.
When you are done, press <b>Download picks</b> and save <code>picks.txt</code> (for example into <code>build/m1m2-art/</code>), then run
<code>npx tsx tools/mm1-on-mm2/art-apply.ts build/m1m2-art/picks.txt</code>; for NES or SNES choices then <code>npm run m1m2:art-extract</code>. Your choices are also remembered by this browser while you work.
<br><label><input type="checkbox" id="onlyTouched" checked> only list the rows I clicked (unclicked rows stay unreviewed)</label></p></header>
<h2>Monster pictures (${rows.filter(r => r.kind === ART_MONSTER).length} rows)</h2>
<p>Left: MM1's picture as the game draws it. Then up to ${SHOWN} MM2 pictures, closest first (matched by monster numbers and abilities, never by name).
Then, with a green frame, the Japanese SNES edition's pictures of the MM2 monsters above (its pose, then the whole sprite sheet); with a blue frame, the NES version's pictures for the same monsters (the NES groups its pictures differently, so a row can offer several). NES colours are approximate.</p>
${monster}
<h2>Walls and land (${rows.filter(r => r.kind === ART_AREA).length} rows)</h2>
<p>Each option shows the same squares: MM1's walls, then MM2's view of the same square with each wall family, then the NES view (blue frame), then the European SNES game's own views (orange frame, one per area type) and the Japanese SNES game's own views (green frame, one per tile set), all drawn on the same squares with MM1's walls.</p>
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
