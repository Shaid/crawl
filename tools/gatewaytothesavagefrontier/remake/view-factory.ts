/**
 * The shell picture, laid out our own way: the game's 88x88 view (or the picture
 * a script shows) at twice its size, the party beside it, the text window and
 * whatever is being asked below. The page's own font, not the game's.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { LevelView, type ViewData } from '../level-view.ts';
import { fromBase64, type GameJson, type PictureJson } from './data.ts';
import type { Cmd, State, View } from './engine.ts';
import { choices, keyWhileWaiting, prompt, wrap } from './screen.ts';

const PANE = { x: 8, y: 8, size: 176 };
const TEXT = { x: 8, y: 196, line: 11, columns: 50, rows: 5 };

export async function createGatewayView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const small = document.createElement('canvas');
  const world = (ctx.state() as State).world;
  const data: ViewData = world.game.view;
  const json: GameJson = world.game.json;
  const view3d = new LevelView(data);
  let typed = '';
  let now: View | null = null;
  let last = '';
  /** clickable lines: top, left, right, choice */
  let spots: { y: number; x0: number; x1: number; index: number }[] = [];

  const blit = (rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, x: number, y: number, scale: number) => {
    small.width = w;
    small.height = h;
    small.getContext('2d')!.putImageData(new ImageData(rgba, w, h), 0, 0);
    c.drawImage(small, x, y, w * scale, h * scale);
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
    const width = Math.max(...found.map((p) => p.width));
    const height = found.reduce((n, p) => n + p.height, 0);
    const scale = Math.min(PANE.size / width, PANE.size / height);
    let y = PANE.y;
    for (const p of found) {
      blit(colours(p), p.width, p.height, PANE.x, y, scale);
      y += p.height * scale;
    }
    return true;
  };

  const scene = (v: View) => {
    if (v.map === null || !v.planes) return;
    const [slot1, slot2, slot3] = v.walls.map((w) => w ?? undefined);
    const rgba = view3d.render(v.map, v.x, v.y, v.facing, { slot1, slot2, slot3 }, v.hour, { planes: v.planes, script: v.block, words: v.words });
    if (rgba) blit(rgba, 88, 88, PANE.x, PANE.y, 2);
  };

  const draw = (v: View) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    c.imageSmoothingEnabled = false;
    if (!picture(v)) scene(v);
    c.textBaseline = 'top';
    c.font = '9px monospace';
    c.fillStyle = '#8cf';
    c.fillText('name            hp', 194, PANE.y);
    v.party.forEach((m, i) => {
      c.fillStyle = i === v.current ? '#ff8' : '#ddd';
      c.fillText(`${m.name.slice(0, 15).padEnd(15)} ${m.hp}`, 194, PANE.y + 12 + i * 11);
    });
    c.fillStyle = '#ddd';
    const lines = v.lines.flatMap((l) => wrap(l, TEXT.columns)).slice(-TEXT.rows);
    lines.forEach((l, i) => c.fillText(l, TEXT.x, TEXT.y + i * TEXT.line));
    let y = TEXT.y + TEXT.rows * TEXT.line + 4;
    c.fillStyle = '#8f8';
    for (const l of wrap(prompt(v.wait, typed), TEXT.columns)) {
      c.fillText(l, TEXT.x, y);
      y += TEXT.line;
    }
    spots = [];
    let x = TEXT.x;
    choices(v.wait).forEach((choice, index) => {
      const label = `${index + 1} ${choice.label}`;
      const w = c.measureText(label).width;
      if (x + w > 312) {
        x = TEXT.x;
        y += TEXT.line;
      }
      c.fillStyle = '#ff8';
      c.fillText(label, x, y);
      spots.push({ y, x0: x, x1: x + w, index });
      x += w + 14;
    });
  };

  const send = (cmd: Cmd) => {
    typed = '';
    ctx.command(cmd);
  };

  return {
    render(view) {
      now = view as View;
      const v = now;
      const key = JSON.stringify([v.block, v.map, v.x, v.y, v.facing, v.walls, v.words, v.hour, v.picture, v.lines, v.wait, v.party, v.current, typed])
        + (v.planes ? v.planes.subarray(0x300).join('') : '');
      if (key === last) return;
      last = key;
      draw(v);
    },
    key(e) {
      // while something is asked, every plain key belongs to the question
      if (!now?.wait || e.ctrl || e.meta || e.alt) return false;
      if (e.type === 'up') return true;
      const result = keyWhileWaiting(now.wait, e.key ?? '', typed);
      if (e.repeat && result.cmd) return true;
      typed = result.typed;
      if (result.cmd) send(result.cmd);
      return true;
    },
    pointer(e) {
      if (e.type !== 'down' || !now?.wait) return;
      const hit = spots.find((s) => e.y >= s.y && e.y < s.y + TEXT.line && e.x >= s.x0 && e.x < s.x1);
      if (hit) send({ kind: 'choose', index: hit.index });
      else if (now.wait.kind === 'key' || now.wait.kind === 'stub') send({ kind: 'key' });
    },
    dispose() { /* nothing added to the page */ },
  };
}
