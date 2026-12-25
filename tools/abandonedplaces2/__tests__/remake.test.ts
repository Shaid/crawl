/** The AP2 remake engine on the user's generated assets: start, all levels, level changes, messages, save. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeRes, entrancePose, renderView, resNamesFor, type ApRes, type ApTables } from '../amiga/view-model.ts';
import { buildGame, currentWorld, LEVELS, makeAp2Engine, messageText, worldFor, type Ap2Data, type Ap2State } from '../remake/engine.ts';

const ASSETS = resolve('public/assets/abandonedplaces2/amiga');
const FILES = ['walker/levels.json', 'walker/world.json', 'engine/engine.json'];
const have = FILES.every((f) => existsSync(resolve(ASSETS, f)));
const json = <T>(f: string): T => JSON.parse(readFileSync(resolve(ASSETS, f), 'utf8')) as T;
const GO = { start: 'game' };
const data = (): Ap2Data => ({ levels: json(FILES[0]!), world: json(FILES[1]!), engine: json(FILES[2]!) });

describe.skipIf(!have)('AP2 remake engine', () => {
  const load = () => { const game = buildGame(data()); return { game, engine: makeAp2Engine(game) }; };
  const stand = (st: Ap2State) => currentWorld(st).cell(st.party.x, st.party.y)[2]! & 1;

  it('starts where the game starts, on a marked square, and walks', () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 1, GO);
    expect([st.level, st.party.x, st.party.y, st.party.facing]).toEqual([0, 10, 15, 0]);
    expect(stand(st)).toBe(1);
    for (let i = 0; i < 4; i++) engine.step(st, [{ kind: 'turn', by: 1 }]);
    const moved = [0, 2, 3, 1].some((rel) => engine.step(st, [{ kind: 'move', rel: rel as 0 }]).some((e) => e.type === 'moved'));
    expect(moved).toBe(true);
    expect(stand(st)).toBe(1);
  });

  it('a new game begins in the generator; a changed party sets out with hit points', () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 3);
    const before = engine.view(st);
    expect(before.create!.length).toBe(4);
    engine.step(st, [{ kind: 'move', rel: 0 }]);
    expect([st.party.x, st.party.y]).toEqual([10, 15]);
    engine.step(st, [{ kind: 'cgCycle', who: 0, by: 1 }, { kind: 'cgName', who: 0, name: 'Tester' }]);
    expect(engine.view(st).create![0]!.name).toBe('Tester');
    engine.step(st, [{ kind: 'cgStart' }]);
    const v = engine.view(st);
    expect(v.create).toBeNull();
    expect(v.party[0]!.name).toBe('Tester');
    for (const m of v.party) expect([m.level, m.hitPoints > 0]).toEqual([0, true]);
  });

  it('every level runs its mechanisms and its view is drawn', async () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 1, GO);
    const tables = json<ApTables>('walker/tables.json');
    const res = new Map<string, ApRes>();
    const get = (n: string): ApRes => res.get(n) ?? res.set(n, decodeRes(json(`walker/res/${n}.json`))).get(n)!;
    for (let n = 0; n < LEVELS; n++) {
      worldFor(st, n);
      st.level = n;
      const start = engine.view(st).map;
      const e = entrancePose(start);
      Object.assign(st.party, { x: e.x, y: e.y, facing: e.facing });
      for (let i = 0; i < 50; i++) engine.step(st, []);
      const v = engine.view(st);
      const theme = { res: Object.fromEntries(resNamesFor(v.map).map((r) => [r, get(r)])) };
      expect(renderView(v.map, tables, theme, v.x, v.y, v.facing).some((p) => p !== 0)).toBe(true);
      await new Promise((r) => setImmediate(r));
    }
  });

  it('a thing picked up is carried, dropped and drawn; a chest opens and keeps its things', () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 1, GO);
    // a made-up thing on the pointer
    const thing = 4000;
    st.items[10 * thing + 1] = 1;
    st.party.held = thing;
    engine.step(st, [{ kind: 'sheet', char: 0 }, { kind: 'pack', i: 3 }]);
    expect(st.party.held).toBe(0);
    expect(engine.view(st).pack[3]).not.toBe('');
    engine.step(st, [{ kind: 'pack', i: 3 }, { kind: 'sheet', char: null }]);
    expect(st.party.held).toBe(thing);
    engine.step(st, [{ kind: 'floor', k: 0 }]);
    expect(st.party.held).toBe(0);
    engine.step(st, [{ kind: 'floor', k: 0 }]);
    expect(st.party.held).toBe(thing);
    // the first level with an unlocked chest: face it, open, take, close, open again
    const delta = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let n = 0; n < LEVELS; n++) {
      const w = worldFor(st, n);
      const chest = w.chestRecords().find((c) => c[1] && !c[6] && !c[7] && (c[10] || c[11]));
      if (!chest) continue;
      st.level = n;
      st.party.held = 0;
      const facing = delta.findIndex(([dx, dy]) => !(w.cell(chest[3]! - dx!, chest[5]! - dy!)[5]! & 1));
      Object.assign(st.party, { x: chest[3]! - delta[facing]![0]!, y: chest[5]! - delta[facing]![1]!, facing });
      engine.step(st, [{ kind: 'click' }]);
      const slots = engine.view(st).chest!;
      const full = slots.findIndex((s) => s);
      expect(full).toBeGreaterThanOrEqual(0);
      const saved = engine.restore(game, engine.save(st));
      expect(engine.view(saved).chest).toEqual(slots);
      engine.step(st, [{ kind: 'chestSlot', i: full }, { kind: 'chestClose' }]);
      expect(st.party.held).not.toBe(0);
      engine.step(st, [{ kind: 'click' }]);
      expect(engine.view(st).chest![full]).toBe('');
      return;
    }
    throw new Error('no unlocked chest found');
  });

  it('monsters move and attack on every level; the party strikes back; a dead party stops', async () => {
    const { game, engine } = load();
    let moved = 0, struck = 0, hits = 0;
    const delta = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let n = 0; n < LEVELS; n++) {
      const st = engine.newGame(game, 1 + n, GO);
      const w = worldFor(st, n);
      st.level = n;
      const at = () => engine.view(st).map.monsters.map((m) => `${m.x},${m.y},${m.quad},${m.facing}`).join(';');
      // stand beside a monster, facing it, where there is a floor
      const spot = engine.view(st).map.monsters.flatMap((m) => delta.map(([dx, dy], f) => ({ x: m.x - dx!, y: m.y - dy!, facing: f })))
        .find((s) => !(w.cell(s.x, s.y)[5]! & 0x81));
      if (!spot) continue;
      w.cell(st.party.x, st.party.y)[2]! &= ~1;
      Object.assign(st.party, spot);
      w.cell(spot.x, spot.y)[2]! |= 1;
      // made-up: a party that lasts
      for (const c of st.party.characters) { c[0x11e] = 3; c[0x11f] = 0xe8; c[0x108] = 3; c[0x109] = 0xe8; }
      const before = at();
      for (let i = 0; i < 200; i++) {
        const events = engine.step(st, [{ kind: 'strike', position: (i & 1) as 0, hand: 0 }]);
        for (const e of events) if (e.type === 'message') { if (e.text.endsWith(' is hit.')) struck++; if (e.text.includes(' hits')) hits++; }
      }
      if (at() !== before) moved++;
      expect(engine.save(engine.restore(game, engine.save(st)))).toEqual(engine.save(st));
      await new Promise((r) => setImmediate(r));
    }
    expect(moved).toBeGreaterThan(10);
    expect(struck).toBeGreaterThan(10);
    expect(hits).toBeGreaterThan(5);
    const st = engine.newGame(game, 1, GO);
    for (const c of st.party.characters) { c[0x11e] = 0; c[0x11f] = 0; }
    expect(engine.view(st).dead).toBe(true);
    const where = [st.party.x, st.party.y];
    engine.step(st, [{ kind: 'move', rel: 0 }, { kind: 'move', rel: 2 }]);
    expect([st.party.x, st.party.y]).toEqual(where);
  }, 60_000);

  it('a character with the experience gains a level on the fifth pass, once', () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 5, GO);
    const c = st.party.characters[0]!;
    const hp = () => (c[0x108]! << 8) | c[0x109]!;
    const before = [c[0x130], c[0x131], hp()];
    c[0x27b] = 1; // made-up experience
    const said: string[] = [];
    for (let i = 0; i < 20; i++) for (const e of engine.step(st, [])) if (e.type === 'message') said.push(e.text);
    expect(said.filter((s) => s.endsWith('gains a level.')).length).toBe(1);
    expect(c[0x131]!).toBeGreaterThan(before[1]!);
    expect(hp()).toBeGreaterThan(before[2]!);
  });

  it('saves and restores to the same bytes and the same run', () => {
    const { game, engine } = load();
    const st = engine.newGame(game, 7, GO);
    const script = (s: Ap2State) => { for (let i = 0; i < 40; i++) engine.step(s, [i % 3 ? { kind: 'move', rel: (i % 4) as 0 } : { kind: 'turn', by: 1 }, { kind: 'click' }]); return engine.save(s); };
    script(st);
    const again = engine.restore(game, engine.save(st));
    expect(engine.save(again)).toEqual(engine.save(st));
    expect(script(again)).toEqual(script(st));
  });

  it('every refusal and program message is a non-empty line of the user\'s table', () => {
    const { game } = load();
    for (const id of [2, 4]) expect(messageText(game.messages, id, true).length).toBeGreaterThan(0);
  });
});
