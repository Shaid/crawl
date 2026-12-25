import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameJson } from '../remake/data.ts';
import { gameData, keptRoster, makeGatewayEngine, type Cmd, type World } from '../remake/engine.ts';
import { nameOf } from '../remake/party.ts';
import { keyWhileWaiting } from '../remake/screen.ts';

const json = resolve('public/assets/gatewaytothesavagefrontier/amiga/engine/game.json');
const view = resolve('public/assets/gatewaytothesavagefrontier/amiga/view/view.json');
const exe = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const have = existsSync(json) && existsSync(view) && existsSync(exe);

/** from the start to a party of one made here and set out, by the menus alone */
describe.skipIf(!have)('a party of one’s own', () => {
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const start = (seed: number) => {
    const engine = makeGatewayEngine(gameData(read(json) as GameJson, read(view)));
    const files = { has: () => false, read: () => undefined, size: () => 0 };
    const world = engine.load(files as never, 'amiga') as World;
    const s = engine.newGame(world, seed, { party: 'menu' });
    const send = (cmd: Cmd) => engine.step(s, [cmd]);
    const press = (label: string) => {
      const options = engine.view(s).wait?.options ?? [];
      const index = options.indexOf(label);
      if (index < 0) throw new Error(`no "${label}" in ${options.join()}`);
      send({ kind: 'choose', index });
    };
    return { engine, world, s, send, press };
  };
  type Game = ReturnType<typeof start>;
  const create = (g: Game, name: string, first = 0) => {
    g.press('Create');
    for (const index of [first, 0, 0, 0]) g.send({ kind: 'choose', index });
    g.press('Again');
    g.press('Keep');
    expect(g.engine.view(g.s).wait?.kind).toBe('string');
    g.send({ kind: 'text', value: name });
    g.press('Head');
    g.press('Done');
    g.press('Save');
  };

  it('makes, adds, removes, drops and sets out', () => {
    const g = start(7);
    g.press('Make a party');
    expect(g.engine.view(g.s).wait?.options).toEqual(['Create']);
    create(g, 'ADA');
    create(g, 'BRAN', 4);
    expect(g.s.roster.map((c) => nameOf(c.record))).toEqual(['ADA', 'BRAN']);
    const made = g.s.roster[0].record;
    expect([made[0x78] > 0, made[0x1a9] === made[0x78], made[0x105], made[0x10] === made[0x11]]).toEqual([true, true, 35, true]);
    g.press('Add');
    g.send({ kind: 'choose', index: 0 });
    g.press('Add');
    g.send({ kind: 'choose', index: 0 });
    expect(g.s.members.map((c) => nameOf(c.record))).toEqual(['ADA', 'BRAN']);
    expect(g.s.members.map((c) => c.record[0x147])).toEqual([0, 1]);
    g.press('Remove');
    expect([g.s.members.length, g.s.roster.length]).toEqual([1, 2]);
    g.press('Drop');
    g.press('No');
    expect(g.s.members.length).toBe(1);
    g.press('Add');
    g.send({ kind: 'choose', index: 0 });
    g.press('Drop');
    g.press('Yes');
    // dropped is gone from the roster too
    expect([g.s.members.length, g.s.roster.length]).toEqual([1, 1]);

    // the save keeps the roster and the page
    const again = g.engine.restore(g.world, g.engine.save(g.s));
    expect(g.engine.view(again)).toEqual(g.engine.view(g.s));

    g.press('Set out');
    expect([g.s.wait?.kind === 'make', g.s.members.length, g.s.mem.party[0x7f3e - 0x7c00] ?? 1]).toEqual([false, 1, 1]);
    for (let n = 0; n < 20 && g.engine.view(g.s).wait?.kind === 'key'; n++) g.send({ kind: 'key' });
    expect(g.engine.view(g.s).map).not.toBeNull();
    expect(g.s.over).toBeNull();
  });

  it('keeps the roster for the next game', () => {
    const g = start(5);
    g.press('Make a party');
    create(g, 'ADA');
    const kept = keptRoster(g.s);
    const next = start(9);
    next.send({ kind: 'roster', data: 'not a roster' });
    next.send({ kind: 'roster', data: kept });
    next.press('Make a party');
    expect(next.engine.view(next.s).wait?.options).toEqual(['Create', 'Add']);
    next.press('Add');
    next.send({ kind: 'choose', index: 0 });
    expect(next.s.members.map((c) => nameOf(c.record))).toEqual(['ADA']);
    // one who rides is not offered again
    expect(next.engine.view(next.s).wait?.options).not.toContain('Add');
  });

  it('an empty name gives the character up, and a letter key takes a choice', () => {
    const g = start(3);
    g.press('Make a party');
    g.press('Create');
    for (let n = 0; n < 4; n++) g.send({ kind: 'choose', index: 0 });
    g.press('Keep');
    g.send({ kind: 'text', value: '  ' });
    expect([g.s.roster.length, g.engine.view(g.s).wait?.options]).toEqual([0, ['Create']]);
    expect(keyWhileWaiting(g.engine.view(g.s).wait!, 'c', '').cmd).toEqual({ kind: 'choose', index: 0 });
  });
});
