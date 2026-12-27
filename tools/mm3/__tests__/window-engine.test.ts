/** The program's windows in the engine, on the user's files (skipped without them or without `npm run mm3:extract`): counts and rectangles only, no text. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { paintBoxes, paintScreenText, type BoxArt } from '../remake/boxes';
import { dataHunkOf } from '../remake/data-hunk';
import type { SheetsJson } from '../remake/draw';
import { loadFont } from '../remake/font';
import { g } from '../rules-mem';
import { MOVE, W } from '../walk';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && ['world.json', 'sheets.json'].every(f => existsSync(`${ASSETS}/${f}`));

describe.skipIf(!present)('mm3 remake: windows of the program', () => {
  const json = <T>(f: string) => JSON.parse(readFileSync(`${ASSETS}/${f}`, 'utf8')) as T;
  const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
  const engine = makeMm3Engine(present ? json<WorldJson>('world.json') : null);
  const exe = present ? new Uint8Array(readFileSync(EXE)) : new Uint8Array(0);
  const world = () => engine.load(fileSetFromMap(new Map([['Might&MagicIII', exe], ['global.cc', new Uint8Array(1)]])), 'amiga') as never;

  it('squares of the start map open them, a save keeps them, and they paint inside the screen', () => {
    const sheets = json<SheetsJson & { files: Record<string, string>; fonts: Record<string, never> }>('sheets.json');
    const art: BoxArt = { fonts: { 1: loadFont(sheets.fonts['9']!), 2: loadFont(sheets.fonts['8']!) }, border: bytes(sheets.files['scroll.dat']!), files: n => (sheets.files[n] ? bytes(sheets.files[n]!) : null), tables: bytes(sheets.tables), exe, data: dataHunkOf(exe) };
    const w = world(), base = engine.newGame(w, 1) as Mm3State, events = base.world.events.get(base.m.r8(g(W.map)))!;
    const places = new Set<string>();
    for (let off = 0; off < events.length; off += events[off]! + 1) places.add(`${events[off + 1]},${events[off + 2]}`);
    const count = { windows: 0, signs: 0, pictured: 0, asked: 0, ours: 0 };
    for (const place of places) for (let facing = 0; facing < 4; facing++) {
      const st = engine.newGame(w, 2) as Mm3State;
      st.title = false;
      const [x, y] = place.split(',').map(Number);
      st.m.w8(g(W.x), x!); st.m.w8(g(W.y), y!); st.m.w8(g(W.facing), facing); st.m.w8(g(W.events), 1);
      engine.step(st, [{ kind: 'move', code: MOVE.wait }]);
      for (let i = 0; i < 6; i++) {
        const v = engine.view(st), screen = new Uint8Array(64000);
        if (v.sign) { count.signs++; paintScreenText(screen, art, v.sign.text, v.sign.lists); expect(screen.some(p => p !== 0)).toBe(true); }
        const boxes = v.shown.boxes ?? [];
        if (boxes.length) {
          count.windows++;
          paintBoxes(screen, art, boxes);
          for (const b of boxes) expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= 320 && b.y + b.h <= 200).toBe(true);
          if (boxes.some(b => b.lists)) count.pictured++;
          if (i === 0) {
            const again = engine.restore(w, engine.save(st)) as Mm3State, second = new Uint8Array(64000), first = new Uint8Array(64000);
            paintBoxes(first, art, boxes); paintBoxes(second, art, engine.view(again).shown.boxes ?? []);
            expect(second).toEqual(first);
          }
        }
        if (!st.ask) break;
        count.asked++;
        if (!v.shown.prompt) count.ours++;
        engine.step(st, [st.ask.kind === 'yesno' ? { kind: 'yes', yes: true } : st.ask.kind === 'text' ? { kind: 'type', text: 'nothing' } : { kind: 'pick', who: 0 }]);
      }
    }
    console.log('mm3 windows on the start map:', JSON.stringify(count));
    expect(count.windows).toBeGreaterThan(5);
    expect(count.signs).toBeGreaterThan(0);
    expect(count.pictured).toBeGreaterThan(0);
  });

  it('shows the item screen in the program\'s windows, with its click places, and keeps it in a save', () => {
    const sheets = json<SheetsJson & { files: Record<string, string> }>('sheets.json');
    const w = world(), st = engine.newGame(w, 3) as Mm3State;
    st.title = false;
    const shown = () => engine.view(st).shown;
    const press = (code: number) => engine.step(st, [{ kind: 'fight', code }]);
    press(201);
    press(73);
    const page = shown();
    expect(page.full).toBe(true);
    expect(page.boxes?.length).toBe(2);
    // the five buttons, the two arrows and the nine rows
    expect(page.areas?.map(a => a.code)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    // every sheet the page names is among the assets
    const named = page.boxes!.flatMap(b => [...Object.values(b.lists ?? {}).flat(), ...(b.after ?? [])].map(i => i.sheet));
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter(n => !sheets.files[n])).toEqual([]);
    // the first row, then the button that throws away: the question stands over the page
    press(7); press(3);
    expect(shown().boxes?.length).toBe(3);
    expect(shown().areas?.map(a => a.code)).toEqual([0, 1]);
    const again = engine.restore(w, engine.save(st)) as Mm3State;
    expect(engine.view(again).shown.boxes).toEqual(shown().boxes);
    press(1);
    expect(shown().boxes?.length).toBe(2);
    // key 4 leaves the item screen: the member's page, which is the program's window too, with its 24 click places
    press(4);
    expect(st.sub?.kind).toBe('page');
    expect([shown().boxes?.length, shown().areas?.length]).toEqual([1, 24]);
    press(27);
    expect(shown().full).toBeUndefined();
  });
});
