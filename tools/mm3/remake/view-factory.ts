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
  let last = '', typed = '', asked: Mm3View['ask'] = null;
  return {
    // a typed answer is collected here and sent whole
    key(e) {
      if (asked?.kind !== 'text' || e.ctrl || e.alt || e.meta) return false;
      if (e.type !== 'down') return true;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { ctx.command({ kind: 'type', text: typed }); typed = ''; }
      else if (e.code === 'Escape') { ctx.command({ kind: 'type', text: '' }); typed = ''; }
      else if (e.code === 'Backspace') typed = typed.slice(0, -1);
      else if (e.key?.length === 1 && typed.length < 30) typed += e.key;
      return true;
    },
    render(view) {
      const v = view as Mm3View;
      asked = v.ask;
      // the composer's redraws, played back; how fast the machine ran them is not known
      const step = v.frames.length > 1 ? Math.floor(performance.now() / 200) % v.frames.length : 0;
      const key = `${step}:${JSON.stringify(v)}${typed}`;
      if (key === last) return;
      last = key;
      screen.fill(0);
      if (!v.outdoor) paintView(screen, sheets, { ...v, draws: v.frames[step] ?? v.draws });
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
      const lines = [...v.window, ...(v.ask ? [v.ask.label, ...(v.ask.kind === 'text' ? [`> ${typed}_`] : [])] : [])].flatMap(t => wrap(t, 42));
      if (lines.length) {
        const shown = lines.slice(-9), h = shown.length * 9 + 6;
        c.fillStyle = '#111c';
        c.fillRect(10, 138 - h, 212, h);
        shown.forEach((line, i) => text(line, 13, 141 - h + i * 9, '#eee'));
      }
      v.log.slice(-2).flatMap(t => wrap(t, 62)).slice(-2).forEach((line, i) => text(line, 8, 181 + i * 9, '#cc9'));
    },
    dispose() {},
  };
}

/** words into lines of at most `n` characters */
function wrap(t: string, n: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of t.split(' ')) {
    if (line && line.length + w.length + 1 > n) { out.push(line); line = ''; }
    line = line ? `${line} ${w}` : w;
  }
  return line ? [...out, line] : out;
}
