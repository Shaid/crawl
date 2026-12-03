import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameFunction, mainMenu, loadLoop, FlowClock, NEW_PARTY_DELAY, CREATION_DELAY, setLoadIntro, takeLoadIntro, type MenuScreen, type GameMenuTables, type FlowYield, type FlowEnd, type FlowState } from './game-menu';
import { extractGameMenuTables } from '../rules-tables';
import type { MenuMsg, MenuYield } from './menu-screen';

// Code: the game function +0xD40C's menu loop, the load loop +0x19D28 and BlackCrypt's main menu (game-rules 28), driven with a scripted screen (the screen routines
// themselves are harness in menu-screen.test.ts, including the `chain` cases of these orders). Synthetic page offsets; the user's S_1 only for the table read.
const here = dirname(fileURLToPath(import.meta.url));
const T: GameMenuTables = { begin: { page: 1000, delay: 200 }, load: { page: 2000, delay: 100 }, resume: { page: 3000, delay: 300 }, refuse: 4000, loadError: [5001, 5002, 5003] };
type Ev = string;
/** a screen that answers menus from a script and records every call; `lines` returns the offset as one line so the page records it */
function screen(answers: number[], log: Ev[]): MenuScreen {
  return {
    *menu(n: number): Generator<MenuYield, number, MenuMsg[] | undefined> { yield 'tof'; const a = answers.shift(); if (a === undefined) throw new Error(`menu ${n}: script ran out`); log.push(`menu${n}=${a}`); return a; },
    *page(lines: Uint8Array[], word: number): Generator<MenuYield, void, MenuMsg[] | undefined> { yield 'tof'; log.push(`page${word}:${new TextDecoder().decode(lines[0])}`); },
  };
}
const lines = (off: number) => [new TextEncoder().encode(String(off))];
/** run a flow synchronously: loads answer from `loads` (by letter), saves from `saves` */
function run(gen: Generator<FlowYield, FlowEnd | number, unknown>, log: Ev[], loads: Record<string, number> = {}, saves: Record<string, number> = {}) {
  let inp: unknown;
  for (;;) {
    const r = gen.next(inp); inp = undefined;
    if (r.done) return r.value;
    const y = r.value;
    if (y === 'tof' || y === 'wait') continue;
    if ('load' in y) { log.push(`load${y.load}@${y.page}/${y.delay}`); inp = loads[y.load] ?? 1; }
    else if ('delay' in y) log.push(`delay${y.delay}`);
    else if ('save' in y) { log.push(`save${y.save}${y.fresh ? '*' : ''}${y.party ? `[${y.party.map(d => d.name).join(',')}]` : ''}`); inp = saves[y.save] ?? 0; }
    else if ('cfgWrite' in y || 'cfgRead' in y) { log.push('cfg'); inp = { open: false }; }
    else log.push(`note`);
  }
}
const game = (answers: number[], cfg: number, st: FlowState, loads?: Record<string, number>, saves?: Record<string, number>, exit: 1 | 2 = 1) => {
  const log: Ev[] = []; const end = run(gameFunction(screen(answers, log), cfg, T, lines, st, exit), log, loads, saves); return { log, end };
};

