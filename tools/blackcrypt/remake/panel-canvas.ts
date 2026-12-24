/**
 * Paints `panel.ts`'s draw operations on the shell's 320x200 picture (browser only). Art is the generated, gitignored atlases under the asset base: `sprites/adventure-ui`
 * (scripts/extract_adventure_ui.py), `sprites/portraits` (bcdfo), `sprites/items` (the 180 icons), `sprites/font-micro` (the 4x5 font the panel text uses: the string
 * builder +0x20010 packs two glyphs per byte from font region B, +0x200 into the font bank), `sprites/throwing-items` and `sprites/floor-items` (the flight, game-rules 25), `sprites/bcspeed` (the BCSPEED.GFK sprites: the glyph's rune, game-rules 27). Colours of text and fills are palette indices: `palettes/ui.json` plus mode 1's
 * per-row copper gradient for registers 19 / 26 / 27 (`gradientWord`). Returns null when the assets have not been generated (the shell then shows the viewport only).
 */
import { gradientWord, panelLayout, type AdvUiData, type DrawOp, type PanelLayout, type Atlas } from './panel';
import type { RegionLists } from '../rules-input';
import type { FeedbackTables } from '../rules-feedback';

interface Frames { frames: { name: string; x: number; y: number; w: number; h: number }[] }
interface Sheet { img: CanvasImageSource; at: Map<string, { x: number; y: number; w: number; h: number }> }
type RGB = [number, number, number];

async function sheet(base: string, name: string): Promise<Sheet> {
  const [j, img] = await Promise.all([
    fetch(`${base}/sprites/${name}.json`).then(r => { if (!r.ok) throw new Error(`${name}.json ${r.status}`); return r.json() as Promise<Frames>; }),
    new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(`${name}.png`)); i.src = `${base}/sprites/${name}.png`; }),
  ]);
  return { img, at: new Map(j.frames.map(f => [f.name, f])) };
}
const word2rgb = (w: number): RGB => [((w >> 8) & 15) * 17, ((w >> 4) & 15) * 17, (w & 15) * 17];

export class PanelPainter {
  readonly layout: PanelLayout;
  readonly spellNames: string[];
  private readonly sheets: Record<Atlas, Sheet>;
  private readonly font: Sheet;
  private readonly pal: RGB[];
  private readonly tinted = new Map<string, HTMLCanvasElement>();
  private constructor(layout: PanelLayout, spellNames: string[], sheets: Record<Atlas, Sheet>, font: Sheet, pal: RGB[]) {
    this.layout = layout; this.spellNames = spellNames; this.sheets = sheets; this.font = font; this.pal = pal;
  }

  static async load(assetBase: string, lists: RegionLists | null): Promise<PanelPainter | null> {
    if (!lists) return null;
    try {
      const [ui, rt, palJ, adv, portraits, items, font, armour] = await Promise.all([
        fetch(`${assetBase}/data/adventure-ui.json`).then(r => { if (!r.ok) throw new Error('adventure-ui.json'); return r.json() as Promise<AdvUiData>; }),
        fetch(`${assetBase}/data/rules-tables.json`).then(r => r.json() as Promise<{ spells?: { idx: number; name: string }[]; feedback?: FeedbackTables }>),
        fetch(`${assetBase}/palettes/ui.json`).then(r => r.json() as Promise<{ colors: { r: number; g: number; b: number }[] }>),
        sheet(assetBase, 'adventure-ui'), sheet(assetBase, 'portraits'), sheet(assetBase, 'items'), sheet(assetBase, 'font-micro'), sheet(assetBase, 'armour'),
      ]);
      const [automap, thrown, floor, bcspeed] = await Promise.all([sheet(assetBase, 'automap').catch(() => adv), sheet(assetBase, 'throwing-items').catch(() => adv), sheet(assetBase, 'floor-items').catch(() => adv), sheet(assetBase, 'bcspeed').catch(() => adv)]);
      const names: string[] = []; for (const s of rt.spells ?? []) names[s.idx] = s.name;
      const pal = palJ.colors.map(c => [c.r, c.g, c.b] as RGB);
      const painter = new PanelPainter({ ...panelLayout(lists, ui), fx: rt.feedback ?? null }, names, { ui: adv, portraits, items, armour, automap, throw: thrown, floor, bcspeed }, font, pal);
      painter.mono = await sheet(assetBase, 'font-mono').catch(() => null);
      return painter;
    } catch { return null; }
  }

  /** the RGB of palette index `idx` on screen row `y` (mode 1's gradient registers, else the static palette with EHB halves) */
  rgb(idx: number, y: number, gradient: boolean): RGB {
    const g = gradient ? gradientWord(this.layout.ui, idx & 31, y) : null;
    const base: RGB = g !== null ? word2rgb(g) : this.pal[idx & 31] ?? [255, 0, 255];
    return idx >= 32 ? [base[0] >> 1, base[1] >> 1, base[2] >> 1].map(c => Math.floor(c / 17) * 17) as RGB : base;
  }

