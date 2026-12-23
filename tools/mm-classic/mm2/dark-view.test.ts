/**
 * The dark view (TODO `mm2-view-dark-word`, game-rules 25.4): on a dark square the view redraw CODE+0x53A0 clears the view window's rectangle in pen 0 and draws
 * the darkness word itself (page 1's cells, `View3d.ops`); the original frame paints those cells with the game's font. Checked against the routine run on the 68000
 * interpreter (test oracle): the painted view window equals the oracle's page-1 cells painted the same way; null control: without the cells the word is gone.
 *
 * The remaster's non-canonical 'dim darkness' (view only, off by default): the lit view at about 5% under the word's glyphs; the original frame never dims; the
 * state bytes, the regions and the commands of a click script are the same with it on and off; the setting is a `ui:` region that sends nothing.
 * Node renders go to the gitignored build/mm2-finish/. Retail-gated; no retail text is asserted or written.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { Mm2Engine, viewPicture, viewPictureLit, type Mm2World, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { retailFiles, haveRetail, RETAIL_DIR } from '../../mm2/remake/node-files';
import { runPicture } from '../../mm2/remake/screenrun';
import { g } from '../../mm2/rules-mem';
import { loadAssets, Mm2Presenter, type FetchData } from './presenter';
import { Mm2Remaster } from './remaster';
import { originalFrame } from './remaster-frame';
import { paintView3d, viewPage, VIEW_CELLS, DIM_DARK } from './view3d';
import { paintCells, W, H } from './painter';
import { VIEW } from './presenter';
import { wantsDimDark } from '../remaster/prefs';
import { Raster } from '../remaster/raster';
import { SW, SH, type Scene } from '../remaster/scene';

const have = haveRetail() && existsSync(resolve(RETAIL_DIR, 'fonts/mm2/8'));
const fetchDisk: FetchData = async n => { const p = resolve(RETAIL_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
let Wd: Mm2World | null = null;
const world = (): Mm2World => (Wd ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const OUT = resolve('build/mm2-finish');

/** a town square made dark: no light (A4-31147) and the map's dark flag (A4-22016 bit 7), the redraw's own test */
function darken(st: Mm2State) { st.mem.w8(g(-31147), 0); st.mem.w8(g(-22016), st.mem.r8(g(-22016)) | 0x80); }
function darkState(seed = 1): Mm2State {
  const st = Mm2Engine.newGame(world(), seed, { screen: 1 }) as Mm2State;
  Mm2Engine.step(st, [{ kind: 'warp', screen: 1 }]);
  Mm2Engine.step(st, [{ kind: 'move', dir: 'forward' }]);
  darken(st);
  return st;
}
async function frame(pres: Mm2Presenter, st: Mm2State, dim = false) {
  for (let i = 0; i < 4; i++) { originalFrame(pres, st, 0, dim); await new Promise(r => setTimeout(r, 0)); }
  return originalFrame(pres, st, 0, dim);
}
const windowPx = (buf: Uint8ClampedArray, f: (r: number, g: number, b: number) => void) => {
  for (let y = VIEW.y; y < VIEW.y + VIEW.h; y++) for (let x = VIEW.x; x < VIEW.x + VIEW.w; x++) { const o = (y * W + x) * 4; f(buf[o], buf[o + 1], buf[o + 2]); }
};
const save = (name: string, data: Uint8ClampedArray, w: number, h: number) => {
  mkdirSync(OUT, { recursive: true });
  const png = new PNG({ width: w, height: h }); png.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  writeFileSync(resolve(OUT, `${name}.png`), PNG.sync.write(png));
};
const shot = (name: string, s: Scene, pres: Mm2Presenter, orig: Uint8ClampedArray) => {
  const f = pres.assets.font;
  const r = new Raster(SW, SH, src => (src === 'original' ? { width: 320, height: 200, data: orig } : null), { w: f.xSize, h: f.ySize, glyph: c => f.glyph(c) }).draw(s);
  save(name, r.data, SW, SH);
};

