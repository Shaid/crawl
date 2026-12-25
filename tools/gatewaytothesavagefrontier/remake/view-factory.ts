/**
 * The shell picture at the game's own size: the screen of game-screen.ts (the
 * game's frame and font) with the 3D view, or the picture a script shows, in it.
 */
import { combatColours, shown } from '../palette.ts';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { LevelView, type ViewData } from '../level-view.ts';
import { fromBase64, type GameJson, type PictureJson } from './data.ts';
import { keptRoster, type Cmd, type State, type View } from './engine.ts';
import { composeScreen, SCREEN, WINDOW, type ScreenArt, type Spot } from './game-screen.ts';
import { keyWhileWaiting } from './screen.ts';
import { GatewaySound } from './sound.ts';
import type { Ev } from './engine.ts';

export async function createGatewayView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const small = document.createElement('canvas');
  const world = (ctx.state() as State).world;
  const data: ViewData = world.game.view;
  const json: GameJson = world.game.json;
  const view3d = new LevelView(data);
  const sound = new GatewaySound(json.sounds, ctx.audio ?? null);
  const indexed = (set: Record<string, PictureJson>) => Object.fromEntries(Object.entries(set).map(([k, p]) => [k, { width: p.width, height: p.height, pixels: fromBase64(p.pixels) }]));
  const exeData = fromBase64(json.exeData);
  const art: ScreenArt = {
    tiles: fromBase64(json.screen.tiles), font: fromBase64(json.screen.font),
    ending: json.ending, pictures: indexed(json.pictures.big),
    combat: { ground: indexed(json.combat.ground), monsters: indexed(json.combat.monsters), heads: indexed(json.combat.heads), bodies: indexed(json.combat.bodies) },
  };
  // made characters are kept for the title, so that a new game has them
  const kept = ctx.store?.get('roster');
  if (kept) ctx.command({ kind: 'roster', data: kept });
  let stamp = (ctx.state() as State).rosterStamp;
  let typed = '';
  /** the title's song has been asked for, and not yet stopped */
  let title: 'due' | 'playing' | 'done' = 'due';
  let now: View | null = null;
  let last = '';
  /** clickable lines of the screen last drawn */
  let spots: Spot[] = [];

  const blit = (rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, x: number, y: number) => {
    small.width = w;
    small.height = h;
    small.getContext('2d')!.putImageData(new ImageData(rgba, w, h), 0, 0);
    c.drawImage(small, x, y);
  };

  const colours = (p: PictureJson) => {
    const pixels = fromBase64(p.pixels);
    const rgba = new Uint8ClampedArray(p.width * p.height * 4);
    pixels.forEach((v, i) => {
      if (v === 0xff) return;
      const [r, g, b] = p.palette?.[v] ?? data.palette[v] ?? [0, 0, 0];
      rgba.set([r, g, b, 255], i * 4);
    });
    return rgba;
  };

  const picture = (v: View): boolean => {
    const want = v.picture;
    if (!want) return false;
    const parts = want.kind === 'head' ? [json.pictures.head[want.head], json.pictures.body[want.id]]
      : [json.pictures[want.kind][want.id]];
    const found = parts.filter(Boolean);
    if (!found.length) return false;
    // small pictures stand in the view's window; the large ones start at the frame's inner corner
    const big = want.kind === 'big';
    let y = big ? 8 : WINDOW.y;
    for (const p of found) {
      blit(colours(p), p.width, p.height, big ? Math.max(0, (SCREEN.width - p.width) >> 1) : WINDOW.x, y);
      y += p.height;
    }
    return true;
  };

  const scene = (v: View) => {
    if (v.map === null || !v.planes) return;
    const [slot1, slot2, slot3] = v.walls.map((w) => w ?? undefined);
    const rgba = view3d.render(v.map, v.x, v.y, v.facing, { slot1, slot2, slot3 }, v.hour, { planes: v.planes, script: v.block, words: v.words, outdoor: v.outdoor });
    if (rgba) blit(rgba, 88, 88, WINDOW.x, WINDOW.y);
  };

  const draw = (v: View) => {
    const screen = composeScreen(art, v, typed);
    spots = screen.spots;
    const rgba = new Uint8ClampedArray(SCREEN.width * SCREEN.height * 4);
    // the combat screen has its own palette (screen mode 0)
    const palette = v.wait?.kind === 'ending' ? json.ending.palette : v.fight ? shown(combatColours(exeData, v.fight)) : data.palette;
    screen.pixels.forEach((colour, i) => {
      const [r, g, b] = palette[colour] ?? [0, 0, 0];
      rgba.set([r, g, b, 255], i * 4);
    });
    c.imageSmoothingEnabled = false;
    c.putImageData(new ImageData(rgba, SCREEN.width, SCREEN.height), 0, 0);
    if (screen.window && !picture(v)) scene(v);
  };

  const send = (cmd: Cmd) => {
    typed = '';
    ctx.command(cmd);
  };

  return {
    render(view, frame) {
      for (const e of (frame?.events ?? []) as Ev[]) if (e.type === 'sound') sound.call(e.n, e.after);
      now = view as View;
      const state = ctx.state() as State;
      if (state.rosterStamp !== stamp) {
        stamp = state.rosterStamp;
        ctx.store?.set('roster', keptRoster(state));
      }
      const v = now;
      // the game's title song (0x2ED3E): over the first choice of a new game; ours to stop it there
      const starting = state.wait?.kind === 'make' && state.wait.page === 'start';
      if (title === 'due' && starting && ctx.audio?.unlocked) { sound.call(13); title = 'playing'; }
      else if (title === 'playing' && !starting) { sound.call(0xff); title = 'done'; }
      const key = JSON.stringify([v.block, v.map, v.x, v.y, v.facing, v.walls, v.words, v.hour, v.picture, v.lines, v.wait, v.party, v.current, v.sheet, v.fight, typed])
        + (v.planes ? v.planes.subarray(0x300).join('') : '');
      if (key === last) return;
      last = key;
      draw(v);
    },
    key(e) {
      // Ctrl+S: the game's own sound switch, in every one of its key waits
      if (e.ctrl && e.code === 'KeyS') {
        if (e.type === 'down' && !e.repeat) sound.toggle();
        return true;
      }
      // while something is asked, every plain key belongs to the question
      if (!now?.wait || e.ctrl || e.meta || e.alt) return false;
      if (e.type === 'up') return true;
      const s = now.sheet;
      if (s && s.page !== 'sheet' && s.items.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const n = s.items.length;
        send({ kind: 'select', index: (s.selected + (e.key === 'ArrowUp' ? n - 1 : 1)) % n });
        return true;
      }
      const result = keyWhileWaiting(now.wait, e.key ?? '', typed);
      if (e.repeat && result.cmd) return true;
      typed = result.typed;
      if (result.cmd) send(result.cmd);
      return true;
    },
    pointer(e) {
      if (e.type !== 'down' || !now?.wait) return;
      const hit = spots.find((s) => e.y >= s.y && e.y < s.y + 8 && e.x >= s.x0 && e.x < s.x1);
      if (hit) send(hit.pick);
      else if (now.wait.kind === 'key' || now.wait.kind === 'stub' || now.wait.kind === 'ending') send({ kind: 'key' });
    },
    dispose() { sound.stop(); },
  };
}
