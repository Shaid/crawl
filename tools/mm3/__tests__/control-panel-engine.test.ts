/** The control panel in the engine and on the shell's picture. `MM3_SHOTS=<dir>` writes the pictures as PPM files. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, viewOf, type Mm3Event, type Mm3State, type WorldJson } from '../remake/engine';
import { keyCommand } from '../remake/longplay';
import { g } from '../rules-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { openView } from './view-host';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json';
const present = existsSync(EXE) && existsSync(json);

describe.skipIf(!present)('mm3 remake: the control panel', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const start = async () => engine.newGame(await engine.load(files, 'amiga'), 11) as Mm3State;
  const press = (st: Mm3State, code: string) => {
    const cmd = keyCommand(viewOf(st), code);
    expect(cmd, code).not.toBeNull();
    return engine.step(st, [cmd!]) as Mm3Event[];
  };
  const shell = (events: Mm3Event[]) => events.filter(e => e.type === 'panel').map(e => (e as { what: string }).what);
  const delay = (st: Mm3State) => st.m.r8(g(-0x1662));

  it('opens on Tab and on its place, takes its letters and closes on another key', async () => {
    const st = await start();
    press(st, 'Tab');
    expect(viewOf(st).control).toEqual({ at: 'buttons', delay: delay(st) });
    // nothing walks while it is up
    const where = [viewOf(st).x, viewOf(st).y];
    engine.step(st, [{ kind: 'move', code: 1 }]);
    expect([viewOf(st).x, viewOf(st).y]).toEqual(where);
    expect(shell(press(st, 'KeyE'))).toEqual(['effects']);
    expect(shell(press(st, 'KeyM'))).toEqual(['music']);
    const was = delay(st);
    press(st, 'KeyD');
    expect(delay(st)).toBe((was + 1) % 10);
    expect(shell(press(st, 'KeyS'))).toEqual(['save']);
    // the program says the game is saved and waits
    expect(viewOf(st).control!.at).toBe('saved');
    press(st, 'Space');
    expect(viewOf(st).control!.at).toBe('buttons');
    press(st, 'Escape');
    expect(viewOf(st).control).toBeNull();
    engine.step(st, [{ kind: 'fight', code: 9 }]);
    expect(viewOf(st).control).not.toBeNull();
    expect(shell(press(st, 'KeyL'))).toEqual(['load']);
    expect(viewOf(st).control).toBeNull();
  });

  it('is left out of a saved game, the delay is kept', async () => {
    const st = await start();
    press(st, 'Tab');
    press(st, 'KeyD');
    const back = engine.restore(st.world, engine.save(st)) as Mm3State;
    expect(back.sub).toBeNull();
    expect(delay(back)).toBe(delay(st));
  });

  it('asks before leaving', async () => {
    const st = await start();
    press(st, 'Tab');
    press(st, 'KeyQ');
    expect(viewOf(st).control!.at).toBe('quit');
    expect(shell(press(st, 'KeyN'))).toEqual([]);
    expect(viewOf(st).control!.at).toBe('buttons');
    press(st, 'KeyQ');
    expect(shell(press(st, 'KeyY'))).toEqual(['quit']);
    expect(viewOf(st).control).toBeNull();
  });

  it('gives the wizard\'s help: the first town, and a level from each above the first', async () => {
    const st = await start();
    const count = st.m.r8(g(-0x1672));
    const level = (i: number) => st.m.r8(g(CHAR0) + i * CHAR_SIZE + 0x23);
    st.m.w8(g(CHAR0) + 0x23, 1);
    for (let i = 1; i < count; i++) st.m.w8(g(CHAR0) + i * CHAR_SIZE + 0x23, 3 + i);
    st.m.w8(g(-0x1667), 3); st.m.w8(g(-0x1666), 3);
    press(st, 'Tab');
    press(st, 'KeyW');
    press(st, 'KeyN');
    expect(level(1)).toBe(4);
    press(st, 'KeyW');
    press(st, 'KeyY');
    expect(viewOf(st).control).toBeNull();
    expect(viewOf(st).map).toBe(1);
    expect(level(0)).toBe(1);
    for (let i = 1; i < count; i++) expect(level(i)).toBe(2 + i);
  });

  it('is drawn in the program\'s window, in both picture sets, and its switches and askers show', async () => {
    for (const art of ['amiga', 'vga'] as const) {
      const st = await start();
      const view = await openView(engine, st, `?mm3start=town${art === 'vga' ? '&mm3art=vga' : ''}`);
      const shot = (name: string) => {
        const dir = process.env.MM3_SHOTS;
        if (dir) writeFileSync(`${dir}/panel-${art}-${name}.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), Buffer.from(view.picture().filter((_, i) => (i & 3) !== 3))]));
        return view.picture().slice();
      };
      view.step();
      const before = shot('closed');
      view.key('Tab');
      const open = shot('open');
      expect(open.some((v, i) => v !== before[i])).toBe(true);
      view.key('KeyE');
      view.step();
      expect(view.stored.get('effects')).toBe('off');
      const off = shot('effects-off');
      expect(off.some((v, i) => v !== open[i])).toBe(true);
      view.key('KeyM');
      view.step();
      expect(view.stored.get('music')).toBe('off');
      view.key('KeyQ');
      shot('quit');
      view.key('KeyN');
      // a click on the second switch turns the music back on
      view.surface.pointer!({ type: 'down', button: 'left', x: 140, y: 80 } as never);
      view.step();
      view.step();
      expect(view.stored.get('music')).toBe('on');
    }
  });
});
