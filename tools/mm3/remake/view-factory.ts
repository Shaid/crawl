/** The shell picture: the program's view draw list in its window, and the remake's own panel beside and under it. */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { paintView, type SheetsJson } from './draw';
import type { Mm3View } from './engine';

export async function createMm3View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const r = await fetch(`${ctx.assetBase}/sheets.json`);
  if (!r.ok) throw new Error(`sheets.json: ${r.status}; run \`npm run mm3:extract\``);
  const sheets = await r.json() as SheetsJson;
  const screen = new Uint8Array(320 * 200), image = c.createImageData(320, 200);
  let last = '';
  return {
    render(view) {
      const v = view as Mm3View;
      const key = JSON.stringify(v);
      if (key === last) return;
      last = key;
      screen.fill(0);
      if (!v.outdoor) paintView(screen, sheets, v);
      for (let i = 0; i < screen.length; i++) image.data.set([...(sheets.palette[screen[i]!] ?? [0, 0, 0]), 255], i * 4);
      c.putImageData(image, 0, 0);
      c.textBaseline = 'top';
      c.font = '8px monospace';
      const text = (t: string, x: number, y: number, colour = '#ddd') => { c.fillStyle = colour; c.fillText(t, x, y); };
      if (v.outdoor) text('The outdoor view is not in the remake yet.', 12, 66);
      else if (v.dark) text('It is dark.', 88, 66);
      text(`Map ${v.map}  ${v.x},${v.y}  ${['North', 'South', 'East', 'West'][v.facing]}`, 232, 10);
      text(`Day ${v.day}  Year ${v.year}`, 232, 20);
      text(`${String(Math.floor(v.minutes / 60)).padStart(2, '0')}:${String(v.minutes % 60).padStart(2, '0')}`, 232, 30);
      v.party.forEach((m, i) => {
        const x = 8 + (i % 4) * 78, y = 144 + Math.floor(i / 4) * 18;
        text(`${i + 1} ${m.name.slice(0, 14)}`, x, y, m.dead ? '#a55' : '#ddd');
        text(`${m.hp} hp  ${m.sp} sp`, x + 8, y + 8, '#9a9');
      });
      v.log.slice(-2).forEach((line, i) => text(line.slice(0, 62), 8, 181 + i * 9, '#cc9'));
    },
    dispose() {},
  };
}