describe('the game menu (game function +0xD40C, menu 2), game-rules 28', () => {
  it('item 5 (resume) plays on at once: no page, no delay', () => {
    expect(game([5], 1, { eb0: 0 })).toEqual({ log: ['menu2=5'], end: { kind: 'play' } });
  });
  it('resume after a failed load (A4+0x1EB0) is refused with a page (word 0: the click prompt) and the menu again; null control: without the flag it plays', () => {
    const st = { eb0: 0 };
    const r = game([1, 2, 6, 5, 6], 1, st, { B: 1 });   // load: menu 4 slot B fails (page 1), menu 4 cancel, back; resume refused; exit
    expect(r.log).toEqual(['menu2=1', 'menu4=2', 'loadB@2000/100', 'page0:5001', 'menu4=6', 'menu2=5', 'page0:4000', 'menu2=6']);
    expect(r.end).toEqual({ kind: 'quit' }); expect(st.eb0).toBe(1);
  });
  it('item 1 (load) goes straight to menu 4; a slot that loads ends the flow (the page after it is the loaded game\'s); cancel returns to menu 2', () => {
    expect(game([1, 3], 1, { eb0: 0 }, { C: 0 })).toEqual({ log: ['menu2=1', 'menu4=3', 'loadC@2000/100'], end: { kind: 'loaded', letter: '' } });
    // configuration byte 0: item 3 is the cancel of the two-slot menu (null control: it is not slot C)
    expect(game([1, 3, 5], 0, { eb0: 0 }, { C: 0 }).log).toEqual(['menu2=1', 'menu4=3', 'menu2=5']);
  });
  it('item 2 (save and play on) saves the slot, shows the resume page (word 1) and waits Delay(300); item 3 (save, then quit) saves and quits; a cancelled save menu returns to menu 2', () => {
    expect(game([2, 5], 1, { eb0: 0 })).toEqual({ log: ['menu2=2', 'menu3=5', 'saveE', 'page1:3000', 'delay300'], end: { kind: 'play' } });
    expect(game([3, 1], 0, { eb0: 0 })).toEqual({ log: ['menu2=3', 'menu3=1', 'saveA'], end: { kind: 'quit' } });
    expect(game([2, 6, 5], 1, { eb0: 0 }).log).toEqual(['menu2=2', 'menu3=6', 'menu2=5']);
    // a save that fails (its own page is the save routine's) returns to menu 2 as well
    expect(game([2, 1, 5], 1, { eb0: 0 }, {}, { A: 2 }).log).toEqual(['menu2=2', 'menu3=1', 'saveA', 'menu2=5']);
  });
  it('items 4 (a new party) and 6 (leave to AmigaDOS) end the game task (messages 1 and 0)', () => {
    expect(game([4], 1, { eb0: 0 }).end).toEqual({ kind: 'newParty' });
    expect(game([6], 1, { eb0: 0 }).end).toEqual({ kind: 'quit' });
  });
  it('the whole party dead (A4+0x1E88 = 2): menu 6, Delay(25), the main menu; its load starts a new game function (A4+0x1EB0 cleared) with the begin page', () => {
    const st = { eb0: 1 };
    const r = game([1, 1, 1, 2], 1, st, { A: 1, B: 0 }, {}, 2);   // menu 6, main menu: load, slot A fails (page, menu 4), slot B loads
    expect(r.log).toEqual(['menu6=1', 'delay25', 'menu1=1', 'menu4=1', 'loadA@1000/200', 'page0:5001', 'menu4=2', 'loadB@1000/200']);
    expect(r.end).toEqual({ kind: 'loaded', letter: 'A' });   // the letter first chosen in the main menu (the game function then loaded slot B)
    expect(st.eb0).toBe(1);
    // a cancel in the game function's own menu 4 is message 8: Delay(25) and the main menu again; main menu item 4 quits
    expect(game([1, 1, 1, 6, 4], 1, { eb0: 0 }, { A: 1 }, {}, 2).log).toEqual(['menu6=1', 'delay25', 'menu1=1', 'menu4=1', 'loadA@1000/200', 'page0:5001', 'menu4=6', 'delay25', 'menu1=4']);
  });
  it('the load loop: a failure 3 returns 1 at once without its page (the game function then quits)', () => {
    const log: Ev[] = [];
    expect(run(loadLoop(screen([1], log), 1, T, lines, { eb0: 0 }, null, T.load), log, { A: 3 })).toBe(1);
    expect(log).toEqual(['menu4=1', 'loadA@2000/100']);
  });
});

describe('the real-time driver and the loaded game\'s intro', () => {
  it('a Delay is n x 20 ms; a load waits for its answer; the intro is handed to the loaded state once', async () => {
    const log: Ev[] = []; let resolve!: (v: number) => void;
    const g = gameFunction(screen([2, 1], log), 1, T, lines, { eb0: 0 }, 1);
    const clk = new FlowClock<FlowEnd>(g, [], 20, { load: () => new Promise<number>(r => { resolve = r; }), save: () => 0 });
    for (let i = 0; i < 5; i++) clk.advance(20);
    expect(log).toEqual(['menu2=2', 'menu3=1', 'page1:3000']); expect(clk.done).toBe(false);
    for (let i = 0; i < 297; i++) clk.advance(20);
    expect(clk.done).toBe(false);                     // Delay(300) = 6 s from the page's end (two blanks of it already ran above)
    clk.advance(20); expect(clk.done).toBe(true); expect(clk.result).toEqual({ kind: 'play' });
    const g2 = gameFunction(screen([1, 1], []), 1, T, lines, { eb0: 0 }, 1);
    const c2 = new FlowClock<FlowEnd>(g2, [], 20, { load: () => new Promise<number>(r => { resolve = r; }), save: () => 0 });
    for (let i = 0; i < 10; i++) c2.advance(20);
    expect(c2.done).toBe(false); resolve(0); await Promise.resolve(); await Promise.resolve();
    expect(c2.done).toBe(true); expect(c2.result).toEqual({ kind: 'loaded', letter: '' });
    const st = {}; setLoadIntro(st, { page: 1, delay: 2, work: new Uint16Array(32), eb0: 0 });
    expect(takeLoadIntro(st)?.delay).toBe(2); expect(takeLoadIntro(st)).toBeNull();
  });
});

