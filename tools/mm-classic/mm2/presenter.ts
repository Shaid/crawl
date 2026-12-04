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
import { Mm2Engine } from '../../mm2/remake/engine';
import { parseAnm, type AnmParsed } from '../../mm2/anm';
import { decodeImage32, paletteWordsToRGB } from '../../mm2/image32';
import { Mm2Exe } from './exe';
import { parseAmigaFont, type AmigaFont } from './font';
import { Mm2Classic } from './adapter';
import { composeScreen } from './screens';
import { paintText, W, H, type Rgb } from './painter';
import type { TextScreen } from './textscreen';
import { actionForKey, actionForRegion } from '../dispatch';
import type { MmAction } from '../model';

export type FetchData = (name: string) => Promise<Uint8Array | null>;
export const fetchRetail: FetchData = async n => { const r = await fetch(`/data/mm2/amiga/data/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; };

/** the view window (the frame's interior: cells 1-26 x 1-15) on the screen, and where the walker draws the same picture on its own 320 x 200 canvas (ORIGIN_X 8, SKY_Y 8) */
export const VIEW = { x: 8, y: 16, w: 208, h: 120, srcX: 8, srcY: 8 };

export interface Mm2Assets { exe: Mm2Exe; font: AmigaFont; pal: Rgb[]; fetch: FetchData }
export async function loadAssets(fetchData: FetchData = fetchRetail): Promise<Mm2Assets> {
  // the screen palette: the image loader (22C24 command 0x10, CODE+0x23322) reads an image's 32-word palette into A4-1264 and CODE+0x23ED2 loads it; the start-up's
  // last load before the main loop is nwcp.32 (OVL+0x688), after sky.32 (OVL+0x660) -> the pens of the text screen (1 white, 2 red, 8 the popup box, 14 the popup fill)
  const [exe, font, nwcp, sky] = await Promise.all(['mm2', 'fonts/mm2/8', 'nwcp.32', 'sky.32'].map(fetchData));
  if (!exe) throw new Error('mm2 executable not found');
  if (!font) throw new Error('fonts/mm2/8 not found');
  const src = nwcp ?? sky;
  const pal = src ? paletteWordsToRGB(decodeImage32(src).paletteWords) : paletteWordsToRGB([0, 0xfff, 0xe00, 0x775, ...new Array(28).fill(0)]);
  return { exe: new Mm2Exe(exe), font: parseAmigaFont(font), pal, fetch: fetchData };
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
  constructor(assets: Mm2Assets) { this.assets = assets; }

  /** recompose the text screen when the engine or the UI state changed; true when it did */
  update(st: Mm2State): boolean {
    const v = Mm2Engine.view(st);
    this.adapter.sync(v);
    const k = `${st.tick}|${JSON.stringify(this.adapter.ui)}|${v.mode}`;
    if (k === this.key && this.scr) return false;
    this.key = k;
    this.scr = composeScreen({ m: st.mem, exe: this.assets.exe, v, ui: this.adapter.ui, monsterName: id => st.world.monsterNames[id] ?? '' });
    this.text.fill(0);
    paintText(this.text, this.scr, this.assets.font, this.assets.pal);
    this.hotspots = hotspotsFor(v, this.adapter.actions(v), this.assets.exe, st);
    return true;
  }
  /** what to show in the view window */
  picture(st: Mm2State): 'view' | { picture: number } | 'none' {
    const v = Mm2Engine.view(st);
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
  clickAction(st: Mm2State, x: number, y: number): MmAction | null { const v = Mm2Engine.view(st); return actionForRegion(this.adapter.actions(v), this.pick(x, y)); }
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
      const id = first < 0x20 ? arrows[arrow++] : ({ B: 'bash', R: 'rest', U: 'unlock', C: 'todo.controls', D: 'todo.dismiss', E: 'todo.exchange', Q: 'todo.quickref', S: 'todo.search', '#': 'view.1' } as Record<string, string>)[L];
      if (id) at(28, k + 1, 38, k + 1, id);
    }
    at(1, 17, 11, 17, 'panel.protect'); at(1, 17, 11, 17, 'panel.options');
    v.party.forEach((_, i) => at(i % 2 ? 20 : 1, 19 + (i >> 1), i % 2 ? 38 : 19, 19 + (i >> 1), `view.${i + 1}`));
  }
  return out;
}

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
