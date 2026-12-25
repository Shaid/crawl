/**
 * A check sheet of fights with the Amiga and the SNES monsters side by side, drawn by the remake's own scene code on a plain ground (gitignored output).
 * Usage: npx tsx tools/wizardry6/snes/render-fight-sheet.ts <out.png> [first monster] [count]
 */
import { writePNG } from '@seer-project/pipeline';
import { D as CS } from '../combat-screen';
import { SCREEN_PALETTE } from '../screen';
import { W6CombatScene, VIEW_RECT as R } from '../remake/combat-view';
import { makeEngine, stepState, type W6State, type W6World } from '../remake/engine';
import { A4 } from '../remake/image';
import { layerOf, paintLayer } from '../remake/monster-art';
import { snesArt } from '../remake/node-art';
import { loadAssets, retailFiles, RETAIL_DIR } from '../remake/node-files';
import { playScreenOf } from '../remake/screen-view';

const [out = 'build/w6-snes/fights.png', a = '0', n = '250'] = process.argv.slice(2);
const E = makeEngine(loadAssets()), world = E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World, art = snesArt()!;
const cells: Uint8ClampedArray[] = [], label: number[] = [];
for (let id = Number(a); id < Number(a) + Number(n); id++) {
  if (!art.index!.monsters[id]) continue;
  const st = E.newGame(world, 3 + id, { start: 'stub' }) as W6State;
  try { stepState(st, [{ kind: 'encounter', id }]); } catch { continue; }
  const lead = st.mode === 'combat' ? st.m.u8(st.m.u32(A4 + CS.members + 4) + 410) : -1;
  if (lead !== id) { console.log(`encounter ${id}: led by ${lead}`); }
  if (lead < 0) continue;
  await art.want([1, 2, 3].map(g => st.m.u8(st.m.u32(A4 + CS.members + 4 * g) + 410)));
  for (const on of [false, true]) {
    art.on = on; art.now = 0;
    const p = playScreenOf(st)!, sc = new W6CombatScene(st, undefined, art);
    sc.target = { screen: p.screen, windows: p.windows }; sc.viewPixels = () => new Uint8Array(R.w * R.h).fill(8);
    for (let k = 0; k < 8; k++) { art.now += 120; sc.tick(1000); }
    const idx = p.screen.indices(), px = new Uint8ClampedArray(320 * 200 * 4), l = layerOf(art, p.screen, p.windows.view);
    idx.forEach((v, i) => { const c = SCREEN_PALETTE[v]!; px.set([c.r, c.g, c.b, 255], 4 * i); });
    if (l) paintLayer(l, idx, px);
    const c = new Uint8ClampedArray(R.w * R.h * 4);
    for (let y = 0; y < R.h; y++) c.set(px.subarray(4 * ((R.y + y) * 320 + R.x), 4 * ((R.y + y) * 320 + R.x + R.w)), 4 * y * R.w);
    cells.push(c);
  }
  art.on = true; label.push(lead);
}
const cols = 8, W = cols * (R.w + 2), rows = Math.ceil(cells.length / cols), H = rows * (R.h + 2), rgba = new Uint8Array(W * H * 4).fill(255);
cells.forEach((c, i) => { for (let y = 0; y < R.h; y++) rgba.set(c.subarray(4 * y * R.w, 4 * (y + 1) * R.w), 4 * ((Math.floor(i / cols) * (R.h + 2) + y) * W + (i % cols) * (R.w + 2))); });
writePNG(out, rgba, W, H);
console.log(`${label.length} fights, led by ${label.join(' ')} -> ${out}`);
