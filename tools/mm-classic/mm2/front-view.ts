/**
 * MM2 original mode, the front end's pictures (DOM-free: an RGBA 320 x 200 buffer, shared by the shell surface and tests / screenshots).
 *
 * - The title: intro.32 under Intuition's title bar (11 lines; placement measured: the animation clips agree with the picture underneath only at this offset
 *   relative to the clip rectangles, game-rules 19.5), the clip animation (rules9 `titleAnim` mode 1, harness `feintro`: clips of introclips.32 blitted at their
 *   rectangles, the areas under the first two saved and put back by the script) and the menu strip with its labels from the executable.
 * - Creation: the throw.32 band the creation animation leaves (its blits since the band was cleared, clipped to the band), drawn over the text screen because
 *   the game blits after it cleared the band.
 * - Every other front-end screen is the text screen alone (`Mm2Presenter.update`).
 *
 * The animation runs on a private copy of the memory (it rolls the game's RNG and keeps its script state in A4 globals): the engine's state is not touched.
 */
import type { Mm2State } from '../../mm2/remake/engine';
import type { FlatMem } from '../../mm2/remake/image';
import { titleAnim, nullTty, noText, type Fe } from '../../mm2/rules9';
import { paletteWordsToRGB, type Image32File } from '../../mm2/image32';
import { blitIndexed, W, H, type Rgb } from './painter';
import { MENU_H, type Mm2Presenter } from './presenter';
import type { AmigaFont } from './font';

/** pixel-window y 0 is this screen line (the text layer's row 0 is line 8; the title's pictures sit 3 lines lower: CODE+0x21728 / command 0x13, measured) */
const TITLE_Y = 11, WIN_Y = 8;

export class TitleAnim {
  private m: FlatMem | null = null;
  private src = '';
  private acc = 0;
  /** the title picture with the clips drawn so far (palette indices) */
  canvas: Uint8Array | null = null;
  private saved = new Map<number, { x0: number; y0: number; x1: number; y1: number; px: Uint8Array }>();

  /** (re)start on the engine's memory when the title opened (the tune of mode 0 is skipped: not played, open) */
  sync(st: Mm2State, bg: Image32File) {
    const key = `${st.tick}`;
    if (this.m && this.src === key) return;
    this.src = key;
    this.m = st.mem.clone();
    this.canvas = Uint8Array.from(bg.frames[0].indices);
    this.saved.clear(); this.acc = 0;
    this.run(0);
  }
  /** advance by `ms`: one script step per 100 ms (hyp: the game's step paces itself with Delay(5) per clip, Delay(10) per pause) */
  advance(ms: number, clips: Image32File) {
    if (!this.m) return;
    this.acc += ms;
    for (let n = 0; this.acc >= 100 && n < 8; n++) { this.acc -= 100; this.run(1, clips); }
  }
  private run(mode: number, clips?: Image32File) {
    const m = this.m!, cv = this.canvas!;
    let handle = 0x10000;
    const F: Fe = { m, t: nullTty(), s: noText, io: { key: () => 0, call: (name, a) => {
      if (name === 'clip') {
        const h = ++handle, [x0, y0, x1, y1] = a, px = new Uint8Array((x1 - x0 + 1) * (y1 - y0 + 1));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px[(y - y0) * (x1 - x0 + 1) + x - x0] = cv[(y - 3) * 320 + x] ?? 0;
        this.saved.set(h, { x0, y0, x1, y1, px }); return h;
      }
      if (name === 'unclip') {
        const h = (a[0] << 16) | a[1], r = this.saved.get(h);
        if (r) { for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (y - 3 >= 0 && y - 3 < 200) cv[(y - 3) * 320 + x] = r.px[(y - r.y0) * (r.x1 - r.x0 + 1) + x - r.x0]; this.saved.delete(h); }
      }
      if (name === 'blit' && clips) {
        const f = clips.frames[a[0]]; if (!f) return 0;
        for (let j = 0; j < f.height; j++) for (let i = 0; i < f.width; i++) { const v = f.indices[j * f.width + i]; const y = a[2] - 3 + j, x = a[1] + i; if (v && y >= 0 && y < 200 && x < 320) cv[y * 320 + x] = v; }
      }
      return 0;
    } } };
    titleAnim(F, mode, () => 1);
  }
}

/** a string in the font at pixel (x, y), pens fg / bg */
function paintString(rgba: Uint8ClampedArray, font: AmigaFont, s: string, x: number, y: number, fg: Rgb, bg: Rgb, w: number) {
  const put = (px: number, py: number, c: Rgb) => { if (px < 0 || py < 0 || px >= W || py >= H) return; const o = (py * W + px) * 4; rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255; };
  for (let py = y; py < y + MENU_H; py++) for (let px = x; px < x + w; px++) put(px, py, bg);
  const bpr = (font.xSize + 7) >> 3;
  [...s].forEach((ch, k) => {
    const g = font.glyph(ch.charCodeAt(0)); if (!g) return;
    for (let j = 0; j < font.ySize; j++) for (let i = 0; i < font.xSize; i++) if (g[j * bpr + (i >> 3)] & (0x80 >> (i & 7))) put(x + 8 * k + i, y + 2 + j, fg);
  });
}

/** the front end's picture layer for `st` (null when the screen is the text screen alone) */
export function frontPicture(pres: Mm2Presenter, st: Mm2State, anim: TitleAnim, ms: number): Uint8ClampedArray<ArrayBuffer> | null {
  const scr = st.fe?.screen;
  if (scr === 'title') {
    const bg = pres.image('intro.32'), clips = pres.image('introclips.32');
    const buf = new Uint8ClampedArray(W * H * 4);
    const pal = bg ? paletteWordsToRGB(bg.paletteWords) : pres.assets.pal;
    if (bg) {
      anim.sync(st, bg);
      if (clips) anim.advance(ms, clips);
      blitIndexed(buf, { width: 320, height: 200, indices: anim.canvas! }, pal, 0, TITLE_Y);
    }
    // the menu strip (the remake keeps Intuition's bar on screen; pens 1 / 0 of the title palette, hyp)
    const ink = pal[0] ?? { r: 0, g: 0, b: 0 }, paper = pal[1] ?? { r: 255, g: 255, b: 255 };
    paintString(buf, pres.assets.font, '', 0, 0, ink, paper, W);
    for (const m of pres.menus) paintString(buf, pres.assets.font, m.title, m.x + 4, 0, ink, paper, 8 * m.title.length + 8);
    if (pres.openMenu !== null) {
      const m = pres.menus[pres.openMenu];
      m.items.forEach((it, i) => paintString(buf, pres.assets.font, it.label, m.x, MENU_H * (i + 1), ink, paper, m.width));
    }
    return buf;
  }
  if (scr === 'create') {
    const th = pres.image('throw.32');
    if (!th) return null;
    const buf = new Uint8ClampedArray(W * H * 4);
    const pal = paletteWordsToRGB(th.paletteWords);
    for (const [c, x, y] of pres.blits) { const f = th.frames[c]; if (f) blitIndexed(buf, f, pal, x, y + WIN_Y, { x0: 8, y0: 8 + WIN_Y, x1: 0x137, y1: 0x4f + WIN_Y }); }
    return buf;
  }
  return null;
}
