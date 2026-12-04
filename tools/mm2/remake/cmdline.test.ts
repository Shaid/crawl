/**
 * Game-rules 27 in the engine: the explore sheet's trade of gold / gems / food asks a typed amount through the game's reader CODE+0x3EE0, which the 'command' mode
 * runs as the game's code (its key reader takes the keys: digits, Backspace, Esc, Enter). The reader's agreement with the game is rules16 / rules19.test.ts
 * (Unicorn vectors `numline`, `exptrade`); here the engine's use, a save in the middle of the amount, and the remaster sheet's party after a restore (27.3).
 * Needs the user's files; without them the file skips.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Mm2Engine, describeEvent, type Mm2World, type Mm2State, type Mm2Cmd } from './engine';
import { retailFiles, haveRetail } from './node-files';
import { charPtr } from '../rules';
import { runPicture } from './screenrun';

const have = haveRetail();
let W: Mm2World | null = null;
const world = (): Mm2World => (W ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const run = (st: Mm2State, ...c: Mm2Cmd[]) => Mm2Engine.step(st, c);
const keys = (st: Mm2State, ks: number[]) => { for (const k of ks) { expect(st.mode, `key ${k.toString(16)}`).toBe('command'); run(st, { kind: 'cmdKey', key: k }); } };
const gold = (st: Mm2State, i: number) => st.mem.r32(charPtr(st.mem, i) + 0x66);
const gems = (st: Mm2State, i: number) => st.mem.r16(charPtr(st.mem, i) + 0x5c);
const food = (st: Mm2State, i: number) => st.mem.r8(charPtr(st.mem, i) + 0x25);

/** a new game whose member 1 holds 500 gold, 40 gems and 10 food (the town start; nobody a hireling) */
function game(): Mm2State {
  const st = Mm2Engine.newGame(world(), 3, { screen: 0 }) as Mm2State;
  const ch = charPtr(st.mem, 0);
  st.mem.w32(ch + 0x66, 500); st.mem.w16(ch + 0x5c, 40); st.mem.w8(ch + 0x25, 10);
  return st;
}
const T = 0x54, ENTER = 0x0d, ESC = 0x1b, BS = 0x08, d = (s: string) => Array.from(s, c => c.charCodeAt(0));