const s1Path = [resolve(here, '../../../build/cache/blackcrypt/bcdft_decompressed.bin'), resolve(here, '../../../data/blackcrypt/extracted/bcdft_decompressed.bin')].find(p => existsSync(p));
describe('the tables from the user\'s S_1', () => {
  it.skipIf(!s1Path)('every page offset and delay is read through its instruction (Delay 200 / 100 / 300 ticks)', () => {
    const t = extractGameMenuTables(new Uint8Array(readFileSync(s1Path!)))!;
    expect(t).not.toBeNull();
    expect([t.begin.delay, t.load.delay, t.resume.delay]).toEqual([200, 100, 300]);
    for (const o of [t.begin.page, t.load.page, t.resume.page, t.refuse, ...t.loadError]) expect(o).toBeGreaterThan(0x1a000);
  });
  it('null control: an image without those instructions gives null', () => {
    expect(extractGameMenuTables(new Uint8Array(0x20000))).toBeNull();
  });
});

describe('BlackCrypt\'s main menu at start-up (LAB_001C) and the new party (bcdfp LAB_0047), game-rules 31', () => {
  const main = (answers: number[], cfg: number, loads?: Record<string, number>, withExtras = true) => {
    const log: Ev[] = []; const st = { eb0: 1 };
    const x = withExtras ? { creation: 'stand-in', config: function* () { log.push('config'); yield 'tof' as const; } } : undefined;
    const end = run(mainMenu(screen(answers, log), cfg, T, lines, st, x), log, loads); return { log, end, st };
  };
  it('load: menu 4, the slot loads in the new game function (A4+0x1EB0 cleared, the begin page and Delay(200) come with the load); no Delay(25) before the first menu', () => {
    const r = main([1, 2], 1, { B: 0 });
    expect(r.log).toEqual(['menu1=1', 'menu4=2', 'loadB@1000/200']); expect(r.end).toEqual({ kind: 'loaded', letter: 'B' }); expect(r.st.eb0).toBe(0);
  });
  it('new party: the creation stand-in, menu 3, a slot is written as a fresh party, Delay(250), LAB_001B\'s Delay(25), then that slot is loaded', () => {
    const r = main([2, 3], 1, { C: 0 });
    expect(r.log).toEqual(['menu1=2', 'note', 'menu3=3', 'saveC*', `delay${NEW_PARTY_DELAY}`, 'delay25', 'loadC@1000/200']);
    expect(r.end).toEqual({ kind: 'loaded', letter: 'C' });
    // cancel in menu 3 (cfg 0: item 3): message 8, Delay(25), the main menu again; null control: item 3 with cfg 1 is slot C
    expect(main([2, 3, 4], 0).log).toEqual(['menu1=2', 'note', 'menu3=3', 'delay25', 'menu1=4']);
  });
  it('configuration: its screen, then the main menu again without a delay; exit quits; without the extras new party ends the flow (message 1)', () => {
    expect(main([3, 4], 1).log).toEqual(['menu1=3', 'config', 'menu1=4']);
    expect(main([4], 1).end).toEqual({ kind: 'quit' });
    expect(main([2], 1, {}, false).end).toEqual({ kind: 'newParty' });
  });
  it('with the creation screen: Delay(200), its screens, then menu 3 saves the party it returned (null control: the stand-in saves none); a cancel drops the party', () => {
    const log: Ev[] = []; const party = [0, 1, 2, 3].map(k => ({ name: `P${k}`, stats: [10, 10, 10, 10, 10] as [number, number, number, number, number], portrait: k }));
    const x = { creation: 'stand-in', create: function* () { log.push('create'); yield 'wait' as const; yield 'tof' as const; return party; } };
    const end = run(mainMenu(screen([2, 1], log), 1, T, lines, { eb0: 1 }, x), log, { A: 0 });
    expect(log).toEqual(['menu1=2', `delay${CREATION_DELAY}`, 'create', 'menu3=1', 'saveA*[P0,P1,P2,P3]', `delay${NEW_PARTY_DELAY}`, 'delay25', 'loadA@1000/200']);
    expect(end).toEqual({ kind: 'loaded', letter: 'A' });
    const log2: Ev[] = [];
    run(mainMenu(screen([2, 6, 4], log2), 1, T, lines, { eb0: 1 }, { ...x, create: function* () { log2.push('create'); yield 'tof' as const; return party; } }), log2);
    expect(log2).toEqual(['menu1=2', `delay${CREATION_DELAY}`, 'create', 'menu3=6', 'delay25', 'menu1=4']);
  });
  it('the game menu\'s create-new-party (menu 2 item 4) runs the same bcdfp end; its cancel lands in the main menu (message 8)', () => {
    const log: Ev[] = [];
    const end = run(gameFunction(screen([4, 6, 4], log), 1, T, lines, { eb0: 0 }, 1, { creation: 'x' }), log);
    expect(log).toEqual(['menu2=4', 'note', 'menu3=6', 'delay25', 'menu1=4']); expect(end).toEqual({ kind: 'quit' });
  });
});
