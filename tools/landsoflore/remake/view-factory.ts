/**
 * The shell picture: the 176 x 120 view where the program puts it (columns 14 to 35 of its 320 x 200 screen), painted
 * from the engine's own draw list (`../view-draw.ts`) by the ports of the program's tile blitter, shape drawer and
 * shade tables (`../blit.ts`). The program's frame and panels are not drawn yet.
 */
import { loadSounds, type FinaleSoundIndex, type LolMixer } from './sound';
import { FinalePlayer, type FinaleJson } from './finale-view';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { blitTiles, drawItemShape, drawShape, SCREEN_H, SCREEN_W, shadeTables, type BlitShape, type Window } from '../blit';
import { padAt } from '../frame';
import { BUTTON, drawText, textWidth, type Font } from '../text';
import { variantTables } from '../monsters';
import { spellFrames, type SpellArt } from './spell-play';
import type { LolEvent, LolView, LolState } from './engine';
import type { Wsa } from '../wsa';
import type { Decos, SetJson } from './level-data';
import type { PartyJson, ShapeJson } from './level-data';

const AT = { x: 112, y: 0 }, W = 176, H = 120;

export interface Paint { palette: [number, number, number][]; tiles: Uint8Array[]; /** by colour and weight */ shades: Map<string, Uint8Array[]> }
export const paintSet = (j: SetJson): Paint => ({ palette: j.palette, tiles: j.tiles.map(t => Uint8Array.from(atob(t), x => x.charCodeAt(0))), shades: new Map() });

function shadesOf(set: Paint, [colour, weight]: [number, number]): Uint8Array[] {
  const key = `${colour},${weight}`;
  let t = set.shades.get(key);
  if (!t) set.shades.set(key, t = shadeTables(set.palette.flatMap(c => c.map(v => v >> 2)), colour, weight));
  return t;
}

/** the colour table of a frame's variant: `name` holds the frame's place in the list and where the table begins */
function variantOf(v: LolView, decos: Decos, name: number, length: number): Uint8Array | null {
  const ref = v.shapes[(name >>> 16) - 1], file = ref && decos.shps[ref.file];
  const own = file?.[ref!.index]?.table, strip = file?.[16];
  if (!own || !strip) return null;
  // shape 16 drawn at the top left of an empty page, as the program does to read it
  const page = new Uint8Array(SCREEN_W * SCREEN_H);
  drawShape(page, strip, 0, 0, { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H }, false, null, 0x100, 0x100);
  const tables = variantTables((x, y) => page[y * SCREEN_W + x]!, [own.length, ...own]);
  const at = name & 0xffff;
  return at + length <= tables.length ? tables.subarray(at, at + length) : null;
}

/** the view as palette indices */
export function composeView(v: LolView, set: Paint, decos: Decos): Uint8Array {
  const screen = new Uint8Array(SCREEN_W * SCREEN_H);
  blitTiles(screen, v.tiles, set.tiles);
  let win: Window = { x: AT.x / 8, y: AT.y, w: W / 8, h: H };
  const shades = shadesOf(set, v.shade);
  for (const o of v.ops) {
    if (o.op === 'clip') { win = o; continue; }
    if (o.op !== 'shape') continue;
    const d = o.d, ref = v.shapes[d.ptr - 1], shape = ref && decos.shps[ref.file]?.[ref.index];
    if (!shape) continue;
    const shade = d.table ? shades[d.table - 1] ?? null : null;
    // flag 0x20: placed by its middle (an item, a monster's body); 0x2000: its colour 255 darkens the floor under it.
    // Monsters: 0x8000 a colour variant's table, 0x1000 see-through; `count` 0: no light table
    let painted = d.frame ? { ...shape, table: variantOf(v, decos, d.frame, shape.table?.length ?? 0) ?? shape.table } : shape;
    let light = d.count === 0 ? null : shade;
    if (d.made) { painted = shape; light = d.count ? d.made : null; }
    const extra = d.count === undefined && !(d.flags & 0x1000) ? null : { rows: d.flags & 0x1000 ? v.ghost ?? null : null, zero: d.count === 0 };
    const mirror = (d.flags & 1) !== 0, flip = (d.flags & 2) !== 0;
    if (d.flags & 0x20) drawItemShape(screen, painted, d.x, d.y, win, light, d.sw, d.sh, d.flags & 0x2000 ? shades[4]! : null, undefined, mirror, extra, flip);
    else drawShape(screen, painted, d.x, d.y, win, mirror, light, d.sw, d.sh, null, extra);
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) out.set(screen.subarray((AT.y + y) * SCREEN_W + AT.x, (AT.y + y) * SCREEN_W + AT.x + W), y * W);
  return out;
}

