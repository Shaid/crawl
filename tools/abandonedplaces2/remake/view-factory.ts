/**
 * The shell picture: the game's 192 x 135 dungeon view, drawn by the renderer checked against the game
 * (`../amiga/view-model.ts`), inside a panel of the remake's own (names, messages, sheets, the party
 * generator). The game's screen frame, generator pictures and font are not used.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { decodeRes, renderView, resNamesFor, VIEW_H, VIEW_W, type ApTables, type Theme } from '../amiga/view-model.ts';
import type { Ap2Cmd, Ap2LevelJson, Ap2View } from './engine';

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`GET ${url} -> ${r.status}`);
  return r.json() as Promise<T>;
}

/** Words of a message in lines of at most `n` characters. */
export function wrap(message: string, n: number): string[] {
  const lines: string[] = [];
  for (const word of message.split(/\s+/)) {
    if (!word) continue;
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= n) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

export async function createAp2View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const base = `${ctx.assetBase}/walker`;
  const [tables, levels] = await Promise.all([json<ApTables>(`${base}/tables.json`), json<Ap2LevelJson[]>(`${base}/levels.json`)]);
  const themes = new Map<number, { theme: Theme; palette: [number, number, number][] } | null>();
  const load = async (level: number, names: string[]): Promise<void> => {
    themes.set(level, null);
    const theme: Theme = { res: {} };
    await Promise.all(names.map(async (n) => { theme.res[n] = decodeRes(await json(`${base}/res/${n}.json`)); }));
    const palette = await json<[number, number, number][]>(`${base}/pal/set_${String(levels[level]!.set).padStart(2, '0')}.json`);
    themes.set(level, { theme, palette });
  };
  const picture = document.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;

  let plain = true;
  // what a click on the panel does, rebuilt with every picture
  let areas: { x: number; y: number; w: number; h: number; cmd: Ap2Cmd }[] = [];
  const row = (s: string, x: number, y: number, w: number, cmd: Ap2Cmd): void => { text(s, x, y); areas.push({ x, y, w, h: 9, cmd }); };
  const text = (s: string, x: number, y: number, colour = '#ccc'): void => { c.fillStyle = colour; c.fillText(s, x, y); };
  // the generator's name line being typed
  let typing: { who: number; name: string } | null = null;
  return {
    key(e) {
      if (!typing || e.type !== 'down') return false;
      if (e.code === 'Enter' || e.code === 'Escape') { typing = null; return true; }
      if (e.code === 'Backspace') typing.name = typing.name.slice(0, -1);
      else if (e.key && e.key.length === 1 && typing.name.length < 8) typing.name += e.key;
      else return true;
      ctx.command({ kind: 'cgName', who: typing.who, name: typing.name });
      return true;
    },
    pointer(e) {
      if (e.type !== 'down') return;
      const scale = ctx.canvas.width / 320;
      const x = e.x / scale, y = e.y / scale;
      const hit = areas.find((a) => x >= a.x && x < a.x + a.w && y >= a.y && y < a.y + a.h);
      typing = hit?.cmd.kind === 'cgName' ? { who: hit.cmd.who, name: '' } : null;
      if (hit) ctx.command(hit.cmd);
      else if (plain && x >= 4 && x < 4 + VIEW_W && y >= 4 && y < 4 + VIEW_H) ctx.command({ kind: 'viewClick', x: Math.floor(x - 4), y: Math.floor(y - 4) });
    },
    render(view) {
      const v = view as Ap2View;
      const t = themes.get(v.level);
      if (t === undefined) void load(v.level, resNamesFor(v.map)).catch((e) => ctx.setStatus(`level ${v.level}: ${e}`));
      if (!t) return;
      const scale = ctx.canvas.width / 320;
      areas = [];
      plain = v.sheet === null && !v.chest && !v.create;
      c.save();
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.imageSmoothingEnabled = false;
      c.fillStyle = '#111';
      c.fillRect(0, 0, 320, 200);
      c.font = '7px monospace';
      c.textBaseline = 'top';
      if (v.create) {
        text('Make your party  (click a name to type a new one)', 4, 4);
        v.create.forEach((m, who) => {
          const x = 4 + 80 * who;
          row('<', x, 18, 8, { kind: 'cgCycle', who, by: -1 });
          row('>', x + 64, 18, 8, { kind: 'cgCycle', who, by: 1 });
          row(typing?.who === who ? `${typing.name}_` : m.name, x + 10, 18, 52, { kind: 'cgName', who, name: m.name });
          m.abilities.forEach((value, ability) => {
            const y = 34 + 20 * ability;
            text((v.abilityNames[ability] ?? `ability ${ability + 1}`).slice(0, 12), x, y, '#888');
            row(' - ', x, y + 9, 14, { kind: 'cgAdjust', who, ability, by: -1 });
            text(String(value), x + 22, y + 9);
            row(' + ', x + 40, y + 9, 14, { kind: 'cgAdjust', who, ability, by: 1 });
          });
          text(`points ${m.left}`, x, 138, '#fc8');
        });
        row('[ set out ]', 130, 160, 60, { kind: 'cgStart' });
        c.restore();
        return;
      }
      // fire flickers: one bit per fire and frame
      let n = Math.floor(v.frame / 2);
      const px = renderView(v.map, tables, t.theme, v.x, v.y, v.facing, { rnd: () => n++ & 1 });
      const p = picture.getContext('2d')!;
      const img = p.createImageData(VIEW_W, VIEW_H);
      for (let i = 0; i < px.length; i++) {
        const rgb = t.palette[px[i]!] ?? [255, 0, 255];
        img.data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
      }
      p.putImageData(img, 0, 0);
      c.drawImage(picture, 4, 4);
      // in marching order: the first two stand in front; the hands are the strike buttons
      v.order.forEach((i, position) => {
        const m = v.party[i]!, y = 4 + 24 * position;
        text(`${i + 1} ${m.name}`, 204, y, m.hitPoints ? '#ccc' : '#844');
        text(`hp ${m.hitPoints}/${m.maxHitPoints}`, 256, y, '#888');
        ([0, 1] as const).forEach((hand) => row(`[${(m.hands[hand] || 'hand').slice(0, 12)}]`, 204 + 56 * hand, y + 9, 54, { kind: 'strike', position: position as 0, hand }));
      });
      text(`facing ${'NESW'[v.facing]}`, 204, 98, '#888');
      v.log.flatMap((m) => wrap(m, 72)).slice(-6).forEach((line, i) => text(line, 4, 143 + 9 * i));
      if (v.held) text(`holding: ${v.held}`.slice(0, 28), 204, 110, '#fc8');
      if (v.chest) {
        c.fillStyle = '#222';
        c.fillRect(4, 4, VIEW_W, VIEW_H);
        text('Chest', 10, 10);
        v.chest.forEach((name, i) => row(`${i + 1}. ${name || '-'}`, 10, 22 + 10 * i, 180, { kind: 'chestSlot', i }));
        row('close', 10, 92, 60, { kind: 'chestClose' });
      } else if (v.sheet !== null) {
        const m = v.party[v.sheet]!;
        c.fillStyle = '#222';
        c.fillRect(0, 0, 320, 141);
        [m.name, `class ${m.klass}  level ${m.level}`, `hit points ${m.hitPoints}/${m.maxHitPoints}`, `abilities ${m.abilities.join(' ')}`,
          `load ${m.carried}/${m.carryLimit}`].forEach((s, i) => text(s, 4, 4 + 9 * i));
        text('worn (types taken)', 4, 54, '#888');
        v.gear.forEach((g, i) => row(`${g.types}: ${g.name || '-'}`.slice(0, 27), 4, 63 + 9 * i, 108, { kind: 'gear', i }));
        text('carried', 118, 4, '#888');
        v.pack.forEach((name, i) => row((name || '-').slice(0, 22), i < 13 ? 118 : 218, 13 + 9 * (i % 13), 98, { kind: 'pack', i }));
        text(v.held ? `holding: ${v.held}` : '', 118, 132, '#fc8');
      }
      c.restore();
    },
    dispose() { /* nothing added to the page */ },
  };
}
