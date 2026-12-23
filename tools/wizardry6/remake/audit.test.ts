/**
 * What the play audit found and fixed (docs/wizardry6/remake-audit-2026-12.md), on the user's files (skipped without them): the start of a new game, the
 * exploration loop, a wiped party, the kept roster, the fountain's pick, the input mode of the menus, late input, and an equip order in a fight.
 * Run: `npx vitest run tools/wizardry6/remake/audit.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { describeEvent, makeEngine, optRun, rosterToKeep, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles, RETAIL_DIR } from './node-files';
import { A4 } from './image';
import { fuzz } from './fuzz';

const have = haveRetail() && haveLevels();

describe.skipIf(!have)('W6 play audit', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world = have ? (E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...c: W6Cmd[]): W6Event[] => E.step(st, c);
  const stub = (seed = 4): W6State => E.newGame(world, seed, { start: 'stub' });
  const what = (ev: W6Event[]): string[] => ev.map(e => e.what);
  const click = (r: readonly number[]): W6Cmd => ({ kind: 'menuClick', x: r[0]! * 8 + 2, y: r[1]! * 8 + 2 });
  const key = (k: number): W6Cmd => ({ kind: 'menuKey', key: k });

  it('the opening walk-in: every push has its view before it, the texts wait between them, and it ends four squares on', () => {
    const st = stub();
    const ev = run(st, { kind: 'warp', level: 0, x: 117, y: 107, facing: 0 }), w = what(ev);
    expect(w.filter(x => x === 'pushed').length).toBeGreaterThan(1);
    expect(w).toContain('message');
    expect(w).toContain('wait');
    expect(w.indexOf('message')).toBeLessThan(w.lastIndexOf('pushed'));
    expect(st.pose).toMatchObject({ level: 0, x: 117, y: 111 });
    expect(st.mode).toBe('explore');
  });

  it('every command of the exploration loop is a turn of the world clock: a turn, a step, a refused step', () => {
    const st = stub(), clock = () => E.view(st).clock;
    let c = clock();
    run(st, { kind: 'turn', by: 1 });
    expect(clock()).toBe(c + 1); c = clock();
    let bumped = false;
    for (let i = 0; i < 12 && !bumped; i++) {
      c = clock();
      bumped = !what(run(st, { kind: 'move', dir: 'forward' })).includes('step');
      expect(clock()).toBe(c + 1);
    }
    expect(bumped).toBe(true);
  });

  it('a guarded treasure square: the fight first, what the square shows after it', () => {
    const st = stub();
    const ev = what(run(st, { kind: 'warp', level: 0, x: 3, y: 2, facing: 0 }, { kind: 'move', dir: 'forward' }));   // a treasure square with an armed fight
    expect(ev).toContain('scripted-spot');
    expect(ev).not.toContain('message');
    expect(st.mode).toBe('combat');
    const g = E.view(st).fight!.groups;
    for (let k = 0; k < g.length; k++) { const b = st.m.u32(A4 - 15266 + 4 * (k + 1)); for (let i = 0; i < g[k]!.living; i++) st.m.w16(b + 44 * i + 2, 1); }   // forced: one hit point each
    for (let i = 0; i < 6; i++) for (const d of [24, 26]) st.m.w16(A4 - 17922 + 432 * i + d, 300);
    const seen: string[] = [];
    for (let i = 0; i < 600 && (st.mode as string) !== 'explore'; i++) { const w = E.view(st).fight?.menu; seen.push(...what(run(st, w?.regions.length ? click(w.regions[0]!) : key(13)))); }
    expect(st.mode).toBe('explore');
    expect(seen).toContain('chest-done');                     // the won fight's module
    expect(seen.lastIndexOf('message')).toBeGreaterThan(seen.indexOf('chest-done'));
  });

  it('a wiped party: the graveyard takes one key, then the party menu with nobody in it and nobody marked as away', () => {
    const st = stub();
    st.m.w8(A4 - 29122, 2);                                   // the first roster entry is in the party
    expect(what(run(st, { kind: 'warp', level: 3, x: 11, y: 4, facing: 0 }))).toContain('party-wiped');
    expect(st.mode).toBe('over');
    expect(E.view(st).gameOver).toBeTruthy();
    expect(what(run(st, key(13)))).toContain('graveyard-left');
    expect(st.mode).toBe('create');
    expect(E.view(st).party).toHaveLength(0);
    expect(st.m.u8(A4 - 29122)).toBe(1);
  });

  it('the kept roster goes into an untouched new game only, with nobody in a party', () => {
    const file = new Uint8Array(24 + 16 * 432); file.set([1, 0xb0, 0, 16]); file[8] = 2; file[9] = 1; file[24] = 0x51;
    const b64 = Buffer.from(file).toString('base64');
    const st = E.newGame(world, 4, { start: 'create' });
    run(st, { kind: 'roster', data: b64 });
    expect(Buffer.from(rosterToKeep(st), 'base64').subarray(8, 10)).toEqual(Buffer.from([1, 1]));
    expect(st.roster[24]).toBe(0x51);
    const used = E.newGame(world, 4, { start: 'create' });
    run(used, key(0x0b), { kind: 'roster', data: b64 });
    expect(used.roster[24]).not.toBe(0x51);
    const bad = E.newGame(world, 4, { start: 'create' });
    expect(what(run(bad, { kind: 'roster', data: 'AAAA' }))).toContain('refused');
  });

  it('a fountain asks who drinks: a click on a member drinks, the last entry leaves', () => {
    const at = { kind: 'warp', level: 0, x: 117, y: 119, facing: 0 } as W6Cmd;
    const a = stub(); run(a, at);
    expect(a.mode).toBe('fountain');
    const w = E.view(a) as unknown as { fountain?: { wait?: { regions: number[][] } } };
    expect(w).toBeTruthy();
    const ev = run(a, { kind: 'menuClick', x: 40, y: 164 });
    expect(what(ev)).toContain('drink');
    const b = stub(); run(b, at);
    expect(what(run(b, key(13)))).toContain('fountain-left');      // the cursor starts on leaving
    expect(b.mode).toBe('explore');
  });

  it('a hazard shows its lines with their pens, and a wait', () => {
    const st = stub(), ev = run(st, { kind: 'warp', level: 3, x: 11, y: 4, facing: 0 });
    expect(what(ev)).toContain('wait');
    expect(what(ev).indexOf('wait')).toBeLessThan(what(ev).indexOf('party-wiped'));
  });

  it('the menus follow the last input: keys show the cursor, the mouse its layout', () => {
    const mode = (st: W6State) => optRun(st).mem.u16(A4 - 18598);
    const st = stub();
    run(st, { kind: 'device', mouse: 0 }, { kind: 'options' } as W6Cmd);
    expect(st.mode).toBe('options');
    expect(mode(st)).toBe(0);
    run(st, { kind: 'menuClick', x: 319, y: 0 });
    expect(mode(st)).toBe(1);
    run(st, key(0x0b));
    expect(mode(st)).toBe(0);
    const twin = E.restore(world, E.save(st)) as W6State;
    expect(mode(twin)).toBe(0);
  });

  it('input for a round that is over is dropped', () => {
    const st = stub(); run(st, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 });
    const was = JSON.stringify(st.fight);
    run(st, { kind: 'menuKey', key: 0x0b, round: st.fight!.round + 1 });
    expect(JSON.stringify(st.fight)).toBe(was);
    run(st, { kind: 'menuKey', key: 0x0b, round: st.fight!.round });
    expect(JSON.stringify(st.fight)).not.toBe(was);
  });

  it('an equip order opens that member\'s sheet in the middle of the round, and the round then goes on with those who had not acted', () => {
    const fight = () => { const st = stub(); run(st, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 }); return st; };
    /** orders by clicks: the third entry (equip) for members in `who`, else the first */
    const order = (st: W6State, who: number[]): W6Event[] => {
      const ev: W6Event[] = [];
      for (let i = 0; i < 80 && st.mode === 'combat' && st.fight!.round === 0; i++) {
        const w = E.view(st).fight!.menu!;
        ev.push(...run(st, click(w.regions[w.prompt === 'menu' && w.regions.length > 3 && who.includes(w.member!) ? 2 : 0]!)));
      }
      return ev;
    };
    const st = fight();
    const first = order(st, [0, 2]);
    expect(what(first)).toContain('fight-sheet');
    expect(st.mode).toBe('options');
    expect(st.fight!.round).toBe(0);
    let live = st, ev: W6Event[] = [], n = 0;
    const members = [st.opts!.sheet];
    while (live.mode === 'options' && n++ < 4) {
      live = E.restore(world, E.save(live)) as W6State;        // a save in the sheet plays on
      const w = (E.view(live).options as unknown as { wait: { regions: number[][] } }).wait;
      ev = ev.concat(run(live, click(w.regions.at(-1)!)));
      if ((live.mode as string) === 'options') members.push(live.opts!.sheet);
    }
    expect([...members].sort()).toEqual([0, 2]);
    expect(live.mode).toBe('combat');
    expect(live.fight!.round).toBe(1);
    const acts = (e: W6Event[]) => e.filter(x => x.what === 'attack').length;
    expect(acts(ev)).toBeGreaterThan(0);                       // earlier builds dropped everything after the first equip order
    // null control: without an equip order no sheet opens
    const plain = fight();
    expect(what(order(plain, []))).not.toContain('fight-sheet');
  });

  it('the event log reads messages without the printers\' control characters', () => {
    const line = describeEvent({ what: 'message', tick: 1, id: 7, text: '^QX_YZ~0 AB\x07' } as never) ?? '';
    expect(line).not.toMatch(/[\^_~\x07]/);
    expect(line).toMatch(/AB$/);
  });

  // a random player with a seed: exceptions, dead waits, saves that play on differently (longer runs: `npx tsx tools/wizardry6/remake/fuzz.ts`)
  it.each([[1, false], [2, false], [3, true]])('a random player, seed %i (from the party menu: %s)', async (seed, create) => {
    await new Promise<void>(done => setTimeout(done, 0));
    expect(fuzz(E, world, { seed, steps: 500, create, saveEvery: 20, drawEvery: 20, warpEvery: 80 }).findings).toEqual([]);
  }, 120000);
});
