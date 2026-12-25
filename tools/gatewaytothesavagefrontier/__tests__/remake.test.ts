/** The remake engine: on a made-up script block and map, and (when the files are there) a start with the user's data. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeScreen } from '../remake/game-screen.ts';
import { fromBase64, toBase64, type GameJson } from '../remake/data.ts';
import { gameData, makeGatewayEngine, type Cmd, type State, type World } from '../remake/engine.ts';
import { readSavedGame, standInParty, walkerOf } from '../remake/party.ts';
import { keyWhileWaiting } from '../remake/screen.ts';
import { unpackString } from '../vm.ts';
import type { ViewData } from '../level-view.ts';

/** six-bit packing, the inverse of unpackString for upper-case text */
function pack(text: string): number[] {
  const codes = [...text].map((c) => c.charCodeAt(0) & 0x3f);
  const out: number[] = [];
  for (let i = 0; i < codes.length; i += 4) {
    const [a = 0, b = 0, c = 0, d = 0] = codes.slice(i, i + 4);
    out.push((a << 2) | (b >> 4), ((b << 4) & 0xff) | (c >> 2), ((c << 6) & 0xff) | d);
  }
  return out.slice(0, Math.ceil((codes.length * 6) / 8));
}
const lit = (t: string) => [0x80, pack(t).length, ...pack(t)];
const at = (a: number) => [1, a & 0xff, a >> 8];
const num = (v: number) => [0, v];

/** entry: load map 1, wait for a key, a two-way menu, a typed word compared with a made-up one */
function block(): Uint8Array {
  const code: number[] = [];
  const emit = (...b: number[]) => { code.push(...b); };
  const entry = 0x8014 + code.length;
  emit(0x21, ...num(1), ...num(0xff), ...num(0xff));
  emit(0x2d, ...at(0x0809));
  emit(0x2b, ...at(0x7a00), ...num(2), ...lit('LEFT'), ...lit('RIGHT'));
  emit(0x10, ...num(0), ...at(0x7a10));
  emit(0x03, 0x81, 0x10, 0x7a, ...lit('PLUGH'));
  emit(0x16); // if equal
  emit(0x09, ...num(1), ...at(0x7a01));
  emit(0x00);
  const quiet = 0x8014 + code.length;
  emit(0x00);
  const look = 0x8014 + code.length;
  emit(0x12, ...lit('SEEN'), 0x00);
  const header = [quiet, look, quiet, quiet, entry].flatMap((h) => [0, 2, h & 0xff, h >> 8]);
  return Uint8Array.from([...header, ...code]);
}

/** an open map but for one wall east of (7, 13), with the door bits of a locked door */
function planes(): Uint8Array {
  const p = new Uint8Array(1024);
  p.fill(0x55, 0x300); // every side open
  p[13 * 16 + 7] = 0x01;
  p[0x300 + 13 * 16 + 7] = 0x55 ^ (0x3 << 2);
  return p;
}

const json: GameJson = {
  scripts: { 1: toBase64(block()) }, monsters: { cha: {}, itm: {}, spc: {} }, items: {}, exeData: '', combat: { ground: {}, monsters: {}, heads: {}, bodies: {} }, itemTypes: '', strings: {},
  pictures: { pic: {}, big: {}, head: {}, body: {} }, screen: { tiles: toBase64(new Uint8Array(49 * 64).fill(7)), font: toBase64(new Uint8Array(768).fill(0xff)) },
  words: { classes: [], races: [], alignments: [], sexes: [], coins: [], status: [], items: ['W1'], spells: [] }, spells: '', ending: { palette: [], pages: [] },
};
const viewData: ViewData = { palette: [], colourTable: [], maps: { 1: toBase64(planes()) }, walls: {}, tiles: {}, skies: [], colours: {} };
const world: World = { game: gameData(json, viewData), party: { members: standInParty(), source: 'test' } };
const engine = makeGatewayEngine(world.game);
const go = (s: State, ...cmds: Cmd[]) => engine.step(s, cmds);
const temp = (s: State, a: number) => s.mem.temp[a - 0x7a00];