/**
 * The timed scripts' pictures on a 320 x 200 screen: the colour of each pixel, -1 where none is. A picture whose
 * animation brings its own palette is given in true colour by the caller.
 */
export function composePictures(v: Pick<LolView, 'pictures' | 'parts'>, wsaOf: (name: string) => Wsa | undefined, cpsOf: (name: string) => Cps | undefined, colourOf: (i: number, own: Uint8Array | null) => number[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SCREEN_W * SCREEN_H * 4), pictures = v.pictures;
  for (const p of v.parts) {
    const cps = cpsOf(p.name);
    if (!cps) continue;
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const dx = p.x + x, dy = p.y + y, sx = p.sx + x, sy = p.sy + y;
      if (dx < 0 || dy < 0 || dx >= SCREEN_W || dy >= SCREEN_H || sx < 0 || sy < 0 || sx >= SCREEN_W || sy >= SCREEN_H) continue;
      out.set([...colourOf(cps.pixels[sy * SCREEN_W + sx]!, cps.palette), 255], 4 * (dy * SCREEN_W + dx));
    }
  }
  for (const p of pictures) {
    const w = wsaOf(p.name), frame = w?.frames[p.frame % Math.max(1, w.frames.length)];
    if (!w || !frame) continue;
    for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) {
      const sx = p.x + w.x + x, sy = p.y + w.y + y, c = frame[y * w.width + x]!;
      if (sx < 0 || sy < 0 || sx >= SCREEN_W || sy >= SCREEN_H || (p.clear && !c)) continue;
      out.set([...colourOf(c, w.palette), 255], 4 * (sy * SCREEN_W + sx));
    }
  }
  return out;
}

interface Cps { pixels: Uint8Array; palette: Uint8Array | null }

export interface Frame { pixels: Uint8Array; shapes: BlitShape[] }

/**
 * The play screen outside the view: the picture, the compass housing when the party has the compass (a copy the
 * program makes from the right half of the same picture, `2d2c` unit +0x4a0: code), the compass, and the colour of
 * the dialogue window in a conversation (hyp). The needle's shadow is darkened by us, not by the program's table.
 */
export function composeFrame(v: Pick<LolView, 'compass' | 'textBack' | 'hasCompass'>, frame: Frame, purse?: { money: LolView['money']; font: Font }): Uint8Array {
  const screen = frame.pixels.slice();
  if (v.hasCompass) for (let y = 0; y < 32; y++) screen.set(frame.pixels.subarray((32 + y) * SCREEN_W + 112, (32 + y) * SCREEN_W + 144), y * SCREEN_W + 288);
  const all: Window = { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H };
  for (const op of v.compass) {
    const shape = frame.shapes[op.shape];
    if (!shape) continue;
    // drawn alone first, so that the vertical mirror (flag 2) and the shadow can be applied
    const alone = new Uint8Array(SCREEN_W * SCREEN_H);
    drawShape(alone, shape, 0, 0, all, (op.flags & 1) !== 0, null, 0x100, 0x100);
    for (let y = 0; y < shape.height; y++) for (let x = 0; x < shape.width; x++) {
      const c = alone[(op.flags & 2 ? shape.height - 1 - y : y) * SCREEN_W + x]!, to = (op.y + y) * SCREEN_W + op.x + x;
      if (c && to >= 0 && to < screen.length) screen[to] = op.shade ? 1 : c;
    }
  }
  // the purse (`2d0e` +0): five piles of coins, a coin a line of five colours, and the sum over them (code)
  if (purse) {
    const { amount, piles } = purse.money;
    piles.forEach((n, i) => {
      for (let k = 0; k < 5 && n > 0; k++) for (let y = PILE_Y[i]! - (n - 1); y <= PILE_Y[i]!; y++) screen[y * SCREEN_W + PILE_X[i]! + k] = COIN[k]!;
    });
    const text = [...String(amount)].map(c => c.charCodeAt(0)), x = 305 - (textWidth(purse.font, text, { letter: 0, line: 0 }) >> 1);
    drawText(screen, purse.font, text, x, 98, 0xfe, 0, { letter: 0, line: 0 }, [0, 0xfe, 0xfe, 0xfe]);
  }
  const t = v.textBack;
  if (t) for (let y = t.y; y < Math.min(SCREEN_H, t.y + t.h); y++) screen.fill(t.colour, y * SCREEN_W + t.x * 8, y * SCREEN_W + (t.x + t.w) * 8);
  return screen;
}

