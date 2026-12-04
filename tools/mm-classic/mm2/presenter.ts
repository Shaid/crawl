/**
 * MM2 original mode, the DOM-free part (shared by the shell surface `view.ts` and the walker hook): MM2 original mode in the shell (docs/mm-classic-ui-design.md phase A): the game's full 320 x 200 screen. The 3D view (the walker's `MM2View`, the same frustum
 * renderer as `?game=mm2`) is drawn into the view window inside the frame (cells 1-26 x 1-15 = pixels 8..215 x 16..135); during an encounter or a battle the
 * monster group's animated `.anm` picture replaces it; the text screen (`screens.ts` on the harness-verified `screen.ts`) is painted over both with the game's font.
 * Everything retail is read at runtime from the user's files (the dev server's `/data/` middleware, or an injected reader in tests): the executable (strings),
 * `fonts/mm2/8`, `nwcp.32` (the screen palette: the start-up's last image load, OVL+0x688, CODE+0x23ED2) and `NN.anm`.
 *
 * Input: keys go through the adapter's action list (`Mm2Classic`); a click on a drawn hotspot (an option label, a party line, the panel key on the status row)
 * resolves to the same action. The debug text HUD stays available behind the `hud` flag (`?hud=1`).
 */
import type { Mm2State, Mm2View } from '../../mm2/remake/engine';
import { Mm2Engine, battlePicture, controlPicture } from '../../mm2/remake/engine';
import type { BcTty } from '../../mm2/rules11';
import { parseAnm, type AnmParsed } from '../../mm2/anm';
import { paletteWordsToRGB } from '../../mm2/image32';
import { Mm2Exe } from './exe';
import { parseAmigaFont, type AmigaFont } from './font';
import { Mm2Classic } from './adapter';
import { composeScreen } from './screens';
import { frontScreen, menuStrip, exeText, type FeMenu } from './front-screen';
import { decodeImage32, type Image32File } from '../../mm2/image32';
import { paintText, W, H, type Rgb } from './painter';
import { TextScreen } from './textscreen';
import { actionForKey, actionForRegion } from '../dispatch';
import type { MmAction } from '../model';

