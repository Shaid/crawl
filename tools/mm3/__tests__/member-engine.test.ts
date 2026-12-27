/** A member's page in the engine and the shell's view, on the user's files (skipped without them or `npm run mm3:extract`): places and counts only, no text. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { buttonRects } from '../frame';
import { makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { g } from '../rules-mem';
import { EXE } from './retail';
import { openView } from './view-host';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && ['world.json', 'sheets.json'].every(f => existsSync(`${ASSETS}/${f}`));

describe.skipIf(!present)('mm3 remake: the member page', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const exe = present ? new Uint8Array(readFileSync(EXE)) : new Uint8Array(0);
  const world = () => engine.load(fileSetFromMap(new Map([['Might&MagicIII', exe], ['global.cc', new Uint8Array(1)]])), 'amiga') as never;

  it('opens by key, takes clicks on the program\'s places, and saves the same bytes with the DOS pictures', async () => {
    const run = async (search: string) => {
      const st = engine.newGame(world(), 5) as Mm3State;
      st.title = false;
      const view = await openView(engine, st, search);
      view.step();
      const windows = () => (st.sub ? engine.view(st).shown.boxes?.length ?? 0 : 0);
      const click = (x: number, y: number) => { view.surface.pointer!({ type: 'down', button: 'left', x, y } as never); view.step(); };
      const middle = (r: readonly number[]) => click(r[0]! + (r[2]! >> 1), r[1]! + (r[3]! >> 1));
      view.key('F2');
      expect([st.sub?.kind, windows()]).toEqual(['page', 1]);
      const places = buttonRects(st.m, g(-0x30ee), g(-0x30bc), g(-0x30a4), g(-0x308c));
      expect(places.length).toBe(24);
      // every box opens from its place and a click anywhere closes it (box 14, the awards, too)
      for (let k = 0; k < 20; k++) {
        middle(places[k]!);
        expect([k, st.sub?.kind, windows()]).toEqual([k, 'stat', 2]);
        click(5, 5);
        expect([k, st.sub?.kind, windows()]).toEqual([k, 'page', 1]);
      }
      middle(places[22]!);
      expect([st.sub?.kind, windows()]).toEqual(['exchange', 2]);
      click(0xeb + 5, 0x78 + 5);
      expect(st.sub?.kind).toBe('page');
      const bytes = engine.save(st);
      expect(engine.view(engine.restore(world(), bytes) as Mm3State).shown.boxes?.length).toBe(1);
      middle(places[23]!);
      expect(st.sub).toBeNull();
      return Buffer.from(bytes).toString('base64');
    };
    const amiga = await run('?mm3start=town');
    expect(await run('?mm3start=town&mm3art=vga')).toBe(amiga);
  }, 120000);
});