/** where the piles stand (DS:9c1, 9cb) and the colours of a coin's edge */
const PILE_X = [296, 308, 299, 305, 302], PILE_Y = [115, 115, 116, 116, 117], COIN = [0xd2, 0xd1, 0xd0, 0xd1, 0xd2];

/**
 * The members' panels on the screen (`0a21:022b`): each is 66 x 34 at y 143. The pieces and their places are the
 * program's (harness); how a greyed face and a part out of use are darkened is ours (hyp).
 */
export function composePanels(screen: Uint8Array, panels: LolView['panels'], faces: BlitShape[][], shapes: BlitShape[], font: Font): void {
  const all: Window = { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H };
  for (const p of panels) {
    const own = new Uint8Array(SCREEN_W * SCREEN_H);
    const put = (x: number, y: number, c: number) => { if (x >= 0 && y >= 0 && x < 66 && y < 34) own[y * SCREEN_W + x] = c; };
    const rect = (x1: number, y1: number, x2: number, y2: number, c: number) => { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) put(x, y, c); };
    const shape = (s: BlitShape | undefined, x: number, y: number) => { if (s) drawShape(own, s, x, y, all, false, null, 0x100, 0x100); };
    const print = (t: ArrayLike<number>, x: number, y: number, fg: number) => drawText(own, font, t, x, y, fg, 0, { letter: -2, line: 0 }, [0, fg, fg, fg]);
    for (const o of p.ops) {
      if (o.op === 'face') shape(faces[p.face - 1]?.[o.frame], o.x, o.y);
      else if (o.op === 'shape') shape(shapes[o.shape], o.x, o.y);
      else if (o.op === 'line' || o.op === 'fill') rect(o.x1, o.y1, o.x2, o.y2, o.colour);
      else if (o.op === 'label') print(o.text ?? [], o.x, o.y, o.colour);
      else if (o.op === 'number') print([...String(o.value)].map(c => c.charCodeAt(0)), o.x, o.y, 0xfe);
      else if (o.op === 'dim') { for (let y = o.y; y < o.y + o.h; y++) for (let x = o.x + (y & 1); x < o.x + o.w; x += 2) put(x, y, 1); }
      else if (o.op === 'frame' || o.op === 'box') {
        const c = o.op === 'frame' ? o.colour : 1;
        rect(0, 0, 65, 0, c); rect(0, 33, 65, 33, c); rect(0, 0, 0, 33, c); rect(65, 0, 65, 33, c);
      }
    }
    for (let y = 0; y < 34 && 143 + y < SCREEN_H; y++) for (let x = 0; x < 66; x++) screen[(143 + y) * SCREEN_W + p.x + x] = own[y * SCREEN_W + x]! || screen[(143 + y) * SCREEN_W + p.x + x]!;
  }
}

const WHOLE: Window = { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H };

export function composeThing(screen: Uint8Array, icons: BlitShape[], n: number, x: number, y: number): void {
  const s = icons[n];
  if (s) drawShape(screen, s, x, y, WHOLE, false, null, 0x100, 0x100);
}

/**
 * A member's inventory page: the left 208 x 120 of its backdrop picture at column 112, then the program's prints and
 * shapes (their places harnessed; which part of the picture is shown and how flags 4 to 6 set text are read, not
 * compared).
 */