describe('the remake engine', () => {
  it('packs text the way the script machine unpacks it', () => {
    expect(String.fromCharCode(...unpackString(pack('PLUGH')))).toBe('PLUGH');
  });

  it('stops at each question and goes on with the answer, also after a save', () => {
    const s = engine.newGame(world, 1);
    expect([s.map, s.wait?.kind]).toEqual([1, 'key']);
    go(s, { kind: 'move', dir: 'forward' });
    expect(s.wait?.kind).toBe('key'); // walking does nothing while something is asked
    go(s, { kind: 'key' });
    expect(engine.view(s).wait).toEqual({ kind: 'menu', options: ['LEFT', 'RIGHT'] });
    const saved = engine.save(s);
    const t = engine.restore(world, saved);
    expect(engine.save(t)).toEqual(saved);
    go(t, { kind: 'choose', index: 1 });
    expect([temp(t, 0x7a00), t.wait?.kind]).toEqual([1, 'string']);
    const wrong = engine.restore(world, engine.save(t));
    go(wrong, { kind: 'text', value: 'xyzzy' });
    go(t, { kind: 'text', value: 'plugh' }); // the word this test made up
    expect([temp(t, 0x7a01), temp(wrong, 0x7a01), t.wait, t.running]).toEqual([1, 0, null, false]);
    expect(engine.view(s).x).toBe(7);
  });

  it('keeps the script\'s own strings out of a save', () => {
    const s = engine.newGame(world, 1);
    go(s, { kind: 'key' }, { kind: 'choose', index: 0 }, { kind: 'text', value: 'xyzzy' }, { kind: 'move', dir: 'forward' });
    const j = JSON.parse(new TextDecoder().decode(engine.save(s)));
    expect([j.script, j.vm.strings.flat()]).toEqual([[], []]);
    expect(JSON.stringify(j)).not.toContain(JSON.stringify([...'PLUGH'].map((c) => c.charCodeAt(0))).slice(1, -1));
  });

  const started = () => {
    const s = engine.newGame(world, 1);
    go(s, { kind: 'key' }, { kind: 'choose', index: 0 }, { kind: 'text', value: 'xyzzy' });
    return s;
  };

  it('turns, walks, keeps time and runs the look script', () => {
    const s = started();
    go(s, { kind: 'move', dir: 'forward' });
    expect([s.mem.globals.mapY, engine.view(s).minute]).toEqual([12, 1]);
    go(s, { kind: 'move', dir: 'about' }, { kind: 'move', dir: 'forward' });
    expect(s.mem.globals.mapY).toBe(13);
    go(s, { kind: 'search' }, { kind: 'look' });
    expect([engine.view(s).minute, engine.view(s).searching, s.lines]).toEqual([12, true, ['SEEN']]);
  });

  it('asks at a locked door, and bashes it open', () => {
    const s = started();
    go(s, { kind: 'move', dir: 'right' }, { kind: 'move', dir: 'forward' });
    expect(engine.view(s).wait).toEqual({ kind: 'door', options: ['bash', 'exit'] });
    go(s, { kind: 'choose', index: 1 });
    expect([s.wait, s.mem.globals.mapX]).toEqual([null, 7]);
    for (let i = 0; i < 20 && s.mem.globals.mapX === 7; i++) go(s, ...(s.wait ? [{ kind: 'choose', index: 0 } as const] : [{ kind: 'move', dir: 'forward' } as const]));
    expect(s.mem.globals.mapX).toBe(8);
    expect(s.planes).not.toEqual(fromBase64(viewData.maps[1]));
  });

  it('asks again where the game would hang on a wizard-locked door', () => {
    const s = started();
    s.planes![0x300 + 13 * 16 + 7] |= 0x3 << 2;
    s.members[0].record[0x11] = 18;
    s.members[0].record[0x1c] = 0;
    go(s, { kind: 'move', dir: 'right' }, { kind: 'move', dir: 'forward' });
    const ev = go(s, { kind: 'choose', index: 0 });
    expect(ev).toContainEqual({ type: 'door', text: 'The door holds.' });
    expect([s.wait?.kind, s.mem.globals.mapX]).toEqual(['door', 7]);
    go(s, { kind: 'choose', index: 1 });
    expect([s.wait, s.tasks]).toEqual([null, []]);
  });

  it('makes camp, shows a character there, rests and comes out again', () => {
    const s = engine.newGame(world, 1);
    go(s, { kind: 'key' });
    for (let i = 0; i < 10 && s.wait; i++) go(s, s.wait.kind === 'yesno' ? { kind: 'answer', yes: false } : s.wait.kind === 'key' ? { kind: 'key' } : s.wait.kind === 'string' || s.wait.kind === 'number' ? { kind: 'text', value: 'NOTHING' } : { kind: 'choose', index: 0 });
    const pick = (name: string) => go(s, { kind: 'choose', index: engine.view(s).wait!.options!.indexOf(name) });
    go(s, { kind: 'camp' });
    expect(s.wait?.kind).toBe('camp');
    pick('View');
    expect(s.wait?.kind).toBe('sheet');
    pick('Exit');
    expect(s.wait?.kind).toBe('camp');
    const before = engine.view(s);
    pick('Rest');
    pick('More');
    const resumed = engine.restore(world, engine.save(s));
    expect(engine.view(resumed).sheet).toEqual(engine.view(s).sheet);
    pick('Begin');
    const after = engine.view(s);
    expect(after.hour * 60 + after.minute).toBe((before.hour * 60 + before.minute + 60) % 1440);
    pick('Exit');
    expect([s.wait, s.over]).toEqual([null, null]);
  });

  it('leaves the camp and the character screen with Escape, and draws them on the 320 x 200 screen', () => {
    const s = engine.newGame(world, 1);
    go(s, { kind: 'key' });
    for (let i = 0; i < 10 && s.wait; i++) go(s, s.wait.kind === 'yesno' ? { kind: 'answer', yes: false } : s.wait.kind === 'key' ? { kind: 'key' } : s.wait.kind === 'string' || s.wait.kind === 'number' ? { kind: 'text', value: 'NOTHING' } : { kind: 'choose', index: 0 });
    const art = { tiles: fromBase64(json.screen.tiles), font: fromBase64(json.screen.font) };
    const esc = () => go(s, keyWhileWaiting(engine.view(s).wait!, 'Escape', '').cmd!);
    const walk = composeScreen(art, engine.view(s), '');
    expect([walk.window, walk.pixels.length]).toEqual([true, 64000]);

    go(s, { kind: 'camp' });
    const page = composeScreen(art, engine.view(s), '');
    expect([page.window, page.spots.length > 0]).toEqual([false, true]);
    go(s, { kind: 'choose', index: engine.view(s).wait!.options!.indexOf('View') });
    esc();
    expect(s.wait?.kind).toBe('camp');
    esc();
    expect(s.wait).toBeNull();

    go(s, { kind: 'sheet' });
    go(s, { kind: 'choose', index: engine.view(s).wait!.options!.indexOf('Items') });
    esc();
    expect(engine.view(s).sheet?.page).toBe('sheet');
    esc();
    expect(s.wait).toBeNull();
    // the other questions are not answered by it
    expect(keyWhileWaiting({ kind: 'menu', options: ['YES', 'EXIT'] }, 'Escape', '').cmd).toBeNull();
  });

  it('takes keys as answers', () => {
    const menu = { kind: 'menu' as const, options: ['YES', 'NO'] };
    expect(keyWhileWaiting(menu, 'n', '').cmd).toEqual({ kind: 'choose', index: 1 });
    expect(keyWhileWaiting(menu, 'Enter', '').cmd).toEqual({ kind: 'choose', index: 0 });
    expect(keyWhileWaiting(menu, 'w', '').cmd).toBeNull();
    const line = keyWhileWaiting({ kind: 'string' }, 'a', 'X');
    expect(line).toEqual({ cmd: null, typed: 'XA' });
    expect(keyWhileWaiting({ kind: 'string' }, 'Enter', line.typed).cmd).toEqual({ kind: 'text', value: 'XA' });
    expect(keyWhileWaiting({ kind: 'number' }, 'a', '').typed).toBe('');
  });
});

