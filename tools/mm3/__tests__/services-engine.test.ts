/** The town services in the shell engine, on the user's files (skipped without them): no places or values are written here. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, type Mm3Cmd, type Mm3State, type WorldJson } from '../remake/engine';
import { itemScreen } from '../items';
import { CHAR0 } from '../rules';
import { g } from '../rules-mem';
import { MOVE, W } from '../walk';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && existsSync(`${ASSETS}/world.json`);
const [BANK, SMITHY, INN, TAVERN, TEMPLE, TRAINING] = [0, 1, 3, 4, 5, 6];
const key = (code: number): Mm3Cmd => ({ kind: 'fight', code });
const letter = (c: string) => key(c.charCodeAt(0));

describe.skipIf(!present)('mm3 town services in the engine', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const world = () => engine.load(files, 'amiga') as ReturnType<typeof engine.load> & object;
  /** a new game with the party walked (by warp) to a town door: the square's own script is read from the user's files */
  const atDoor = (service: number, minutes: number): Mm3State => {
    const st = engine.newGame(world() as never, 1);
    const ev = st.world.events.get(st.m.r8(g(W.map)))!;
    for (let i = 0; i < ev.length; i += ev[i]! + 1) {
      if (ev[i + 5] !== 0x11 || ev[i + 6] !== service) continue;
      const facing = ev[i + 3]! < 4 ? ev[i + 3]! : 0;
      st.m.w8(g(W.x), ev[i + 1]!); st.m.w8(g(W.y), ev[i + 2]!); st.m.w8(g(W.facing), facing);
      st.m.w16(g(-0x131a), minutes);
      st.m.w8(g(0x715e), minutes >= 0x12c && minutes < 0x4ec ? 0 : 1);      // the night flag the clock keeps
      engine.step(st, [{ kind: 'move', code: MOVE.left }]);
      for (let t = 0; t < 4 && !st.ask; t++) engine.step(st, [{ kind: 'move', code: MOVE.left }]);
      return st;
    }
    throw new Error(`no door of service ${service}`);
  };
  const steps = (st: Mm3State, ...cmds: Mm3Cmd[]) => { for (const c of cmds) engine.step(st, [c]); };
  const gold = (st: Mm3State) => st.m.r32(g(-0x1308));
  const chr = () => g(CHAR0);
  const pack = (st: Mm3State) => Array.from({ length: 18 }, (_, i) => st.m.r8(chr() + 0xdc + i)).filter(Boolean).length;
  const text = (st: Mm3State) => engine.view(st).window.join('\n');
  const place = (st: Mm3State) => [engine.view(st).x, engine.view(st).y, engine.view(st).facing].join();

  it('opens each door on the screen of its service and leaves the party outside', () => {
    for (const [service, minutes] of [[BANK, 600], [SMITHY, 600], [TAVERN, 1200], [TEMPLE, 600], [TRAINING, 600], [INN, 600]] as const) {
      const st = atDoor(service, minutes);
      expect(st.ask?.kind, `service ${service}`).toBe('svc');
      const inside = place(st);
      steps(st, letter('N'));
      expect(st.ask, `service ${service}`).toBeNull();
      expect(place(st)).not.toBe(inside);
    }
  });

  it('moves the picture behind each door, by the frames of the user\'s program', () => {
    for (const [service, minutes] of [[BANK, 600], [SMITHY, 600], [TAVERN, 1300], [TRAINING, 600]] as const) {
      const st = atDoor(service, minutes);
      const moving = Object.values(engine.view(st).shown.screen!.lists).flat().filter(i => i.cycle);
      expect(moving.length, `service ${service}`).toBe(1);
      const { frames } = moving[0]!.cycle!;
      expect(new Set(frames).size, `service ${service}`).toBeGreaterThan(3);
      expect(Math.max(...frames), `service ${service}`).toBeLessThan(32);
    }
  });

  it('keeps shut doors shut', () => {
    for (const [service, minutes] of [[BANK, 100], [SMITHY, 100], [TAVERN, 600], [TRAINING, 100]] as const) {
      const st = atDoor(service, minutes);
      // the program's notice waits for a key
      expect(st.ask?.kind, `service ${service}`).toBe('svc');
      expect(engine.view(st).shown.boxes?.length, `service ${service}`).toBe(1);
      steps(st, key(27));
      expect(st.ask, `service ${service}`).toBeNull();
    }
  });

  it('banks gold and saves in the middle of a screen', () => {
    const st = atDoor(BANK, 600);
    st.m.w32(g(-0x1308), 500);
    steps(st, letter('Y'), letter('D'), letter('O'));
    expect(st.ask?.kind).toBe('text');
    steps(st, { kind: 'type', text: '200' });
    // while a screen waits, the memory is that from before the command; the screen already shows the new sums
    expect(text(st)).toContain('Party: Gold 300');
    expect(text(st)).toContain('Bank: Gold 200');
    const back = engine.restore(world() as never, engine.save(st));
    expect(back.ask?.kind).toBe('svc');
    expect(engine.view(back).window).toEqual(engine.view(st).window);
    steps(back, key(27), key(27));
    expect(back.ask).toBeNull();
    expect([gold(back), back.m.r32(g(-0x1310))]).toEqual([300, 200]);
  });

  it('buys a thing, wears it, sells one and keeps it all through a save', () => {
    const st = atDoor(SMITHY, 600);
    st.m.w32(g(-0x1308), 1_000_000);
    steps(st, letter('Y'), letter('B'));
    expect(st.ask?.kind).toBe('shop');
    const before = pack(st), had = gold(st);
    steps(st, key(49), letter('Y'));
    const saved = engine.save(st);
    const back = engine.restore(world() as never, saved);
    steps(back, key(27));                                  // back to the smithy's menu
    steps(back, key(27));
    expect(back.ask).toBeNull();
    expect(pack(back), text(back)).toBe(before + 1);
    expect(gold(back)).toBeLessThan(had);
    // wear it from the member page
    const told: string[] = [], keys = [49 + before, 69, 27, 27];
    itemScreen(back.m, chr(), 0, { key: () => keys.shift() ?? 27, note: n => told.push(n.what), use: () => {} });
    expect(back.m.r8(chr() + 0x7d + before) > 0 || told.length > 0).toBe(true);
    // sell at the same counter
    const shop = atDoor(SMITHY, 600);
    steps(shop, letter('Y'), letter('I'));
    const count = pack(shop), purse = gold(shop);
    steps(shop, letter('S'), key(49), letter('Y'), key(27), key(27));
    expect(shop.ask).toBeNull();
    expect(pack(shop), text(shop)).toBe(count - 1);
    expect(gold(shop)).toBeGreaterThan(purse);
  });

  it('signs in at the inn and walks out on the same map', () => {
    const st = atDoor(INN, 600);
    const map = engine.view(st).map, day = st.m.r8(g(-0x1327));
    steps(st, letter('Y'));
    // the roster screen follows; E leaves it
    expect(engine.view(st).inn?.screen).toBe('roster');
    steps(st, letter('E'));
    expect(st.ask).toBeNull();
    expect(engine.view(st).map).toBe(map);
    expect(st.m.r8(g(-0x1327))).toBe((day + 1) % 100);
  });
});

