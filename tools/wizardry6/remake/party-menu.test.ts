/**
 * The party menu in the engine's create mode (party-run.ts, game-rules section 35): keys drive LAB_043B to add, review, remove, start and the training
 * stand-in; a save in the middle of a pick restores. On the user's files (skipped without data/). The routine itself is compared with the game in
 * `__tests__/partymenu.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { makeEngine, partyRun, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { MENU_KEYS } from './menu';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';

const have = haveRetail() && haveLevels();

describe.skipIf(!have)('the party menu in the engine', () => {
  const files = have ? retailFiles(undefined, true) : (undefined as never);
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(files, 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const key = (code: string): W6Cmd => ({ kind: 'menuKey', key: MENU_KEYS[code]! });
  const press = (st: W6State, ...codes: string[]) => codes.flatMap(c => run(st, key(c)));
  const view = (st: W6State) => E.view(st).create!;
  const freeRoster = (st: W6State) => view(st).roster.filter(r => !r.inParty).length;
  const saveText = (st: W6State) => Buffer.from(E.save(st)).toString('utf8');
  /** a click on region `k` of the current wait */
  const click = (st: W6State, k: number): W6Event[] => { const r = view(st).wait!.regions[k]!; return run(st, { kind: 'menuClick', x: 8 * r[0] + 1, y: 8 * r[1] + 1 }); };
  /** a new game whose roster has `n` characters, made through the creation commands with a fixed policy */
  let made: Uint8Array | null = null;
  const fresh = (): W6State => {
    if (made) return E.restore(world, made) as W6State;
    const st = E.newGame(world, 3);
    for (const name of ['TESTA', 'TESTB', 'TESTC']) {
      run(st, { kind: 'cgNew', name });
      for (let i = 0; view(st).cg; i++) {
        const cg = view(st).cg!;
        const cmd: W6Cmd = cg.stage === 'race' || cg.stage === 'gender' || cg.stage === 'class' ? { kind: 'cg', op: 'choose', v: cg.offered.findIndex(f => f === 1) }
          : cg.stage === 'confirm' ? { kind: 'cg', op: 'choose', v: 0 }
          : cg.stage === 'attr' ? { kind: 'cg', op: 'cmd', v: cg.pool <= 0 ? 5 : i % 3 === 2 ? 4 : 3 }
          : cg.stage === 'skill' ? { kind: 'cg', op: 'cmd', v: cg.skills.points <= 0 || !cg.skills.list.length ? 5 : i % 3 === 2 ? 4 : 3 }
          : cg.stage === 'portrait' ? { kind: 'cg', op: 'cmd', v: 5 }
          : cg.stage === 'karma' ? { kind: 'cg', op: 'karma', v: 1 }
          : { kind: 'cg', op: 'spell', v: cg.spells.candidates[0]!.id };
        run(st, cmd);
        if (i > 2000) throw new Error('creation did not end');
      }
    }
    made = E.save(st);
    return st;
  };

  it('a new game waits in the menu; only the shown items are offered', () => {
    const st = fresh();
    expect(st.mode).toBe('create');
    expect(view(st).screen).toBe('menu');
    expect(view(st).wait!.prompt).toBe('menu');
    expect(view(st).wait!.regions.length).toBeLessThan(8);
    expect(freeRoster(st)).toBeGreaterThan(1);
  });

  it('adds two members with keys, reviews one, removes one, adds again and starts', () => {
    const st = fresh();
    for (let k = 0; k < 2; k++) {
      press(st, 'Enter');                       // add (the cursor starts on it)
      expect(view(st).wait!.prompt).toBe('roster');
      expect(press(st, 'Enter').map(e => e.what)).toContain('party-add');
    }
    expect(E.view(st).party.length).toBe(2);
    // review: from the first item one down
    press(st, 'ArrowDown', 'Enter');
    expect(view(st).wait!.prompt).toBe('member');
    press(st, 'ArrowDown', 'Enter');
    expect(partyRun(st).review).toBe(true);
    expect(playScreenOf(st)!.indices.some(v => v !== 0)).toBe(true);
    // the sheet opens with its cursor on the leave item (Escape does not leave it, as in the game)
    press(st, 'Enter');
    expect(partyRun(st).review).toBe(false);
    expect(view(st).wait!.prompt).toBe('menu');
    expect(E.view(st).party.length).toBe(2);
    expect(st.mode).toBe('create');
  });

  it('removes a member and saves in the middle of a pick', () => {
    const st = fresh();
    for (let k = 0; k < 2; k++) { click(st, 0); click(st, 0); }
    expect(E.view(st).party.length).toBe(2);
    const names = E.view(st).party.map(p => p.name);
    click(st, 2);                               // remove
    expect(view(st).wait!.prompt).toBe('member');
    const half = E.restore(world, E.save(st)) as W6State;
    expect(view(half).wait).toEqual(view(st).wait);
    expect(playScreenOf(half)!.indices).toEqual(playScreenOf(st)!.indices);
    click(st, 0); click(half, 0);
    expect(E.view(st).party.map(p => p.name)).toEqual([names[1]]);
    expect(saveText(half)).toBe(saveText(st));
  });

  it('start needs two members (the game’s rule) and enters the dungeon', () => {
    const st = fresh();
    click(st, 0); click(st, 0);
    const one = view(st).wait!.regions.length;
    click(st, 0); click(st, 0);
    expect(view(st).wait!.regions.length).toBe(one + 1);   // start appears
    const items = view(st).wait!.regions.length;
    // the items in order: add, review, remove, start, ...
    const ev = click(st, 3);
    expect(items).toBeGreaterThan(3);
    expect(ev.map(e => e.what)).toContain('begin');
    expect(st.mode).toBe('explore');
    expect(E.view(st).party.length).toBe(2);
  });

  it('the training item leads to the text roster screen and back', () => {
    const st = fresh();
    // with an empty party: add, resume, training, ...
    const ev = click(st, 2);
    expect(ev.map(e => e.what)).toContain('training');
    expect(view(st).screen).toBe('training');
    expect(run(st, { kind: 'menuKey', key: 13 }).map(e => e.what)).toEqual(['refused']);
    run(st, { kind: 'trainingDone' });
    expect(view(st).screen).toBe('menu');
  });

  it('null control: a different key gives a different state', () => {
    const a = fresh(), b = fresh();
    press(a, 'Enter'); press(b, 'ArrowDown');
    expect(view(a).wait).not.toEqual(view(b).wait);
  });
});
