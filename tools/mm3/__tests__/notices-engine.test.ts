/** The notices and askers of resting and the hirelings' pay in the engine and on the shell's picture. `MM3_SHOTS=<dir>` writes the pictures. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, putOnMap, TOLD, viewOf, type Mm3State, type WorldJson } from '../remake/engine';
import { keyCommand } from '../remake/longplay';
import { g } from '../rules-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { MOVE } from '../walk';
import { openView } from './view-host';
import { EXE } from './retail';

const json = 'public/assets/mm3/amiga/engine/world.json';
const present = existsSync(EXE) && existsSync(json);

describe.skipIf(!present)('mm3 remake: rest and pay windows', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(json, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const start = async () => engine.newGame(await engine.load(files, 'amiga'), 11) as Mm3State;
  const REST = 82;
  /** the start map's first square allows a rest */
  const restful = () => Promise.resolve(1);
  const press = (st: Mm3State, code: string) => engine.step(st, [keyCommand(viewOf(st), code)!]);
  const picture = async (st: Mm3State, art: string, name: string) => {
    const view = await openView(engine, st, `?mm3start=town${art === 'vga' ? '&mm3art=vga' : ''}`);
    view.step();
    const dir = process.env.MM3_SHOTS;
    if (dir) writeFileSync(`${dir}/${name}-${art}.ppm`, Buffer.concat([Buffer.from('P6 320 200 255\n'), Buffer.from(view.picture().filter((_, i) => (i & 3) !== 3))]));
    return view;
  };

  it('shows the report after a night, and waits', async () => {
    const map = await restful();
    const st = await start();
    putOnMap(st, map);
    const food = st.m.r16(g(-0x1318));
    engine.step(st, [{ kind: 'fight', code: REST }]);
    expect(st.ask?.kind).toBe('key');
    expect(viewOf(st).shown.full).toBe(true);
    for (const art of ['amiga', 'vga']) await picture(st, art, 'rest-report');
    press(st, 'Space');
    expect(st.ask).toBeNull();
    expect(st.m.r16(g(-0x1318))).toBeLessThan(food);
    expect(st.log.at(-1)!.startsWith(TOLD)).toBe(true);
  });

  it('asks when someone may die of it, by key and by the two buttons', async () => {
    const map = await restful();
    for (const answer of ['KeyN', 'click'] as const) {
      const st = await start();
      putOnMap(st, map);
      for (let k = 0; k < 7; k++) st.m.w8(g(CHAR0) + CHAR_SIZE + 0x14 + k, 0);
      const food = st.m.r16(g(-0x1318));
      engine.step(st, [{ kind: 'fight', code: REST }]);
      expect(st.ask?.kind).toBe('yesno');
      for (const art of ['amiga', 'vga']) await picture(st, art, 'rest-ask');
      if (answer === 'KeyN') {
        press(st, 'KeyN');
        expect(st.ask).toBeNull();
        expect(st.m.r16(g(-0x1318))).toBe(food);
      } else {
        const view = await openView(engine, st, '?mm3start=town');
        view.step();
        view.surface.pointer!({ type: 'down', button: 'left', x: 0x81 + 4, y: 0x70 + 4 } as never);
        view.step();
        // yes: the night passes and its report stands
        expect(st.ask?.kind).toBe('key');
        expect(st.m.r16(g(-0x1318))).toBe(food);
        press(st, 'Space');
        expect(st.m.r16(g(-0x1318))).toBeLessThan(food);
      }
    }
  });

  it('shows the pay page at dawn, and waits', async () => {
    const map = await restful();
    const st = await start();
    putOnMap(st, map);
    // the second member is a hireling
    st.m.w8(g(-0x1670) + 1, 25);
    st.m.w32(g(-0x1308), 100000);
    // a night's rest passes dawn from late in the day
    st.m.w16(g(-0x131a), 1300);
    const gold = st.m.r32(g(-0x1308));
    engine.step(st, [{ kind: 'fight', code: REST }]);
    let pages = 0;
    const lines: string[] = [];
    while (st.ask?.kind === 'key' && pages < 4) {
      if (!pages) for (const art of ['amiga', 'vga']) await picture(st, art, 'wages');
      pages++;
      press(st, 'Space');
    }
    lines.push(...st.log);
    expect(pages).toBe(2);
    expect(st.m.r32(g(-0x1308))).toBeLessThan(gold);
    expect(lines.some(l => l.startsWith(TOLD) && l.includes('wages'))).toBe(true);
  });

  it('keeps our line off the picture where a shut door says so itself', async () => {
    const fresh = await start();
    const shutSaid = (s: Mm3State) => s.log.some(l => l.includes('shut at this hour'));
    const copy = (s: Mm3State) => engine.restore!(fresh.world, engine.save!(s)) as Mm3State;
    let st: Mm3State | null = null;
    // every square and facing of the start map, late at night, until a step meets a shut door (found, never written down)
    for (let k = 0; k < 1024 && !st; k++) {
      const set = () => {
        const s = copy(fresh);
        s.m.w8(g(-0x1667), k & 15); s.m.w8(g(-0x1666), (k >> 4) & 15); s.m.w8(g(-0x1668), k >> 8);
        s.m.w16(g(-0x131a), 60);
        s.m.w8(g(0x1f73), 0);
        engine.step(s, [{ kind: 'move', code: MOVE.forward }]);
        return s;
      };
      const s = set();
      if (s.ask?.kind !== 'svc') continue;
      press(s, 'Space');
      // the words are in the log once the command is over
      if (!s.ask && shutSaid(s)) st = set();
    }
    expect(st).not.toBeNull();
    expect(viewOf(st!).shown.boxed).toBe(true);
    for (const art of ['amiga', 'vga']) await picture(st!, art, 'shut');
    press(st!, 'Space');
    expect(st!.ask).toBeNull();
    expect(st!.log.some(l => l.startsWith(TOLD) && l.includes('shut at this hour'))).toBe(true);
  });
});
