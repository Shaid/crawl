/**
 * The shared exploring screen and character sheet over Wizardry 6 (docs/remake-game-view-plan.md phase 5) without a browser: presses on the shared screens must give the commands
 * and the save bytes the same presses give on the original screen. On the user's files (skipped without them); no game text is asserted. Pictures go to build/w6-shared/ (gitignored).
 */
import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { makeEngine, type W6Cmd, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { siteOf, planId, W6GameSource, w6Art } from './game-view';
import { SharedScreens } from '../../remake-ui/host';
import { checkGameView } from '../../remake-ui/check';
import { Raster } from '../../remake-ui/kit/raster';
import { parseArt } from '../../remake-ui/kit/widgets';
import { exploreRegionAt, EXPLORE_REGIONS, SCREEN_PALETTE } from '../screen';
import { OPT, OPT_MSG } from '../options-menu';
import { SHEET, SHEET_MSG } from '../sheet';
import { A4 } from './image';
import { MENU_KEYS } from './menu';

vi.setConfig({ testTimeout: 60000 });
const have = haveRetail() && haveLevels(), P = (i: number) => A4 - 17922 + i * 0x1b0;
const E = have ? makeEngine(loadAssets()) : (undefined as never), world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
const save = (st: W6State) => Buffer.from(E.save(st)).toString('latin1');
const fresh = (seed = 5): W6State => { const st = E.newGame(world, seed, { start: 'stub' }); st.m.w16(P(0) + 22, 40); for (let k = 0; k < 8; k++) st.m.w8(P(0) + 272 + k, 0xff); for (let r = 0; r < 3; r++) st.m.w8(P(0) + 71 + 8 * r, 0); return st; };   // some gold to trade, nothing worn

/** the shared screens on a state; a command waits for `tick`, as the shell's does */
function shared(st = fresh(), o: { assist?: boolean } = {}) {
  let now = 1000, box: false | 'press' | 'shown' = false, free = true, presses = 0;
  const log: W6Cmd[] = [], queue: W6Cmd[] = [];
  const src = new W6GameSource({ state: () => st, assist: !!o.assist, now: () => now, surface: { free: () => free, up: () => st.mode === 'explore' || st.mode === 'options', line: () => false, box: () => box, press: () => { presses++; }, send: c => { queue.push(c); return true; } } });
  const scr = new SharedScreens(src); scr.assist = !!o.assist; scr.frameHeight = 600; scr.toolRow = true;
  const tick = () => { now += 100; const q = queue.splice(0); if (q.length) { log.push(...q); E.step(st, q); } src.resume(); };
  const settle = () => { for (let k = 0; k < 12; k++) tick(); };
  const find = (id: string) => { const r = scr.compose()?.regions.find(q => q.id === id); if (!r) throw new Error(`no region ${id}`); return r; };
  const ev = (type: 'down' | 'up' | 'move', x: number, y: number, button: 'left' | 'right' = 'left') => scr.pointer({ type, x, y, button }, now);
  const click = (id: string) => { const r = find(id), x = r.x + r.w / 2, y = r.y + r.h / 2; ev('move', x, y); ev('down', x, y); const out = ev('up', x, y); settle(); return out; };
  return { st, src, scr, log, queue, tick, settle, find, ev, click,
    set: (q: { box?: typeof box; free?: boolean }) => { if (q.box !== undefined) box = q.box; if (q.free !== undefined) free = q.free; }, presses: () => presses,
    right: () => { ev('down', 400, 560, 'right'); settle(); }, has: (id: string) => !!scr.compose()?.regions.some(q => q.id === id),
    drag: (payload: string, to: string) => { const a = scr.compose()!.regions.find(q => q.drag === payload)!, b = find(to); ev('down', a.x + 5, a.y + 5); ev('move', a.x + 40, a.y + 5); scr.compose(); ev('move', b.x + b.w / 2, b.y + b.h / 2); scr.compose(); ev('up', b.x + b.w / 2, b.y + b.h / 2); settle(); } };
}
/** the original surface: a click on the k-th region of the wait */
function original(st = fresh()) {
  const run = (c: W6Cmd) => { log.push(c); E.step(st, [c]); }, log: W6Cmd[] = [];
  return { st, log, run, opt: () => run({ kind: 'options', paced: true }), region: (k: number) => { const r = E.view(st).options!.wait!.regions[k]!; run({ kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 }); }, key: (key: number) => run({ kind: 'menuKey', key }) };
}
/** a sheet command's region: its place among the entries the game shows now */
const cmdAt = (o: { st: W6State }, k: number) => (E.view(o.st).options!.wait as unknown as { items: readonly number[] }).items.indexOf(k);
const PAGE = (i: number) => planId([{ id: 'options', site: 'explore' }, { id: `opt.${OPT.review}`, site: 'options.menu' }, { id: `pick.${i}`, site: 'options.pick' }]);
const OPTION = (k: number) => planId([{ id: 'options', site: 'explore' }, { id: `opt.${k}`, site: 'options.menu' }]);

function shot(name: string, s: ReturnType<typeof shared>) {
  const scene = s.scr.compose()!, pic = playScreenOf(s.st)!, orig = new Uint8ClampedArray(320 * 200 * 4), font = world.screenFiles!.wfont[0]!;
  pic.indices.forEach((v, i) => { const c = SCREEN_PALETTE[v]!; orig.set([c.r, c.g, c.b, 255], 4 * i); });
  const r = new Raster(960, 600, src => { if (src === 'original') return { width: 320, height: 200, data: orig }; const a = parseArt(src); return a ? w6Art(world.screenFiles, a.atlas, a.frame) : null; }, { w: 8, h: 8, glyph: c => { const u = c >= 0x61 && c < 0x7b ? c - 32 : c & 0x7f; return font.subarray(8 * u, 8 * u + 8); } }).draw(scene);
  const png = new PNG({ width: 960, height: 600 }); png.data = Buffer.from(r.data);
  mkdirSync(resolve('build/w6-shared'), { recursive: true }); writeFileSync(resolve('build/w6-shared', `${name}.png`), PNG.sync.write(png));
}
const whole = (s: ReturnType<typeof shared>) => { expect(checkGameView(s.src.snapshot()).join('; ')).toBe(''); for (const r of s.scr.compose()!.regions) if (/^(action|plan):/.test(r.id)) expect(s.src.actions().some(a => a.id === r.id.replace(/^action:/, '')), r.id).toBe(true); };

describe('W6 shared screens: the waits (no data)', () => {
  it('only the questions this adapter lays out have a site; NULL CONTROL: the bag, skills, names and pickers have none', () => {
    const w = (prompt: string, ask?: number, kind = 'input') => ({ kind, prompt, regions: [], items: [0], ask }) as never;
    expect(siteOf('explore', null, true)).toBe('explore');
    expect(siteOf('options', w('menu', OPT_MSG.items), true)).toBe('options.menu'); expect(siteOf('options', w('menu', SHEET_MSG.items), true)).toBe('sheet.menu');
    expect(siteOf('options', w('item', SHEET_MSG.drop), true)).toBe('sheet.item'); expect(siteOf('options', w('number', SHEET_MSG.gold, 'line'), true)).toBe('sheet.gold');
    for (const q of [w('menu', 1), w('item', SHEET_MSG.bagAdd), w('item', SHEET_MSG.bagDrop), w('bag', SHEET_MSG.bagItems), w('name', undefined, 'line'), w('realm'), w('pick', 1), w('config'), w('page')]) expect(siteOf('options', q, true)).toBeNull();
    expect(siteOf('options', w('menu', SHEET_MSG.items), false)).toBeNull(); expect(siteOf('combat', w('menu', SHEET_MSG.items), true)).toBeNull();
  });
});

describe.skipIf(!have)('W6 shared screens (retail data)', () => {
  it('walking: the pad, the view and the keys\' side steps are the original\'s commands, with the same save bytes', () => {
    const s = shared(), o = original(); whole(s); shot('explore', s);
    for (const [id, cmd] of [['turn.right', { kind: 'turn', by: 1 }], ['move.forward', { kind: 'move', dir: 'forward' }], ['move.left', { kind: 'move', dir: 'left' }], ['turn.left', { kind: 'turn', by: -1 }], ['move.back', { kind: 'move', dir: 'back' }]] as const) { s.click(`action:${id}`); o.run(cmd); }
    expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
    expect(EXPLORE_REGIONS.length).toBe(5); expect(exploreRegionAt(0, 0)).toBe(-1);
  });
  it('a card opens that member\'s page: options menu, its entry, the member; the right button too, and there it goes back', () => {
    const s = shared(), o = original();
    s.click(PAGE(2)); o.opt(); o.region(OPT.review); o.region(2);
    expect(s.log).toEqual(o.log); expect(s.src.site()).toBe('sheet.menu'); expect(s.scr.screen()).toBe('sheet'); expect(s.src.party().selected).toBe(2); whole(s); shot('sheet', s);
    s.right(); o.region(cmdAt(o, SHEET.exit)); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st)); expect(s.scr.screen()).toBe('frame');
    s.right(); expect(s.src.site()).toBe('sheet.menu'); expect(s.src.party().selected).toBe(2);   // the page looked at last
  });
  it('equip: every place the game asks for, answered in the list; the same commands as the clicks', () => {
    const s = shared(), o = original(); s.click(PAGE(0)); o.opt(); o.region(OPT.review); o.region(0);
    s.click(`action:sheet.${SHEET.equip}`); o.region(cmdAt(o, SHEET.equip)); expect(s.src.site()).toBe('sheet.equip'); whole(s); shot('sheet-equip', s);
    let asked = 0;
    for (; s.src.site() === 'sheet.equip' && asked < 9; asked++) { const row = s.src.sheet()!.carried.slots.find(q => q.on.primary)!; s.click(`action:${row.on.primary}`); o.region(0); whole(s); }
    expect(asked).toBeGreaterThan(0); expect(s.log).toEqual(o.log);
    while (s.src.site() === 'sheet.power') { s.click('action:power.0'); o.region(0); }
    expect(s.src.site()).toBe('sheet.menu'); expect(s.src.sheet()!.worn.slots.filter(q => q.item).length).toBeGreaterThan(0);
    // what is worn is not dragged: the game refuses to drop or trade it
    expect(s.src.sheet()!.carried.slots.every(q => !q.item || (q.mark === '*') === !q.drag)).toBe(true); whole(s); shot('sheet-equipped', s);
  });
  it('a drag is the game\'s drop, or its whole trade without gold, each press at its question: the same commands and save bytes as the clicks', () => {
    const s = shared(), o = original(); s.click(PAGE(0)); o.opt(); o.region(OPT.review); o.region(0); const held = () => s.src.sheet()!.carried.slots.filter(q => q.item).length; expect(held()).toBe(3);
    s.drag('row.2', 'drop:discard'); o.region(cmdAt(o, SHEET.drop)); o.region(2); expect(held()).toBe(2); expect(s.log).toEqual(o.log);
    const theirs = s.st.m.u8(P(1) + 428);
    s.drag('row.0', 'drop:member.1'); o.region(cmdAt(o, SHEET.trade)); o.region(1); o.key(13); o.region(0); o.region(1); expect(s.log).toEqual(o.log); expect(held()).toBe(1); expect(s.src.site()).toBe('sheet.menu');
    s.drag('row.0', 'drop:member.2'); s.right(); o.region(cmdAt(o, SHEET.trade)); o.region(2); o.key(13); o.region(0); o.region(cmdAt(o, SHEET.exit));
    expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st)); expect(s.st.m.u8(P(1) + 428)).toBe(theirs + 1); expect(s.st.m.u8(P(0) + 428)).toBe(0);
  });
  it('trading gold: a pad of digits, what is typed shown; the gold moves', () => {
    const s = shared(); s.click(PAGE(0)); const gold = (i: number) => s.st.m.u32(P(i) + 20), a = gold(0), b = gold(1); expect(a).toBeGreaterThan(12);
    s.click(`action:sheet.${SHEET.trade}`); expect(s.src.party().members.every(m => m.asked)).toBe(true); whole(s); s.click('action:who.1'); expect(s.src.site()).toBe('sheet.gold');
    s.click('action:num.1'); s.click('action:num.3'); s.click('action:num.back'); s.click('action:num.2'); expect(s.src.sheet()!.ask!.entry!.text).toBe('12'); whole(s); shot('sheet-gold', s);
    s.click('action:num.enter'); if (s.src.site() === 'sheet.item') s.click('action:row.none'); expect(s.src.site()).toBe('sheet.menu'); s.right();
    expect([gold(0), gold(1)]).toEqual([a - 12, b + 12]);
  });
  it('the options stay on the exploring screen: search, the order picks on the cards, casting hands over to the original', () => {
    const s = shared(), o = original(); s.click(OPTION(OPT.search)); o.opt(); o.region(OPT.search); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
    s.click(OPTION(OPT.order)); expect(s.src.site()).toBe('options.pick'); whole(s); shot('order', s);
    const names = s.src.party().members.map(m => m.name); s.click('action:pick.1'); while (s.src.site() === 'options.pick') s.click('action:pick.0');
    expect(s.src.party().members.map(m => m.name)).toEqual([names[1], names[0], ...names.slice(2)]);
    s.click(OPTION(OPT.spell)); expect(s.src.site()).toBe('options.pick'); s.right(); expect(s.st.mode).toBe('explore');   // nobody
    s.click(OPTION(OPT.disk)); expect(s.st.mode).toBe('options'); expect(s.scr.screen()).toBeNull();
  });
  it('one press per question, none while the game is busy; NULL CONTROL: a plan is dropped by another press', () => {
    const s = shared(); const press = (id: string) => s.src.perform(id);
    s.set({ free: false }); expect(press('move.forward')).toBe(false); expect(s.queue).toEqual([]); s.set({ free: true });
    expect(press('options')).toBe(true); expect(press('options')).toBe(false); expect(s.queue.length).toBe(1); s.settle(); expect(s.src.site()).toBe('options.menu');
    expect(press(`opt.${OPT.review}`)).toBe(true); expect(press(`opt.${OPT.exit}`)).toBe(false); s.settle(); expect(s.src.site()).toBe('options.pick'); s.right();
    s.src.perform(PAGE(1)); s.tick(); s.src.cancel(); s.settle(); expect(s.src.site()).not.toBe('sheet.menu');
  });
  it('a message lies over the pad: the one press ends it, and nothing else is offered', () => {
    const s = shared(); s.set({ box: 'press', free: false }); whole(s); expect(s.src.actions().map(a => a.id)).toEqual(['press']); expect(s.has('action:move.forward')).toBe(false); s.click('action:press'); expect(s.presses()).toBe(1); expect(s.log).toEqual([]); shot('message', s);
    s.set({ box: 'shown' }); expect(s.src.actions()).toEqual([]); whole(s);
  });
  it('the facing and the square are assist (the game shows a facing only by its spell); NULL CONTROL: nothing else moves', () => {
    const a = shared(), b = shared(fresh(), { assist: true }); expect(a.src.frame()!.facing).toBeNull(); expect(a.src.frame()!.caption).toBeUndefined(); expect(b.src.frame()!.facing).toBe(b.st.pose.facing); expect(b.src.frame()!.caption).toBeTruthy(); shot('explore-assist', b);
    a.st.m.w16(A4 - 18138, 5); expect(a.src.frame()!.facing).toBe(a.st.pose.facing);
    const places = (s: typeof a) => s.scr.compose()!.regions.map(r => [r.id, r.x, r.y]); expect(places(a)).toEqual(places(b));
  });
  it('looking changes nothing: composing every screen leaves the save bytes and the generator alone; a save in the middle of a page restores', () => {
    const s = shared(); s.click(PAGE(3)); const before = save(s.st); for (let k = 0; k < 5; k++) { s.scr.compose(); s.src.snapshot(); } expect(save(s.st)).toBe(before);
    const t = shared(E.restore(world, E.save(s.st)) as W6State); expect(t.src.site()).toBe('sheet.menu'); expect(t.src.party().selected).toBe(3);
  });
  it('the keyboard\'s cursor is shown, and only while the keyboard is used', () => {
    const s = shared(); E.step(s.st, [{ kind: 'device', mouse: 0 }, { kind: 'options', paced: true }]); const at = () => s.src.frame()!.commands!.filter(c => c.on).map(c => c.label), first = at();
    expect(first.length).toBe(1); E.step(s.st, [{ kind: 'menuKey', key: MENU_KEYS.ArrowDown! }]); expect(at().length).toBe(1); expect(at()).not.toEqual(first);
    const p = shared(); p.src.perform('options'); p.settle(); expect(p.src.frame()!.commands!.some(c => c.on)).toBe(false);
  });
});