describe.skipIf(!present)('mm3 guild, jester and shop restocking in the engine', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const world = () => engine.load(files, 'amiga') as ReturnType<typeof engine.load> & object;

  it('buys a spell at the guild for a member, and keeps it through a save', () => {
    const st = engine.newGame(world() as never, 1);
    const ev = st.world.events.get(st.m.r8(g(W.map)))!;
    let at = -1;
    for (let i = 0; i < ev.length; i += ev[i]! + 1) if (ev[i + 5] === 0x11 && ev[i + 6] === 2) { at = i; break; }
    expect(at).toBeGreaterThanOrEqual(0);
    st.m.w8(g(W.x), ev[at + 1]!); st.m.w8(g(W.y), ev[at + 2]!); st.m.w8(g(W.facing), ev[at + 3]! < 4 ? ev[at + 3]! : 0);
    st.m.w16(g(-0x131a), 1300); st.m.w8(g(0x715e), 1);
    // prepared: membership for every member and gold to spend
    for (let i = 0; i < 6; i++) for (let k = 0x39; k < 0x3e; k++) st.m.w8(g(CHAR0) + i * 0x130 + k, 1);
    st.m.w32(g(-0x1308), 100_000);
    for (let t = 0; t < 5 && !st.ask; t++) engine.step(st, [{ kind: 'move', code: MOVE.left }]);
    expect(st.ask?.kind).toBe('svc');
    const caster = [0, 1, 2, 3, 4, 5].find(i => [3, 4].includes(st.m.r8(g(CHAR0) + i * 0x130 + 0x13)))!;
    st.m.w8(g(CHAR0) + caster * 0x130 + 0x23, 5);     // a new character already knows all there is at level 1
    const flags = (s: Mm3State) => Array.from({ length: 36 }, (_, k) => s.m.r8(g(CHAR0) + caster * 0x130 + 0x53 + k)).filter(Boolean).length;
    const had = flags(st), steps = (s: Mm3State, ...codes: number[]) => { for (const code of codes) engine.step(s, [{ kind: 'fight', code }]); };
    steps(st, 0x59, 201 + caster, 0x42);
    expect(st.ask?.kind, engine.view(st).window.join('\n')).toBe('shop');
    steps(st, 0x31);
    steps(st, 0x59);
    const back = engine.restore(world() as never, engine.save(st));
    steps(back, 27, 27);
    expect(back.ask, engine.view(back).window.join('\n')).toBeNull();
    expect(flags(back)).toBe(had + 1);
    expect(back.m.r32(g(-0x1308))).toBeLessThan(100_000);
  });
});