describe.skipIf(!have)('game-rules 27: the sheet\'s typed amount in the command mode', () => {
  it('a typed gold trade (T 1, member 2, 1 2 3 Backspace 5, Enter) moves 125 gold; the reader waits with the digits in view; the result equals the host-answered run', () => {
    const st = game(), g0 = [gold(st, 0), gold(st, 1)];
    run(st, { kind: 'command', key: 0x31 });
    keys(st, [T, 0x31, 0x32, ...d('123')]);
    let v = Mm2Engine.view(st);
    expect(v.command?.amount?.text).toBe('123');
    expect(v.command?.amount?.max).toBe(4);
    keys(st, [BS, ...d('5')]);
    expect(Mm2Engine.view(st).command?.amount?.text).toBe('125');
    // the sheet's working memory: gold moved inside the routine once Enter is taken (the party pane reads it), committed when the sheet closes
    keys(st, [ENTER]);
    v = Mm2Engine.view(st);
    expect(v.command?.amount).toBeUndefined();
    expect(v.command?.party?.[0].gold).toBe(g0[0] - 125);
    expect(v.command?.party?.[1].gold).toBe(g0[1] + 125);
    // the same routine with the reader answered by the host (the earlier passes' stub, `num`) ends in the same memory
    const c = st.xc!, ans: (number | number[])[] = [T, 0x31, 0x32, d('125'), ESC], sm = c.snap.clone();
    const stub = runPicture(world().exe!, sm, c.entry, c.args, ans, world().strdat);
    keys(st, [ESC]);
    expect(st.mode).toBe('explore');
    expect([gold(st, 0), gold(st, 1)]).toEqual([g0[0] - 125, g0[1] + 125]);
    expect(stub.stop).toBe('done');
    expect([0, 1].map(i => sm.r32(charPtr(sm, i) + 0x66))).toEqual([gold(st, 0), gold(st, 1)]);
  });
  it('browser audit 2026-12-05: the routine\'s key waits (command-input) stay out of the event log and the message stream; null control: the command itself is logged', () => {
    const st = game();
    const ev = run(st, { kind: 'command', key: 0x31 });
    const ev2 = [T, 0x31, 0x32, ...d('5'), ENTER, ESC].flatMap(k => run(st, { kind: 'cmdKey', key: k }));
    const waits = [...ev, ...ev2].filter(e => e.what === 'command-input');
    expect(waits.length).toBeGreaterThan(3);
    for (const e of waits) expect(describeEvent(e)).toBe('');
    expect(st.msgLog.some(m => /command-input/.test(m.text))).toBe(false);
    expect(describeEvent({ tick: 1, what: 'refused', cmd: 'move' })).toMatch(/refused/);
    // and no event the engine emits is logged under its raw name (the default case): every name in engine.ts has its own text
    const src = readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
    const names = [...new Set([...src.matchAll(/emit\('([a-z-]+)'/g)].map(m => m[1]))];
    expect(names.length).toBeGreaterThan(40);
    for (const what of names) expect(src.includes(`case '${what}'`), what).toBe(true);
    expect(describeEvent({ tick: 1, what: 'monster-advance', mon: 2 })).toBe('monster 3 advances');
  });
  it('gems (2) and food (3) the same way; food takes two digits at most', () => {
    const st = game(), e0 = [gems(st, 0), gems(st, 2)], f0 = [food(st, 0), food(st, 1)];
    run(st, { kind: 'command', key: 0x31 });
    keys(st, [T, 0x32, 0x33, ...d('7'), ENTER]);
    keys(st, [T, 0x33, 0x32, ...d('4')]);
    expect(Mm2Engine.view(st).command?.amount?.max).toBe(2);
    keys(st, [...d('9'), ...d('9')]);
    expect(Mm2Engine.view(st).command?.amount?.text).toBe('49');
    keys(st, [BS, BS, ...d('3'), ENTER, ESC]);
    expect(st.mode).toBe('explore');
    expect([gems(st, 0), gems(st, 2)]).toEqual([e0[0] - 7, e0[1] + 7]);
    expect([food(st, 0), food(st, 1)]).toEqual([f0[0] - 3, f0[1] + 3]);
  });
  it('Esc in the middle of the amount: the game drops the digits, hands over nothing and goes back to the sheet\'s command wait; null control: Enter moves the gold', () => {
    const st = game(), g0 = [gold(st, 0), gold(st, 1)];
    run(st, { kind: 'command', key: 0x31 });
    keys(st, [T, 0x31, 0x32, ...d('40'), ESC]);
    expect(st.mode).toBe('command');
    expect(Mm2Engine.view(st).command?.amount).toBeUndefined();
    expect(Mm2Engine.view(st).command?.party?.[0].gold).toBe(g0[0]);
    keys(st, [ESC]);
    expect(st.mode).toBe('explore');
    expect([gold(st, 0), gold(st, 1)]).toEqual(g0);
    const st2 = game();
    run(st2, { kind: 'command', key: 0x31 });
    keys(st2, [T, 0x31, 0x32, ...d('40'), ENTER, ESC]);
    expect([gold(st2, 0), gold(st2, 1)]).toEqual([g0[0] - 40, g0[1] + 40]);
  });
  it('a save in the middle of the amount loads and goes on: the digits held, the picture, the result byte for byte', () => {
    const a = game();
    run(a, { kind: 'command', key: 0x31 });
    keys(a, [T, 0x31, 0x33, ...d('2')]);
    const b = Mm2Engine.restore(world(), Mm2Engine.save(a)) as Mm2State;
    expect(Mm2Engine.view(b).command?.amount?.text).toBe('2');
    expect(JSON.stringify(Mm2Engine.view(b).command?.gfx)).toBe(JSON.stringify(Mm2Engine.view(a).command?.gfx));
    for (const st of [a, b]) keys(st, [...d('5'), ENTER, ESC]);
    expect(Buffer.from(b.mem.win).equals(Buffer.from(a.mem.win))).toBe(true);
    expect(gold(b, 2) - gold(game(), 2)).toBe(25);
  });
  it('27.3: after a restore in the middle of the sheet, view().command.party is the routine\'s working party (rebuilt by a view-only replay), not the party from before the sheet', () => {
    const a = game();
    run(a, { kind: 'command', key: 0x31 });
    keys(a, [T, 0x31, 0x32, ...d('300'), ENTER]);   // moved inside the routine, not committed yet
    const before = Mm2Engine.view(a).command!.party!.map(p => p.gold);
    expect(before[0]).toBe(gold(a, 0) - 300);
    const bytes = Mm2Engine.save(a);
    const b = Mm2Engine.restore(world(), bytes) as Mm2State;
    const memBefore = Uint8Array.from(b.mem.win), mapsBefore = Uint8Array.from(b.maps);
    expect(Mm2Engine.view(b).command!.party!.map(p => p.gold)).toEqual(before);
    // view only: the engine's state is unchanged by the rebuild, and the save is the same
    expect(Buffer.from(b.mem.win).equals(Buffer.from(memBefore))).toBe(true);
    expect(Buffer.from(b.maps).equals(Buffer.from(mapsBefore))).toBe(true);
    expect(Buffer.from(Mm2Engine.save(b)).equals(Buffer.from(bytes))).toBe(true);
    // null control: the committed party (st.mem) still has the gold from before the sheet
    expect(Mm2Engine.view(b).party[0].gold).not.toBe(before[0]);
  });
});