export function composePage(screen: Uint8Array, page: NonNullable<LolView['page']>, picture: Uint8Array | undefined,
  shapes: BlitShape[], icons: BlitShape[], font: Font): void {
  const X = 112, all: Window = { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H }, spacing = { letter: 0, line: 0 };
  if (picture) for (let y = 0; y < 120; y++) screen.set(picture.subarray(y * SCREEN_W, y * SCREEN_W + 208), y * SCREEN_W + X);
  const print = (t: number[], x: number, y: number, fg: number, flags: number) => {
    const w = textWidth(font, t, spacing);
    drawText(screen, font, t, X + x - (flags & 2 ? w : flags & 1 ? w >> 1 : 0), y, fg, 0, spacing, [0, fg, fg, fg]);
  };
  for (const o of page.ops) {
    if (o.op === 'text' || o.op === 'name') print(o.text ?? [], o.x, o.y, o.colour, o.flags);
    else if (o.op === 'value') print([...String(o.value)].map(c => c.charCodeAt(0)), o.x, o.y, o.colour, o.flags);
    else if (o.op === 'shape') { const s = shapes[o.shape]; if (s) drawShape(screen, s, X + o.x, o.y, all, false, null, 0x100, 0x100); }
    else if (o.op === 'icon') composeThing(screen, icons, o.picture ?? 0, X + o.x, o.y);
    else for (let y = o.y1; y <= o.y2; y++) screen.fill(o.colour, y * SCREEN_W + X + o.x1, y * SCREEN_W + X + o.x2 + 1);
  }
}

/** the inventory row (`0c59` +0x55): the place's ground, every other one mirrored, and the thing in it */
export function composeRow(screen: Uint8Array, row: LolView['row'], shapes: BlitShape[], icons: BlitShape[]): void {
  for (const p of row) {
    if (shapes[4]) drawShape(screen, shapes[4], p.x, 179, WHOLE, p.mirror, null, 0x100, 0x100);
    if (p.icon) composeThing(screen, icons, p.icon, p.x + 1, 180);
  }
}

/** the text window and its buttons on a 320 x 200 screen; the button's own frame and fill are ours */
export function composeBox(box: LolView['box'], font: Font, label: LolView['label'] = null, choose: LolView['choose'] = null): Uint8Array {
  const screen = new Uint8Array(SCREEN_W * SCREEN_H);
  const print = (t: ArrayLike<number>, x: number, y: number, fg: number, bg: number) => drawText(screen, font, t, x, y, fg, bg, box.spacing, box.colours);
  for (const l of box.lines) print(l.t, l.x, l.y, l.fg, l.bg);
  if (label) {
    for (let r = 0; r < label.h; r++) screen.fill(251, SCREEN_W * (label.y + r) + label.x, SCREEN_W * (label.y + r) + label.x + label.w);
    print(label.text, label.tx, label.ty, 0x90, 0);
  }
  // the champions, listed by the remake (the program chooses by picture in its opening)
  if (choose) print([...'Choose your champion: click a name.'].map(c => c.charCodeAt(0)), 90, 124, box.colours[1] || 0xfe, 0);
  choose?.forEach((name, i) => print([...name], 120, 133 + 9 * i, box.colours[1] || 0xfe, 0));
  box.buttons?.labels.forEach((label, i) => {
    const { x, y } = box.buttons!.places[i]!;
    for (let r = 0; r < BUTTON.h; r++) screen.fill(251, SCREEN_W * (y + r) + x, SCREEN_W * (y + r) + x + BUTTON.w);
    print(label, x + 37 - (textWidth(font, label, box.spacing) >> 1), y + 2, box.buttons!.selected === i + 1 ? 0x90 : 0xfe, 0);
  });
  return screen;
}