  /** the atlas was loaded for itself (the optional ones fall back to the panel's) */
  hasSheet(atlas: Atlas): boolean { return atlas === 'ui' || this.sheets[atlas] !== this.sheets.ui; }
  private readonly cut = new Map<string, HTMLCanvasElement | null>();
  /** one frame of an atlas as a picture of its own (the shared screens name art that way) */
  picture(atlas: string, frame: string): HTMLCanvasElement | null {
    const key = `${atlas}/${frame}`; let c = this.cut.get(key);
    if (c === undefined) {
      const sh = (this.sheets as Record<string, Sheet | undefined>)[atlas], f = sh?.at.get(frame); c = null;
      if (sh && f) { c = document.createElement('canvas'); c.width = f.w; c.height = f.h; c.getContext('2d')!.drawImage(sh.img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h); }
      this.cut.set(key, c);
    }
    return c;
  }

  /** draw the ops; `clear` blacks out the panel area (right 112 px and the bottom 60 rows) first, so a screen change leaves nothing behind */
  paint(ctx: CanvasRenderingContext2D, ops: readonly DrawOp[], o: { clear: boolean; gradient: boolean }) {
    ctx.imageSmoothingEnabled = false;
    if (o.clear) { ctx.fillStyle = '#000'; ctx.fillRect(208, 0, 112, 200); ctx.fillRect(0, 140, 208, 60); if (ctx.canvas.height > 200) ctx.fillRect(0, 200, 320, ctx.canvas.height - 200); }
    for (const op of ops) {
      if (op.k === 'sprite') {
        const sh = this.sheets[op.atlas], f = sh.at.get(op.frame); if (!f) continue;
        const sx = op.src?.x ?? 0, sy = op.src?.y ?? 0, w = Math.min(f.w - sx, op.src?.w ?? f.w), h = Math.min(f.h - sy, op.src?.h ?? f.h);
        if (w > 0 && h > 0) ctx.drawImage(sh.img, f.x + sx, f.y + sy, w, h, op.x, op.y, op.dw ?? w, op.dh ?? h);
      } else if (op.k === 'fill') {
        if (Array.isArray(op.colour)) { ctx.fillStyle = css(op.colour); ctx.fillRect(op.x, op.y, op.w, op.h); continue; }
        for (let y = op.y; y < op.y + op.h; y++) { ctx.fillStyle = css(this.rgb(op.colour, y, o.gradient)); ctx.fillRect(op.x, y, op.w, 1); }
      } else this.text(ctx, op.text, op.x, op.y, op.colour, o.gradient);
    }
  }

  /** the message banner: 8x8 mono font glyphs (font-mono atlas, 0x20-0x5F), one gradient word per row, on a black band */
  banner(ctx: CanvasRenderingContext2D, b: { text: string; ink: number[]; x: number; y: number }) {
    if (!this.mono) return;
    ctx.fillStyle = '#000'; ctx.fillRect(0, b.y, 320, 8);
    for (let row = 0; row < 8; row++) {
      const tint = this.tintMono(word2rgb(b.ink[row] ?? 0xfff));
      for (let i = 0; i < b.text.length; i++) {
        const c = b.text.charCodeAt(i); if (c < 0x20 || c > 0x5f) continue;
        const f = this.mono.at.get(`glyph${String(c - 0x20).padStart(3, '0')}_0x${c.toString(16).toUpperCase()}`); if (!f) continue;
        ctx.drawImage(tint, f.x, f.y + row, 8, 1, b.x + 8 * i, b.y + row, 8, 1);
      }
    }
  }
  mono: Sheet | null = null;
  private readonly tintedMono = new Map<string, HTMLCanvasElement>();
  private tintMono(rgb: RGB): HTMLCanvasElement {
    const key = css(rgb); let c = this.tintedMono.get(key);
    if (!c) {
      const img = this.mono!.img as HTMLImageElement;
      c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = key; g.fillRect(0, 0, c.width, c.height);
      this.tintedMono.set(key, c);
    }
    return c;
  }

  /** 4-px cells, 5 rows (+0x20010 / +0x20082): set glyph pixels take the colour, the rest of the cell is left alone */
  private text(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: number, gradient: boolean) {
    for (let row = 0; row < 5; row++) {
      const fontRow = this.tint(this.rgb(colour, y + row, gradient));
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i); if (c <= 0x20 || c > 0x5a) continue;
        const f = this.font.at.get(`glyph${String(c - 0x20).padStart(3, '0')}_0x${c.toString(16).toUpperCase()}`); if (!f) continue;
        ctx.drawImage(fontRow, f.x, f.y + row, f.w, 1, x + 4 * i, y + row, f.w, 1);
      }
    }
  }
  private tint(rgb: RGB): HTMLCanvasElement {
    const key = css(rgb); let c = this.tinted.get(key);
    if (!c) {
      const img = this.font.img as HTMLImageElement;
      c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = key; g.fillRect(0, 0, c.width, c.height);
      this.tinted.set(key, c);
    }
    return c;
  }
}
const css = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;