describe('the remaster dim-darkness setting (no retail data)', () => {
  it('?mmdark= overrides and is kept; the store decides otherwise; off by default', () => {
    const store = new Map<string, string>();
    const ctx = { store: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => { store.set(k, v); } } } as never;
    expect(wantsDimDark(ctx, '')).toBe(false);
    expect(wantsDimDark(ctx, '?mmdark=1')).toBe(true);
    expect(store.get('mmdark')).toBe('on');
    expect(wantsDimDark(ctx, '')).toBe(true);
    expect(wantsDimDark(ctx, '?mmdark=0')).toBe(false);
    expect(wantsDimDark(ctx, '')).toBe(false);
  });
});

describe.skipIf(!have)('the dark view shows the darkness word; the remaster can dim it (view only)', () => {
  it('the original frame paints the routine\'s page-1 cells of the view window (oracle: CODE+0x53A0 on the interpreter); null control', async () => {
    const st = darkState();
    const pres = new Mm2Presenter(await loadAssets(fetchDisk));
    const v3 = viewPicture(st)!;
    expect(v3.dark).toBe(true);
    expect(v3.blits.length).toBe(0);
    // the oracle's own drawing over the same memory
    const m = st.mem.clone();
    if (m.r32(g(-31234)) === 0) m.w32(g(-31234), (0x3c0000 + m.r32(g(-30774)) - 0x100000) >>> 0);
    const q = runPicture(world().exe!, m, 0x53a0, [], [], undefined, 2_000_000, { blits: true });
    expect(q.stop).toBe('done');
    const page = viewPage(q.ops!);
    expect(viewPage(v3.ops)).toEqual(page);
    const word = page.slice(VIEW_CELLS.r0, VIEW_CELLS.r1 + 1).flatMap(r => r.slice(VIEW_CELLS.c0, VIEW_CELLS.c1 + 1)).filter(c => c && c.ch !== 0x20);
    expect(word.length).toBeGreaterThan(2);
    // the frame's view window equals the oracle's cells painted with the game's font in the screen palette
    const pal = pres.screenPalette(st) ?? pres.assets.pal;
    await frame(pres, st);
    const want = new Uint8ClampedArray(W * H * 4);
    paintCells(want, page, pres.assets.font, pal, VIEW_CELLS);
    const got = new Uint8ClampedArray(W * H * 4);
    paintView3d(got, v3, n => pres.image(n), pres.assets.font, pres.screenPalette(st), pres.assets.pal);
    expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
    const f = await frame(pres, st);
    let diff = 0;
    for (let y = VIEW.y; y < VIEW.y + VIEW.h; y++) for (let x = VIEW.x; x < VIEW.x + VIEW.w; x++) { const o = (y * W + x) * 4; if (f[o] !== want[o] || f[o + 1] !== want[o + 1] || f[o + 2] !== want[o + 2]) diff++; }
    expect(diff).toBe(0);
    // the word has pixels other than pen 0
    const p0 = pal[0]; let lit = 0;
    windowPx(f, (r, gg, b) => { if (r !== p0.r || gg !== p0.g || b !== p0.b) lit++; });
    expect(lit).toBeGreaterThan(20);
    save('original-dark', f, W, H);
    // null control: the same frame without the routine's cells has no word
    const bare = new Uint8ClampedArray(W * H * 4);
    paintView3d(bare, { ...v3, ops: [] }, n => pres.image(n), pres.assets.font, pres.screenPalette(st), pres.assets.pal);
    expect(Buffer.from(bare).equals(Buffer.from(want))).toBe(false);
  });

  it('dim darkness: the lit view at ~5% with the word over it; never in the original frame by default; a lit square is unchanged', async () => {
    const st = darkState();
    const pres = new Mm2Presenter(await loadAssets(fetchDisk));
    const lit = viewPictureLit(st)!;
    expect(lit.dark).toBe(false);
    expect(lit.blits.length).toBeGreaterThan(0);
    const before = Buffer.from(Mm2Engine.save(st));
    const plain = await frame(pres, st), dim = await frame(pres, st, true);
    expect(Buffer.from(Mm2Engine.save(st)).equals(before)).toBe(true);
    expect(Buffer.from(plain).equals(Buffer.from(dim))).toBe(false);
    // every view pixel is dark except the word's glyphs (the screen palette's text pen)
    let bright = 0, nonBlack = 0;
    windowPx(dim, (r, gg, b) => { if (Math.max(r, gg, b) > Math.ceil(255 * DIM_DARK)) bright++; if (r || gg || b) nonBlack++; });
    expect(nonBlack).toBeGreaterThan(bright);
    expect(bright).toBeGreaterThan(20);
    expect(bright).toBeLessThan(400);
    // the lit view behind the dimming is the light-on view of the same square
    const lit2 = Mm2Engine.restore(world(), Mm2Engine.save(st)) as Mm2State;
    lit2.mem.w8(g(-31147), 1);
    expect(viewPicture(lit2)!.blits).toEqual(lit.blits);
    // a square with light: the option changes nothing
    expect(viewPictureLit(lit2)).toBeNull();
    expect(Buffer.from(await frame(pres, lit2, true)).equals(Buffer.from(await frame(pres, lit2)))).toBe(true);
    // screenshots (before = the game's black window with the word, after = the non-canonical dim view)
    const rem = new Mm2Remaster(pres);
    shot('remaster-dark-before', rem.compose(st), pres, plain);
    rem.assist = true; rem.dimDark = true;   // the dim view is part of assist
    shot('remaster-dark-after', rem.compose(st), pres, dim);
  });

  it('dim darkness is view only: the same clicks give the same commands, regions and state bytes with it on and off; its switch sends nothing', async () => {
    const pa = new Mm2Presenter(await loadAssets(fetchDisk)), pb = new Mm2Presenter(await loadAssets(fetchDisk));
    const a = { st: darkState(4), rem: new Mm2Remaster(pa), pres: pa }, b = { st: darkState(4), rem: new Mm2Remaster(pb), pres: pb };
    a.rem.assist = b.rem.assist = true;
    a.rem.dimDark = true; b.rem.dimDark = false;
    const script = ['action:turn.left', 'action:turn.left', 'action:move.forward', 'action:turn.right', 'action:turn.right', 'action:move.forward', 'action:turn.left'];
    const logs: Mm2Cmd[][] = [[], []];
    for (const id of script) {
      if (a.st.mode !== 'explore') break;
      const scenes = [a, b].map(x => { darken(x.st); void originalFrame(x.pres, x.st, 0, x.rem.dimDark); return x.rem.compose(x.st); });
      const strip = (s: Scene) => s.regions.filter(r => r.id !== 'ui:dimdark').map(r => `${r.id}@${r.x},${r.y},${r.w},${r.h}`);
      expect(strip(scenes[0])).toEqual(strip(scenes[1]));
      [a, b].forEach((x, k) => {
        const r = x.rem.scene.regions.find(q => q.id === id);
        if (!r) return;
        const p = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
        x.rem.pointer(x.st, { type: 'down', ...p, button: 'left' });
        const out = x.rem.pointer(x.st, { type: 'up', ...p, button: 'left' });
        for (const s of out.send) { const cmd = x.pres.apply(x.st, s); if (cmd) { logs[k].push(cmd); Mm2Engine.step(x.st, [cmd]); } }
      });
    }
    expect(logs[0].length).toBeGreaterThan(3);
    expect(logs[0]).toEqual(logs[1]);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
    // the switch: a ui: region in explore that sends nothing and flips the setting; the state is untouched
    const was = Buffer.from(Mm2Engine.save(a.st));
    a.rem.compose(a.st);
    const r = a.rem.scene.regions.find(q => q.id === 'ui:dimdark')!;
    expect(r).toBeTruthy();
    const p = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    a.rem.pointer(a.st, { type: 'down', ...p, button: 'left' });
    expect(a.rem.pointer(a.st, { type: 'up', ...p, button: 'left' })).toEqual({ send: [], dimDark: false });
    expect(a.rem.dimDark).toBe(false);
    expect(a.rem.regionOut('ui:dimdark', a.rem.actions(a.st)).send).toEqual([]);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(was)).toBe(true);
  });
});
