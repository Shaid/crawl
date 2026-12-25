/**
 * The shell picture: the game's own play screen, character sheet and carried places, composed from the
 * user's art by `../amiga/screen.ts` and `sheet-screen.ts` (checked pixel for pixel against the game's
 * drawing routines), with the dungeon view of `view-model.ts` in its window.
 *
 * The remake's own, not the game's: the chest and party generator panels (the game's are not ported), where
 * messages are written, the leader's frame (a line blit, read from the code) and what a click does where
 * the game's handler is not ported (the hands strike with either button). The movement pad's rectangles are
 * the game's (main 0x149A8); which button does what is taken from their positions.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { decodeRes, renderView, resNamesFor, VIEW_H, VIEW_W, type ApTables, type Theme } from '../amiga/view-model.ts';
import { composeScreen, drawText, H, HAND, packPlace, PORTRAIT, textWidth, unpackArt, W, type ScreenArt } from '../amiga/screen.ts';
import { composeSheet, SHEET_H, SHEET_W, WORN } from '../amiga/sheet-screen.ts';
import type { Ap2Cmd, Ap2EngineJson, Ap2LevelJson, Ap2View } from './engine';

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

interface Area { x: number; y: number; w: number; h: number; cmd: Ap2Cmd }

/** The movement pad's six buttons (main 0x149A8..0x149D7) in the list's order. */
const PAD: [number, number, Ap2Cmd][] = [
  [215, 137, { kind: 'turn', by: -1 }], [244, 137, { kind: 'turn', by: 1 }], [230, 137, { kind: 'move', rel: 0 }],
  [215, 152, { kind: 'move', rel: 3 }], [244, 152, { kind: 'move', rel: 1 }], [230, 152, { kind: 'move', rel: 2 }],
];