const DATA = resolve('data/ssi/GatewayToSavageFrontier/data');
const ASSETS = resolve('public/assets/gatewaytothesavagefrontier/amiga');

describe.skipIf(!existsSync(resolve(DATA, 'Save')) || !existsSync(resolve(ASSETS, 'engine/game.json')))('with the user\'s files', () => {
  const names = () => ['GateWay', 'DiskC/ECL.glb', 'DiskC/Geo.glb', ...readdirSync(resolve(DATA, 'Save')).map((n) => `Save/${n}`)];
  const read = (n: string) => new Uint8Array(readFileSync(resolve(DATA, n)));

  it('reads the saved game and every saved character to the last byte', () => {
    const saved = readSavedGame(read('Save/savgamA.dat'));
    expect(saved.members.length).toBe(6);
    for (const m of saved.members) expect(walkerOf(m.record).strength).toBeGreaterThanOrEqual(3);
  });

  it('starts in the first town with the saved party and walks', () => {
    const load = (p: string) => JSON.parse(readFileSync(resolve(ASSETS, p), 'utf8'));
    const real = makeGatewayEngine(gameData(load('engine/game.json'), load('view/view.json')));
    const w = real.load({ has: (n) => names().includes(n), read: (n) => (names().includes(n) ? read(n) : undefined), size: () => 1 }, 'amiga') as World;
    const s = real.newGame(w, 1);
    expect([s.block, s.map, s.members.length]).toEqual([1, 1, 6]);
    const seen = new Set<string>();
    const unexpected: string[] = [];
    let r = 7;
    for (let i = 0; i < 1500; i++) {
      const wait = real.view(s).wait;
      r = (Math.imul(r, 1103515245) + 12345) >>> 0;
      const turn = (['forward', 'forward', 'left', 'right', 'forward', 'about'] as const)[(r >>> 16) % 6];
      const cmd: Cmd = !wait ? { kind: 'move', dir: turn }
        : wait.kind === 'yesno' ? { kind: 'answer', yes: false }
          : wait.kind === 'string' || wait.kind === 'number' ? { kind: 'text', value: 'zzz' }
            : wait.kind === 'key' || wait.kind === 'stub' ? { kind: 'key' } : { kind: 'choose', index: (wait.options?.length ?? 1) - 1 };
      for (const e of real.step(s, [cmd])) if (e.type === 'error') unexpected.push(e.text);
      if (s.block === 1) seen.add(`${s.mem.globals.mapX},${s.mem.globals.mapY}`);
    }
    expect(unexpected).toEqual([]);
    expect(seen.size).toBeGreaterThan(5);
    const bytes = real.save(s);
    expect(real.save(real.restore(w, bytes))).toEqual(bytes);
  });

  /** the tavern of the first town: walk in, take the fight, play it by the menu's commands */
  const tavern = (weaken: boolean) => {
    const load = (p: string) => JSON.parse(readFileSync(resolve(ASSETS, p), 'utf8'));
    const real = makeGatewayEngine(gameData(load('engine/game.json'), load('view/view.json')));
    const w = real.load({ has: (n) => names().includes(n), read: (n) => (names().includes(n) ? read(n) : undefined), size: () => 1 }, 'amiga') as World;
    const s = real.newGame(w, 1);
    for (let i = 0; i < 20 && real.view(s).wait; i++) real.step(s, [{ kind: 'key' }]);
    Object.assign(s.mem.globals, { mapX: 1, mapY: 7, facing: 0 });
    real.step(s, [{ kind: 'move', dir: 'forward' }]);
    // the script's own two choices: fight or not
    expect(real.view(s).wait?.options).toHaveLength(2);
    if (weaken) for (const m of s.members) m.record[0x1a9] = 1;
    // the clock's minutes, ten-minutes and hours (area words from 0x4BC6)
    const minutes = () => [1, 2, 3].reduce((n, i) => n + (s.mem.area[0x4bc6 - 0x4b00 + i] ?? 0) * [1, 10, 60][i - 1], 0);
    const began = minutes();
    real.step(s, [{ kind: 'choose', index: 0 }]);
    expect(s.fight).not.toBeNull();
    const fought = s.fight!;
    /** the sound calls of the whole fight */
    const sounds: number[] = [];
    const bytes = real.save(s);
    expect(real.save(real.restore(w, bytes))).toEqual(bytes);
    for (let i = 0; i < 3000 && s.fight; i++) {
      const o = real.view(s).wait!.options ?? [];
      // the weak party does nothing but end its turns
      const pick = (weaken ? ['Quit', 'Done', 'No'] : ['Quick', 'Guard', 'Quit', 'Share', 'Exit', 'Done', 'No']).find((l) => o.includes(l));
      for (const e of real.step(s, [pick ? { kind: 'choose', index: o.indexOf(pick) } : { kind: 'key' }])) if (e.type === 'sound') sounds.push(e.n);
    }
    return { sounds, real, s, passed: minutes() - began, rounds: fought.battle.env.round };
  };

  it('the rounds of a fight pass on the clock, a minute each', () => {
    const { s, passed, rounds } = tavern(true);
    expect(s.fight).toBeNull();
    expect(rounds).toBeGreaterThan(0);
    expect(passed).toBe(rounds);
  });

  it('the tavern fight is won and the script goes on', () => {
    const { real, s } = tavern(false);
    expect(s.fight).toBeNull();
    expect(s.over).toBeNull();
    expect(s.mem.party[0x7ec7 - 0x7c00]).toBe(0);
    expect(real.view(s).lines.length).toBeGreaterThan(0);
  });

  it('a lost fight ends the game', () => {
    const { real, s, sounds } = tavern(true);
    expect(s.fight).toBeNull();
    // the party's end has its own song; a won fight does not ask for it
    expect(sounds.at(-1)).toBe(17);
    expect(tavern(false).sounds).not.toContain(17);
    expect(s.over).toBe('no one in the party is left');
    // the shell stops autosaving
    expect(real.over!(s)).toBe(true);
    expect(real.over!(tavern(false).s)).toBe(false);
  });
});

describe('choices that do not fit the bar', () => {
  it('stand in rows that can all be clicked, with Escape as the way out', () => {
    const art = { tiles: new Uint8Array(64 * 64), font: new Uint8Array(96 * 8) };
    const options = ['Pallid Name', 'Another Name', 'A Third Name', 'Fourth Of Them', 'Fifth Of Them', 'Sixth Of Them', 'Nobody'];
    const s = makeGatewayEngine(world.game).newGame(world, 1);
    const view = { ...makeGatewayEngine(world.game).view(s), sheet: null, lines: [], wait: { kind: 'member' as const, options } };
    const picked = composeScreen(art, view, '').spots.map((p) => (p.pick.kind === 'choose' ? p.pick.index : -1));
    expect([...picked].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(keyWhileWaiting(view.wait, 'Escape', '').cmd).toEqual({ kind: 'choose', index: 6 });
    expect(keyWhileWaiting({ kind: 'menu', options: ['Exit', 'Stay'] }, 'Escape', '').cmd).toBeNull();
  });
});
