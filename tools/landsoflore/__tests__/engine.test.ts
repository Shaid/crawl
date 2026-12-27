/** The first engine on the user's own files: walking, doors and save / load. Needs `npm run lol:extract`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { learnSpell } from '../magic';
import { companion, makeLolEngine, type LolState } from '../remake/engine.ts';
import { panelPlaces } from '../party.ts';
import { reach } from '../attack.ts';
import { loadAssets } from '../remake/level-data.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');
import { startGoods } from '../party.ts';

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine', () => {
  const setup = async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a);
    return { engine, world: { exe: readFileSync(EXE), ...a } };
  };
  const wander = (engine: ReturnType<typeof makeLolEngine>, s: LolState, n: number, from = 0) => {
    const squares = new Set<number>();
    for (let i = from; i < from + n; i++) {
      const r = (i * 2654435761) >>> 24;
      engine.step(s, [r < 130 ? { kind: 'move', dir: 'forward' } : r < 185 ? { kind: 'turn', dir: 'left' }
        : r < 215 ? { kind: 'turn', dir: 'right' } : { kind: 'click' }]);
      squares.add(engine.view(s).block);
    }
    return squares.size;
  };

  it('a new game asks for the level\'s music, and the opening speaks its lines', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 5) as LolState, seen: { type: string; track?: number }[] = [];
    seen.push(...engine.step(s, [{ kind: 'champion', n: 0 }]) as typeof seen);
    engine.step(s, [{ kind: 'turn', dir: 'right' }]).forEach(e => seen.push(e as { type: string }));
    for (let i = 0; i < 2000; i++) seen.push(...engine.step(s, i % 20 ? [] : [{ kind: 'more' }]) as typeof seen);
    expect(seen.some(e => e.type === 'load-music')).toBe(true);
    expect(seen.filter(e => e.type === 'music').some(e => e.track! >= 250)).toBe(true);
    expect(seen.some(e => e.type === 'speech')).toBe(true);
    expect(seen.some(e => e.type === 'error')).toBe(false);
  });

  it('turning with the opening scene up turns and runs the square’s script', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 5) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    const facing = () => s.g.u16(0x7fdf);
    const was = facing();
    expect(s.g.fs[0x44]).toBe(1);
    engine.step(s, [{ kind: 'turn', dir: 'right' }]);
    expect(facing()).toBe((was + 1) & 3);
    expect(s.held).not.toBeNull();
  });

  it('a step ends a conversation left on the screen, and leaves a bare scene byte to the scripts', async () => {
    const { engine, world } = await setup();
    // the byte with the conversation's bit, and the byte alone with the bit a level script keeps of its own
    for (const [quiet, byte, after] of [[3, 0, 0], [1, 1, 1]] as const) {
      const s = engine.newGame(world, 5) as LolState;
      engine.step(s, [{ kind: 'champion', n: 0 }]);
      // past the opening square: its scripts have their own say
      const b = Array.from({ length: 0x400 }, (_, i) => i).find(i => [0, 1, 2, 3].every(x => !s.g.wall(i, x)) && s.g.passable(s.g.newBlock(i, 0), 0) && !s.g.u8(0x8208 + 10 * i))!;
      s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, 0); s.g.w16(0x7fd2, ((b & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((b >> 5) << 8) | 0x80);
      s.script = { code: new Uint8Array(0), order: [], text: new Uint8Array(0) };
      s.g.fs[0x44] = 1; s.g.w16(0x7fd6, quiet);
      engine.step(s, [{ kind: 'move', dir: 'forward' }]);
      expect(s.g.u16(0x7fd0)).not.toBe(b);
      expect([s.g.fs[0x44], s.g.u16(0x7fd6)]).toEqual([byte, after]);
    }
  });

  it('a script that asks whether a voice is still playing is told no', async () => {
    const { engine, world } = await setup();
    for (const [ask, answer] of [[-2, 0], [-1, 1]] as const) {
      const s = engine.newGame(world, 5) as LolState;
      engine.step(s, [{ kind: 'champion', n: 0 }]);
      const b = Array.from({ length: 0x400 }, (_, i) => i).find(i => [0, 1, 2, 3].every(x => !s.g.wall(i, x)) && s.g.passable(s.g.newBlock(i, 0), 0) && !s.g.u8(0x8208 + 10 * i))!;
      s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, 0); s.g.w16(0x7fd2, ((b & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((b >> 5) << 8) | 0x80);
      s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
      // made up: push the question, call 187, hand its answer to the flag function as flag 1000's value, return
      const words = [0x0001, 0x4300 | (ask & 0xff), 0x4ebb, 0x4c01, 0x4200, 0x2300, 1000, 0x4e07, 0x4c02, 0x4801];
      const order = new Array<number>(0x400).fill(0xffff);
      order[s.g.newBlock(b, 0)] = 0;
      s.script = { code: Uint8Array.from(words.flatMap(w => [w >> 8, w & 0xff])), order, text: new Uint8Array(0) };
      const flag = () => (s.g.u16(0x804c + 2 * (1000 >> 4)) >> (1000 & 15)) & 1;
      s.g.w16(0x804c + 2 * (1000 >> 4), answer ? 0 : 1 << (1000 & 15));
      engine.step(s, [{ kind: 'move', dir: 'forward' }]);
      expect(flag()).toBe(answer);
    }
  });

  it('a new game has the program’s purse and carried things', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 9) as LolState, goods = startGoods(world.exe);
    expect(s.g.u16(0x81e0)).toBe(goods.money);
    expect(goods.money).toBeGreaterThan(0);
    const kinds = Array.from({ length: 3 }, (_, i) => s.g.f16(0x1cfd + 16 * s.g.u16(0x7fe6 + 2 * i) + 0x0c));
    expect(kinds).toEqual(goods.kinds);
    expect(new Set(kinds).size).toBe(3);
    const t = engine.restore(world, engine.save(s));
    expect([t.g.u16(0x81e0), t.g.u16(0x81e2), t.g.u16(0x7fe6)]).toEqual([goods.money, goods.word, s.g.u16(0x7fe6)]);
  });

  it('walks on level 1 and a save goes on as the game does', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 5) as LolState;
    // (monsters shut some ways)
    expect(wander(engine, s, 400)).toBeGreaterThan(3);
    const t = engine.restore(world, engine.save(s));
    expect(engine.view(t)).toEqual(engine.view(s));
    wander(engine, s, 200, 400); wander(engine, t, 200, 400);
    expect(engine.view(t)).toEqual(engine.view(s));
  });

  it('a new game starts where level 1\'s own set-up script puts the party', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 9) as LolState;
    // no word of the remake choosing a square, and the script set both the square and the direction
    const notes = engine.step(s, []).flatMap(e => (e.type === 'note' ? [e.text] : []));
    expect(notes.filter(t => t.includes('remake chose'))).toEqual([]);
    expect(s.g.u16(0x7fd0)).toBeGreaterThan(0);
    const v = engine.view(s);
    expect(v.tiles.slice(330).filter(w => w).length).toBeGreaterThan(200);
  });

  it('a level left and entered again keeps its squares', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 3) as LolState;
    wander(engine, s, 300);
    // the walk can end inside a conversation, which takes every command: read it to its end first
    for (let i = 0; i < 400; i++) engine.step(s, [{ kind: i % 2 ? 'answer' : 'more' }]);
    // the walk may have changed level by a script of its own, so take the level it ended on
    // a block's draw list and the direction it was sorted for are a cache of the view's, sorted anew after a change
    const blocks = () => s.g.ds.slice(0x8203, 0x8203 + 0x2800).filter((_, i) => i % 10 < 6 || i % 10 > 8);
    const at = s.level, before = blocks(), monsters = s.g.fs.slice(0x15fa, 0x1b5e);
    expect([...before].some((v, i) => i % 7 === 5 && v & 0x80)).toBe(true);   // a square names a monster
    s.g.ds[0x206b] = 0;                                    // the program's own switch: monsters keep still
    engine.step(s, [{ kind: 'level', step: 1 }]);
    expect(s.level).not.toBe(at);
    engine.step(s, [{ kind: 'level', step: -1 }]);
    expect(s.level).toBe(at);
    expect(blocks()).toEqual(before);
    expect(s.g.fs.slice(0x15fa, 0x1b5e)).toEqual(monsters);
  });

  it('a party left standing to the monsters is lost, and a save of it stays lost', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 1, { level: 6 }) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }, { kind: 'turn', dir: 'left' }]);
    s.g.w16(0x3666, 1);
    const live = Array.from({ length: 30 }, (_, i) => 0x15fa + 0x2e * i).filter(at => s.g.f16(at + 0x1d));
    const notes: string[] = [];
    // beside each monster in turn until one has struck the last hit point away
    for (let n = 0; n < live.length * 4 && !engine.over!(s); n++) {
      const at = live[n >> 2]!, b = s.g.f16(at + 5), d = n & 3, near = s.g.newBlock(b, d);
      if (!s.g.passable(near, d)) continue;
      s.g.w16(0x7fd0, near); s.g.w16(0x7fdf, d ^ 2);
      s.g.w16(0x7fd2, ((near & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((near >> 5) << 8) | 0x80);
      for (let t = 0; t < 400 && !engine.over!(s); t++) notes.push(...engine.step(s, []).flatMap(e => (e.type === 'note' || e.type === 'error' ? [e.text] : [])));
    }
    expect(engine.over!(s)).toBe(true);
    expect(notes.some(t => t.includes('fallen'))).toBe(true);
    const facing = s.g.u16(0x7fdf);
    engine.step(s, [{ kind: 'turn', dir: 'left' }]);
    expect(s.g.u16(0x7fdf)).toBe(facing);
    const t = engine.restore(world, engine.save(s)) as LolState;
    expect(engine.over!(t)).toBe(true);
  });

  it('a click on the weapon in a panel strikes: a monster is hurt, dies, leaves what it carried, and teaches', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 1, { level: 6 }) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }, { kind: 'turn', dir: 'left' }]);
    // the weapon button: the only member's panel, its +0x2c, the program's row
    const at = { x: panelPlaces(1)[0]! + 0x2c + 4, y: 0x8f + 4 };
    const live = Array.from({ length: 30 }, (_, i) => 0x15fa + 0x2e * i).filter(a => s.g.f16(a + 0x1d));
    let monster = 0;
    for (const a of live) for (let d = 0; d < 4 && !monster; d++) {
      const b = s.g.f16(a + 5), near = s.g.newBlock(b, d);
      if (!s.g.passable(near, d)) continue;
      s.g.w16(0x7fd0, near); s.g.w16(0x7fdf, d ^ 2);
      s.g.w16(0x7fd2, ((near & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((near >> 5) << 8) | 0x80);
      monster = a;
    }
    // (two may share the square: the one the blow reaches is followed)
    monster = 0x15fa + 0x2e * (reach(s.g, s.g.newBlock(s.g.u16(0x7fd0), s.g.u16(0x7fdf)), 0) & 0x7fff);
    // a champion made handy and strong, so that the fight is short
    s.g.fs[0x362d + 0x69] = 90; s.g.fs.set([14, 0], 0x362d + 0x17);
    // a thing for it to carry (item 300, of no particular kind)
    s.g.fs.fill(0, 0x1cfd + 16 * 300, 0x1cfd + 16 * 301);
    s.g.fs.set([300 & 0xff, 300 >> 8], monster + 0x28);
    const hp = s.g.f16(monster + 0x1d), skills = () => s.g.fs.slice(0x362d + 0x6c, 0x362d + 0x78);
    const before = skills();
    let saved: Uint8Array | null = null, hurtAt = 0;
    for (let t = 0; t < 6000 && s.g.f16(monster + 0x1d); t++) {
      s.g.fs.set([200, 0], 0x3666);                      // the party is kept standing
      const events = engine.step(s, [{ kind: 'click', at }]);
      expect(events.filter(e => e.type === 'error')).toEqual([]);
      if (!saved && s.g.f16(monster + 0x1d) < hp && s.g.f16(monster + 0x1d)) { saved = engine.save(s); hurtAt = s.g.f16(monster + 0x1d); }
    }
    expect(s.g.f16(monster + 0x1d)).toBe(0);
    expect(skills()).not.toEqual(before);
    // the body lies some turns; then what was carried is in the square's list
    const block = s.g.f16(monster + 5);
    const listed = () => { for (let id = s.g.u16(0x8207 + 10 * block), n = 0; id && n < 60; n++) { if (id === 300) return true; id = s.g.f16(id & 0x8000 ? 0x15fa + 0x2e * (id & 0x7fff) : 0x1cfd + 16 * id); } return false; };
    for (let t = 0; t < 900 && !listed(); t++) engine.step(s, []);
    expect(listed()).toBe(true);
    // the save made in the fight goes back into it
    expect(saved).not.toBeNull();
    const t = engine.restore(world, saved!) as LolState;
    expect(t.g.f16(monster + 0x1d)).toBe(hurtAt);
    engine.step(t, []);
  });

  it('the camp heals a hurt party, a command gets it up, and a save made at rest goes on resting', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 4) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    // the opening: turn away from it and read what it says
    for (let i = 0; i < 6000 && (i < 100 || s.talk.pages.length || s.held || s.g.u16(0x7fd6) & 2 || s.g.fs[0]); i++)
      engine.step(s, i % 40 !== 39 ? [] : [s.talk.buttons ? { kind: 'answer' } : s.held || s.talk.pages.length ? { kind: 'more' } : { kind: 'turn', dir: 'left' }]);
    const hp = () => s.g.f16(0x362d + 0x39), most = s.g.f16(0x362d + 0x3b);
    const hurtTo = (n: number) => { s.g.fw8(0x362d + 0x39, n); s.g.fw8(0x362d + 0x3a, 0); };
    hurtTo(2);
    engine.step(s, [{ kind: 'click', at: { x: 40, y: 185 } }]);
    expect(s.camp).not.toBeNull();
    for (let i = 0; i < 20; i++) engine.step(s, []);
    const t = engine.restore(world, engine.save(s)) as LolState;
    expect(t.camp).toEqual(s.camp);
    // any command ends it, and does nothing else
    const block = s.g.u16(0x7fd0), part = hp();
    engine.step(t, [{ kind: 'move', dir: 'forward' }]);
    expect(t.camp).toBeNull();
    expect(t.g.u16(0x7fd0)).toBe(block);
    for (let i = 0; i < 3000 && s.camp; i++) engine.step(s, []);
    expect(s.camp).toBeNull();
    expect(part).toBeLessThan(most);
    expect(hp()).toBe(most);
    // nobody short of anything: no camp
    engine.step(s, [{ kind: 'rest' }]);
    expect(s.camp).toBeNull();
  });

  it('magic by the panel\'s own places: the list, a strength, a healing and the choice of who', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 4) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    for (let i = 0; i < 6000 && (i < 100 || s.talk.pages.length || s.held || s.g.u16(0x7fd6) & 2 || s.g.fs[0]); i++)
      engine.step(s, i % 40 !== 39 ? [] : [s.talk.buttons ? { kind: 'answer' } : s.held || s.talk.pages.length ? { kind: 'more' } : { kind: 'turn', dir: 'left' }]);
    const at = 0x362d, x = engine.view(s).panels[0]!.x + 0x30, click = (cx: number, cy: number) => engine.step(s, [{ kind: 'click', at: { x: cx, y: cy } }]);
    const free = () => { for (let i = 0; i < 500 && s.g.f16(at) & 4; i++) engine.step(s, []); };
    expect(engine.view(s).spells).toHaveLength(1);
    const magic = s.g.f16(at + 0x3d);
    click(x, 0xa5);
    expect(s.g.f16(at) & 0x10).toBe(0x10);
    click(x, 0x94);
    expect(s.g.f16(at) & 0x10).toBe(0);
    expect(s.g.f16(at + 0x3d)).toBeLessThan(magic);
    free();
    // the second spell, as a level's script would teach it (the champion has 32 points of magic, enough for it)
    expect(learnSpell(s.g, 1, () => {})).toBe(true);
    expect(learnSpell(s.g, 1, () => {})).toBe(false);
    expect(engine.view(s).spells).toHaveLength(2);
    click(0x20, 0x0f + 9 + 2);
    expect(engine.view(s).spells[1]!.selected).toBe(true);
    s.g.fw8(at + 0x39, 2); s.g.fw8(at + 0x3a, 0);
    const before = s.g.f16(at + 0x3d);
    click(x, 0xa5);
    click(x, 0x94);
    expect(s.pick).toBe(true);
    expect(s.g.f16(at + 0x39)).toBe(2);
    const t = engine.restore(world, engine.save(s)) as LolState;
    expect(t.pick).toBe(true);
    // walking gives the choice up, and the points come back
    const block = t.g.u16(0x7fd0);
    engine.step(t, [{ kind: 'move', dir: 'forward' }]);
    expect(t.pick).toBe(false);
    expect(t.g.u16(0x7fd0)).toBe(block);
    expect(t.g.f16(at + 0x3d)).toBe(before);
    click(x, 0xa5);                   // the panel's click chooses the member
    expect(s.pick).toBe(false);
    expect(s.g.f16(at + 0x39)).toBeGreaterThan(2);
  });

  it('a companion joins and leaves as script function 75 has it', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 2) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    const before = engine.view(s).panels.length;
    // any template that is not the champion's
    for (let id = 1; id < 10 && engine.view(s).panels.length === before; id++) companion(s, id);
    expect(engine.view(s).panels).toHaveLength(before + 1);
    companion(s, -((s.g.f16(0x362d + 0x82 + 0x0e) << 16) >> 16));
    expect(engine.view(s).panels).toHaveLength(before);
  });

  it('the level\'s monsters are placed, drawn, saved, and shut the square they stand on', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 1) as LolState;
    const live = Array.from({ length: 30 }, (_, i) => 0x15fa + 0x2e * i).filter(at => s.g.f16(at + 0x1d));
    expect(live.length).toBeGreaterThan(0);
    for (const at of live) {
      const b = s.g.f16(at + 5);
      expect(s.g.passable(b, 0)).toBe(false);
    }
    // looked at from two squares away along each open side, a monster's frames are among the shapes drawn
    let seen = 0;
    for (const at of live) {
      const b = s.g.f16(at + 5);
      for (let d = 0; d < 4; d++) {
        s.g.w16(0x7fd0, s.g.newBlock(b, d ^ 2)); s.g.w16(0x7fdf, d);
        const here = s.g.u16(0x7fd0);
        s.g.w16(0x7fd2, ((here & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((here >> 5) << 8) | 0x80);
        const v = engine.view(s);
        seen += v.ops.filter(o => o.op === 'shape' && o.d.count !== undefined).length;
      }
    }
    expect(seen).toBeGreaterThan(0);
    const t = engine.restore(world, engine.save(s)) as LolState;
    expect(t.g.fs.slice(0x15fa, 0x1cfd)).toEqual(s.g.fs.slice(0x15fa, 0x1cfd));
    expect(engine.view(t)).toEqual(engine.view(s));
  });

  it('a monster notices the party, walks up to it and hurts, and a save made on the way goes on the same', async () => {
    const { engine, world } = await setup();
    const live = (s: LolState) => Array.from({ length: 30 }, (_, i) => 0x15fa + 0x2e * i).filter(at => s.g.f16(at + 0x1d));
    const where = (s: LolState) => live(s).map(at => [s.g.f16(at + 7), s.g.f16(at + 9), s.g.f8(at + 0x14)]);
    let reached = 0, moved = 0;
    for (let which = 0; which < 30 && !reached; which++) {
      for (let d = 0; d < 4 && !reached; d++) {
        // (level 1's monsters stand until something wakes them; level 6 has ones on guard)
        const s = engine.newGame(world, 1, { level: 6 }) as LolState;
        // the game opens in a scene, during which monsters wait; a turn leaves it
        engine.step(s, [{ kind: 'champion', n: 0 }, { kind: 'turn', dir: 'left' }]);
        const at = live(s)[which];
        if (at === undefined) return void expect(reached).toBeGreaterThan(0);
        // two squares from the monster, on an open line, if there is one this way
        const b = s.g.f16(at + 5), near = s.g.newBlock(b, d), far = s.g.newBlock(near, d);
        if (!s.g.passable(near, d) || !s.g.passable(far, d)) continue;
        s.g.w16(0x7fd0, far); s.g.w16(0x7fdf, d ^ 2);
        s.g.w16(0x7fd2, ((far & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((far >> 5) << 8) | 0x80);
        const before = where(s), hp = s.g.f16(0x3666);
        let save: Uint8Array | null = null, ticks = 0;
        for (; ticks < 1200; ticks++) {
          const events = engine.step(s, []);
          if (events.some(e => e.type === 'error')) throw new Error(JSON.stringify(events));
          if (ticks === 15) save = engine.save(s);
          if (s.g.f16(0x3666) < hp) { reached = ticks + 1; break; }
        }
        if (!reached) continue;
        moved = where(s).filter((m, i) => String(m) !== String(before[i])).length;
        const t = engine.restore(world, save!) as LolState;
        for (let n = 0; n < ticks + 40; n++) engine.step(t, []);
        // s ran to `ticks + 1` steps after the save's `16`: bring both to the same tick and they agree
        for (let n = s.tick; n < t.tick; n++) engine.step(s, []);
        for (let n = t.tick; n < s.tick; n++) engine.step(t, []);
        expect(t.clock).toBe(s.clock);
        expect(where(t)).toEqual(where(s));
        expect(engine.view(t)).toEqual(engine.view(s));
      }
    }
    expect(reached).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(0);
  });

  it('every level draws from every side without a fault', async () => {
    const { engine, world } = await setup();
    let shapes = 0, clipped = 0, empty = 0;
    for (const l of world.levels) {
      const s = engine.newGame(world, 1, { level: l.level }) as LolState;
      for (let b = 0; b < 0x400; b += 7) {
        s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, b & 3);
        const v = engine.view(s);
        for (const o of v.ops) {
          if (o.op === 'shape') { shapes++; if (!o.d.ptr) empty++; else expect(v.shapes[o.d.ptr - 1]).toBeDefined(); }
          else if (o.op === 'clip') clipped++;
        }
      }
    }
    expect(shapes).toBeGreaterThan(500);
    expect(clipped).toBeGreaterThan(500);
    // one view from a filler square of level 22 asks for a shape at no address; the program's own routines make the
    // same call on that state (`rules_oracle/view_levels.py 22`)
    expect(empty).toBe(1);
  });

  it('every extracted level loads', async () => {
    const { engine, world } = await setup();
    const bad = world.levels.filter(l => { try { engine.newGame(world, 1, { level: l.level }); return false; } catch { return true; } });
    expect(bad.map(l => l.level)).toEqual([]);
  });

  it('the later spells are cast, shown, and the freeze of one of them is saved and ends', async () => {
    const { engine, world } = await setup();
    for (const spell of [2, 4, 5, 6, 8, 9]) {
      const s = engine.newGame(world, 3, { level: spell === 2 ? 11 : 2 }) as LolState;
      engine.step(s, [{ kind: 'champion', n: 0 }]);
      learnSpell(s.g, spell, () => {});
      s.g.w8(0x7fd9, 1);
      // (a champion's own spell stands first in the list; the one learnt second)
      s.g.fs.set([0x20, 3, 0xe8, 3], 0x362d + 0x3d);
      s.talk.pages.length = 0; s.held = null; s.g.fs[0x44] = 0;
      const before = s.g.f16(0x362d + 0x3d);
      engine.step(s, [{ kind: 'magic', member: 0 }]);
      engine.step(s, [{ kind: 'strength', member: 0, power: 2 }]);
      expect(s.g.f16(0x362d + 0x3d), `spell ${spell}`).toBeLessThan(before);
      const calls = engine.view(s).spell!.calls;
      expect(calls.some(c => c[0] === 'load'), `spell ${spell}`).toBe(true);
      if (spell >= 8) expect(calls.filter(c => c[0] === 'frame').length, `spell ${spell}: cloud`).toBeGreaterThan(1);
      // (spell 4's hand goes back again, from a higher frame to a lower one)
      if (spell !== 4) expect(calls.filter(c => c[0] === 'anim').every(c => Number(c[2]) >= Number(c[1])), `spell ${spell}: frames`).toBe(true);
      expect(Object.keys(s.missing)).toEqual([]);
      if (spell !== 2) continue;
      expect(s.g.u16(0x8080) & 4).toBe(4);
      const again = engine.restore(world, engine.save(s)) as LolState;
      expect(again.g.u16(0x8080) & 4).toBe(4);
      for (let i = 0; i < 3000 && again.g.u16(0x8080) & 4; i++) engine.step(again, []);
      expect(again.g.u16(0x8080) & 4, 'the freeze ends').toBe(0);
    }
  });
});
