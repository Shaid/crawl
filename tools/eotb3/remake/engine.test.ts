/** The engine on the user's extracted files (skipped without them): menu, restore, steps, save and load. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeEotb3Engine, startWithParty, type State } from './engine.ts';
import { makeParty, makerMemory } from './maker.ts';
import { parsePack, type PackFile } from './pack.ts';

const FILE = 'public/assets/eotb3/dosvga/engine/game.json';

describe.skipIf(!existsSync(FILE))('EOB3 engine', () => {
  const engine = () => makeEotb3Engine(parsePack(JSON.parse(readFileSync(FILE, 'utf8')) as PackFile));
  const click = (e: ReturnType<typeof engine>, s: State, x: number, y: number) => {
    e.step(s, [{ kind: 'mouse', x, y }, { kind: 'mouse', x, y, button: 'left', down: true }, { kind: 'mouse', x, y, button: 'left', down: false }]);
    for (let i = 0; i < 30; i++) e.step(s, []);
  };
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

  it('goes by the game\'s own screens into the dungeon, walks, and a save restores the same machine', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const s = e.newGame(world, 1) as State;
    expect(s.stopped).toBeNull();
    click(e, s, 160, 115); // the menu's second line
    click(e, s, 40, 22); // the first saved game
    const still = e.view(s).pixels;
    click(e, s, 165, 133); // turn
    click(e, s, 147, 133); // step
    expect(same(still, e.view(s).pixels)).toBe(false);
    const t = e.restore(world, e.save(s));
    expect(same(e.view(t).pixels, e.view(s).pixels)).toBe(true);
    for (const x of [s, t]) { click(e, x, 127, 133); click(e, x, 147, 133); }
    expect(same(e.view(t).pixels, e.view(s).pixels)).toBe(true);
    expect(same(e.save(t), e.save(s))).toBe(true);
    expect(s.stopped).toBeNull();
    // what the game asked for and did not get: sound only
    expect([...s.host.missing.keys()].filter(n => !/sound|music|sequence/.test(n))).toEqual([]);
  }, 120_000);

  it('restores by the camp again and again without losing its windows, and the camp\'s exit starts the game over', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const s = e.newGame(world, 1) as State;
    click(e, s, 160, 115);
    click(e, s, 40, 22);
    const panes = () => s.gfx.s.panes.filter(Boolean).length;
    const first = panes();
    for (let n = 0; n < 4; n++) {
      click(e, s, 300, 193); // camp
      click(e, s, 80, 80);   // restore
      click(e, s, 40, 22);
      expect(panes()).toBe(first);
    }
    const still = e.view(s).pixels;
    click(e, s, 127, 133);
    expect(same(still, e.view(s).pixels)).toBe(false);
    expect(e.over!(s)).toBe(false);
    const lost = e.restore(world, e.save(s)) as State;
    const pc = world.classes.find(c => c.name === 'PC')!;
    for (let i = 0; i < 2000; i++) {
      if (lost.host.sys.classOf(i) !== pc.number) continue;
      new DataView(lost.host.sys.staticsOf(i)!.buffer).setInt16(lost.host.sys.staticBase(pc.number) + pc.exportedVars.get('W:hpts')!, -10, true);
    }
    expect(e.over!(lost)).toBe(true);
    click(e, s, 300, 193);
    click(e, s, 80, 108);  // exit
    click(e, s, 85, 90);   // confirmed
    expect(s.stopped).toBeNull();
    expect(s.host.sys.vm.frames.length).toBeGreaterThan(0);
  }, 120_000);

  it('hands the game\'s own saved games to the shell and takes them back into a new visit', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const s = e.newGame(world, 1) as State;
    click(e, s, 160, 115);
    click(e, s, 40, 22);
    expect(e.view(s).saved).toBe(0);
    click(e, s, 300, 193); // camp
    click(e, s, 80, 71);   // save
    click(e, s, 80, 32);   // the second place
    for (const code of [97, 98, 13]) { e.step(s, [{ kind: 'key', code }]); for (let i = 0; i < 30; i++) e.step(s, []); }
    expect(e.view(s).saved).toBe(1);
    const files = e.view(s).disk();
    expect(Object.keys(files)).toContain('ITEMS_02.BIN');
    const t = e.newGame(world, 2) as State;
    e.step(t, [{ kind: 'disk', files }]);
    for (const [n, b] of s.host.disk) if (/\.(BIN|DIR)$/.test(n)) expect(same(t.host.disk.get(n)!, b), n).toBe(true);
  }, 120_000);

  it('says once that a save from before the sound has none', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const s = e.newGame(world, 1) as State;
    const old = JSON.parse(new TextDecoder().decode(e.save(s))) as Record<string, unknown>;
    delete old.sound;
    const t = e.restore(world, new TextEncoder().encode(JSON.stringify(old))) as State;
    const notes = () => e.step(t, []).filter(x => x.type === 'note').length;
    expect(notes()).toBe(1);
    expect(notes()).toBe(0);
  }, 120_000);

  it('takes a party made by the maker\'s rules into the game, through the game\'s own scripts', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const names = ['Orlo', 'Vessa', 'Brannic', 'Tilde'], free = makerMemory(world.maker, 1);
    const picks = names.map((name, k) => {
      const sexRace = [0, 1, 6, 2][k]!, cls = [...Array(15).keys()].find(c => free.classesFor(sexRace) & (1 << c))!;
      return { name, sexRace, cls, alignment: [...Array(9).keys()].find(a => free.alignmentsFor(cls) & (1 << a))!, portrait: k + 1 };
    });
    const s = e.newGame(world, 1) as State;
    for (let i = 0; i < 100; i++) e.step(s, []);
    startWithParty(s, makeParty(world.maker, picks, 4242).file);
    for (let i = 0; i < 300; i++) e.step(s, []);
    const pc = world.classes.find(c => c.name === 'PC')!, at = pc.exportedVars.get('B:name')!;
    const found: string[] = [];
    for (let i = 0; i < 1000; i++) {
      if (s.host.sys.classOf(i) !== pc.number) continue;
      const v = s.host.sys.staticsOf(i)!, o = s.host.sys.staticBase(pc.number) + at;
      found.push(Buffer.from(v.subarray(o, v.indexOf(0, o))).toString('latin1'));
    }
    expect(found.filter(n => names.includes(n)).sort()).toEqual([...names].sort());
    const still = e.view(s).pixels;
    click(e, s, 165, 133);
    expect(same(still, e.view(s).pixels)).toBe(false);
    expect(s.stopped).toBeNull();
  }, 120_000);
});
