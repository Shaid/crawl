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

  it('makes four on the maker\'s screens by presses and keys, saves midway, and goes on into the game', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    let s = e.newGame(world, 7) as State;
    const key = (code: number) => { e.step(s, [{ kind: 'key', code }]); };
    const type = (text: string) => { for (const c of text) key(c.charCodeAt(0)); key(13); };
    for (let i = 0; i < 100; i++) e.step(s, []);
    const at = () => s.making?.step.at;
    click(e, s, 160, 124); // the menu's third line
    expect(at()).toBe('pick');
    expect(e.view(s).maker).toBe(true); // no pointer of the game's: the page shows its own
    key(27); // nobody made yet: back to the menu at once
    for (let i = 0; i < 100; i++) e.step(s, []);
    expect(at()).toBeUndefined();
    click(e, s, 160, 124); // the same place as before: the restart centred the pointer, so this is a move

    const names = ['Orlo', 'Vessa', 'Brannic', 'Tilde'], boxes = [[20, 70], [84, 70], [20, 134], [84, 134]] as const;
    boxes.forEach(([x, y], k) => {
      click(e, s, x, y);
      expect(at()).toBe('race');
      click(e, s, 160, 82 + 8 * k);
      expect(at()).toBe('class');
      click(e, s, 160, 82);
      expect(at()).toBe('alignment');
      click(e, s, 160, 82);
      expect(at()).toBe('faces');
      key(0x4d00); key(0x4d00); // the row of faces moves on
      click(e, s, 190, 80);
      expect(at()).toBe('sheet');
      if (k === 1) {
        click(e, s, 240, 162); // roll again
        click(e, s, 280, 162); // the numbers
        expect(at()).toBe('modify');
        const before = e.view(s).pixels;
        key(0x4b00); key(0x4b00); key(0x5000); key(0x4d00);
        expect(same(before, e.view(s).pixels)).toBe(false);
        const t = e.restore(world, e.save(s)) as State;
        expect(same(e.view(t).pixels, e.view(s).pixels)).toBe(true);
        s = t;
        key(13);
        expect(at()).toBe('sheet');
      }
      click(e, s, 280, 178); // keep
      expect(at()).toBe('name');
      type(names[k]!);
      expect(at()).toBe('pick');
      if (k === 0) { // drop one and make them anew
        click(e, s, x, y);
        expect(at()).toBe('view');
        click(e, s, 280, 180); // OK
        expect(at()).toBe('pick');
      }
    });
    click(e, s, 84, 70);
    click(e, s, 240, 180); // delete: the box is made anew
    expect(at()).toBe('race');
    for (const y of [90, 82, 82]) click(e, s, 160, y);
    click(e, s, 190, 80);
    click(e, s, 280, 178);
    type(names[1]!);
    key(27);
    expect(at()).toBe('leave');
    key(110);
    click(e, s, 40, 188); // the four set out
    for (let i = 0; i < 300; i++) e.step(s, []);
    expect(s.making).toBeNull();
    expect(e.view(s).maker).toBe(false);
    const still = e.view(s).pixels;
    click(e, s, 165, 133);
    expect(same(still, e.view(s).pixels)).toBe(false);
    expect(s.stopped).toBeNull();
  }, 120_000);

  it('takes over a party through the menu\'s fourth line (a made-up one stands in for the second game\'s save)', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>, free = makerMemory(world.maker, 1);
    const picks = ['Orlo', 'Vessa', 'Brannic', 'Tilde'].map((name, k) => {
      const sexRace = [0, 1, 6, 2][k]!, cls = [...Array(15).keys()].find(c => free.classesFor(sexRace) & (1 << c))!;
      return { name, sexRace, cls, alignment: [...Array(9).keys()].find(a => free.alignmentsFor(cls) & (1 << a))!, portrait: k + 1 };
    });
    const s = e.newGame(world, 7) as State;
    s.host.disk.set('TRANSFER.SAV', makeParty(world.maker, picks, 4242).file);
    for (let i = 0; i < 100; i++) e.step(s, []);
    click(e, s, 160, 133); // the menu's fourth line
    for (let i = 0; i < 200; i++) e.step(s, []);
    click(e, s, 160, 162); // yes
    for (let i = 0; i < 200; i++) e.step(s, []);
    const still = e.view(s).pixels;
    click(e, s, 165, 133);
    expect(same(still, e.view(s).pixels)).toBe(false);
    expect(s.stopped).toBeNull();
  }, 120_000);
});