export async function createLolView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => { const r = await fetch(`${ctx.assetBase}/${p}`); if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run lol:extract\``); return await r.json() as T; };
  const { parseDecos, parseFiles, parseText } = await import('./level-data');
  const { decodeWsa } = await import('../wsa');
  const { decodeKyraBitmap } = await import('../kyra-bitmap');
  const { parseFont } = await import('../text');
  const decos = parseDecos(await get('deco.json'));
  const text = parseText(await get('text.json'));
  const font = parseFont(text.font), colour = (i: number) => [0, 1, 2].map(k => (text.palette[3 * i + k]! << 2) | (text.palette[3 * i + k]! >> 4));
  const panel = document.createElement('canvas');
  panel.width = 320; panel.height = 200;
  const pc = panel.getContext('2d')!;
  const fj = await get<{ pixels: string; shapes: { w: number; h: number; t?: string; d: string }[] }>('frame.json');
  const bytes = (d: string) => Uint8Array.from(atob(d), ch => ch.charCodeAt(0));
  const shape = (q: ShapeJson): BlitShape => ({ width: q.w, height: q.h, table: q.t === undefined ? null : bytes(q.t), data: bytes(q.d) });
  const pj = await get<PartyJson>('party.json');
  const faces = pj.faces.map(f => f.map(shape)), icons = pj.icons.map(shape), pages = pj.pages.map(bytes);
  const frame: Frame = { pixels: bytes(fj.pixels), shapes: fj.shapes.map(shape) };
  const sets = new Map<string, Paint | null>();
  const files = parseFiles(await get('tim.json')), wsas = new Map<string, Wsa>();
  const wsaOf = (name: string) => wsas.get(name) ?? (files[name] ? (wsas.set(name, decodeWsa(files[name]!)), wsas.get(name)) : undefined);
  const cpss = new Map<string, Cps>();
  const cpsOf = (name: string) => {
    const file = files[name];
    if (!cpss.has(name) && file) cpss.set(name, { pixels: decodeKyraBitmap(file), palette: file[8]! | file[9]! ? file.slice(10, 10 + 768) : null });
    return cpss.get(name);
  };
  const over = document.createElement('canvas');
  over.width = 320; over.height = 200;
  const oc = over.getContext('2d')!;
  const small = document.createElement('canvas');
  small.width = W; small.height = H;
  const s = small.getContext('2d')!;
  let pad: LolView['pad'] = [];
  let out: LolView['label'] = null;
  let choosing = false, paged = false;
  const mouse = { x: 160, y: 100 };
  let reading = false;                                   // text or buttons wait: a click anywhere counts
  // a spell's picture: the screen as colour numbers as last drawn, and the pictures being played
  let before: Uint8Array | null = null, seen = -1, playing = 0, latest: LolView | null = null;
  const spellArt = (): SpellArt | null => {
    const a = wsaOf('SPARK1.WSA'), b = wsaOf('SPARK2.WSA'), heal = decos.shps['HEAL.SHP'], little = decos.shps['HEALI.SHP'];
    return a && b && heal && little ? { sparks: [a, b], heal, small: little, balls: decos.shps['FIREBALL.SHP'], file: n => wsaOf(n.toUpperCase()) } : null;
  };
  /** the screen's 256 colours, VGA 6-bit: the wall set's below 128, the play picture's from there (hyp) */
  const screenPalette = (set: Paint) => Array.from({ length: 768 }, (_, i) => (i < 384 && set.palette[i / 3 | 0] ? set.palette[i / 3 | 0]![i % 3]! >> 2 : text.palette[i]!));
  /** the play screen and the view in it, as colour numbers */
  const screenOf = (v: LolView, set: Paint): Uint8Array => {
    const screen = composeFrame(v, frame, { money: v.money, font });
    composePanels(screen, v.panels, faces, frame.shapes, font);
    composeRow(screen, v.row, frame.shapes, icons);
    v.spells.forEach((l, i) => { const fg = l.selected ? 0x84 : 1; drawText(screen, font, l.text, 0x18, 0x0f + 9 * i, fg, 0, { letter: -2, line: 0 }, [0, fg, fg, fg]); });
    viewInto(screen, v, set);
    return screen;
  };
  const viewInto = (screen: Uint8Array, v: LolView, set: Paint) => {
    const pixels = composeView(v, set, decos);
    for (let y = 0; y < H; y++) screen.set(pixels.subarray(y * W, (y + 1) * W), (AT.y + y) * SCREEN_W + AT.x);
  };
  // (`2d1b:0112`: while level 11 is frozen, colours 0 to 127 come from a file of their own)
  let wasFrozen = false;
  const show = (screen: Uint8Array, set: Paint, tone = 0, flash = 0, frozen = wasFrozen) => {
    const ice = frozen ? text.ice : undefined;
    const wall = (n: number): number[] => ice ? [0, 1, 2].map(k => Math.round((ice[3 * n + k]! * 255) / 63)) : set.palette[n] ?? [0, 0, 0];
    const img = pc.createImageData(320, 200), k = ctx.canvas.width / 320;
    for (let i = 0; i < screen.length; i++) {
      const inView = i % 320 >= AT.x && i % 320 < AT.x + W && i < 320 * H;
      // the program has one palette: the wall set's below 128, the play picture's from there, wherever they are drawn
      // (a spell picture puts its own colours in the view and see-through colours on the panels)
      const n = screen[i]!;
      let rgb = n < 128 && (inView || n) ? wall(n) : colour(n);
      // a spell turns the colours below 128 to blue (`2d1b:015f`: no red, green the mean, blue twice it)
      if (tone && n < 128) {
        const mean = Math.trunc((rgb[0]! + rgb[1]! + rgb[2]!) / 3), to = [0, mean, Math.min(255, 2 * mean)];
        rgb = rgb.map((c, k) => Math.round(c + (to[k]! - c) * tone));
      }
      // (`0845:0f86`: colours 2 to 127, the bits of the flash brought half way to full, the others halved)
      if (flash && n > 1 && n < 128) rgb = rgb.map((c, k) => flash & (1 << k) ? c + ((255 - c) >> 1) : c - (c >> 1));
      img.data.set([...rgb, 255], 4 * i);
    }
    pc.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(panel, 0, 0, 320 * k, 200 * k);
  };
  /** plays a new spell picture; true while one runs */
  const spellRuns = (v: LolView, set: Paint): boolean => {
    latest = v;
    if (playing) return true;
    const n = v.spell?.n ?? 0, fresh = seen >= 0 && n > seen;
    seen = n;
    const art = fresh && v.spell ? spellArt() : null;
    if (!art || !before || v.page) return false;
    const frames = spellFrames(v.spell!, art, { before, view: s => viewInto(s, latest!, set), panel: (s, p) => composePanels(s, [p], faces, frame.shapes, font), tlc: v.ghost ?? null, palette: screenPalette(set) });
    // the colours change while the view is blue: before that the old ones, after it the new
    let i = 0, turned = false;
    const next = () => {
      const f = frames[i++]!;
      turned ||= f.tone === 1;
      show(f.screen, set, f.tone, f.flash, turned ? v.frozen : wasFrozen);
      if (i < frames.length) { playing = window.setTimeout(next, f.ticks * 1000 / 60); return; }
      playing = 0;
      draw(latest!);
    };
    next();
    return true;
  };
  const draw = (view: unknown) => {
    const v = view as LolView;
    reading = v.box.more || v.box.waiting;
    pad = v.pad;
    out = v.label;
    choosing = !!v.choose;
    const set = sets.get(v.wallSet);
    if (set === undefined) {
      sets.set(v.wallSet, null);
      void get<SetJson>(`wallsets/${v.wallSet}.json`).then(j => sets.set(v.wallSet, paintSet(j)), e => ctx.setStatus(String(e)));
    }
    if (!set) {
      // a level not fetched yet (after a load): a dark picture, not the last level's
      c.fillStyle = '#000';
      c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      return;
    }
    if (spellRuns(v, set)) return;
    wasFrozen = v.frozen;
    before = screenOf(v, set);
    const pixels = composeView(v, set, decos);
    const img = s.createImageData(W, H);
    const icy = v.frozen ? text.ice : undefined;
    for (let i = 0; i < W * H; i++) {
      const n = pixels[i]!;
      img.data.set([...(icy && n < 128 ? [0, 1, 2].map(k => Math.round((icy[3 * n + k]! * 255) / 63)) : set.palette[n] ?? [0, 0, 0]), 255], 4 * i);
    }
    s.putImageData(img, 0, 0);
    const k = ctx.canvas.width / 320;
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#000';
    c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    c.drawImage(small, AT.x * k, AT.y * k, W * k, H * k);
    const screen = composeFrame(v, frame, { money: v.money, font });
    composePanels(screen, v.panels, faces, frame.shapes, font);
    composeRow(screen, v.row, frame.shapes, icons);
    // the list of spells at the top left (the program's button lines at 24, 15 and every 9 rows)
    v.spells.forEach((l, i) => { const fg = l.selected ? 0x84 : 1; drawText(screen, font, l.text, 0x18, 0x0f + 9 * i, fg, 0, { letter: -2, line: 0 }, [0, fg, fg, fg]); });
    paged = !!v.page;
    if (v.page) composePage(screen, v.page, pages[v.page.backdrop - 1], frame.shapes, icons, font);
    const fimg = pc.createImageData(320, 200);
    for (let i = 0; i < screen.length; i++) if (v.page || !(i % 320 >= AT.x && i % 320 < AT.x + W && i < 320 * H)) fimg.data.set([...colour(screen[i]!), 255], 4 * i);
    pc.putImageData(fimg, 0, 0);
    c.drawImage(panel, 0, 0, 320 * k, 200 * k);
    if (!v.page) c.drawImage(small, AT.x * k, AT.y * k, W * k, H * k);   // an open page lies over the view
    // the thing in the hand goes with the pointer, over everything, as the program's pointer does (hot spot ours)
    if (v.hand) {
      const held = new Uint8Array(320 * 200), himg = pc.createImageData(320, 200);
      composeThing(held, icons, v.hand, mouse.x - 10, mouse.y - 10);
      for (let i = 0; i < held.length; i++) if (held[i]) himg.data.set([...colour(held[i]!), 255], 4 * i);
      pc.putImageData(himg, 0, 0);
      c.drawImage(panel, 0, 0, 320 * k, 200 * k);
    }
    // the remake's own note of where one is; the program shows only the compass, once found
    c.fillStyle = '#ccc';
    c.textBaseline = 'top';
    c.textAlign = 'left';
    c.font = `${5 * k}px monospace`;
    c.fillText(`L${v.level} ${'NESW'[v.facing]}`, 2 * k, 2 * k);
    if (v.pictures.length || v.parts.length) {
      const scene = !v.palette ? null : (v.palette.endsWith('.WSA') ? wsaOf(v.palette)?.palette : cpsOf(v.palette)?.palette) ?? null;
      // the screen's colours: the wall set's in the lower half, the play picture's above
      const rgba = composePictures(v, wsaOf, cpsOf, (i, shared) => { const own = scene ?? shared; return own ? [0, 1, 2].map(n => (own[3 * i + n]! << 2) | (own[3 * i + n]! >> 4)) : i < 128 && set.palette[i] ? [...set.palette[i]!] : colour(i); });
      oc.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, 320, 200), 0, 0);
      c.drawImage(over, 0, 0, 320 * k, 200 * k);
    }
    const box = composeBox(v.box, font, v.label, v.choose), bimg = pc.createImageData(320, 200);
    for (let i = 0; i < box.length; i++) if (box[i]) bimg.data.set([...colour(box[i]!), 255], 4 * i);
    pc.putImageData(bimg, 0, 0);
    c.drawImage(panel, 0, 0, 320 * k, 200 * k);
    if (v.box.more || (v.box.waiting && !v.box.buttons)) {
      c.fillStyle = '#ccc';
      c.fillText('(more)', 300 * k, 182 * k);
    }
};
  // the sounds: clips of `npm run lol:sound` on one stream; without them, or without an audio service, nothing
  let mixer: LolMixer | null = null, stream: { stop(): void } | null = null, gone = false;
  const sounds: Promise<void> = !ctx.audio?.stream ? Promise.resolve() : loadSounds(`${ctx.assetBase}/sound`).then(m => {
    if (!m || gone) return;
    mixer = m;
    m.voices = ctx.store?.get('voices') !== 'off';
    // a new or loaded game: the program's loading of a level ends with the level's music (DS:0cf4); events from before
    // this surface are gone
    const tune = (ctx.state() as LolState).g.u16(0x0cf4);
    if (!(ctx.state() as LolState).finished) m.music(tune);
    stream = ctx.audio!.stream(m, { tag: 'lol sound', leadMs: 60, chunk: 1024 });
    (globalThis as { __lolSound?: LolMixer }).__lolSound = m;         // the browser check looks here
  });
  // the closing program takes the whole picture and every key until it is left; it does not touch the game's state.
  // Afterwards the game does not go on (the program leaves to DOS): an end screen of ours stands until the shell's
  // "New game" or a load builds a new view
  let film: FinalePlayer | null = null, filming = false, filmed = false;
  const filmImage = pc.createImageData(320, 200);
  const startFinale = (e: Extract<LolEvent, { type: 'finale' }>) => {
    if (filming || filmed) return;                // the program ends at the first such call
    filming = filmed = true;
    void (async () => {
      await sounds;
      // the closing program's own clips; without them it runs as with digital sound off
      const index = mixer && await get<FinaleSoundIndex>('sound/finale/index.json').catch(() => null);
      const json = await get<FinaleJson>('finale.json');
      if (gone) return;
      mixer?.stopAll();
      film = new FinalePlayer(json, e, mixer && index && mixer.voices ? { index, mixer } : undefined);
    })().catch(err => { filming = false; ctx.setStatus(String(err)); });
  };
  const ENDED = 'The game is finished. New game starts again; a save made earlier can be loaded.';
  let told = false;
  const endScreen = () => {
    const k = ctx.canvas.width / 320;
    c.fillStyle = '#000';
    c.fillRect(0, 0, 320 * k, 200 * k);
    c.fillStyle = '#ccc';
    c.fillText('The end.', 144 * k, 96 * k);
    if (!told) { told = true; mixer?.stopAll(); ctx.setStatus(ENDED); }
  };
  const filmFrame = (dtMs: number) => {
    if (!film) return;
    film.step(dtMs);
    if (film.done) { film = null; filming = false; return; }
    film.paint(filmImage.data);
    pc.putImageData(filmImage, 0, 0);
    const k = ctx.canvas.width / 320;
    c.imageSmoothingEnabled = false;
    c.drawImage(panel, 0, 0, 320 * k, 200 * k);
  };
  return {
    render(view, frameInfo) {
      for (const e of (frameInfo?.events ?? []) as LolEvent[]) {
        if (e.type === 'sound' || e.type === 'music' || e.type === 'load-music' || e.type === 'speech' || e.type === 'hush') { if (!filming) mixer?.event(e); }
        if (e.type === 'finale') startFinale(e);
      }
      if (filming) filmFrame(frameInfo?.dtMs ?? 0);
      else if ((view as LolView).finished) endScreen();
      else draw(view);
    },
    pointer(e) {
      if (filming) { if (e.type === 'down') film?.key(13); return; }
      if (told) return;
      const k = ctx.canvas.width / 320, x = Math.floor(e.x / k), y = Math.floor(e.y / k);
      mouse.x = x; mouse.y = y;
      if (e.type === 'down' && (reading || choosing || padAt(pad, x, y) || y >= 143 || paged || (out && x >= out.x && x < out.x + out.w && y >= out.y && y < out.y + out.h) || (x >= AT.x && y >= AT.y && x < AT.x + W && y < AT.y + H))) ctx.command({ kind: 'click', at: { x, y }, ...(e.button === 'right' ? { alt: true } : {}) });
    },
    // the remake's own switch: recorded lines on or off (kept in the shell's store for this title)
    key(e) {
      if (filming) {
        if (e.type === 'down' && !e.repeat) film?.key(e.code === 'Escape' ? 0x1b : 13);
        return true;
      }
      // the end screen: nothing for the game to take
      if (told) return true;
      if (e.type !== 'down' || e.code !== 'KeyV' || e.ctrl || e.meta || e.alt) return false;
      if (e.repeat) return true;
      const on = ctx.store?.get('voices') === 'off';
      ctx.store?.set('voices', on ? 'on' : 'off');
      if (mixer) { mixer.voices = on; if (!on) mixer.hush(); }
      ctx.setStatus(on ? 'voices on' : 'voices off');
      return true;
    },
    dispose() { window.clearTimeout(playing); playing = 0; gone = true; mixer?.stopAll(); stream?.stop(); },
  };
}
