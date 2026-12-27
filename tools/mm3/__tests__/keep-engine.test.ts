/** A map that is left and come back to is as the party left it: what the program writes of it (keep.ts). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, putOnMap, type Mm3State } from '../remake/engine';
import { g } from '../rules-mem';
import { EXE } from './retail';

const A = 'public/assets/mm3/amiga/engine';

describe.skipIf(!existsSync(EXE) || !existsSync(`${A}/world.json`))('mm3 maps as they were left', () => {
  it('keeps a slain monster, a used event, a changed square; a wound is not kept', async () => {
    const engine = makeMm3Engine(JSON.parse(readFileSync(`${A}/world.json`, 'utf8')));
    const world = await engine.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]])), 'amiga');
    let st = engine.newGame(world, 1) as Mm3State;
    const map = [...Array(40).keys()].map(i => i + 1).find(i => ![0xff, 0x80].includes(world.bins.get(i)?.[0] ?? 0xff) && world.events.get(i)?.length && world.mazes.has(i))!;
    const other = [...Array(40).keys()].map(i => i + 1).find(i => i !== map && world.mazes.has(i) && world.bins.has(i))!;
    putOnMap(st, map);
    const { m } = st, count = m.r8(g(0x1f72));
    expect(count).toBeGreaterThan(0);
    expect(m.r16(g(0xf42)) & 0xff).not.toBe(0x80);
    const hp = m.r16(g(0x1492));
    // as the fight leaves a slain one; an event's order byte and a square changed
    m.w16(g(0xf42), 0x80); m.w16(g(0x1492), 1);
    const event = m.r32(g(0xcb6)) + 5, order = m.r8(event);
    m.w8(event, order ^ 0x55);
    const square = g(-0xde) + 2 * 17, was = m.r16(square);
    m.w16(square, was ^ 0x5555);
    putOnMap(st, other);
    expect(st.m.r16(g(0xcb6))).toBeDefined();
    st = engine.restore(world, engine.save(st)) as Mm3State;
    putOnMap(st, map);
    expect(st.m.r8(g(0x1f72))).toBe(count);
    expect(st.m.r16(g(0xf42)) & 0xff).toBe(0x80);
    expect(st.m.r16(g(0x1492))).toBe(hp);
    expect(st.m.r8(st.m.r32(g(0xcb6)) + 5)).toBe(order ^ 0x55);
    expect(st.m.r16(g(-0xde) + 2 * 17)).toBe(was ^ 0x5555);
    // a new game starts from the files as shipped
    const fresh = engine.newGame(world, 1) as Mm3State;
    putOnMap(fresh, map);
    expect(fresh.m.r16(g(0xf42)) & 0xff).not.toBe(0x80);
    expect(fresh.m.r8(fresh.m.r32(g(0xcb6)) + 5)).toBe(order);
  });
});