export type FetchData = (name: string) => Promise<Uint8Array | null>;
export const fetchRetail: FetchData = async n => { const r = await fetch(`/data/mm2/amiga/data/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; };

/** the view window (the frame's interior: cells 1-26 x 1-15) on the screen, and where the walker draws the same picture on its own 320 x 200 canvas (ORIGIN_X 8, SKY_Y 8) */
export const VIEW = { x: 8, y: 16, w: 208, h: 120, srcX: 8, srcY: 8 };
/** the title's menu bar and item height (OVL+0x2DDA: items 0x0B high; the bar is Intuition's screen title bar of the same height) */
export const MENU_H = 11;

export interface Mm2Assets { exe: Mm2Exe; font: AmigaFont; pal: Rgb[]; fetch: FetchData; /** the executable's bytes (the sound state runs on its DATA hunk) */ raw: Uint8Array }
export async function loadAssets(fetchData: FetchData = fetchRetail): Promise<Mm2Assets> {
  // the screen palette: the image loader (22C24 command 0x10, CODE+0x23322) reads an image's 32-word palette into A4-1264 and CODE+0x23ED2 loads it; the start-up's
  // last load before the main loop is nwcp.32 (OVL+0x688), after sky.32 (OVL+0x660) -> the pens of the text screen (1 white, 2 red, 8 the popup box, 14 the popup fill)
  const [exe, font, nwcp, sky] = await Promise.all(['mm2', 'fonts/mm2/8', 'nwcp.32', 'sky.32'].map(fetchData));
  if (!exe) throw new Error('mm2 executable not found');
  if (!font) throw new Error('fonts/mm2/8 not found');
  const src = nwcp ?? sky;
  const pal = src ? paletteWordsToRGB(decodeImage32(src).paletteWords) : paletteWordsToRGB([0, 0xfff, 0xe00, 0x775, ...new Array(28).fill(0)]);
  return { exe: new Mm2Exe(exe), font: parseAmigaFont(font), pal, fetch: fetchData, raw: exe };
}

/** a hotspot drawn on the screen: a cell rectangle and the region id (`action:<id>`) */
export interface Hotspot { c0: number; r0: number; c1: number; r1: number; id: string }

/** Everything but the DOM: composes the text screen and its hotspots, keeps the adapter's UI state, picks the monster picture. Shared by the shell surface and the walker hook. */
export class Mm2Presenter {
  readonly adapter = new Mm2Classic();
  readonly assets: Mm2Assets;
  private anms = new Map<number, AnmParsed | null | 'loading'>();
  private key = ''; private scr: TextScreen | null = null; hotspots: Hotspot[] = [];
  readonly text = new Uint8ClampedArray(W * H * 4);
  /** front end: the title's menu strip (labels from the executable), the menu open on it, the creation band's blits, the pictures (loaded once) */
  menus: FeMenu[];
  openMenu: number | null = null;
  blits: [number, number, number][] = [];
  private pics = new Map<string, Image32File | null | 'loading'>();
  constructor(assets: Mm2Assets) { this.assets = assets; this.menus = menuStrip(assets.exe); }

  /** a `.32` picture of the front end (intro.32 the title, introclips.32 its clips, throw.32 the creation band), loaded once; null while loading or when missing */
  image(name: string): Image32File | null {
    const a = this.pics.get(name);
    if (a === undefined) {
      this.pics.set(name, 'loading');
      void this.assets.fetch(name).then(b => this.pics.set(name, b ? decodeImage32(b) : null)).catch(() => this.pics.set(name, null));
      return null;
    }
    return a === 'loading' ? null : a;
  }
  /** the palette the front-end screen shows (hyp: the title and its pages with intro.32's, creation with throw.32's, the roster screen with the explore screen's) */
  frontPalette(v: Mm2View): Rgb[] {
    const s = v.front?.screen;
    const img = s === 'create' ? this.image('throw.32') : s === 'roster' || s === 'inn' ? null : this.image('intro.32');
    return img ? paletteWordsToRGB(img.paletteWords) : this.assets.pal;
  }

  /** the screen palette's 32 words in play (game-rules 26.4, code): the map loader's end loads A4-1264, the colours of the last `.32` it loaded (the image
   * loader CODE+0x23322 reads them at 0x2340A); an encounter's picture load keeps colours 18-31 of the screen and takes 0-17 from the `.anm` (CODE+0x23A92).
   * The area pictures use colours 0-3 and 18-31 only, the monster pictures 0-17; the text pens in play are 1, 2 and the popup pens 18 / 22 the start-up sets
   * (19.6). Null while a file is loading or missing (the caller keeps `assets.pal`). An old save without the record: the slot the area's last load fills */
  screenWords(st: Mm2State): number[] | null {
    const src = st.scrPal ?? { file: this.lastAreaFile(st), anm: null };
    const img = src.file ? this.image(src.file) : null;
    if (!img) return null;
    const w = img.paletteWords.slice(0, 32);
    if (src.anm !== null) { const a = this.anm(src.anm); if (!a) return null; for (let i = 0; i < 18; i++) w[i] = a.image.paletteWords[i] ?? 0; }
    return w;
  }
  screenPalette(st: Mm2State): Rgb[] | null { const w = this.screenWords(st); return w ? paletteWordsToRGB(w) : null; }
  /** CODE+0x173C's load order (rules13 `AREA_FILES`): the last file of each area case goes to A4-31262 (town, cave, castle) or A4-31266 (the overland) */
  private lastAreaFile(st: Mm2State): string | null {
    const t = st.mem.r8(0x167ffe - 31203), h = st.mem.r32(0x167ffe + ([3, 4, 6].includes(t) ? -31266 : -31262)), code = this.assets.exe.code;
    if (h < 0x3c0000 || h >= 0x3c0000 + code.length) return null;
    let s = ''; for (let i = h - 0x3c0000; code[i] && s.length < 16; i++) s += String.fromCharCode(code[i]);
    return /^[a-z0-9]+\.32$/i.test(s) ? s.toLowerCase() : null;
  }

  /** recompose the text screen when the engine or the UI state changed; true when it did */
  update(st: Mm2State): boolean {
    const v = Mm2Engine.view(st);
    this.adapter.sync(v);
    const k = `${st.tick}|${JSON.stringify(this.adapter.ui)}|${v.mode}|${this.openMenu}|${this.pics.size}|${v.mode === 'front' ? '' : this.screenWords(st)?.join(',')}`;
    if (k === this.key && this.scr) return false;
    this.key = k;
    if (v.mode === 'front') {
      const f = frontScreen(st, this.assets.exe);
      this.scr = f.scr; this.blits = f.blits;
      this.text.fill(0);
      paintText(this.text, this.scr, this.assets.font, this.frontPalette(v));
      this.hotspots = [];
      return true;
    }
    if (this.openMenu !== null) this.openMenu = null;
    if (v.mode === 'control') {
      // the control room (game-rules 22.1): the routine replayed onto a text screen; its endgame.32 clips are the picture layer (view.ts)
      const scr = new TextScreen();
      const c = controlPicture(st, scr as unknown as BcTty, exeText(this.assets.exe));
      this.scr = scr; this.blits = c?.blits ?? [];
      this.text.fill(0);
      paintText(this.text, this.scr, this.assets.font, this.assets.pal);
      this.hotspots = [];
      return true;
    }
    this.scr = composeScreen({ m: st.mem, exe: this.assets.exe, v, ui: this.adapter.ui, monsterName: id => st.world.monsterNames[id] ?? '',
      battle: scr => { battlePicture(st, scr as unknown as BcTty, exeText(this.assets.exe)); } });
    this.text.fill(0);
    paintText(this.text, this.scr, this.assets.font, this.screenPalette(st) ?? this.assets.pal);
    this.hotspots = hotspotsFor(v, this.adapter.actions(v), this.assets.exe, st);
    return true;
  }
  /** the composed text screen's rows (the game's own text, read from the user's files at run time; matched or shown, never stored); [] before the first update */
  textRows(): string[] {
    return this.scr ? this.scr.cells.map(row => row.map(c => (c && c.ch >= 0x20 && c.ch < 0x7f ? String.fromCharCode(c.ch) : ' ')).join('')) : [];
  }
  /** what to show in the view window */
  picture(st: Mm2State): 'view' | { picture: number } | 'none' | 'title' | 'create' {
    const v = Mm2Engine.view(st);
    if (v.mode === 'front') return v.front?.screen === 'title' ? 'title' : v.front?.screen === 'create' ? 'create' : 'none';
    if (v.mode === 'control') return 'none';
    const id = v.mode === 'prompt' ? v.prompt?.monsters[0]?.id : v.mode === 'battle' ? v.battle?.monsters[0]?.id : undefined;
    if (id !== undefined) return { picture: st.world.monstersRaw[id * 26 + 0x15] & 0x7f };   // monsters.dat byte 0x15 & 0x7F = the NN.anm picture (data-structure 4)
    return v.gameOver ? 'none' : 'view';
  }
  /** the parsed `.anm` for a picture id (loaded once, asynchronously; null while loading or when missing) */
  anm(picture: number): AnmParsed | null {
    const a = this.anms.get(picture);
    if (a === undefined) {
      this.anms.set(picture, 'loading');
      void this.assets.fetch(`${String(picture).padStart(2, '0')}.anm`).then(b => this.anms.set(picture, b ? parseAnm(b) : null)).catch(() => this.anms.set(picture, null));
      return null;
    }
    return a === 'loading' ? null : a;
  }
  /** the action a key selects now (null = not one of the game's keys in this mode) */
  keyAction(st: Mm2State, code: string): MmAction | null { const v = Mm2Engine.view(st); return actionForKey(this.adapter.actions(v), code); }
  /** run an action (key or click): the engine command to send, or null */
  apply(st: Mm2State, id: string) { return this.adapter.apply(Mm2Engine.view(st), id); }
  /** the hotspot at a screen pixel */
  pick(x: number, y: number): string | null {
    const c = Math.floor(x / 8), r = Math.floor((y - 8) / 8);
    return this.hotspots.find(h => c >= h.c0 && c <= h.c1 && r >= h.r0 && r <= h.r1)?.id ?? null;
  }
  clickAction(st: Mm2State, x: number, y: number): MmAction | null {
    const v = Mm2Engine.view(st);
    if (v.mode === 'front' && v.front?.screen === 'title') return this.menuClick(v, x, y);
    return actionForRegion(this.adapter.actions(v), this.pick(x, y));
  }
  /** the title's menu strip: a click on the bar opens (or closes) a menu, a click on an open menu's item picks it (MENU_H rows of 11 pixels under the bar) */
  menuClick(v: Mm2View, x: number, y: number): MmAction | null {
    if (y < MENU_H) {
      const i = this.menus.findIndex((m, k) => x >= m.x && x < (this.menus[k + 1]?.x ?? m.x + 8 * (m.title.length + 2)));
      this.openMenu = i < 0 || i === this.openMenu ? null : i;
      this.key = '';
      return null;
    }
    const m = this.openMenu !== null ? this.menus[this.openMenu] : null;
    this.openMenu = null; this.key = '';
    if (!m || x < m.x || x >= m.x + m.width) return null;
    const it = m.items[Math.floor((y - MENU_H) / MENU_H)];
    return it ? actionForRegion(this.adapter.actions(v), `action:menu.${it.item}`) : null;
  }
}

/** the clickable cells: the explore options list (each label's leading key picks the action; the four arrow rows are forward, back, left, right in order), the party lines, the panel key */
export function hotspotsFor(v: Mm2View, actions: MmAction[], exe: Mm2Exe, st: Mm2State): Hotspot[] {
  const out: Hotspot[] = [];
  const has = (id: string) => actions.some(a => a.id === id);
  const at = (c0: number, r0: number, c1: number, r1: number, id: string) => { if (has(id)) out.push({ c0, r0, c1, r1, id: `action:${id}` }); };
  if (v.mode === 'explore') {
    const arrows = ['move.forward', 'move.back', 'turn.left', 'turn.right'];
    let arrow = 0;
    for (let k = 2; k < 15; k++) {
      const p = st.mem.r32(0x167ffe - 29722 + 4 * k);
      const first = p >= 0x100000 && p < 0x100000 + exe.code.length ? exe.code[p - 0x100000] : 0;
      const L = String.fromCharCode(first);
      const id = first < 0x20 ? arrows[arrow++] : ({ B: 'bash', R: 'rest', U: 'unlock', C: 'cmd.controls', D: 'cmd.dismiss', E: 'cmd.exchange', Q: 'cmd.quickref', S: 'search', '#': 'view.1' } as Record<string, string>)[L];
      if (id) at(28, k + 1, 38, k + 1, id);
    }
    at(1, 17, 11, 17, 'panel.protect'); at(1, 17, 11, 17, 'panel.options');
    v.party.forEach((_, i) => at(i % 2 ? 20 : 1, 19 + (i >> 1), i % 2 ? 38 : 19, 19 + (i >> 1), `view.${i + 1}`));
  }
  return out;
}

/** where the game draws an encounter's picture (game-rules 26.3, code): the driver's command 0x17 CODE+0x23C8C composes a 96 x 96 box on the view's page at
 * (64, 40) (the view behind it, saved at the load, CODE+0x23C3A; the 84 x 86 base frame as clip 1 at (70, 49), CODE+0x23DF4) and copies the box to the screen at
 * (x, y + 8); the key reader CODE+0x97A2 animates it with (x, y) = (0x40, 0x20), or (0x10, 0x0C) in the battle mode (A4-31154 = 2, CODE+0x97B2). So the box is
 * (64, 40)-(159, 135) at an encounter and (16, 20)-(111, 115) in battle, the picture 6 right and 9 down inside it */
export const MONSTER_BOX = { src: { x: 64, y: 40 }, explore: { x: 64, y: 40 }, battle: { x: 16, y: 20 }, size: 96, inset: { x: 6, y: 9 } } as const;
export const monsterBox = (battle: boolean) => (battle ? MONSTER_BOX.battle : MONSTER_BOX.explore);

/** the frame of the first sequence block at time `ms` (pairs of composed state and delay in ~60 Hz ticks, data-structure 2); which block plays when is open */
export function animFrame(a: AnmParsed, ms: number): number {
  const seq = a.sequences[0];
  if (!seq || seq.length < 2) return 0;
  const pairs: [number, number][] = [];
  for (let i = 0; i + 1 < seq.length; i += 2) pairs.push([seq[i], Math.max(1, seq[i + 1])]);
  const total = pairs.reduce((s, p) => s + p[1], 0);
  let tick = Math.floor(ms / (1000 / 60)) % total;
  for (const [f, d] of pairs) { if (tick < d) return f < a.image.frames.length ? f : 0; tick -= d; }
  return 0;
}
