/** The shell picture: the 3D view at twice its size beside a few lines of our own. Not the game's screen. */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { loadWallSetTreasures, composeTreasureView } from '../view.ts';
import { newWallSlots, paintView, squareAt, WINDOW } from '../../gatewaytothesavagefrontier/view.ts';
import { fromBase64, type State, type View } from './engine.ts';
import { PEN_MARK } from './script.ts';

/** tile blocks of bank 0 (every wall set uses it) */
const UNIVERSAL_BLOCK = 203;
const DIRECTIONS = ['north', '', 'east', '', 'south', '', 'west'];

export function renderView(data: NonNullable<State['data']>, v: View): Uint8ClampedArray<ArrayBuffer> {
  const map = { planes: v.planes, level: v.map };
  const slots = newWallSlots();
  const blocks = [UNIVERSAL_BLOCK, 0, 0, 0];
  for (const [i, set] of (data.sets[v.map] ?? []).entries()) {
    const block = (id: number) => fromBase64(data.walls[id]);
    if (!data.walls[set === 15 ? 32 : set]) continue;
    for (const [id, bank] of loadWallSetTreasures(slots, set, i + 1, block)) blocks[bank] = id;
  }
  const tiles = blocks.map((id) => fromBase64(data.tiles[id] ?? ''));
  const words = data.colours[v.map] ?? {};
  const roofed = squareAt(map, v.x, v.y) >= 0x80;
  const night = data.colourTable[(roofed ? words.roof : words.open) ?? 0] ?? 0;
  const ops = composeTreasureView(
    { map, x: v.x, y: v.y, facing: v.facing, walls: slots.walls, large: slots.large, sky: 0, floor: 8, hour: v.hour },
    { floor: 8, night },
  );
  const indexed = paintView(ops, {
    ref: (tile) => ({ bank: tile >> 8, index: tile & 0xff }),
    tile: (bank, index) => ((index + 1) * 64 <= (tiles[bank]?.length ?? 0) ? tiles[bank].subarray(index * 64, (index + 1) * 64) : undefined),
    sky: (index) => data.skies[index] && { ...data.skies[index], pixels: fromBase64(data.skies[index].pixels) },
  });
  const rgba = new Uint8ClampedArray(WINDOW.width * WINDOW.height * 4);
  indexed.forEach((c, i) => rgba.set([...(data.palette[c] ?? [0, 0, 0]), 255], i * 4));
  return rgba;
}

export function createTreasureView(ctx: ViewContext): ViewSurface {
  const c = ctx.canvas.getContext('2d')!;
  const small = document.createElement('canvas');
  small.width = WINDOW.width;
  small.height = WINDOW.height;
  let last = '';
  return {
    render(view) {
      const v = view as View;
      const data = (ctx.state() as State).data;
      const key = JSON.stringify([v.map, v.x, v.y, v.facing, v.hour, v.message, v.lines, v.picture, v.wait, v.choices, v.party]);
      if (!data || key === last) return;
      last = key;
      small.getContext('2d')!.putImageData(new ImageData(renderView(data, v), WINDOW.width, WINDOW.height), 0, 0);
      c.imageSmoothingEnabled = false;
      c.fillStyle = '#000';
      c.fillRect(0, 0, 320, 200);
      const picture = v.picture === null ? undefined : data.pictures[v.picture];
      if (picture) {
        const pixels = fromBase64(picture.pixels);
        const rgba = new Uint8ClampedArray(picture.width * picture.height * 4);
        pixels.forEach((p, i) => rgba.set([...((picture.palette ?? data.palette)[p] ?? data.palette[p] ?? [0, 0, 0]), p === 0xff ? 0 : 255], i * 4));
        const own = document.createElement('canvas');
        own.width = picture.width;
        own.height = picture.height;
        own.getContext('2d')!.putImageData(new ImageData(rgba, picture.width, picture.height), 0, 0);
        small.getContext('2d')!.drawImage(own, 0, 0);
      }
      c.drawImage(small, 4, 4, WINDOW.width * 1.5, WINDOW.height * 1.5);
      c.fillStyle = '#ccc';
      c.font = '8px monospace';
      c.fillText(`Map ${v.map}  ${v.x},${v.y} ${DIRECTIONS[v.facing]}`, 142, 12);
      c.fillText(`${String(v.hour).padStart(2, '0')}:${String(v.minute).padStart(2, '0')}`, 142, 22);
      // name, armour class and hit points
      v.party.forEach((m, i) => c.fillText(`${m.name.padEnd(15).slice(0, 15)} ${String(m.ac).padStart(3)} ${String(m.hp).padStart(3)}`, 142, 40 + 9 * i));
      v.choices.forEach((l, i) => c.fillText(`${i + 1} ${l.split('').filter((ch) => ch.charCodeAt(0) < PEN_MARK).join('')}`, 142, 120 + 9 * i));
      // the script's text under the picture, in the colours its marks ask for
      const rows: { text: string; pen: number }[][] = [];
      let pen = 10;
      for (const line of v.lines) {
        let row: { text: string; pen: number }[] = [];
        let length = 0;
        for (const word of line.split(' ')) {
          const bare = [...word].filter((ch) => ch.charCodeAt(0) < PEN_MARK).length;
          if (length && length + bare >= 64) { rows.push(row); row = []; length = 0; }
          let text = length ? ' ' : '';
          for (const ch of word) {
            const code = ch.charCodeAt(0);
            if (code < PEN_MARK) { text += ch; continue; }
            if (text) row.push({ text, pen });
            text = '';
            pen = code - PEN_MARK;
          }
          if (text) row.push({ text, pen });
          length += bare + (length ? 1 : 0);
        }
        if (length) rows.push(row);
      }
      rows.slice(-5).forEach((row, i) => {
        let x = 4;
        for (const run of row) {
          c.fillStyle = `rgb(${(data.palette[run.pen] ?? [204, 204, 204]).join(',')})`;
          c.fillText(run.text, x, 148 + 9 * i);
          x += c.measureText(run.text).width;
        }
      });
      c.fillStyle = '#ccc';
      if (v.wait === 'key') c.fillText('Return to go on', 142, 140);
      c.fillText(v.message.slice(0, 66), 4, 196);
      // a picture drawn into the view must not stay for the next one
      last = picture ? '' : last;
      last ||= key;
    },
    dispose() {},
  };
}
