/** The DOS pictures in the shell view change pictures only (on the user's files; skipped without them). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { putOnMap, makeMm3Engine, type Mm3State, type WorldJson } from '../remake/engine';
import { openView } from './view-host';
import { EXE } from './retail';

const A = 'public/assets/mm3/amiga/engine', D = 'public/assets/mm3/dosvga/engine';
const present = existsSync(EXE) && [`${A}/world.json`, `${A}/sheets.json`, `${D}/sheets.json`, `${D}/map.json`].every(f => existsSync(f));

describe.skipIf(!present)('mm3 art switch', () => {
  // the view's animations go by the clock: hold it, so two pictures of the same state are the same
  vi.spyOn(performance, 'now').mockReturnValue(1000);
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${A}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const world = () => engine.load(files, 'amiga') as NonNullable<ReturnType<typeof engine.load>>;

  const KEYS = ['KeyW', 'KeyW', 'KeyW', 'KeyQ', 'KeyE', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyY', 'KeyN', 'Escape', 'Digit1', 'Digit2', 'F1', 'F2', 'KeyB', 'KeyC', 'KeyI', 'KeyR', 'KeyF', 'Enter'];
  /** a seeded walk by a player's keys over a few maps; `art` = what stands at the start, F9 pressed at the steps of `toggle` */
  async function run(art: 'amiga' | 'vga', toggle: (i: number) => boolean) {
    const state = engine.newGame(world() as never, 7) as Mm3State;
    state.title = false;
    const host = await openView(engine, state, `?mm3start=town&mm3art=${art}`);
    let r = 12345;
    const pictures: string[] = [];
    for (let i = 0; i < 600; i++) {
      if (i && i % 150 === 0 && !state.ask && !engine.view(state).fight) putOnMap(state, [1, 2, 3, 4, 5][i / 150]!);
      r = (r * 1103515245 + 12345) & 0x7fffffff;
      if (toggle(i)) host.key('F9');
      host.key(KEYS[(r >> 8) % KEYS.length]!);
      if (i % 60 === 0) pictures.push(Buffer.from(host.picture()).toString('base64'));
    }
    host.surface.dispose();
    return { save: Buffer.from(engine.save(state) as Uint8Array).toString('base64'), pictures, stored: host.stored.get('art') };
  }

  it('leaves the saved game the same, byte for byte, off, on and switched on the way', { timeout: 120_000 }, async () => {
    const off = await run('amiga', () => false), on = await run('vga', () => false), mixed = await run('amiga', i => i % 37 === 5);
    expect(on.save).toBe(off.save);
    expect(mixed.save).toBe(off.save);
    // the switch did something: the pictures are others, and the choice is kept
    expect(on.pictures.filter((p, i) => p === off.pictures[i]).length).toBe(0);
    expect(mixed.stored).toBeDefined();
  });

  it('is off unless asked for', async () => {
    const state = engine.newGame(world() as never, 7) as Mm3State;
    state.title = false;
    const plain = await openView(engine, state, '?mm3start=town');
    plain.step();
    const before = Buffer.from(plain.picture());
    plain.key('F9');
    plain.step();
    expect(plain.stored.get('art')).toBe('vga');
    expect(Buffer.from(plain.picture()).equals(before)).toBe(false);
    plain.key('F9');
    expect(Buffer.from(plain.picture()).equals(before)).toBe(true);
  });
});