export async function createAp2View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const base = `${ctx.assetBase}/walker`;
  const [tables, levels, engine] = await Promise.all([json<ApTables>(`${base}/tables.json`), json<Ap2LevelJson[]>(`${base}/levels.json`), json<Ap2EngineJson>(`${ctx.assetBase}/engine/engine.json`)]);
  const art: ScreenArt = unpackArt(engine.art);
  const messages = engine.messages[0]!;
  const main = new Uint8Array(0x15020);
  for (const r of engine.main) main.set(Uint8Array.from(atob(r.b64), (ch) => ch.charCodeAt(0)), 0x20 + r.at);
  const themes = new Map<number, { theme: Theme; palette: [number, number, number][] } | null>();
  const load = async (level: number, names: string[]): Promise<void> => {
    themes.set(level, null);
    const theme: Theme = { res: {} };
    await Promise.all(names.map(async (n) => { theme.res[n] = decodeRes(await json(`${base}/res/${n}.json`)); }));
    const palette = await json<[number, number, number][]>(`${base}/pal/set_${String(levels[level]!.set).padStart(2, '0')}.json`);
    themes.set(level, { theme, palette });
  };
  const picture = document.createElement('canvas');
  picture.width = W;
  picture.height = H;

  // what a click does, rebuilt with every picture
  let areas: Area[] = [];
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
      const scale = ctx.canvas.width / W;
      const x = Math.floor(e.x / scale), y = Math.floor(e.y / scale);
      const hit = areas.find((a) => x >= a.x && x < a.x + a.w && y >= a.y && y < a.y + a.h);
      typing = hit?.cmd.kind === 'cgName' ? { who: hit.cmd.who, name: '' } : null;
      if (hit) ctx.command(hit.cmd.kind === 'viewClick' ? { kind: 'viewClick', x: x - hit.x, y: y - hit.y } : hit.cmd);
    },
    render(view) {
      const v = view as Ap2View;
      const t = themes.get(v.level);
      if (t === undefined) void load(v.level, resNamesFor(v.map)).catch((e) => ctx.setStatus(`level ${v.level}: ${e}`));
      if (!t) return;
      areas = [];
      const area = (x: number, y: number, w: number, h: number, cmd: Ap2Cmd): void => { areas.push({ x, y, w, h, cmd }); };
      let px: Uint8Array;
      const text = (s: string, x: number, y: number, ink?: number): void => drawText(px, art.font, s, x, y, ink);
      const row = (s: string, x: number, y: number, w: number, cmd: Ap2Cmd, ink?: number): void => { text(s, x, y, ink); area(x, y, w, 11, cmd); };
      const box = (x: number, y: number, w: number, h: number): void => { for (let j = 0; j < h; j++) px.fill(0, (y + j) * W + x, (y + j) * W + x + w); };

      if (v.create) {
        px = new Uint8Array(W * H);
        text('Make your party (click a name to type)', 4, 4);
        v.create.forEach((m, who) => {
          const x = 4 + 80 * who;
          row('<', x, 18, 8, { kind: 'cgCycle', who, by: -1 });
          row('>', x + 68, 18, 8, { kind: 'cgCycle', who, by: 1 });
          row(typing?.who === who ? `${typing.name}-` : m.name, x + 10, 18, 56, { kind: 'cgName', who, name: m.name });
          m.abilities.forEach((value, ability) => {
            const y = 34 + 21 * ability;
            text((v.abilityNames[ability] ?? `ability ${ability + 1}`).slice(0, 11), x, y, 0x19);
            row('-', x, y + 10, 14, { kind: 'cgAdjust', who, ability, by: -1 });
            text(String(value), x + 22, y + 10);
            row('+', x + 44, y + 10, 14, { kind: 'cgAdjust', who, ability, by: 1 });
          });
          text(`points ${m.left}`, x, 142, 0x17);
        });
        row('[ set out ]', 130, 164, 60, { kind: 'cgStart' });
      } else {
        const sheet = v.sheet, position = sheet === null ? -1 : v.order.indexOf(sheet);
        px = composeScreen(art, { members: v.members, leader: position, facing: v.facing, pack: sheet === null ? null : v.packIcons });
        // the view in its window
        let n = Math.floor(v.frame / 2);
        // fire flickers: one bit per fire and frame
        const scene = renderView(v.map, tables, t.theme, v.x, v.y, v.facing, { rnd: () => n++ & 1 });
        for (let y = 0; y < VIEW_H; y++) px.set(scene.subarray(y * VIEW_W, (y + 1) * VIEW_W), y * W);
        for (const [x, y, cmd] of PAD) area(x, y, 14, 14, cmd);
        v.order.forEach((who, p) => {
          area(PORTRAIT[p]![0], PORTRAIT[p]![1], 32, 24, { kind: 'sheet', char: who });
          for (const hand of [0, 1] as const) area(HAND[2 * p + hand]![0], HAND[2 * p + hand]![1], 16, 16, { kind: 'strike', position: p as 0, hand });
        });
        if (v.chest) {
          box(0, 0, VIEW_W, VIEW_H);
          text('Chest', 6, 6);
          v.chest.forEach((name, i) => row(`${i + 1}. ${name || '-'}`, 6, 22 + 12 * i, 180, { kind: 'chestSlot', i }));
          row('[ close ]', 6, 108, 60, { kind: 'chestClose' });
        } else if (sheet !== null && v.record) {
          const worn: { icon: number | null }[] = v.wornIcons.map((icon) => ({ icon }));
          const cover = composeSheet(art, messages, main, { record: v.record, worn });
          for (let y = 0; y < SHEET_H; y++) px.set(cover.subarray(y * SHEET_W, (y + 1) * SHEET_W), y * W);
          v.wornAt.forEach((slot, i) => { if (slot >= 0) area(WORN[slot]![0], WORN[slot]![1], 16, 16, { kind: 'gear', i }); });
          for (let i = 0; i < v.packIcons.length; i++) area(...packPlace(i), 16, 16, { kind: 'pack', i });
          area(180, 123, 10, 10, { kind: 'sheet', char: null });
        } else area(0, 0, VIEW_W, VIEW_H, { kind: 'viewClick', x: 0, y: 0 });
        // the newest message along the bottom, and what is on the pointer
        const last = v.log[v.log.length - 1];
        if (v.dead || last) {
          const s = v.dead ? 'The party is dead.' : last!;
          const lines = wrap(s, 60);
          text(lines[0]! + (lines.length > 1 ? ' ...' : ''), 2, 188);
          if (lines.length > 1 && sheet === null) {
            // a long text on the right panel
            wrap(s, 17).slice(0, 11).forEach((line, i) => text(line, 200, 8 + 11 * i));
          }
        }
        if (v.held) text(v.held.slice(0, 20), W - 2 - textWidth(art.font, v.held.slice(0, 20)), 176, 0x17);
      }

      const p = picture.getContext('2d')!;
      const img = p.createImageData(W, H);
      for (let i = 0; i < px.length; i++) {
        const rgb = t.palette[px[i]!] ?? [255, 0, 255];
        img.data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
      }
      p.putImageData(img, 0, 0);
      c.save();
      c.imageSmoothingEnabled = false;
      c.drawImage(picture, 0, 0, ctx.canvas.width, ctx.canvas.height);
      c.restore();
    },
    dispose() { /* nothing added to the page */ },
  };
}
