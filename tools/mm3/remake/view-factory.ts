/** the program's dispatcher codes behind the letters of a fight */
/** the keys of a command's screens, as the codes the program reads */
function screenKey(kind: string, code: string): number | null {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1];
  const enter = code === 'Enter' || code === 'NumpadEnter';
  if (code === 'Escape') return 27;
  const member = /^F([1-8])$/.exec(code)?.[1];
  if (kind === 'items') {
    // Y and N answer the throw-away question; digits pick a row, F1-F8 a member
    const keys: Record<string, number> = { KeyE: 69, KeyR: 82, KeyU: 85, KeyD: 68, KeyY: 89, KeyN: 78, PageUp: 242, PageDown: 243, Space: 13 };
    return member ? 200 + Number(member) : digit && digit !== '0' ? 48 + Number(digit) : enter ? 13 : keys[code] ?? null;
  }
  if (kind === 'page') return member ? 200 + Number(member) : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : code === 'KeyI' ? 73 : null;
  if (kind === 'number') return digit !== undefined ? 48 + Number(digit) : enter ? 13 : null;
  if (kind === 'message') return enter || code === 'Space' ? 13 : null;
  if (kind === 'spell') return member ? 200 + Number(member) : digit && digit >= '1' && digit <= '8' ? 200 + Number(digit) : code === 'KeyC' ? 67 : code === 'KeyN' ? 78 : null;
  if (kind === 'book') return digit !== undefined ? 48 + Number(digit) : enter ? 13 : code === 'ArrowUp' ? 0 : code === 'ArrowDown' ? 1 : code === 'PageUp' ? 222 : code === 'PageDown' ? 223 : null;
  if (kind === 'member') return digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : null;
  if (kind === 'element') return ({ KeyF: 70, KeyE: 69, KeyC: 67, KeyA: 65 } as Record<string, number>)[code] ?? null;
  return code === 'KeyN' ? 78 : enter ? 13 : digit && digit !== '9' && digit !== '0' ? 200 + Number(digit) : null;
}
const FIGHT_KEYS: Record<string, number> = { KeyF: 70, KeyA: 65, KeyB: 66, KeyR: 82, KeyC: 67, KeyU: 85, KeyO: 79, KeyI: 73, Digit1: 49, Digit2: 50, Digit3: 51 };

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
  let last = '', typed = '', asked: Mm3View['ask'] = null, fighting = false, screenOpen: string | null = null;
  let flashed = '', flashAt = 0;
  return {
    // a typed answer is collected here and sent whole
    key(e) {
      if (e.ctrl || e.alt || e.meta) return false;
      // in a fight the letters are commands, not steps
      // a command's screen takes every key, so none of them walks or turns
      if (!asked && screenOpen) {
        const code = screenKey(screenOpen, e.code);
        if (e.type === 'down' && code !== null) ctx.command({ kind: 'fight', code });
        return true;
      }
      if (fighting && !asked && e.code in FIGHT_KEYS) {
        if (e.type === 'down') ctx.command({ kind: 'fight', code: FIGHT_KEYS[e.code]! });
        return true;
      }
      // out of a fight: C casts, F1-F8 or 1-8 open a member's page
      if (!fighting && !asked) {
        const n = /^(?:F|Digit)([1-8])$/.exec(e.code)?.[1];
        if (e.code === 'KeyC' || e.code === 'KeyR' || n) {
          if (e.type === 'down') ctx.command({ kind: 'fight', code: n ? 200 + Number(n) : e.code === 'KeyR' ? 82 : 67 });
          return true;
        }
      }
      if (asked?.kind === 'shop') {
        // the item screen's keys, and the letters of the shelves and the deals
        const letter = /^Key([WAMSFI])$/.exec(e.code)?.[1];
        // the guild's spell list also takes 0 for the tenth row and the arrows
        const extra = e.code === 'Digit0' ? 48 : e.code === 'ArrowUp' ? 0 : e.code === 'ArrowDown' ? 1 : null;
        const code = letter ? letter.charCodeAt(0) : extra ?? screenKey('items', e.code) ?? (e.code === 'Enter' ? 13 : null);
        if (e.type === 'down' && code !== null) ctx.command({ kind: 'fight', code });
        return true;
      }
      if (asked?.kind === 'svc') {
        const n = /^(?:F|Digit|Numpad)([1-8])$/.exec(e.code)?.[1], letter = /^Key([A-Z])$/.exec(e.code)?.[1];
        const code = n ? 200 + Number(n) : e.code === 'Escape' ? 27 : letter ? letter.charCodeAt(0) : e.code === 'Space' || e.code === 'Enter' ? 32 : null;
        if (e.type === 'down' && code !== null) ctx.command({ kind: 'fight', code });
        return true;
      }
      if (asked?.kind !== 'text') return false;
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
      fighting = v.fight !== null;
      screenOpen = v.screen?.kind ?? null;
      // the composer's redraws, played back; how fast the machine ran them is not known
      // a hit or miss shows once, ahead of the loop
      const hit = JSON.stringify(v.flash);
      if (hit !== flashed) { flashed = hit; flashAt = performance.now(); }
      const early = Math.floor((performance.now() - flashAt) / 200);
      const showing = early < v.flash.length ? v.flash[early]! : null;
      const step = v.frames.length > 1 ? Math.floor(performance.now() / 200) % v.frames.length : 0;
      const key = `${showing ? `f${early}` : step}:${JSON.stringify(v)}${typed}`;
      if (key === last) return;
      last = key;
      screen.fill(0);
      if (!v.outdoor) paintView(screen, sheets, { ...v, draws: showing ?? v.frames[step] ?? v.draws });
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
      // the engaged monsters, lettered; the colour of a name is its health, the arrow whom a blow goes to
      v.fight?.foes.forEach((f, i) => {
        if (f) text(`${v.fight!.target === i ? '>' : ' '}${i + 1} ${f.name.slice(0, 13)}`, 232, 48 + i * 10, { full: '#eee', hurt: '#dc4', low: '#e55' }[f.health]);
      });
      const menu = v.screen?.lines;
      if (menu) {
        c.fillStyle = '#111e';
        c.fillRect(10, 134 - menu.length * 9, 212, menu.length * 9 + 6);
        menu.forEach((line, i) => text(line, 13, 137 - (menu.length - i) * 9, '#eef'));
      }
      if (v.fight) ['A attack', 'F quick', 'B block', 'R run', 'C cast', 'O quick act', '1-3 target'].forEach((t, i) => text(t, 238, 84 + i * 8, '#99a'));
      if (v.lost) { c.fillStyle = '#111d'; c.fillRect(44, 62, 132, 16); text('The party has fallen.', 54, 66, '#f77'); }
      v.party.forEach((m, i) => {
        const x = 8 + (i % 4) * 78, y = 144 + Math.floor(i / 4) * 18;
        text(`${v.fight?.actor === i ? '*' : i + 1} ${m.name.slice(0, 14)}`, x, y, v.fight?.actor === i ? '#ff6' : m.dead ? '#a55' : '#ddd');
        text(m.condition ? `${m.hp} hp ${m.condition}` : `${m.hp} hp  ${m.sp} sp`, x + 8, y + 8, m.condition ? '#c97' : '#9a9');
      });
      const lines = [...v.window, ...(v.ask && v.ask.kind !== 'svc' && v.ask.kind !== 'shop' ? [v.ask.label, ...(v.ask.kind === 'text' ? [`> ${typed}_`] : [])] : [])].flatMap(t => wrap(t, 42));
      if (lines.length) {
        const shown = lines.slice(-14), h = shown.length * 9 + 6;
        c.fillStyle = '#111c';
        c.fillRect(10, 138 - h, 212, h);
        shown.forEach((line, i) => text(line, 13, 141 - h + i * 9, '#eee'));
      }
      v.log.slice(-4).flatMap(t => wrap(t, 62)).slice(-2).forEach((line, i) => text(line, 8, 181 + i * 9, '#cc9'));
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
