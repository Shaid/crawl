/**
 * The shell picture: the game's play screen page, the view (`tools/eotb/renderer.ts`, whose wall layer is checked
 * against START.EXE) with doors and decorations from `scene.ts`, the compass and the party's panel or pages
 * (`paint.ts`), and what the remake has not got, said in words.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { blit, parseWallSet, pointerShape, shrinkPicture, type WallSet, type WallSetJson } from '../../eotb/remake/draw';
import { renderView } from '../../eotb/renderer.ts';
import type { Facing } from '../../eotb/view-model.ts';
import { paintBook } from './book-paint';
import { paintCamp } from './camp-paint';
import { paintParty } from './paint';
import { playEnding } from '../finale.ts';
import { EndingPlayer, parseEnding, type Colour, type EndingJson } from './ending-view.ts';
import type { Eotb2State } from './engine';
import type { Eotb2View } from './engine';
import { drawCreation } from './create-render';
import type { CreateTables } from '../create-draw.ts';
import { loadSets, type Eotb2Mixer } from './sound.ts';
import type { Eotb2Event } from './engine';
import { recolour, type MonsterOp } from '../scene.ts';
import { parseGfx, type GfxJson } from './shell-entry';

/** the name of the front end's slot the camp saves to and loads from */
const SAVE_SLOT = 'eob2 save';
export async function createEotb2View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => {
    const r = await fetch(`${ctx.assetBase}/${p}`);
    if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run eotb2:extract\``);
    return r.json() as Promise<T>;
  };
  const page = Uint8Array.from(atob((await get<{ playfield: string }>('screen.json')).playfield), x => x.charCodeAt(0));
  const gfx = parseGfx(await get<GfxJson>('gfx.json'));
  const tables = (await get<{ create: CreateTables }>('screen.json')).create;
  let making: string | null = null, spin = 0;
  const sets = new Map<string, WallSet | null>();
  let last = '';
  const load = (name: string) => {
    sets.set(name, null);
    get<WallSetJson>(`wallsets/${encodeURIComponent(name)}.json`).then(j => { sets.set(name, parseWallSet(j)); last = ''; }).catch(e => ctx.setStatus(String(e)));
  };
  const small = document.createElement('canvas');
  const rgba = (set: WallSet, px: Uint8Array, w: number, h: number) => {
    const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let i = 0; i < w * h; i++) out.data.set([...(set.palette[px[i]!] ?? [0, 0, 0]), 255], i * 4);
    return out;
  };
  const paint = (image: { width: number; height: number; data: Uint8ClampedArray }, k: number) => {
    const { width: w, height: h } = image;
    small.width = w; small.height = h;
    const s = small.getContext('2d')!, img = s.createImageData(w, h);
    img.data.set(image.data);
    s.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(small, 0, 0, w * k, h * k);
  };
  // the camp's Save and Load Game: the game keeps one save, here one slot of the front end
  let slotBusy = false;
  const over = document.createElement('canvas');
  const useSlot = async (job: 'save' | 'load') => {
    let ok = false;
    try {
      if (job === 'save' && ctx.saveSlot) { ctx.saveSlot(SAVE_SLOT, { ...(ctx.state() as Eotb2State), camp: null, rest: null, slot: null }); ok = true; }
      else if (job === 'load' && ctx.loadSlot) ok = await ctx.loadSlot(SAVE_SLOT);
    } catch { ok = false; }
    slotBusy = false;
    if (job === 'save' || !ok) ctx.command({ kind: 'slot-done', ok });
  };
  // the game's pointer in place of the browser's, where a mouse has been seen over the picture
  let mouse: { x: number; y: number } | null = null;
  /** the creation's pages use the colours of the first level's wall set */
  const renderCreation = (v: Eotb2View) => {
    const set = sets.get(v.wallSet);
    if (set === undefined) load(v.wallSet);
    if (!set || !v.create) return;
    const frame = v.create.stars ? Math.floor(spin++ / 4) % 10 : 0;
    const key = JSON.stringify([v.create, frame, mouse]);
    if (key === last) return;
    last = key;
    const k = ctx.canvas.width / 320;
    const screen = drawCreation({ pages: gfx.pages, font: gfx.dats['FONT8.FNT']!, small: gfx.dats['FONT6.FNT']! }, tables, v.create, frame);
    if (screen) paint(rgba(set, screen, 320, 200), k);
  };
  // the sounds: clips of `npm run eotb2:sound` on one stream; without them, or without an audio service, nothing
  let mixer: Eotb2Mixer | null = null, stream: { stop(): void } | null = null, gone = false;
  if (ctx.audio?.stream) void loadSets(`${ctx.assetBase}/sound`).then(m => {
    if (!m || gone) return;
    mixer = m;
    stream = ctx.audio!.stream(m, { tag: 'eob2 sound', leadMs: 60, chunk: 1024 });
    (globalThis as { __eotb2Sound?: Eotb2Mixer }).__eotb2Sound = m;      // the browser check looks here
  });
  // the end of the game (`ending-view.ts`): from the moment the engine says it is won, this is the picture
  let ending: EndingPlayer | null = null, endingAsked = false, ticks = 0;
  /** when the last screen has had its key: the program returns to DOS, the remake to the shell's start (ours) */
  const leave = () => globalThis.location?.assign(globalThis.location.pathname);
  const startEnding = async (v: Eotb2View, set: WallSet) => {
    const assets = parseEnding(await get<EndingJson>('ending.json'));
    const faces = v.won!.faces.filter((f): f is number => f !== null).map(n => (to: Uint8Array, x: number, y: number) => {
      const src = gfx.pages[n >= 0 ? 'CHARGENA' : 'OUTPORTS'], sx = n >= 0 ? (n % 10) * 32 : (-n - 1) * 32, sy = n >= 0 ? Math.floor(n / 10) * 32 : 0;
      if (src) for (let j = 0; j < 32; j++) to.set(src.subarray((sy + j) * 320 + sx, (sy + j) * 320 + sx + 32), (y + j) * 320 + x);
    });
    const rows = playEnding(assets.data, i => v.won!.faces[i] !== null);
    ending = new EndingPlayer(rows, assets, { font8: gfx.dats['FONT8.FNT']!, font6: gfx.dats['FONT6.FNT']!, faces }, set.palette as Colour[], {
      use: name => mixer?.use(name),
      request: n => { if (n) mixer?.request(n); else if (mixer) mixer.voices.length = 0; },   // sound 0 stops the music
    });
    (globalThis as { __eotb2Ending?: EndingPlayer }).__eotb2Ending = ending;   // the browser check looks here
  };
  const paintEnding = (p: EndingPlayer) => {
    const out = { width: 320, height: 200, data: new Uint8ClampedArray(320 * 200 * 4) };
    for (let i = 0; i < 64000; i++) out.data.set([...p.shown[p.screen[i]!]!, 255], i * 4);
    paint(out, ctx.canvas.width / 320);
  };
  return {
    render(view, frame) {
      const v = view as Eotb2View;
      for (const e of (frame?.events ?? []) as Eotb2Event[]) if (e.type === 'sound') { mixer?.use(e.set); mixer?.request(e.id, e.distance); }
      mixer?.flush();
      making = v.create?.at ?? null;
      if (v.create) { renderCreation(v); return; }
      const set = sets.get(v.wallSet);
      if (set === undefined) load(v.wallSet);
      if (!set) return;
      if (v.won) {
        if (!endingAsked) { endingAsked = true; ctx.canvas.style.cursor = ''; void startEnding(v, set).catch(e => ctx.setStatus(String(e))); }
        if (!ending) return;
        // at most a second's ticks at once, after a tab has been away
        for (ticks = Math.min(18, ticks + (frame?.ticks ?? 1)); ticks > 0 && !ending.done; ticks--) ending.tick();
        ticks = 0;
        if (ending.done) ctx.setStatus('The end. A key or a click goes back to the start.');
        paintEnding(ending);
        return;
      }
      if (v.slot && !slotBusy) { slotBusy = true; queueMicrotask(() => { void useSlot(v.slot!); }); }
      const key = JSON.stringify([v.level, v.x, v.y, v.facing, v.ops, v.compass, v.log, v.held, v.page, v.panel, v.talk, v.camp, v.book, mouse, v.walls.join('')]);
      if (key === last) return;
      last = key;
      const k = ctx.canvas.width / 320;
      const shown = page.slice(0, 64000), work = new Uint8Array(64000);
      work.set(gfx.pages.INVENT?.subarray(0, 64000) ?? []);
      paintParty(shown, work, { pages: gfx.pages, font: gfx.dats['FONT6.FNT'], portraits: v.portraits }, v.panel);
      if (v.book) paintBook(shown, gfx.dats['FONT6.FNT']!, gfx.pages.DECORATE, v.book);
      const screen = rgba(set, shown, 320, 200);
      for (const c of v.book ? [] : v.compass) {                  // the open book covers the compass
        const s = v.shapes.get(c.ptr);
        if (s) blit(screen, set, gfx.pages[s.page], { x: s.x * 8, y: s.y, w: s.w * 8, h: s.h }, c.x, c.y, { x: 0, y: 0, w: 320, h: 200 });
      }
      paint(screen, k);
      const maze = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) };
      const s = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, v.vmp, undefined, { door: w => !!v.doors[w] });
      const scene = rgba(set, s.data, s.width, s.height);
      let clip = { x: 0, y: 0, w: 176, h: 120 };
      for (const op of v.ops) {
        if (op.op === 'clip') { clip = { x: op.x * 8, y: op.y, w: Math.max(0, op.w * 8), h: Math.max(0, op.h) }; continue; }
        const shape = v.shapes.get(op.ptr);
        if (!shape) continue;
        const src = { x: shape.x * 8, y: shape.y, w: shape.w * 8, h: shape.h }, sheet = gfx.pages[shape.page];
        const look = op as MonsterOp;
        const own = look.pal !== undefined && sheet ? recolour(sheet, src, look.pal) : sheet;
        const small = op.scale && own ? shrinkPicture(own, src, op.scale) : null;
        blit(scene, set, small?.page ?? own, small?.src ?? src, op.x, op.y, clip, op.mirror, false, look.tint === 'hit');
      }
      paint(scene, k);
      const text = (t: string, x: number, y: number, colour = '#fff', size = 6) => {
        c.font = `${size * k}px monospace`;
        c.textBaseline = 'top';
        c.fillStyle = colour;
        c.fillText(t, x * k, y * k);
      };
      const box = (x: number, y: number, w: number, h: number, colour: string) => { c.fillStyle = colour; c.fillRect(x * k, y * k, w * k, h * k); };
      box(0, 177, 320, 23, '#000');
      // the program prints its messages in FONT6 (game-rules section 23), which has one set of shapes for both cases
      const lines = [...v.log, v.choosing ? 'Click a member, or Escape.' : 'C makes camp. Right click a spell book to cast.'].slice(-3).map(t => t.toUpperCase());
      lines.forEach((t, i) => text(t, 4, 178 + 7 * i, i === lines.length - 1 ? '#aaa' : '#fff', 6));
      if (v.camp) {
        // the camp's windows go over the finished picture, with the first font as the camp's loop sets it
        const full = rgba(set, new Uint8Array(64000), 320, 200);
        full.data.fill(0);
        paintCamp(full, set.palette, gfx.dats['FONT8.FNT']!, v.camp);
        over.width = 320; over.height = 200;
        const o = over.getContext('2d')!, img = o.createImageData(320, 200);
        img.data.set(full.data);
        o.putImageData(img, 0, 0);
        c.drawImage(over, 0, 0, 320 * k, 200 * k);
      }
      if (v.over) {
        box(0, 121, 320, 29, '#000');
        text(v.over, 8, 132, '#fff', 7);
      }
      if (v.talk) {
        box(0, 121, 320, 79, '#000');
        const words = v.talk.text.split(/\s+/).filter(Boolean), rows = [''];
        for (const w of words) {
          if ((rows.at(-1) + ' ' + w).length > 82 && rows.at(-1)) rows.push(w);
          else rows[rows.length - 1] = `${rows.at(-1)} ${w}`.trim();
        }
        rows.slice(0, 9).forEach((t, i) => text(t, 4, 123 + 7 * i));
        for (const a of v.talk.answers) {
          box(a.x, a.y, a.w, a.h, a.lit ? '#666' : '#333');
          text(a.label, a.x + 3, a.y + 1, a.lit ? '#f88' : '#fff');
        }
      }
      const p = mouse && pointerShape(set, gfx as unknown as Parameters<typeof pointerShape>[1], v.held);
      if (p && mouse) {
        small.width = small.height = 16;
        const s = small.getContext('2d')!, img = s.createImageData(16, 16);
        img.data.set(p.data);
        s.putImageData(img, 0, 0);
        c.drawImage(small, (mouse.x - p.hot) * k, (mouse.y - p.hot) * k, 16 * k, 16 * k);
      }
    },
    pointer(e) {
      const k = ctx.canvas.width / 320;
      if (!e.touch && e.x >= 0) {
        mouse = { x: Math.floor(e.x / k), y: Math.floor(e.y / k) };
        ctx.canvas.style.cursor = 'none';
      } else if (e.touch) mouse = null;
      if (e.type !== 'down') return;
      if (endingAsked) { if (ending?.done) leave(); return; }
      ctx.command({ kind: 'press', x: Math.floor(e.x / k), y: Math.floor(e.y / k), ...(e.button === 'right' ? { right: true } : {}) });
    },
    key(e) {                                                   // letters of a name, while the party is made
      if (e.type !== 'down') return false;
      if (endingAsked) {
        if (ending?.done && !e.repeat) leave();
        else if (e.code === 'Escape') ending?.skip();             // ours: the program's ending cannot be skipped
        return true;
      }
      if (!making && (e.code === 'Escape' || e.code === 'Backspace')) { ctx.command({ kind: 'name-key', key: e.code }); return true; }
      // the two front members strike with their main hand
      if (!making && (e.code === 'KeyF' || e.code === 'KeyG')) { ctx.command({ kind: 'use', member: e.code === 'KeyF' ? 0 : 1, hand: 0 }); return true; }
      if (!making) return false;
      const special = e.code === 'Backspace' || e.code === 'Escape';
      const letter = special ? e.code : e.key;
      // letters belong to the name; elsewhere only the program's P (play) and Escape are taken
      if (!letter || (!special && (letter.length > 1 || letter === ' ' || !(making === 'name' || (making === 'pick' && letter.toUpperCase() === 'P'))))) return false;
      ctx.command({ kind: 'name-key', key: letter });
      return true;
    },
    dispose() { gone = true; stream?.stop(); ctx.canvas.style.cursor = ''; },
  };
}
