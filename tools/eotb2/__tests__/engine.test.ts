/** The EOB2 engine on the user's files: a new game, the pad through the program's button rectangles, save and load. */
import { removeMonster } from '../monsters.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { H } from '../items.ts';
import { distance, M, T } from '../monsters.ts';
import { recalcArmor } from '../party.ts';
import { parseSave } from '../save.ts';
import { B } from '../remake/rules.ts';
import { button, makeEotb2Engine } from '../remake/engine.ts';
import { extract } from '../remake/extract.ts';
import { parseGfx, parseLevels } from '../remake/shell-entry.ts';
import { scriptData } from '../remake/level.ts';
import { CH } from '../items.ts';

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 engine, walking', () => {
  const out = existsSync(DATA) ? mkdtempSync(join(tmpdir(), 'eotb2-')) : '';
  const made = existsSync(join(DATA, 'START.EXE')) ? extract(DATA, out) : { levels: 0, wallSets: 0 };
  const levels = out ? parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8'))) : [];
  const gfx = out ? parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8'))) : null;
  if (out) rmSync(out, { recursive: true, force: true });
  const engine = makeEotb2Engine(levels, gfx);
  const files = { has: () => true, size: () => 1, read: (n: string) => (existsSync(join(DATA, n)) ? new Uint8Array(readFileSync(join(DATA, n))) : undefined) };

  it('walks from the new game\'s square, turns by a press on the pad and opens what it may', async () => {
    expect(made.levels).toBe(16);
    const world = await engine.load(files, 'dosvga'), st = engine.newGame(world, 1, { party: 'ready' });
    const at = () => [st.g.u16(B.level), st.g.u16(B.party), st.g.u16(B.dir)];
    expect(at()).toEqual([4, 0xab, 2]);
    const r = button(world.ds, 55);                       // turn right
    engine.step(st, [{ kind: 'press', x: r.x + 2, y: r.y + 2 }]);
    expect(at()).toEqual([4, 0xab, 3]);
    // every reachable square of the start level by the four steps (doors as they stand)
    const seen = new Set([st.g.u16(B.party)]), queue = [st.g.u16(B.party)];
    while (queue.length) {
      const b = queue.pop()!;
      for (let d = 0; d < 4; d++) {
        const t = st.g.passable(b, d);
        if (t !== 0xffff && !seen.has(t)) { seen.add(t); queue.push(t); }
      }
    }
    expect(seen.size).toBeGreaterThan(20);
  });
  it('asks for the level\'s sounds: a step into a wall, by the camp\'s preference', async () => {
    const world = await engine.load(files, 'dosvga');
    const bump = (on: number) => {
      const st = engine.newGame(world, 1, { party: 'ready' }), g = st.g, ahead = g.step(g.u16(B.party), g.u16(B.dir) & 3);
      for (let k = 0; k < 4; k++) g.w8(g.block(ahead) + k, 1);
      g.w16(0x65fa, on);
      return engine.step(st, [{ kind: 'move', dir: 'forward' }]).flatMap(e => (e.type === 'sound' ? [[e.set, e.id, e.distance]] : []));
    };
    expect(bump(1)).toEqual([['forest', 29, undefined]]);
    expect(bump(0)).toEqual([]);
  });
  it('takes an item from underfoot by a press, keeps it through a save and puts it back', async () => {
    const world = await engine.load(files, 'dosvga');
    let done = 0;
    for (let level = 1; level <= 16 && !done; level++) {
      const st = engine.newGame(world, 1, { party: 'ready', level }), g = st.g;
      for (let b = 0; b < 1024 && !done; b++) {
        if (!g.u16(g.block(b) + 6) || g.u16(g.block(b) + 8) || g.s8(g.block(b))) continue;
        for (let dir = 0; dir < 4 && !done; dir++) {
          g.w16(B.party, b);
          g.w16(B.dir, dir);
          for (const i of [6, 7]) {
            const r = button(world.ds, i), press = { kind: 'press' as const, x: r.x + 4, y: r.y + r.h - 2 };
            engine.step(st, [press]);
            const held = engine.view(st).held;
            if (held === null) continue;
            done++;
            expect(g.u16(g.block(b) + 6) === g.u16(H.hand)).toBe(false);
            const back = engine.restore(world, engine.save(st));
            expect(engine.view(back).held).toBe(held);
            // into the first member's pack and out again, by presses
            const tap = (i: number) => { const q = button(world.ds, i); engine.step(back, [{ kind: 'press', x: q.x + 2, y: q.y + 2 }]); };
            const inv = (slot: number) => back.g.u16(0xe608 + 0xdd + 2 * slot);
            tap(10);                                          // the portrait
            expect(engine.view(back).page).toBe(1);
            const free = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].find(n => !inv(n))!;
            tap(22 + free);
            expect([engine.view(back).held, inv(free) > 0]).toEqual([null, true]);
            tap(22 + free);
            expect([engine.view(back).held, inv(free)]).toEqual([held, 0]);
            tap(49);
            expect(engine.view(back).page).toBe(0);
            engine.step(back, [press]);
            expect([engine.view(back).held, back.g.u16(back.g.block(b) + 6) > 0]).toEqual([null, true]);
            break;
          }
        }
      }
    }
    expect(done).toBe(1);
  });
  it('starts with the saved party, or stand-ins without a saved game; names change places and hands give', async () => {
    const world = await engine.load(files, 'dosvga');
    for (const [save, who] of [[world.save, world.save ? 'saved' : 'stand-ins'], [null, 'stand-ins']] as const) {
      const st = engine.newGame({ ...world, save }, 3, { party: 'ready' }), g = st.g;
      expect(st.members).toBe(who);
      const tap = (i: number, dy = 2) => { const q = button(world.ds, i); engine.step(st, [{ kind: 'press', x: q.x + 2, y: q.y + dy }]); };
      const record = (c: number) => Buffer.from(g.d.slice(0xe608 + 0x159 * c, 0xe608 + 0x159 * (c + 1)));
      const [a, b] = [record(0), record(1)];
      tap(18);
      tap(19);
      expect([record(0).equals(b), record(1).equals(a)]).toEqual([true, true]);
      // every member has boxes drawn, and a hand's thing can be taken and given back
      expect(engine.view(st).panel.filter(o => o.op === 'shape' && o.shape.kind === 'portrait')).toHaveLength(4);
      const c = [0, 1, 2, 3].find(n => g.u16(0xe608 + 0x159 * n + 0xdd))!, item = g.u16(0xe608 + 0x159 * c + 0xdd);
      const ac = g.u8(0xe608 + 0x159 * c + 0x1f);
      tap(14 + c);
      if (!(g.u8(B.items + 14 * item + 2) & 0x20)) {
        expect(g.u16(H.hand)).toBe(item);
        tap(14 + c);
        expect([g.u16(H.hand), g.u16(0xe608 + 0x159 * c + 0xdd), g.u8(0xe608 + 0x159 * c + 0x1f)]).toEqual([0, item, ac]);
      }
      tap(10);
      tap(48);                                               // the figures
      expect(engine.view(st).page).toBe(2);
      expect(engine.view(st).panel.some(o => o.op === 'num')).toBe(true);
      const again = engine.restore({ ...world, save }, engine.save(st));
      expect(engine.view(again)).toEqual(engine.view(st));
    }
  });
  it('brings the saved members with all they carry, and their armour class works out as stored', async () => {
    const world = await engine.load(files, 'dosvga');
    if (!world.save) return;
    const st = engine.newGame(world, 1, { party: 'ready' }), g = st.g, saved = parseSave(world.save);
    const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
    for (let c = 0; c < 4; c++) {
      const m = 0xe608 + 0x159 * c;
      for (let slot = 0; slot < 27; slot++) {
        const was = u16(saved.members, 0x159 * c + 0xdd + 2 * slot), now = g.u16(m + 0xdd + 2 * slot);
        expect(!!now).toBe(!!was);
        // the same record but for its place in the lists
        if (was) expect([...g.d.slice(0x71ca + 14 * now, 0x71ca + 14 * now + 6)]).toEqual([...saved.items.slice(14 * was, 14 * was + 6)]);
      }
      const ac = g.u8(m + 0x1f);
      recalcArmor(g, c);
      expect(g.u8(m + 0x1f)).toBe(ac);
    }
  });
  it('the last monster rises once, then the game is won: no command is taken and nothing is autosaved over', async () => {
    const world = await engine.load(files, 'dosvga'), st = engine.newGame(world, 1, { party: 'ready' }), g = st.g;
    g.call('level.load', 16, 1);
    const flagged = () => Array.from({ length: M.count }, (_, i) => M.base + M.size * i)
      .filter(m => g.u16(m + 0xe) !== 0xffff && g.u16(T.base + T.size * g.s8(m) + 0x12) & 4);
    const m = flagged().find(at => g.u8(at) === 0)!;
    removeMonster(g, m, () => {});
    expect([g.u8(m), g.u16(m + 0xe), engine.view(st).won, engine.over!(st)]).toEqual([1, 0x96, null, false]);
    removeMonster(g, m, () => {});
    expect(engine.view(st).won!.faces.map(f => f !== null)).toEqual(engine.view(st).portraits.map((_, c) => (g.u8(CH.records + CH.size * c + CH.flags) & 1) === 1));
    expect([engine.over!(st), engine.view(st).over]).toEqual([true, null]);
    const at = g.u16(B.party), dir = g.u16(B.dir);
    engine.step(st, [{ kind: 'turn', dir: 'left' }]);
    expect([g.u16(B.party), g.u16(B.dir)]).toEqual([at, dir]);
    expect(engine.view(engine.restore(world, engine.save(st))).won).not.toBeNull();
  });

  it('every level enters and a save restores the same view', async () => {
    const world = await engine.load(files, 'dosvga');
    for (let level = 1; level <= 16; level++) {
      const st = engine.newGame(world, 1, { party: 'ready', level });
      expect(engine.view(st).level).toBe(level);
    }
    const st = engine.newGame(world, 7, { party: 'ready' });
    engine.step(st, [{ kind: 'turn', dir: 'left' }]);
    engine.step(st, [{ kind: 'move', dir: 'forward' }]);
    const again = engine.restore(world, engine.save(st));
    expect(engine.view(again)).toEqual(engine.view(st));
    expect(engine.save(again)).toEqual(engine.save(st));
  });
  it('a stairs script takes the party to another level, and the squares left behind are saved', async () => {
    const world = await engine.load(files, 'dosvga');
    // every scripted square, entered by a step from a neighbour, until one changes the level
    let moved: ReturnType<typeof engine.newGame> | null = null;
    for (let level = 1; level <= 16 && !moved; level++) {
      const probe = engine.newGame(world, 1, { party: 'ready', level });
      for (let b = 0; b < 1024 && !moved; b++) {
        if (!probe.g.u16(probe.g.block(b) + 8)) continue;
        for (let d = 0; d < 4; d++) {
          const from = probe.g.step(b, d ^ 2);
          const st = engine.newGame(world, 1, { party: 'ready', level, block: from, dir: d });
          if (st.g.passable(from, d) === 0xffff) continue;
          engine.step(st, [{ kind: 'move', dir: 'forward' }]);
          if (st.g.u16(B.level) !== level || st.g.u16(B.sub) !== 0) { moved = st; break; }
        }
      }
    }
    expect(moved).not.toBeNull();
    expect(Object.keys(moved!.left).filter(k => !k.startsWith('m')).length).toBe(1);
    const again = engine.restore(world, engine.save(moved!));
    expect(engine.view(again)).toEqual(engine.view(moved!));
    expect(engine.save(again)).toEqual(engine.save(moved!));
  });
  it('a door button opens its door only when the click is on it', async () => {
    const world = await engine.load(files, 'dosvga');
    // every closed door that faces a free square and has a button picture, until one is found
    let tried = 0;
    for (let level = 1; level <= 16 && !tried; level++) {
      const probe = engine.newGame(world, 1, { party: 'ready', level });
      for (let b = 0; b < 1024 && !tried; b++) {
        for (let d = 0; d < 4; d++) {
          const g = probe.g, wall = g.s8(g.block(b) + (d ^ 2));
          if ((g.flagsOf(wall) & 0x28) !== 0x28 || g.s8(B.wallShape + wall) !== -1 || g.s8(B.wallSpecial + wall) !== 1) continue;
          const from = g.step(b, d ^ 2), st = engine.newGame(world, 1, { party: 'ready', level, block: from, dir: d });
          const view = engine.view(st);
          // the button: the last shape of the doorway straight ahead that is not a leaf
          const button = view.ops.flatMap(o => (o.op === 'shape' && o.ptr >>> 16 === 3 ? [o] : [])).at(-1);
          if (!button) continue;
          const shape = view.shapes.get(button.ptr)!;
          engine.step(st, [{ kind: 'press', x: 4, y: 110 }]);             // on the view, beside the button
          expect(st.g.u16(B.doors)).toBe(0);
          engine.step(st, [{ kind: 'press', x: button.x + shape.w * 4, y: button.y + (shape.h >> 1) }]);
          expect(st.g.u16(B.doors)).toBe(b);
          tried++;
          break;
        }
      }
    }
    expect(tried).toBe(1);
  });

  it('stops a made-up script at its question, keeps it through a save and goes on with the answer', async () => {
    const world = { ...(await engine.load(files, 'dosvga')) };
    // made-up texts: one conversation, its two button words; a script that says a line, asks, and marks answer 2
    world.talkText = Uint8Array.from([2, 0, ...Buffer.from('a made up question\0')]);
    const head = [2, 0, ...Buffer.from('y\0n\0'), 0xf8, 0, 0, 0, 0];
    const ask = [0xe3, 0xd8, 1, 0, 0, 0, 1, 0, 0xff, 0xff];
    const end = head.length + ask.length + 8 + 3;
    const code = Uint8Array.from([...head, ...ask, 0xee, 0xe4, 0xd2, 2, 0, 0xff, 0xee, end, 0, 0xf7, 0xf0, 3, 0xf1]);
    // the made-up script is written over the start of the level's own, so that a restored game runs it too
    const home = world.start.level - 1, inf = world.levels[home]!.inf.slice();
    scriptData(inf).set(code);
    world.levels = world.levels.map((l, i) => (i === home ? { ...l, inf } : l));
    const start = () => {
      const st = engine.newGame(world, 1, { party: 'ready' }), g = st.g, ahead = g.step(g.u16(B.party), g.u16(B.dir) & 3);
      for (let k = 0; k < 4; k++) g.w8(g.block(ahead) + k, 0);
      g.w16(g.block(ahead) + 4, g.u16(g.block(ahead) + 4) | 0xfff8);
      g.w16(g.block(ahead) + 8, 6);
      g.w32(0x6e26, 0);
      return { st, ahead };
    };
    const flag = (st: ReturnType<typeof start>['st']) => !!(st.g.u32(0x6e26) & 8);
    for (const answer of [1, 2]) {
      const { st, ahead } = start();
      const events = engine.step(st, [{ kind: 'move', dir: 'forward' }]);
      expect(st.g.u16(B.party)).toBe(ahead);
      expect(events.filter(e => e.type === 'message').length).toBe(1);
      const talk = engine.view(st).talk!;
      expect([talk.text, talk.answers.map(a => [a.label, a.lit])]).toEqual(['a made up question', [['y', true], ['n', false]]]);
      // nothing else happens until the answer; a save made here asks again
      engine.step(st, [{ kind: 'move', dir: 'back' }]);
      expect(st.g.u16(B.party)).toBe(ahead);
      const saved = engine.restore(world, engine.save(st));
      expect(engine.view(saved).talk?.text).toBe('a made up question');
      expect(flag(saved)).toBe(false);
      engine.step(saved, [{ kind: 'answer', n: answer }]);
      expect([engine.view(saved).talk, flag(saved)]).toEqual([null, answer === 2]);
      // the second answer by the right key and use, or by its button
      const again = engine.step(st, answer === 1 ? [{ kind: 'click' }] : [{ kind: 'press', x: talk.answers[1]!.x + 3, y: talk.answers[1]!.y + 3 }]);
      expect(again.filter(e => e.type === 'message').length).toBe(0);
      expect([engine.view(st).talk, st.g.u16(B.party), flag(st)]).toEqual([null, ahead, answer === 2]);
    }
    const { st } = start();
    engine.step(st, [{ kind: 'move', dir: 'forward' }]);
    engine.step(st, [{ kind: 'turn', dir: 'right' }, { kind: 'click' }]);
    expect(flag(st)).toBe(true);
  });

  it('plays the two scenes that change the party: a companion asks to join, and the dead are raised', async () => {
    const world = { ...(await engine.load(files, 'dosvga')) };
    // made-up texts for the three lines the first scene shows; the script runs one scene then the other
    const lines = ['made up one', 'made up two', 'made up three'];
    let at = 2 * lines.length;
    const table = lines.flatMap(l => { const was = at; at += l.length + 1; return [was & 0xff, was >> 8]; });
    world.talkText = Uint8Array.from([...table, ...lines.flatMap(l => [...Buffer.from(`${l}\0`)])]);
    const home = world.start.level - 1, inf = world.levels[home]!.inf.slice();
    scriptData(inf).set([2, 0, 0, 0, 0, 0, 0xe6, 0, 0xe2, 3, 0, 0xf1]);
    world.levels = world.levels.map((l, i) => (i === home ? { ...l, inf } : l));
    for (const join of [true, false]) {
      const st = engine.newGame(world, 1, { party: 'ready' }), g = st.g, ahead = g.step(g.u16(B.party), g.u16(B.dir) & 3);
      const member = (c: number) => CH.records + CH.size * c;
      const count = () => [0, 1, 2, 3, 4, 5].filter(c => g.u8(member(c) + 1) & 1).length;
      for (let k = 0; k < 4; k++) g.w8(g.block(ahead) + k, 0);
      g.w16(g.block(ahead) + 4, g.u16(g.block(ahead) + 4) | 0xfff8);
      g.w16(g.block(ahead) + 8, 6);
      g.w32(0x6e26, 0);
      g.w16(member(1) + 0x1b, -10 & 0xffff);
      const had = count();
      engine.step(st, [{ kind: 'move', dir: 'forward' }]);
      expect(engine.view(st).talk?.text).toBe('made up one');
      engine.step(st, [{ kind: 'answer', n: join ? 1 : 2 }]);
      expect(engine.view(st).talk?.text).toBe(join ? 'made up three' : 'made up two');
      engine.step(st, [{ kind: 'answer', n: 1 }]);
      // the list: the one dead member, then the line that calls it off
      expect(engine.view(st).talk?.answers.length).toBe(2);
      expect([count(), !!(st.g.u16(0x6e26) & 0x40)]).toEqual([had + (join ? 1 : 0), join]);
      engine.step(st, [{ kind: 'answer', n: 1 }]);
      expect([engine.view(st).talk, st.g.s16(member(1) + 0x1b), count()]).toEqual([null, 1, had + (join ? 1 : 0)]);
    }
  });

  it('a hand holding a thing with nothing to do says so, whichever such use it is', async () => {
    const world = await engine.load(files, 'dosvga');
    for (const use of [4, 8, 12, 13, 15, 16]) {
      const st = engine.newGame(world, 1, { party: 'ready' }), g = st.g;
      const item = g.u16(CH.records + CH.inventory) || 1;
      g.w16(CH.records + CH.inventory, item);
      const type = 0x946e + 16 * g.u8(0x71ca + 14 * item + 4);
      g.w16(type + 14, use);
      g.w16(type + 6, 0);                                      // no class is kept from it
      g.w8(0x1f9a + g.u8(CH.records + 0x22), 0xff);
      const events = engine.step(st, [{ kind: 'use', member: 0, hand: 0 }]);
      expect([use, events.map(e => e.type)]).toEqual([use, ['message']]);
    }
  });

  it('asks for a new party or the saved one, and a made party walks in with its gear', async () => {
    const world = await engine.load(files, 'dosvga');
    const st = engine.newGame(world, 7), at = () => engine.view(st).create?.at;
    expect(at()).toBe('ask');
    const click = { kind: 'click' as const }, left = { kind: 'turn' as const, dir: 'left' as const };
    for (let n = 0; n < 4; n++) {
      if (!n) engine.step(st, [click]);                                     // new party
      expect(at()).toBe('pick');
      // the box cursor: 0, 1, 3, 2
      if (n) engine.step(st, [n === 2 ? { kind: 'move', dir: 'back' } : { kind: 'turn', dir: n === 1 ? 'right' : 'left' }]);
      for (const step of ['race', 'class', 'alignment', 'faces', 'sheet']) { engine.step(st, [click]); expect(at()).toBe(step); }
      if (n === 1) {                                                        // a save in the middle of it
        const back = engine.restore(world, engine.save(st));
        expect(engine.view(back).create).toEqual(engine.view(st).create);
      }
      engine.step(st, [left, click]);                                       // the fourth button keeps
      expect(at()).toBe('name');
      engine.step(st, [...'abc'].map(key => ({ kind: 'name-key' as const, key })));
      engine.step(st, [click]);
    }
    expect(at()).toBe('pick');
    engine.step(st, [{ kind: 'name-key', key: 'p' }]);
    expect([at(), st.members]).toEqual([undefined, 'made']);
    for (let c = 0; c < 4; c++) {
      const o = 0xe608 + 0x159 * c, g = st.g;
      expect([g.u8(o + 1) & 1, g.s16(o + 0x1b) > 0, g.u16(o + 0xdd) > 0]).toEqual([1, true, true]);
    }
    const from = st.g.u16(B.party);
    while (st.g.passable(from, st.g.u16(B.dir) & 3) === 0xffff) engine.step(st, [{ kind: 'turn', dir: 'right' }]);
    engine.step(st, [{ kind: 'move', dir: 'forward' }]);
    expect(st.g.u16(B.party)).not.toBe(from);
    // the other answer to the first question brings the saved members
    if (world.save) {
      const saved = engine.newGame(world, 7);
      engine.step(saved, [{ kind: 'move', dir: 'back' }, click]);
      expect([saved.create, saved.members]).toEqual([null, 'saved']);
    }
  });
});

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 engine, monsters', () => {
  const out = existsSync(join(DATA, 'START.EXE')) ? mkdtempSync(join(tmpdir(), 'eotb2m-')) : '';
  if (out) extract(DATA, out);
  const levels = out ? parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8'))) : [];
  const gfx = out ? parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8'))) : null;
  if (out) rmSync(out, { recursive: true, force: true });
  const engine = makeEotb2Engine(levels, gfx);
  const files = { has: () => true, size: () => 1, read: (n: string) => (existsSync(join(DATA, n)) ? new Uint8Array(readFileSync(join(DATA, n))) : undefined) };
  const monster = (g: { d: Uint8Array; u16(a: number): number; s16(a: number): number }, i: number) => ({ at: g.u16(M.base + M.size * i + 2), hp: g.s16(M.base + M.size * i + 0xe) });

  /** a level, a monster and a square three steps of open floor from it, the party facing the monster */
  const meet = async () => {
    const world = await engine.load(files, 'dosvga');
    for (let level = 1; level <= 16; level++) {
      for (let i = 0; i < M.count; i++) {
        const st = engine.newGame(world, 1, { party: 'ready', level }), g = st.g, m = monster(g, i);
        if (!m.at || m.hp <= 0) continue;
        for (let dir = 0; dir < 4; dir++) {
          let b = m.at, open = true;
          for (let k = 0; k < 3 && open; k++) { b = g.passable(b, dir); open = b !== 0xffff && !g.u16(g.block(b) + 8); }
          if (!open) continue;
          g.w16(B.party, b);
          g.w16(B.dir, dir ^ 2);
          g.w8(M.base + M.size * i + 8, 0);
          g.w16(M.base + M.size * i + 0x10, b);
          g.w8(M.base + M.size * i + 0x19, 0);              // no spells: it has to come
          return { world, st, i, level };
        }
      }
    }
    throw new Error('no monster with three open squares in front of it');
  };

  it('a thing thrown into the upper view flies, comes down and can be picked up again', async () => {
    const { world, st } = await meet(), g = st.g, party = g.u16(B.party), dir = g.u16(B.dir);
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);       // nobody in the way
    for (let b = 0; b < 1024; b++) g.w16(g.block(b) + 4, g.u16(g.block(b) + 4) & ~7);
    const item = g.u16(0xe608 + 0xdd);
    expect(item).toBeGreaterThan(0);
    g.w16(0xe608 + 0xdd, 0);
    g.w16(H.hand, item);
    engine.step(st, [{ kind: 'press', x: 4, y: 30 }]);
    expect([g.u16(H.hand), g.u8(0xcc5c), g.u16(0xcc5c + 8)]).toEqual([0, 1, item]);
    const rec = 0x71ca + 14 * item;
    let shown = false;
    for (let t = 0; t < 200 && g.u8(0xcc5c); t++) {
      engine.step(st, []);
      if (t === 2) {                                                             // a save in mid-air keeps it flying
        const back = engine.restore(world, engine.save(st));
        expect([back.g.u8(0xcc5c), back.g.u16(0xcc5c + 4)]).toEqual([1, g.u16(0xcc5c + 4)]);
      }
      shown ||= engine.view(st).ops.length > 0;
    }
    const at = g.u16(rec + 6), place4 = g.u8(rec + 5);
    expect([g.u8(0xcc5c), place4 < 4, at !== party, shown]).toEqual([0, true, true, true]);
    g.w16(B.party, at);
    for (const i of [6, 7, 8, 9]) {
      if (g.u16(H.hand)) break;
      const r = button(world.ds, i);
      engine.step(st, [{ kind: 'press', x: r.x + 4, y: r.y + r.h - 2 }]);
    }
    if (!g.u16(H.hand)) {                                                        // it lies on a far quarter: from the other side
      engine.step(st, [{ kind: 'turn', dir: 'left' }, { kind: 'turn', dir: 'left' }]);
      for (const i of [6, 7]) { const r = button(world.ds, i); if (!g.u16(H.hand)) engine.step(st, [{ kind: 'press', x: r.x + 4, y: r.y + r.h - 2 }]); }
    }
    expect([g.u16(H.hand), g.u16(B.dir) === dir || g.u16(B.dir) === (dir ^ 2)]).toEqual([item, true]);
  });

  it('arrows from the quiver reach a monster and hurt it; an empty quiver says so', async () => {
    const { st, i } = await meet(), g = st.g;
    const all = Array.from({ length: 599 }, (_, k) => k + 1), kind = (n: number) => g.s8(0x71ca + 14 * n + 4);
    const bow = all.find(n => kind(n) >= 0 && (g.u16(0x946e + 16 * kind(n) + 14) & 0x7f) === 3 && g.s8(0x5531 + kind(n)) === 16)!;
    const arrows = all.filter(n => kind(n) === 16).slice(0, 12);
    expect([bow > 0, arrows.length]).toEqual([true, 12]);
    const quiver = 0xe608 + 0xdd + 32;
    arrows.forEach((a, k) => { g.w8(0x71ca + 14 * a + 5, 0); g.w16(0x71ca + 14 * a + 8, arrows[(k + 1) % 12]!); g.w16(0x71ca + 14 * a + 10, arrows[(k + 11) % 12]!); });
    g.w16(quiver, arrows[0]!);
    g.w16(0xe608 + 0xdd, bow);
    g.w16(0xe608 + 0xdd + 2, 0);
    g.w8(0x1f9a + g.s8(0xe608 + 0x22), 0xff);                                    // whatever the class, the bow is allowed
    g.w16(M.base + M.size * i + 0xe, 500);
    let shots = 0, flew = 0;
    for (let t = 0; t < 3000 && shots < 12 && monster(g, i).hp === 500; t++) {
      g.w16(0xe608 + 0x1b, 60);
      if (!(g.u8(0xe608 + 0x20) & 1) && !g.u8(0xcc5c)) { engine.step(st, [{ kind: 'use', member: 0, hand: 0 }]); shots++; flew += g.u8(0xcc5c); }
      else engine.step(st, []);
    }
    for (let t = 0; t < 100; t++) engine.step(st, []);
    expect([shots > 0, flew, monster(g, i).hp < 500]).toEqual([true, shots, true]);
    g.w16(quiver, 0);
    for (let t = 0; t < 100 && g.u8(0xe608 + 0x20) & 1; t++) engine.step(st, []);
    engine.step(st, [{ kind: 'use', member: 0, hand: 0 }]);
    expect([g.u8(0xcc5c), g.s8(0xe608 + 0x14e)]).toEqual([0, -4]);
  });

  it('a rest brings back the spells that wait and heals, hour by hour, and the clock moves', async () => {
    const { st } = await meet(), g = st.g;
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);        // nobody to break it
    for (let b = 0; b < 1024; b++) g.w16(g.block(b) + 4, g.u16(g.block(b) + 4) & ~7);
    const rec = (i: number) => 0x71ca + 14 * i, m = 0xe608;
    const holy = Array.from({ length: 599 }, (_, k) => k + 1).find(i => g.u8(rec(i) + 4) === 0x1e)!;
    g.w16(m + 0xdd + 2 * 8, holy);
    g.w8(m + 0x89, -5 & 0xff);                                                   // a prayer that waits
    g.w16(m + 0x1b, g.s16(m + 0x1d) - 3);
    g.w8(m + 0x25, 100);
    g.w8(0x3262 + 3 * g.s8(m + 0x22), 2);                                        // its first class prays
    const tick = st.tick, events = [...engine.step(st, [{ kind: 'rest' }])];
    for (let n = 0; n < 2000 && st.camp?.at === 'rest'; n++) events.push(...engine.step(st, st.camp.ask === null ? [] : [{ kind: 'click' }]));
    expect([g.s8(m + 0x89), g.s16(m + 0x1d) - g.s16(m + 0x1b), st.tick > tick + 0x7ff8]).toEqual([5, 0, true]);
    expect(events.filter(e => e.type === 'message').some(e => e.type === 'message' && e.text.includes('prayed for'))).toBe(true);
  });

  it('C makes camp: praying by its windows, a rest that a key breaks off, save asks for the slot', async () => {
    const { st } = await meet(), g = st.g;
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);
    const m = 0xe608, say = (cmd: Parameters<typeof engine.step>[1][number]) => engine.step(st, [cmd]);
    g.w8(0x3262 + 3 * g.s8(m + 0x22), 2);                                        // its first class prays
    g.w8(0x1f9a + g.s8(m + 0x22), 0x14);
    for (let i = 0; i < 80; i++) g.w8(m + 0x89 + i, 0);
    for (let c = 1; c < 6; c++) g.w8(m + 0x159 * c + 1, 0);
    g.w8(m + 1, 1); g.w16(m + 0x1b, 20); g.w16(m + 0x1d, 30); g.w8(m + 0x25, 100); g.w8(m + 0x26, 12); g.w8(m + 0x13, 16);
    say({ kind: 'camp' });
    expect(st.camp).toEqual({ at: 'menu', cursor: 0 });
    expect(engine.view(st).camp!.filter(o => o[0] === 'text').length).toBeGreaterThan(5);
    say({ kind: 'move', dir: 'back' }); say({ kind: 'move', dir: 'back' });       // the praying line
    say({ kind: 'click' });
    expect(st.camp?.at).toBe('spells');
    say({ kind: 'click' });                                                      // the first line
    say({ kind: 'name-key', key: 'Escape' });
    expect([st.camp?.at, Array.from({ length: 80 }, (_, i) => g.s8(m + 0x89 + i)).some(v => v < 0)]).toEqual(['menu', true]);
    say({ kind: 'press', x: 20, y: 24 });                                        // the rest line
    expect(st.camp?.at).toBe('rest');
    engine.step(st, []); engine.step(st, []);
    for (let n = 0; n < 5 && st.camp?.at === 'rest'; n++) { say(st.camp.ask === null ? { kind: 'move', dir: 'left' } : { kind: 'name-key', key: 'Escape' }); engine.step(st, []); }
    expect(st.camp?.at).toBe('menu');
    st.camp = { at: 'options', cursor: 1 };
    say({ kind: 'click' });
    expect(st.slot).toBe('save');
    say({ kind: 'slot-done', ok: true });
    expect([st.slot, engine.restore(st.world, engine.save(st)).camp]).toEqual([null, null]);
  });

  it('a flying spell cast from a mage\'s book crosses the squares and hurts the monster it reaches', async () => {
    const { st, i } = await meet(), g = st.g, m = 0xe608, mon = M.base + M.size * i;
    g.w8(m + 1, 1); g.w16(m + 0x1b, 90); g.w16(m + 0x1d, 90); g.w8(m + 0x26, 9); g.w32(m + 0x149, 0); g.w8(m + 0x20, 0);
    for (let k = 0; k < 80; k++) g.w8(m + 0x39 + k, 0);
    g.w8(m + 0x39, 4);
    const book = Array.from({ length: 599 }, (_, n) => n + 1).find(n => g.s8(0x71ca + 14 * n + 4) === 0x1d)!;
    g.w16(m + 0xdd, book);
    g.w8(0x1f9a + g.s8(m + 0x22), 0xff);                                         // whatever the class, it may hold it
    const type = T.base + T.size * g.s8(mon);
    g.w16(type + 0x10, 0); g.w8(type + 0x2a, 0);                                 // nothing turns magic aside
    g.w16(mon + 0xe, 200);
    engine.step(st, [{ kind: 'use', member: 0, hand: 0 }]);
    engine.step(st, [{ kind: 'press', x: 80, y: 133 }]);
    const flying = () => Array.from({ length: 10 }, (_, k) => g.u8(0xcc5c + 18 * k)).filter(v => v === 2).length;
    expect([flying(), g.s8(m + 0x39)]).toEqual([1, 0]);
    const kept = engine.restore(st.world, engine.save(st));
    expect(kept.g.u8(0xcc5c)).toBe(2);
    for (let t = 0; t < 200 && g.s16(mon + 0xe) === 200 && g.u16(mon + 2); t++) engine.step(st, []);
    expect([g.s16(mon + 0xe) < 200, flying(), st.log.join(' ').includes('bursts')]).toEqual([true, 0, true]);
  });

  it('a holy symbol in a hand opens the book: a healing spell asks whom, a blessing runs out, a spell not ported is kept', async () => {
    const { st } = await meet(), g = st.g;
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);
    const m = 0xe608, say = (cmd: Parameters<typeof engine.step>[1][number]) => engine.step(st, [cmd]);
    const list = (i: number) => g.s8(m + 0x89 + i);
    for (let c = 1; c < 6; c++) g.w8(m + 0x159 * c + 1, 0);
    g.w8(m + 1, 1); g.w16(m + 0x1b, 5); g.w16(m + 0x1d, 30); g.w8(m + 0x26, 5); g.w32(m + 0x149, 0); g.w8(m + 0x20, 0);
    for (let i = 0; i < 80; i++) g.w8(m + 0x89 + i, 0);
    [3, 1, 24].forEach((n, i) => g.w8(m + 0x89 + i, n));                         // cure, bless, true seeing (not ported)
    const symbol = Array.from({ length: 599 }, (_, i) => i + 1).find(i => g.s8(0x71ca + 14 * i + 4) === 0x1e)!;
    g.w16(m + 0xdd, symbol);
    g.w8(0x1f9a + g.s8(m + 0x22), 0xff);                                         // whatever the class, it may hold it
    say({ kind: 'use', member: 0, hand: 0 });
    const book = () => engine.view(st).book;
    expect(book()?.filter(o => o[0] === 'text').length).toBeGreaterThan(2);
    const line = (n: number) => say({ kind: 'press', x: 80, y: 133 + 6 * n });
    line(2);                                                                     // not ported: said, nothing spent
    expect([list(0), list(1), list(2), st.log.join(' ').includes('not in the remake')]).toEqual([3, 1, 24, true]);
    line(0);
    expect([engine.view(st).choosing, list(0), list(1), list(8)]).toEqual([true, 1, 24, -3]);
    const back = engine.restore(st.world, engine.save(st));
    expect([back.choosing, engine.view(back).book?.length]).toEqual([true, book()!.length]);
    say({ kind: 'press', x: 200, y: 20 });                                       // the first member's box
    expect([engine.view(st).choosing, g.s16(m + 0x1b) > 5, g.u8(m + 0x20) & 4]).toEqual([false, true, 4]);
    // the program breaks the line between the name and what follows; the log's one line keeps them apart
    expect(st.log.some(l => /^\S.* [a-z]{2}$/i.test(l))).toBe(true);
    line(0);
    expect(list(0)).toBe(1);                                                     // the hands still wait
    for (let t = 0; t < 80; t++) engine.step(st, []);
    expect(g.u8(m + 0x20) & 4).toBe(0);
    line(0);                                                                     // the blessing
    expect([g.u32(0x6ddc) & 0x400, list(7), list(8)]).toEqual([0x400, -3, -1]);
    for (let t = 0; t < 6 * 546 + 10; t++) engine.step(st, []);
    expect([g.u32(0x6ddc) & 0x400, st.log.length > 0]).toEqual([0, true]);
    say({ kind: 'press', x: 100, y: 172 });                                      // the bottom line shuts the book
    expect(book()).toBeNull();
  });

  it('a potion, a wand and a scroll in a hand are used up as the game does it, and the potion wears off', async () => {
    const { st } = await meet(), g = st.g;
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);
    const m = 0xe608;
    g.w8(m + 1, 1); g.w16(m + 0x1b, 5); g.w16(m + 0x1d, 30); g.w32(m + 0x149, 0); g.w8(m + 0x20, 0);
    g.w8(0x1f9a + g.s8(m + 0x22), 0xff);                                         // whatever the class, it may hold them
    const item = (n: number) => 0x71ca + 14 * n;
    const find = (use: number) => Array.from({ length: 599 }, (_, i) => i + 1).find(i => (g.u16(0x946e + 16 * g.u8(item(i) + 4) + 14) & 0x7f) === use)!;
    const use = (n: number) => { g.w8(m + 0x20, 0); g.w16(m + 0xdd, n); return engine.step(st, [{ kind: 'use', member: 0, hand: 0 }]); };
    const potion = find(14), strength = g.u8(m + 0xd);
    g.w8(item(potion) + 0xd, 0);                                                 // a giant's strength
    use(potion);
    expect([g.u16(m + 0xdd), g.u8(m + 0xd), st.log.length > 0]).toEqual([0, 22, true]);
    for (let t = 0; t < 8 * 546 + 10; t++) engine.step(st, []);
    expect(g.u8(m + 0xd)).toBe(strength);
    const wand = find(18);
    g.w8(item(wand) + 0xd, 1); g.w8(item(wand) + 2, 2);                          // two charges
    use(wand);
    expect([g.u16(m + 0xdd), g.u8(item(wand) + 2) & 0x3f, g.u16(0x71c8)]).toEqual([wand, 1, 0]);
    use(wand);
    expect([g.u16(m + 0xdd), st.log.join(' ').includes('not in the remake')]).toEqual([0, false]);
    const scroll = find(10);
    g.w8(item(scroll) + 0xd, 36);                                                // a priest's healing, out of a scroll
    use(scroll);
    expect(engine.view(st).choosing).toBe(true);
    const back = engine.restore(st.world, engine.save(st));
    expect(back.choosing).toBe(true);
    engine.step(st, [{ kind: 'press', x: 200, y: 20 }]);                         // the first member's box
    expect([engine.view(st).choosing, g.u16(m + 0xdd), g.s16(m + 0x1b) > 5, g.u16(0x71c8)]).toEqual([false, 0, true, 0]);
  });

  it('food taken up and put to the food button on a member\'s page is eaten', async () => {
    const { st } = await meet(), g = st.g;
    for (let k = 0; k < M.count; k++) g.w16(M.base + M.size * k + 2, 0);
    const m = 0xe608, item = (n: number) => 0x71ca + 14 * n;
    const food = Array.from({ length: 599 }, (_, i) => i + 1).find(i => g.u8(item(i) + 4) === 0x1f && g.s8(item(i) + 0xd) > 0)!;
    g.w8(m + 1, 1); g.w16(m + 0x1b, 20); g.w8(m + 0x25, 3);
    g.w8(0x6655, 0); g.w8(0xee3a, 1); g.w8(0x9317, 0); g.w16(0x6dd6, food);
    engine.step(st, [{ kind: 'press', x: 250, y: 45 }]);
    expect([g.u16(0x6dd6), g.u8(m + 0x25)]).toEqual([0, Math.min(100, 3 + g.s8(item(food) + 0xd))]);
  });

  it('a monster comes to the party and strikes it; the hit shows and passes', async () => {
    const { world, st, i } = await meet(), g = st.g;
    const far = () => distance(monster(g, i).at, g.u16(B.party));
    expect(far()).toBe(3);
    const seen = engine.view(st).ops.filter(o => o.op === 'shape').length;
    expect(seen).toBeGreaterThan(0);
    const hp = () => Array.from({ length: 6 }, (_, c) => g.s16(0xe608 + 0x159 * c + 0x1b));
    const before = hp();
    let marked = false;
    for (let t = 0; t < 1500; t++) {
      engine.step(st, []);
      marked ||= engine.view(st).panel.some(c => c.op === 'shape' && c.shape.kind === 'splat');
    }
    expect(far()).toBe(1);
    expect(marked).toBe(true);
    expect(hp().some((h, c) => h < before[c]!)).toBe(true);
    // its square is taken: the party cannot step onto it
    expect(g.passable(g.u16(B.party), g.u16(B.dir))).toBe(0xffff);
    const back = engine.restore(world, engine.save(st));
    expect([...back.g.d.subarray(M.base, M.base + M.size * M.count)]).toEqual([...g.d.subarray(M.base, M.base + M.size * M.count)]);
    expect(engine.view(back).ops).toEqual(engine.view(st).ops);
  });
  it('the game is over when nobody stands: the shell is told and nothing moves any more', async () => {
    const { st } = await meet(), g = st.g;
    for (let c = 0; c < 6; c++) g.w16(0xe608 + 0x159 * c + 0x1b, 1);
    expect(engine.over!(st)).toBe(false);
    let t = 0;
    for (; t < 20000 && !engine.over!(st); t++) engine.step(st, []);
    expect(engine.over!(st)).toBe(true);
    expect(engine.view(st).over).toContain('fallen');
    const was = [st.tick, g.u16(B.party), g.u16(B.dir)];
    engine.step(st, [{ kind: 'move', dir: 'back' }, { kind: 'turn', dir: 'right' }]);
    expect([st.tick, g.u16(B.party), g.u16(B.dir)]).toEqual(was);
  });
  it('a level left and entered again has its monsters where they were', async () => {
    const { st, i, level } = await meet(), g = st.g;
    for (let t = 0; t < 100; t++) engine.step(st, []);
    const at = monster(g, i).at, count = g.u8(g.block(at) + 4) & 7;
    g.call('level.load', level === 1 ? 2 : 1, 0);
    g.call('level.load', level, 0);
    expect([monster(g, i).at, g.u8(g.block(at) + 4) & 7]).toEqual([at, count]);
  });
});

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 engine, striking back', () => {
  const out = existsSync(join(DATA, 'START.EXE')) ? mkdtempSync(join(tmpdir(), 'eotb2s-')) : '';
  if (out) extract(DATA, out);
  const levels = out ? parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8'))) : [];
  const gfx = out ? parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8'))) : null;
  if (out) rmSync(out, { recursive: true, force: true });
  const engine = makeEotb2Engine(levels, gfx);
  const files = { has: () => true, size: () => 1, read: (n: string) => (existsSync(join(DATA, n)) ? new Uint8Array(readFileSync(join(DATA, n))) : undefined) };

  it('the two front members strike until a monster beside them dies, and the party learns from it', async () => {
    const world = await engine.load(files, 'dosvga'), st = engine.newGame(world, 1, { party: 'ready', level: 1 }), g = st.g;
    const at = (i: number) => g.u16(M.base + M.size * i + 2), alive = (i: number) => at(i) !== 0 && g.s16(M.base + M.size * i + 0xe) > 0;
    const xp = () => Array.from({ length: 6 }, (_, c) => g.u32(0xe608 + 0x159 * c + 0x29));
    const before = xp();
    const near = () => {
      const ahead = g.step(g.u16(B.party), g.u16(B.dir));
      for (let i = 0; i < M.count; i++) if (alive(i) && at(i) === ahead) return i;
      return -1;
    };
    // stand before the first monster, as the other tests do
    let target = -1;
    for (let i = 0; i < M.count && target < 0; i++) {
      if (!alive(i)) continue;
      for (let dir = 0; dir < 4; dir++) {
        const from = g.step(at(i), dir);
        if (g.passable(from, dir ^ 2) === 0xffff && !g.u16(g.block(from) + 8) && (g.u8(g.block(from) + 4) & 7) === 0) { g.w16(B.party, from); g.w16(B.dir, dir ^ 2); target = near(); if (target >= 0) break; }
      }
    }
    expect(target).toBeGreaterThanOrEqual(0);
    const dead: number[] = [];
    for (let t = 0; t < 6000 && !dead.length; t++) {
      const i = near();
      engine.step(st, t % 4 === 0 ? [{ kind: 'use', member: (t / 4) % 2, hand: 0 }] : []);
      if (i >= 0 && !alive(i)) dead.push(i);
    }
    // the white mark of a blow is gone a frame later
    engine.step(st, []);
    expect(Array.from({ length: M.count }, (_, i) => g.u8(M.base + M.size * i + 0x16) & 2).every(v => !v)).toBe(true);
    expect(dead.length).toBe(1);
    expect(xp().some((v, c) => v > before[c]!)).toBe(true);
    const back = engine.restore(world, engine.save(st));
    expect(engine.view(back)).toEqual(engine.view(st));
  });
});
