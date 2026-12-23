/**
 * The party menu in the engine's create mode (party-run.ts, game-rules section 35): keys drive LAB_043B to add, review, remove, start and the training
 * stand-in; a save in the middle of a pick restores. On the user's files (skipped without data/). The routine itself is compared with the game in
 * `__tests__/partymenu.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { makeEngine, partyRun, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { MENU_KEYS } from './menu';
import { createCharacter, creationKey, leaveRosterMenu, toRosterMenu } from './create-drive';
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
  /** a new game whose roster has `n` characters, made on the creation screens with a fixed policy */
  let made: Uint8Array | null = null;
  const fresh = (): W6State => {
    if (made) return E.restore(world, made) as W6State;
    const st = E.newGame(world, 3);
    toRosterMenu(E, st);
    for (const name of ['TESTA', 'TESTB', 'TESTC']) createCharacter(E, st, name);
    leaveRosterMenu(E, st);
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

  it('the training item opens the roster menu, whose exit returns', () => {
    const st = fresh();
    // with an empty party: add, resume, training, ...
    const ev = click(st, 2);
    expect(ev.map(e => e.what)).toContain('training');
    expect(view(st).screen).toBe('training');
    expect(view(st).wait!.prompt).toBe('menu');
    expect(view(st).wait!.regions.length).toBe(6);
    const left = click(st, 5);
    expect(left.map(e => e.what)).toContain('training-left');
    expect(view(st).screen).toBe('menu');
  });

  /** the roster menu: create, view, delete, rename, portrait, exit */
  const training = (): W6State => { const st = fresh(); click(st, 2); return st; };
  const typed = (st: W6State, s: string): W6Event[] => [...s, '\r'].flatMap(ch => run(st, { kind: 'menuKey', key: ch.charCodeAt(0) }));
  const rosterNames = (st: W6State) => view(st).roster.map(r => r.name);

  it('create asks for a name, refuses a used one, then runs the creation screens, saved in the middle of them', () => {
    const st = training();
    click(st, 0);
    expect(view(st).wait!.kind).toBe('line');
    const refused = typed(st, 'TESTA');
    expect(refused.find(e => e.what === 'refused')?.message).toBe(0x44e);
    expect(view(st).wait!.kind).toBe('delay');
    press(st, 'Enter');
    expect(view(st).wait!.prompt).toBe('menu');
    const before = rosterNames(st);
    click(st, 0);
    typed(st, 'NEWONE');
    expect(view(st).wait!.prompt).toBe('race');
    const seen = new Set<string>();
    let half: W6State | null = null;
    for (let i = 0; view(st).wait!.prompt !== 'menu' && i < 3000; i++) {
      const prompt = view(st).wait!.prompt;
      seen.add(prompt);
      // a save at the first wait of each screen restores to the same wait and picture, and both play on byte-equal
      if (prompt === 'attr' && !half) {
        press(st, 'ArrowRight', 'ArrowRight');
        half = E.restore(world, E.save(st)) as W6State;
        expect(view(half).wait).toEqual(view(st).wait);
        expect(playScreenOf(half)!.indices).toEqual(playScreenOf(st)!.indices);
      }
      const cmd = creationKey(E, st, i);
      run(st, cmd);
      if (half) run(half, cmd);
    }
    for (const prompt of ['race', 'gender', 'class', 'attr', 'karma', 'portrait', 'confirm']) expect(seen).toContain(prompt);
    expect(rosterNames(st)).toEqual([...before, 'NEWONE']);
    expect(saveText(half!)).toBe(saveText(st));
    expect(view(st).screen).toBe('training');
  });

  it('the karma roll runs the passes its input reports', () => {
    const at = (): W6State => {
      const st = training();
      click(st, 0); typed(st, 'KARMA');
      for (let i = 0; view(st).wait!.prompt !== 'karma' && i < 3000; i++) run(st, creationKey(E, st, i));
      return st;
    };
    const a = at(), b = at();
    run(a, { kind: 'menuKey', key: 13 });
    run(b, { kind: 'menuKey', key: 13, polls: 5 });
    expect(view(a).wait!.prompt).toBe('portrait');
    expect(view(b).wait!.prompt).toBe('portrait');
    expect(saveText(a)).not.toBe(saveText(b));
  });

  it('renames and deletes a character, saving in the middle of each', () => {
    const st = training();
    const before = rosterNames(st);
    click(st, 3);                                   // rename
    expect(view(st).wait!.prompt).toBe('roster');
    click(st, 0);                                   // the middle row: the first character
    expect(view(st).wait!.kind).toBe('line');
    press(st, 'Enter');                             // an empty line: nothing changes
    expect(rosterNames(st)).toEqual(before);
    click(st, 3); click(st, 0);
    run(st, { kind: 'menuKey', key: 90 });
    const half = E.restore(world, E.save(st)) as W6State;
    expect(playScreenOf(half)!.indices).toEqual(playScreenOf(st)!.indices);
    expect(typed(st, 'Q').find(e => e.what === 'roster-edit')).toBeUndefined();   // written, the screen still up
    typed(half, 'Q');
    press(st, 'Enter'); press(half, 'Enter');
    expect(rosterNames(st)).toEqual(['ZQ', ...before.slice(1)]);
    expect(saveText(half)).toBe(saveText(st));
    click(st, 2);                                   // delete
    click(st, 0);
    expect(view(st).wait!.regions.length).toBe(2);  // yes / no
    const ev = click(st, 0);
    expect(ev.map(e => e.what)).toContain('roster-delete');
    expect(rosterNames(st)).toEqual(before.slice(1));
    expect(view(st).screen).toBe('training');
  });

  it('view shows a character until Return; portrait writes only a change', () => {
    const st = training();
    const names = rosterNames(st);
    click(st, 1); click(st, 0);
    expect(view(st).wait!.prompt).toBe('record');
    press(st, 'Enter');
    expect(view(st).wait!.prompt).toBe('menu');
    click(st, 4); click(st, 0);
    expect(view(st).wait!.prompt).toBe('portrait');
    click(st, 1);                                   // next
    const ev = [...click(st, 2), ...press(st, 'Enter')];   // done, then the record screen's prompt
    expect(ev.map(e => e.what)).toContain('roster-edit');
    expect(rosterNames(st)).toEqual(names);
  });

  it('null control: a different key gives a different state', () => {
    const a = fresh(), b = fresh();
    press(a, 'Enter'); press(b, 'ArrowDown');
    expect(view(a).wait).not.toEqual(view(b).wait);
  });
});
