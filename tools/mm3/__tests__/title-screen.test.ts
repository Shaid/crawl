/** The title and the lost party's scene on the user's files: played through, and looked at when `MM3_TITLE_DUMP` is set. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeMm3Engine, viewOf, type Mm3State, type WorldJson } from '../remake/engine';
import { FilmPlayer } from '../remake/film';
import { TitleScreen, titleData } from '../remake/title';
import { dataHunkOf } from '../remake/data-hunk';
import { loadFont } from '../remake/font';
import type { ScreenJson } from '../remake/draw';
import { fileSetFromMap } from '../../remake/engine';
import { g } from '../rules-mem';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && ['world.json', 'sheets.json', 'film.json'].every(f => existsSync(`${ASSETS}/${f}`));
const dump = process.env.MM3_TITLE_DUMP;

describe.skipIf(!present)('mm3 remake: the title and a lost party', () => {
  const json = <T>(f: string) => JSON.parse(readFileSync(`${ASSETS}/${f}`, 'utf8')) as T;
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
  const setup = () => {
    const sheets = json<ScreenJson>('sheets.json');
    const files = new Map(Object.entries(json<{ files: Record<string, string> }>('film.json').files).map(([k, v]) => [k, bytes(v)]));
    return { exe: new Uint8Array(readFileSync(EXE)), files, tables: bytes(sheets.tables), large: loadFont(sheets.fonts['9']), small: loadFont(sheets.fonts['8']), sheets };
  };
  const shot = (name: string, screen: Uint8Array, colours: number[][]) => {
    if (!dump) return;
    const out = Buffer.alloc(64000 * 3);
    for (let i = 0; i < 64000; i++) out.set(colours[screen[i]!] ?? [0, 0, 0], 3 * i);
    writeFileSync(`${dump}/${name}.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), out]));
  };

  const open = (saves: string[]) => {
    const got = { created: [] as string[], loaded: [] as string[] };
    const t = new TitleScreen({ ...setup(), saves: () => saves.map(name => ({ name, level: 3 })), create: n => got.created.push(n), load: n => got.loaded.push(n), song: () => {} });
    const screen = new Uint8Array(64000);
    const look = (name: string) => { t.advance(200); t.paint(screen); shot(name, screen, t.colours); return screen.slice(); };
    return { t, got, look };
  };

  it('picture, notice, menu; a new game is named', () => {
    const { t, got, look } = open([]);
    expect(t.stage).toBe('picture');
    const picture = look('title-picture');
    expect(new Set(picture).size).toBeGreaterThan(4);
    t.press('Space', ' ');
    expect(t.stage).toBe('notice');
    look('title-notice');
    t.press('Space', ' ');
    expect(t.stage).toBe('menu');
    const menu = look('title-menu');
    expect(menu).not.toEqual(picture);
    t.press('KeyX', 'x');
    expect(t.stage).toBe('menu');
    // the first button by mouse
    const [x, y] = titleData(setup().exe).areas[0]!;
    t.click(x + 1, y + 1);
    expect(t.stage).toBe('name');
    t.press('Escape', undefined);
    expect(t.stage).toBe('menu');
    t.press('KeyS', 's');
    for (const ch of 'ab') t.press(`Key${ch}`, ch);
    look('title-name');
    t.press('Enter', undefined);
    expect(got.created).toEqual(['ab']);
    expect(t.end).toBe('new');
  });

  it('loading: none, one, several', () => {
    const past = (t: TitleScreen) => { t.press('Space', ' '); t.press('Space', ' '); };
    const none = open([]);
    past(none.t);
    none.t.press('KeyL', 'l');
    expect(none.t.stage).toBe('message');
    none.look('title-nosave');
    none.t.press('Space', ' ');
    expect(none.t.stage).toBe('menu');
    const one = open(['only']);
    past(one.t);
    one.t.press('KeyL', 'l');
    expect([one.got.loaded, one.t.end]).toEqual([['only'], 'load']);
    const two = open(['first', 'second']);
    past(two.t);
    const b = titleData(setup().exe).areas[1]!;
    two.t.click(b[0] + 1, b[1] + 1);
    expect(two.t.stage).toBe('pick');
    two.look('title-pick');
    // a row is marked first, then taken
    two.t.press('Digit2', '2');
    two.look('title-picked');
    expect(two.t.stage).toBe('pick');
    two.t.press('Enter', undefined);
    expect([two.got.loaded, two.t.end]).toEqual([['second'], 'load']);
    // by mouse: the first row, then the program's button; Escape goes back to the menu
    const mouse = open(['first', 'second']);
    past(mouse.t);
    mouse.t.press('KeyL', 'l');
    mouse.t.click(60, 30);
    mouse.t.click(140, 128);
    expect([mouse.got.loaded, mouse.t.end]).toEqual([['first'], 'load']);
    const back = open(['first', 'second']);
    past(back.t);
    back.t.press('KeyL', 'l');
    back.t.press('Escape', undefined);
    expect([back.got.loaded, back.t.stage]).toEqual([[], 'menu']);
  });

  it('the lost party\'s scene plays to its end and takes no keys', () => {
    const s = setup();
    const palette = s.sheets.palette.map(([r, g, b]) => ((r! >> 4) << 8) | ((g! >> 4) << 4) | (b! >> 4));
    const notes: number[] = [], banks: string[] = [];
    const before = new Uint8Array(64000).fill(3);
    const film = new FilmPlayer({
      ...s, data: dataHunkOf(s.exe), score: 0, death: true, palette, screen: before,
      sound: { song: () => {}, effect: () => {}, speech: () => {}, hush: () => {}, bank: n => banks.push(n), note: n => notes.push(n) },
    });
    let frames = 0;
    const seen = new Set<string>();
    while (!film.done && frames < 3000) {
      film.advance(4);
      frames += 4;
      const picture = film.shown;
      seen.add(`${picture.reduce((a, v, i) => (a + v * (i % 97)) | 0, 0)}`);
      if (frames % 24 === 0) shot(`death-${String(frames).padStart(4, '0')}`, picture, film.colours.map(c => [((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17]));
    }
    expect(film.done).toBe(true);
    expect([...film.missing]).toEqual([]);
    expect(seen.size).toBeGreaterThan(10);
    expect(notes.length).toBeGreaterThan(5);
    expect(banks).toHaveLength(1);
    expect(film.colours.every(c => c === 0)).toBe(true);
  });

  it('a new game waits at the title; Start begins it anew after a loss', async () => {
    const engine = makeMm3Engine(json<WorldJson>('world.json'));
    const files = fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]]));
    const world = await engine.load(files, 'amiga');
    const st = engine.newGame(world, 7) as Mm3State;
    expect(viewOf(st).title).toBe(true);
    expect(viewOf(engine.restore(world, engine.save(st)) as Mm3State).title).toBe(false);
    const x = viewOf(st).x, y = viewOf(st).y;
    engine.step(st, [{ kind: 'start' }]);
    expect([viewOf(st).title, viewOf(st).x, viewOf(st).y]).toEqual([false, x, y]);
    st.m.w8(g(-0x3307), 1);
    expect(viewOf(st).lost).toBe(true);
    engine.step(st, [{ kind: 'start' }]);
    expect([viewOf(st).lost, viewOf(st).title]).toEqual([false, false]);
  });
});
