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
import { ORDER } from '../combat-menu';

vi.setConfig({ testTimeout: 60000 });
const have = haveRetail() && haveLevels(), P = (i: number) => A4 - 17922 + i * 0x1b0;
const E = have ? makeEngine(loadAssets()) : (undefined as never), world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
const save = (st: W6State) => Buffer.from(E.save(st)).toString('latin1');
const fresh = (seed = 5): W6State => { const st = E.newGame(world, seed, { start: 'stub' }); st.m.w16(P(0) + 22, 40); for (let k = 0; k < 8; k++) st.m.w8(P(0) + 272 + k, 0xff); for (let r = 0; r < 3; r++) st.m.w8(P(0) + 71 + 8 * r, 0); return st; };   // some gold to trade, nothing worn

/** the shared screens on a state; a command waits for `tick`, as the shell's does */
function shared(st = fresh(), o: { assist?: boolean } = {}) {
  let now = 1000, box: false | 'press' | 'shown' = false, free = true, presses = 0;
  const log: W6Cmd[] = [], queue: W6Cmd[] = [];
  let round: readonly Uint8Array[] | null = null, entry = false, past: { m: W6State['m'] } | null = null, meet: { m: W6State['m']; pause: boolean } | null = null, rest: { m: W6State['m'] } | null = null;
  const src = new W6GameSource({ state: () => st, assist: !!o.assist, now: () => now, surface: { free: () => free, up: () => st.mode === 'explore' || st.mode === 'options' || st.mode === 'camp' || st.mode === 'combat' || st.mode === 'chest' || st.mode === 'npc' || st.mode === 'levelup', rest: () => rest, treasure: () => past, meeting: () => meet, round: () => round, entry: () => entry, line: () => false, box: () => box, press: () => { presses++; }, send: c => { queue.push(c); return true; } } });
  const scr = new SharedScreens(src); scr.assist = !!o.assist; scr.frameHeight = 600; scr.toolRow = true;
  const tick = () => { now += 100; const q = queue.splice(0); if (q.length) { log.push(...q); E.step(st, q); } src.resume(); };
  const settle = () => { for (let k = 0; k < 12; k++) tick(); };
  const find = (id: string) => { const r = scr.compose()?.regions.find(q => q.id === id); if (!r) throw new Error(`no region ${id}`); return r; };
  const ev = (type: 'down' | 'up' | 'move', x: number, y: number, button: 'left' | 'right' = 'left') => scr.pointer({ type, x, y, button }, now);
  const click = (name: string) => { const r = find(/^(action|plan|ui|drop):/.test(name) ? name : `action:${name}`), x = r.x + r.w / 2, y = r.y + r.h / 2; ev('move', x, y); ev('down', x, y); const out = ev('up', x, y); settle(); return out; };
  return { st, src, scr, log, queue, tick, settle, find, ev, click,
    set: (q: { box?: typeof box; free?: boolean; round?: typeof round; entry?: boolean; past?: typeof past; meet?: typeof meet; rest?: typeof rest }) => { if (q.rest !== undefined) rest = q.rest; if (q.meet !== undefined) meet = q.meet; if (q.past !== undefined) past = q.past; if (q.round !== undefined) round = q.round; if (q.entry !== undefined) entry = q.entry; if (q.box !== undefined) box = q.box; if (q.free !== undefined) free = q.free; }, presses: () => presses,
    right: () => { ev('down', 400, 560, 'right'); settle(); }, has: (id: string) => !!scr.compose()?.regions.some(q => q.id === id),
    drag: (payload: string, to: string) => { const a = scr.compose()!.regions.find(q => q.drag === payload)!, b = find(to); ev('down', a.x + 5, a.y + 5); ev('move', a.x + 40, a.y + 5); scr.compose(); ev('move', b.x + b.w / 2, b.y + b.h / 2); scr.compose(); ev('up', b.x + b.w / 2, b.y + b.h / 2); settle(); } };
}
/** the original surface: a click on the k-th region of the wait */
function original(st = fresh()) {
  const run = (c: W6Cmd) => { log.push(c); E.step(st, [c]); }, log: W6Cmd[] = [];
  return { st, log, run, opt: () => run({ kind: 'options', paced: true }), region: (k: number) => { const v = E.view(st), r = (st.mode === 'levelup' ? v.levelup!.wait! : st.mode === 'npc' ? v.npc!.wait! : st.mode === 'chest' ? v.chest!.wait! : st.mode === 'combat' ? v.fight!.menu! : st.mode === 'camp' ? v.camp!.wait! : v.options!.wait!).regions[k]!; run({ kind: 'menuClick', x: r[0] * 8 + 4, y: r[1] * 8 + 4 }); }, key: (key: number) => run({ kind: 'menuKey', key }) };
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
  it('only the questions this adapter lays out have a site; NULL CONTROL: names, the disk list and a wait that does not say what it shows have none', () => {
    const w = (prompt: string, ask?: number, kind = 'input') => ({ kind, prompt, regions: [], items: [0], ask }) as never;
    expect(siteOf('explore', null)).toBe('explore');
    expect(siteOf('options', w('menu', OPT_MSG.items))).toBe('options.menu'); expect(siteOf('options', w('menu', SHEET_MSG.items))).toBe('sheet.menu');
    expect(siteOf('options', w('item', SHEET_MSG.drop))).toBe('sheet.item'); expect(siteOf('options', w('number', SHEET_MSG.gold, 'line'))).toBe('sheet.gold');
    expect(siteOf('options', w('item', SHEET_MSG.bagAdd))).toBe('sheet.item'); expect(siteOf('options', w('item', SHEET_MSG.bagDrop))).toBe('bag.item'); expect(siteOf('options', w('bag', SHEET_MSG.bagItems))).toBe('bag.menu'); expect(siteOf('options', w('page', undefined, 'press'))).toBe('sheet.text');
    for (const m of ['options', 'camp']) expect(siteOf(m, { ...(w('list') as object), pick: {} } as never)).toBe('spell.list'); expect(siteOf('camp', w('pick'))).toBe('camp.who');
    expect(siteOf('camp', w('eye'))).toBeNull(); expect(siteOf('npc', { ...(w('list') as object), pick: {} } as never)).toBeNull();
    expect(siteOf('options', w('rest', undefined, 'rest'))).toBe('rest'); expect(siteOf('levelup', w('spend'))).toBeNull(); expect(siteOf('levelup', { ...(w('spend') as object), pick: {} } as never)).toBe('level.spend');
    for (const q of [w('menu', 1), w('name', undefined, 'line'), w('realm'), w('pick', 1), w('config'), w('page')]) expect(siteOf('options', q)).toBeNull();
    expect(siteOf('combat', w('menu', SHEET_MSG.items))).toBeNull(); expect(siteOf('combat', w('spell'))).toBeNull();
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
  it('the options stay on the exploring screen: search, the order picks on the cards, the disk list hands over to the original', () => {
    const s = shared(), o = original(); s.click(OPTION(OPT.search)); o.opt(); o.region(OPT.search); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
    s.click(OPTION(OPT.order)); expect(s.src.site()).toBe('options.pick'); whole(s); shot('order', s);
    const names = s.src.party().members.map(m => m.name); s.click('action:pick.1'); while (s.src.site() === 'options.pick') s.click('action:pick.0');
    expect(s.src.party().members.map(m => m.name)).toEqual([names[1], names[0], ...names.slice(2)]);
    s.click(OPTION(OPT.spell)); expect(s.src.site()).toBe('options.pick'); s.right(); expect(s.st.mode).toBe('explore');   // nobody
    s.click(OPTION(OPT.disk)); expect(s.st.mode).toBe('options'); expect(s.scr.screen()).toBeNull();
  });
  // --- the spell pick, using, the bag, skills, examine
  const SP = (k: number, o: number) => A4 - 31698 + 6 * k + o, HEAL = 64;
  /** member `who` knows `n` spells of the heal spell's realm  and one of another realm, with points for low powers only */
  const mage = (who = 0, points = 10) => {
    const st = fresh(), m = st.m, p = P(who), realm = m.u8(SP(HEAL, 0)), all = Array.from({ length: 82 }, (_, k) => k), of = (r: number) => all.filter(k => m.u8(SP(k, 0)) === r && m.u8(SP(k, 2)) > 0 && m.u8(SP(k, 2)) <= points);
    for (let k = 0; k < 11; k++) m.w8(p + 392 + k, 0);
    const list = [HEAL, ...of(realm).filter(k => k !== HEAL).slice(0, 4)].sort((a, b) => a - b), other = (realm + 1) % 6; for (const k of [...list, of(other)[0]!]) m.w8(p + 392 + (k >> 3), m.u8(p + 392 + (k >> 3)) | (1 << (k & 7)));
    m.w16(p + 36, 9); for (let r = 0; r < 6; r++) { m.w16(p + 40 + 4 * r, points); m.w16(p + 42 + 4 * r, 60); } for (const o of [292, 293, 417]) m.w8(p + o, 0); m.w16(p + 28, m.u16(p + 30)); m.w16(P(1) + 24, 1);
    return { st, realm, other, list, at: list.indexOf(HEAL) };
  };
  const rowsOf = (s: ReturnType<typeof shared>) => s.src.sheet()!.choose!.rows;
  /** the clicks the original needs for the same: the realm (twice when it is not the first), down to the spell, take it, the power twice (once for the first), the member */
  const cast = (o: ReturnType<typeof original>, realm: number, down: number, power: number, who: number) => { if (realm) o.region(realm); o.region(realm); for (let k = 0; k < down; k++) o.region(8); o.region(9); if (power > 1) o.region(power - 1); o.region(power - 1); o.region(who); };
  it('casting while exploring: the realm\'s spells in one list, a press takes one; the power with its cost, the member; the same commands and save bytes as the clicks', () => {
    const q = mage(), s = shared(q.st), o = original(mage().st), before = q.st.m.u16(P(0) + 40 + 4 * q.realm);
    s.click(OPTION(OPT.spell)); s.click('action:pick.0'); o.opt(); o.region(OPT.spell); o.region(0); expect(s.st.mode).toBe('camp'); expect(s.src.site()).toBe('spell.realm'); expect(s.scr.screen()).toBe('sheet'); whole(s); shot('spell-realm', s);
    if (q.realm) s.click(`action:spell.realm.${q.realm}`); expect(rowsOf(s).length).toBe(q.list.length); whole(s); shot('spell-list', s);
    const down = q.at; expect(q.list.length).toBeGreaterThan(2); s.click(rowsOf(s)[down]!.action!); expect(s.src.site()).toBe('spell.power'); whole(s); shot('spell-power', s);
    const cost = q.st.m.u8(SP(HEAL, 2)); for (const [k, b] of s.src.sheet()!.ask!.buttons.slice(0, -1).entries()) expect(!!b.action, `power ${k + 1}`).toBe(cost * (k + 1) <= 10); expect(cost * 6).toBeGreaterThan(10);
    s.click(s.src.sheet()!.ask!.buttons[1]!.action!); expect(s.src.site()).toBe('camp.who'); expect(s.src.party().members.every(m => m.asked)).toBe(true); whole(s); s.click('action:who.1');
    cast(o, q.realm, down, 2, 1); expect(s.log).toEqual(o.log); expect(s.st.mode).toBe('explore'); expect(save(s.st)).toBe(save(o.st)); expect(before - s.st.m.u16(P(0) + 40 + 4 * q.realm)).toBe(2 * cost); expect(s.st.m.u16(P(1) + 24)).toBeGreaterThan(1);
  });
  it('the same pick from the character page; back out of it at every stage charges nothing', () => {
    const q = mage(), s = shared(q.st), o = original(mage().st), pool = () => s.src.party().members[0]!.facts; s.click(PAGE(0)); o.opt(); o.region(OPT.review); o.region(0); const was = pool();
    const open = () => { s.click(`action:sheet.${SHEET.spell}`); if (q.realm) s.click(`action:spell.realm.${q.realm}`); };
    open(); s.right(); expect(s.src.site()).toBe('sheet.menu'); open(); s.click(rowsOf(s)[1]!.action!); s.right(); expect(s.src.site()).toBe('sheet.menu'); expect(pool()).toEqual(was); s.log.length = 0;
    open(); s.click(rowsOf(s)[q.at]!.action!); s.click(s.src.sheet()!.ask!.buttons[0]!.action!); expect(s.src.site()).toBe('sheet.who'); whole(s); s.click('action:who.1'); expect(s.src.site()).toBe('sheet.menu');
    o.log.length = 0; o.region(cmdAt(o, SHEET.spell)); cast(o, q.realm, q.at, 1, 1); expect(s.log).toEqual(o.log); expect(pool()).not.toEqual(was);
  });
  it('a row is taken wherever the game\'s cursor stands: moved by the keyboard, or on its cancel entry; another realm from inside a list', () => {
    const q = mage(), s = shared(q.st); s.click(OPTION(OPT.spell)); s.click('action:pick.0'); if (q.realm) s.click(`action:spell.realm.${q.realm}`);
    E.step(s.st, [{ kind: 'menuKey', key: 13 }, { kind: 'menuKey', key: MENU_KEYS.ArrowDown! }, { kind: 'menuKey', key: MENU_KEYS.ArrowDown! }]); expect(s.src.site()).toBe('spell.list'); expect(rowsOf(s).findIndex(r => r.on)).toBe(2); whole(s);
    s.click(`action:spell.realm.${q.other}`); expect(s.src.site()).toBe('spell.realm'); expect(rowsOf(s).length).toBe(1); s.click(`action:spell.realm.${q.realm}`);
    E.step(s.st, [{ kind: 'menuKey', key: 13 }, { kind: 'menuKey', key: MENU_KEYS.ArrowDown! }]); s.click(rowsOf(s)[0]!.action!); const pick = E.view(s.st).camp!.wait!.pick!; expect(pick.spell).toBe(q.list[0]); s.right(); expect(s.st.mode).toBe('explore');
    s.click(OPTION(OPT.use)); s.click('action:pick.0'); expect(s.src.site()).toBe('camp.item'); expect(rowsOf(s).length).toBe(3); whole(s); shot('use', s);
    E.step(s.st, [{ kind: 'menuKey', key: MENU_KEYS.ArrowLeft! }]); expect(s.src.sheet()!.closeOn).toBe(true); expect(s.src.actions().find(a => a.id === 'thing.to.2')!.cmd).toHaveLength(3); expect(s.src.actions().find(a => a.id === 'thing.to.0')!.cmd).toHaveLength(1);
    s.right(); expect(s.st.mode).toBe('explore');
  });
  it('using a thing from the open list: the same commands and save bytes as the clicks', () => {
    const s = shared(), o = original(); s.click(OPTION(OPT.use)); s.click('action:pick.0'); s.click(rowsOf(s)[2]!.action!); o.opt(); o.region(OPT.use); o.region(0); o.region(2); o.region(2); o.region(0);
    expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
  });
  it('the bag: by the buttons and by drags between the lists and to the well; the same commands and save bytes as the clicks', () => {
    const s = shared(), o = original(), bagAt = (k: number) => cmdAt(o, k); s.click(PAGE(0)); o.opt(); o.region(OPT.review); o.region(0); s.click(`action:sheet.${SHEET.bag}`); o.region(cmdAt(o, SHEET.bag));
    const n = () => [s.src.sheet()!.worn.slots.filter(q => q.item).length, s.src.sheet()!.carried.slots.filter(q => q.item).length]; expect(s.src.site()).toBe('bag.menu'); expect(n()).toEqual([0, 3]); whole(s);
    s.click('action:bag.0'); whole(s); s.click('action:row.1'); o.region(bagAt(0)); o.region(1); expect(n()).toEqual([1, 2]); expect(s.log).toEqual(o.log);
    s.drag('row.0', 'drop:bag'); o.region(bagAt(0)); o.region(0); expect(n()).toEqual([2, 1]); whole(s); shot('bag', s);
    s.drag('bagrow.1', 'drop:carried'); o.region(bagAt(1)); o.region(1); expect(n()).toEqual([1, 2]); s.drag('bagrow.0', 'drop:discard'); o.region(bagAt(2)); o.region(0); expect(n()[0]).toBeLessThanOrEqual(1);
    s.right(); o.region(bagAt(3)); expect(s.src.site()).toBe('sheet.menu'); expect(s.src.sheet()!.worn.id).toBe('worn'); s.right(); o.region(cmdAt(o, SHEET.exit)); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
  });
  it('the skill pages and examine: looked at and left, nothing changed', () => {
    const s = shared(); s.click(PAGE(0)); s.click(`action:sheet.${SHEET.skill}`); expect(s.src.site()).toBe('sheet.skills'); whole(s); shot('skills', s); const one = rowsOf(s).map(r => r.label); s.click('action:skill.1'); expect(rowsOf(s).map(r => r.label)).not.toEqual(one); whole(s);
    s.right(); expect(s.src.site()).toBe('sheet.menu'); s.click(`action:sheet.${SHEET.examine}`); s.click('action:row.0'); expect(s.src.site()).toBe('sheet.text'); expect(s.src.sheet()!.text!.src).toBe('original'); whole(s); shot('examine', s); s.click('action:text.on'); expect(s.src.site()).toBe('sheet.menu');
    const still = (st: W6State) => save(st).replace(/"tick":\d+/, ''); s.right(); expect(still(s.st)).toBe(still((() => { const o = original(); o.opt(); o.region(OPT.review); o.region(0); o.region(cmdAt(o, SHEET.exit)); return o.st; })()));
  });
  // --- fights
  const NG = A4 - 15140;
  /** a fight on a quiet level: one with several groups (or one), found by seed; its place comes from the labelled debug commands */
  const brawl = (many: boolean): W6State => { for (let seed = 1; seed < 80; seed++) for (const id of [8, 1, 5, 2]) { const st = E.newGame(world, seed, { start: 'stub' }); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }]); E.step(st, [{ kind: 'encounter', id }]); if (st.mode === 'combat' && (st.m.u16(NG) > 1) === many) return st; } throw new Error('no such fight'); };
  /** answer whatever the order menu asks with the first thing the shared screen offers for `id` */
  const order = (s: ReturnType<typeof shared>, k: number) => { s.click(`action:order.${k}`); if (s.src.site() === 'fight.mode' || s.src.site() === 'fight.parry') { whole(s); s.click(s.src.frame()!.ask!.buttons[0]!.action!); } if (s.src.site() === 'fight.target') { whole(s); s.click('action:foe.1'); } };
  it('a fight: the groups, the member whose turn it is, every order; a whole round gives the same commands and save bytes as the clicks', () => {
    const st = brawl(true), copy = E.restore(world, E.save(st)) as W6State, s = shared(st), o = original(copy); expect(s.scr.screen()).toBe('frame'); expect(s.src.site()).toBe('fight.menu'); whole(s); shot('fight', s);
    const f = s.src.frame()!; expect(f.pad).toBeUndefined(); expect(f.panel!.rows.length).toBe(st.m.u16(NG)); expect(s.src.party().selected).toBe(0);
    order(s, ORDER.fight); expect(s.src.party().selected).toBe(1); expect(s.src.party().members[0]!.note ?? '').toBe(s.src.party().members[0]!.badges!.length ? '' : 'Attack');
    s.right(); expect(s.src.party().selected).toBe(0);   // the right button on nothing: back to the member before
    while (s.st.mode === 'combat' && s.src.site() === 'fight.menu') order(s, s.src.actions().some(a => a.id === `order.${ORDER.fight}`) ? ORDER.fight : ORDER.parry);
    expect(s.src.site()).toBe('fight.confirm'); whole(s); shot('fight-confirm', s); const round = s.st.fight!.round; s.click('action:go.0'); expect(s.st.mode !== 'combat' || s.st.fight!.round === round + 1).toBe(true);
    // the same places pressed on the original: every command is a click inside a region of its wait
    for (const c of s.log) { const w = E.view(o.st).fight!.menu!, q = c as { x: number; y: number }; expect(w.regions.some(g => q.x >= 8 * g[0] && q.x < 8 * g[2] + 8 && q.y >= 8 * g[1] && q.y < 8 * g[3] + 8)).toBe(true); o.run(c); }
    expect(save(s.st)).toBe(save(o.st));
  });
  it('a press on a group is an attack on it, either button; with one group nothing is asked. NULL CONTROL: another group is another order', () => {
    const base = brawl(true), side = (g: number, button: 'left' | 'right') => { const s = shared(E.restore(world, E.save(base)) as W6State), r = s.scr.compose()!.regions.find(q => q.id.startsWith('plan:order.0@') && q.id.endsWith(`foe.${g}@fight.target`))!; expect(r).toBeTruthy(); s.ev('move', r.x + 5, r.y + 5); s.ev('down', r.x + 5, r.y + 5, button); s.ev('up', r.x + 5, r.y + 5, button); s.tick(); s.tick(); s.tick(); if (s.src.site() === 'fight.mode') { s.click(s.src.frame()!.ask!.buttons[0]!.action!); s.click(`action:foe.${g}`); } else s.settle(); return s; };
    const a = side(1, 'left'), b = side(1, 'right'), c = side(2, 'left'); expect(a.src.party().selected).toBe(1); expect(a.log).toEqual(b.log); expect(c.log).not.toEqual(a.log);
    const one = shared(brawl(false)); expect(one.src.frame()!.panel!.rows[0]!.action).toBe(`plan:order.${ORDER.fight}@fight.menu`); whole(one);
  });
  it('casting and changing places in a fight: the open list on the page, the target on the picture\'s screen or the cards; each may be left', () => {
    const s = shared(brawl(true)), m = s.st.m; for (let k = 0; k < 11; k++) m.w8(P(0) + 392 + k, 0xff); m.w16(P(0) + 36, 9); for (let r = 0; r < 6; r++) { m.w16(P(0) + 40 + 4 * r, 60); m.w16(P(0) + 42 + 4 * r, 60); }
    const aim = (kind: number) => { for (let r = 0; r < 6; r++) { s.click(`action:order.${ORDER.spell}`); expect(s.scr.screen()).toBe('sheet'); expect(s.src.party().selected).toBe(0); if (r) s.click(`action:spell.realm.${r}`); whole(s); const pick = E.view(s.st).fight!.menu!.pick!, i = pick.list!.findIndex(k => m.u8(SP(k, 4)) === kind); if (i >= 0 && rowsOf(s)[i]!.action) { s.click(rowsOf(s)[i]!.action!); s.click(s.src.sheet()!.ask!.buttons[0]!.action!); return; } s.right(); expect(s.src.site()).toBe('fight.menu'); } throw new Error('no spell'); };
    aim(2); expect(s.src.site()).toBe('fight.target'); expect(s.scr.screen()).toBe('frame'); whole(s); shot('fight-target', s); s.right(); expect(s.src.site()).toBe('fight.menu');
    aim(1); expect(s.src.site()).toBe('fight.who'); expect(s.src.party().members.every(q => q.asked)).toBe(true); whole(s); s.click('action:who.1'); expect(s.src.party().selected).toBe(1);
    s.click(`action:order.${ORDER.move}`); expect(s.src.site()).toBe('fight.who'); s.right(); expect(s.src.site()).toBe('fight.menu'); expect(s.src.party().selected).toBe(1);
  });
  it('while a round is shown the cards are the picture\'s, not what the engine already knows, and the log waits for it; one press hurries it', () => {
    const s = shared(brawl(true)), rec = Array.from({ length: 6 }, (_, i) => Uint8Array.from({ length: 0x1b0 }, (_, k) => s.st.m.u8(P(i) + k))), hp = () => s.src.party().members[0]!.hp.cur, was = hp();
    s.st.m.w16(P(0) + 24, was - 3); expect(hp()).toBe(was - 3); s.set({ round: rec, free: false }); expect(hp()).toBe(was); expect(s.src.site()).toBe('fight.wait'); expect(s.src.actions().map(a => a.id)).toEqual(['press']); whole(s); s.click('action:press'); expect(s.presses()).toBe(1); shot('fight-round', s);
    s.src.note([{ tick: 0, what: 'fled' }] as never); const n = s.src.frame()!.log!.length; s.set({ round: null, free: true }); s.src.note([]); expect(s.src.frame()!.log!.length).toBe(n + 1); expect(hp()).toBe(was - 3);
    s.set({ entry: true, free: false }); expect(s.src.site()).toBe('fight.wait'); expect(s.src.actions()).toEqual([]); expect(s.src.frame()!.panel!.rows).toEqual([]); whole(s);
  });
  it('the monsters\' hit points are assist; NULL CONTROL: nothing else in the list moves', () => {
    const base = brawl(true), a = shared(E.restore(world, E.save(base)) as W6State), b = shared(E.restore(world, E.save(base)) as W6State, { assist: true }), rows = (s: typeof a) => s.src.frame()!.panel!.rows;
    expect(JSON.stringify(rows(a))).not.toMatch(/HP/); expect(rows(b).every(r => /HP \d/.test(r.label))).toBe(true); expect(rows(a).map(r => [r.action, r.note])).toEqual(rows(b).map(r => [r.action, r.note])); expect(JSON.stringify(a.src.frame())).not.toMatch(/HP \d/);
  });
  it('an equip order opens the page in the middle of the round: what the game offers there, spells only to look at; leaving it goes on with the round', () => {
    const s = shared(brawl(true)); s.click(`action:order.${ORDER.equip}`); for (let k = 0; k < 9 && s.src.site() === 'fight.menu'; k++) order(s, ORDER.parry); s.click('action:go.0'); expect(s.st.mode).toBe('options'); expect(s.src.site()).toBe('sheet.menu'); whole(s); shot('fight-page', s);
    expect(s.src.sheet()!.commands.find(c => c.label === 'Trade')!.action).toBeUndefined(); expect(s.src.party().members.some(m => m.drop || m.select)).toBe(false);
    s.click(`action:sheet.${SHEET.spell}`); expect(s.src.site()).toBe('spell.realm'); expect(rowsOf(s).some(r => r.action)).toBe(false); s.right(); s.right(); expect(s.st.mode).not.toBe('options');
  });
  // --- chests and what is found
  const chest = (seed = 8, mask = 0xfffe): W6State => { const st = E.newGame(world, seed, { start: 'stub' }); for (let i = 0; i < 6; i++) { st.m.w16(P(i) + 24, 500); st.m.w16(P(i) + 26, 500); } E.step(st, [{ kind: 'chest', trapMask: mask, treasure: 35 }]); return st; };
  /** a treasure with at least `n` things in the hand-out */
  const found = (n: number): W6State => { for (let id = 1; id < 60; id++) for (let seed = 1; seed < 4; seed++) { const st = E.newGame(world, seed, { start: 'stub' }); E.step(st, [{ kind: 'chest', trapMask: 0, treasure: id }]); const r = (k: number) => { const q = E.view(st).chest?.wait?.regions[k]; if (q) E.step(st, [{ kind: 'menuClick', x: q[0]! * 8 + 4, y: q[1]! * 8 + 4 }]); }; r(2); r(0); const v = E.view(st); if (st.mode === 'chest' && v.chest?.wait?.prompt === 'loot' && v.loot.length >= n && v.loot.every(l => !l.mustTake)) return st; } throw new Error('no such treasure'); };
  it('a chest: its commands, who does it, the list of traps standing open; the same commands and save bytes as the clicks', () => {
    const s = shared(chest()), o = original(chest()); expect(s.scr.screen()).toBe('frame'); expect(s.src.site()).toBe('chest.menu'); whole(s); shot('chest', s);
    s.click('action:chest.0'); o.region(0); expect(s.src.site()).toBe('chest.who'); expect(s.src.party().members.every(m => m.asked)).toBe(true); whole(s); s.click('action:who.4'); o.region(4); expect(s.src.site()).toBe('chest.menu');
    s.click('action:chest.1'); o.region(1); s.right(); o.region(6); expect(s.src.site()).toBe('chest.menu');   // the right button: nobody
    s.click('action:chest.1'); o.region(1); s.click('action:who.4'); o.region(4); expect(s.src.site()).toBe('chest.trap'); whole(s); shot('chest-trap', s);
    const rows = s.src.frame()!.panel!.rows; expect(rows.length).toBe(15); expect(rows.every(r => r.action)).toBe(true);
    s.click(rows[3]!.action!); for (let k = 0; k < 3; k++) o.region(2); o.region(0); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
  });
  it('nothing on the screen tells the trap: the list is the same whatever trap it is, and the letters are only the game\'s own picture. The right button never leaves a chest', () => {
    const at = (seed: number) => { const s = shared(chest(seed)); s.click('action:chest.1'); s.click('action:who.4'); return s; }, trap = (s: ReturnType<typeof at>) => E.view(s.st).chest!.wait!.kind && s.src.frame()!.panel;
    const a = at(8), kinds = new Set([8, 9, 10, 11, 12, 13].map(q => JSON.stringify(trap(at(q))))); expect(kinds.size).toBe(1); expect(kinds.has(JSON.stringify(trap(a)))).toBe(true);
    const s = shared(chest()); s.right(); expect(s.log).toEqual([]); expect(s.src.site()).toBe('chest.menu'); expect(s.src.frame()!.panel!.rows).toEqual([]);
  });
  it('a spell at a chest: the page with the open list, back to the chest', () => {
    const s = shared(chest()); s.click('action:chest.3'); s.click('action:who.2'); expect(s.src.site()).toMatch(/^spell/); expect(s.scr.screen()).toBe('sheet'); expect(s.src.party().selected).toBe(2); whole(s); s.right(); expect(s.src.site()).toBe('chest.menu'); expect(s.st.mode).toBe('chest');
  });
  it('the hand-out: a press on a thing and then a card, or a drag onto the card, gives it; the same commands and save bytes as the clicks', () => {
    const st = found(2), copy = E.restore(world, E.save(st)) as W6State, s = shared(st), o = original(copy), n = E.view(st).loot.length, theirs = () => s.src.party() && E.view(s.st).loot.length; whole(s); shot('found', s); expect(s.src.site()).toBe('chest.loot'); expect(s.src.frame()!.panel!.rows.length).toBe(n);
    s.right(); expect(s.log).toEqual([]);   // the right button leaves nothing behind
    s.click('action:loot.1'); o.region(1); o.region(1); expect(s.src.site()).toBe('chest.who'); whole(s); s.click('action:who.3'); o.region(3); expect(theirs()).toBe(n - 1); expect(s.log).toEqual(o.log);
    s.drag('loot.0', 'drop:member.2'); o.region(0); if (copy.mode === 'chest' && E.view(copy).chest!.wait!.prompt === 'loot') o.region(0); o.region(2); expect(s.log).toEqual(o.log);
    if (s.src.site() === 'chest.loot') { s.click('action:loot.exit'); o.region(E.view(copy).loot.length); }
    expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st)); expect(s.st.mode).not.toBe('chest');
  });
  it('a second press before the game has taken the first ones sends nothing (NULL CONTROL: afterwards it does)', () => {
    const s = shared(found(2)); s.src.perform('loot.1'); expect(s.queue.length).toBe(2); s.src.perform('loot.0'); expect(s.queue.length).toBe(2); const [first, ...rest] = s.queue.splice(0); E.step(s.st, [first!]); s.src.perform('loot.1'); expect(s.queue.length).toBe(0); s.queue.push(...rest); s.settle(); expect(s.src.site()).toBe('chest.who'); s.src.perform('who.0'); expect(s.queue.length).toBe(1);
  });
  it('while the game\'s lines are shown the cards are of that moment, the log waits, and a press ends the pause', () => {
    const s = shared(chest()), then = E.restore(world, E.save(s.st)) as W6State; then.m.w16(P(0) + 24, 123); s.set({ past: { m: then.m }, free: false }); expect(s.src.site()).toBe('chest.wait'); expect(s.src.party().members[0]!.hp.cur).toBe(123); expect(s.src.actions().map(a => a.id)).toEqual(['press']); whole(s); s.click('action:press'); expect(s.presses()).toBe(1);
    s.src.note([{ tick: 0, what: 'chest-opened' }] as never); const n = s.src.frame()!.log!.length; s.set({ past: null, free: true }); s.src.note([]); expect(s.src.frame()!.log!.length).toBe(n + 1); expect(s.src.party().members[0]!.hp.cur).toBe(500);
  });
  // --- meetings: made-up words only, and nothing a person says is asserted
  /** a meeting whose option menu is up: the first person for whom `f` holds */
  const meeting = (f: (st: W6State) => boolean = () => true, prep: (st: W6State) => void = () => {}): W6State => {
    for (let n = 0; n < 32; n++) {
      const st = fresh(9); for (let i = 0; i < 6; i++) { st.m.w16(P(i) + 24, 500); st.m.w16(P(i) + 26, 500); st.m.w16(P(i) + 22, 5000); } prep(st); E.step(st, [{ kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'meet', npc: n }]);
      for (let k = 0; k < 20 && st.mode === 'npc' && E.view(st).npc?.wait?.kind === 'more'; k++) E.step(st, [{ kind: 'menuKey', key: 13 }]);
      if (st.mode === 'npc' && E.view(st).npc?.wait?.pick?.ask === 0x5fa) { const t = E.restore(world, E.save(st)) as W6State; if (f(t)) return st; }
    }
    throw new Error('no such meeting');
  };
  const twin = (st: W6State) => E.restore(world, E.save(st)) as W6State;
  /** member 0 comes to the trade menu with this person; what may be done there */
  const trades = (k: number) => (st: W6State) => { const o = original(st); o.region(1); o.region(0); return !!E.view(st).npc?.wait?.pick?.items?.includes(k) && E.view(st).npc!.wait!.pick!.ask === 0x5f0; };
  it('a meeting: what may be done as buttons, who does it on the cards; the same commands and save bytes as the clicks', () => {
    const st = meeting(), s = shared(st), o = original(twin(st)); expect(s.scr.screen()).toBe('frame'); expect(s.src.site()).toBe('npc.menu'); whole(s); shot('meeting', s); expect(s.src.frame()!.commands!.length).toBe(8);
    s.right(); expect(s.log).toEqual([]);   // the right button does not leave a meeting
    s.click('action:npc.4'); o.region(4); expect(s.src.site()).toBe('npc.who'); whole(s); expect(s.src.party().members.every(m => m.asked)).toBe(true); s.right(); o.region(6); expect(s.src.site()).toBe('npc.menu');
    s.click('action:npc.4'); o.region(4); s.click('action:who.2'); o.region(2); expect(s.src.frame()!.panel!.rows.map(r => Number(r.note) > 0)).toEqual([false, false, true, false, false, false]);
    s.click('action:npc.7'); o.region(7); expect(s.st.mode).not.toBe('npc'); expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
  });
  it('buying and selling on the member\'s page, giving gold on the number pad; the same commands and save bytes as the clicks', () => {
    const st = meeting(q => trades(0)(twin(q)) && trades(1)(q)), s = shared(st), o = original(twin(st)), gold = () => s.src.sheet()?.choose?.label;
    s.click('action:npc.1'); o.region(1); s.click('action:who.0'); o.region(0); expect(s.src.site()).toBe('npc.trade'); whole(s); shot('trade', s);
    s.click('action:trade.0'); o.region(0); expect(s.src.site()).toBe('npc.ware'); expect(s.scr.screen()).toBe('sheet'); expect(s.src.party().selected).toBe(0); whole(s); shot('buy', s);
    const rows = s.src.sheet()!.choose!.rows, k = rows.findIndex((r, i) => i > 0 && r.action), i = k < 0 ? 0 : k, before = gold(); expect(rows[i]!.action).toBeTruthy();
    s.click(rows[i]!.action!); for (let q = 0; q < i; q++) o.region(2); o.region(0); expect(s.log).toEqual(o.log); expect(s.src.site()).toBe('npc.ware'); expect(gold()).not.toBe(before);
    s.right(); o.region(3); expect(s.src.site()).toBe('npc.trade');
    s.click('action:trade.1'); o.region(1); expect(s.src.site()).toBe('npc.item'); whole(s); shot('sell', s); const mine = s.src.sheet()!.choose!.rows; expect(mine.length).toBeGreaterThan(0);
    s.click(mine[0]!.action!); o.region(0); if (s.src.site() === 'npc.sell') { whole(s); shot('offer', s); s.click('action:deal.1'); o.region(1); } expect(s.src.site()).toBe('npc.item'); s.right(); o.region(3); expect(s.log).toEqual(o.log);
    s.click('action:trade.2'); o.region(2); expect(s.src.site()).toBe('npc.gold'); whole(s); for (const c of '12') { s.click(`action:num.${c}`); o.key(c.charCodeAt(0)); } expect(s.src.sheet()!.ask!.entry!.text).toBe('12'); shot('gift', s); s.click('action:num.enter'); o.key(13);
    expect(s.log).toEqual(o.log); expect(save(s.st)).toBe(save(o.st));
  });
  it('a price above the gold at hand cannot be pressed (NULL CONTROL: with the gold it can)', () => {
    const st = meeting(trades(0), q => { for (let i = 0; i < 6; i++) q.m.w16(P(i) + 22, 0); }), s = shared(st); s.click('action:npc.1'); s.click('action:who.0'); s.click('action:trade.0'); const rows = s.src.sheet()!.choose!.rows; for (const r of rows) expect(!!r.action).toBe(Number(r.note) <= 0); whole(s);
  });
  it('talking: letters pressed on the screen are the keys typed, End is Esc; the keys are the same whoever is asked and nothing is suggested', () => {
    const st = meeting(), s = shared(st), o = original(twin(st)); s.click('action:npc.0'); o.region(0); s.click('action:who.1'); o.region(1); expect(s.src.site()).toBe('npc.line');
    whole(s); shot('talk', s); expect(s.src.frame()!.notice!.keys!.length).toBe(40); expect(JSON.stringify(s.src.snapshot().actions.map(a => a.label))).not.toMatch(/[A-Z]{3,}/);
    for (const c of 'ZQXJ') { s.click(`action:type.${c}`); o.key(c.charCodeAt(0)); } s.click('action:type.back'); o.key(8); s.click('action:type.enter'); o.key(13); expect(s.log).toEqual(o.log);
    for (let k = 0; k < 8 && s.src.site() === 'npc.page'; k++) { whole(s); s.click('action:page.on'); o.key(13); } expect(s.src.site()).toBe('npc.line'); s.click('action:line.leave'); o.run({ kind: 'npcLeave' }); expect(s.src.site()).toBe('npc.menu'); expect(save(o.st).length).toBeGreaterThan(0);
  });
  it('casting and using in a meeting stand on the member\'s page; the right button goes back', () => {
    const s = shared(meeting()); s.click('action:npc.2'); s.click('action:who.2'); expect(s.src.site()).toMatch(/^spell/); expect(s.src.party().selected).toBe(2); whole(s); s.right(); expect(s.src.site()).toBe('npc.menu');
    s.click('action:npc.3'); s.click('action:who.0'); expect(s.src.site()).toBe('npc.item'); whole(s); s.right(); expect(s.src.site()).toBe('npc.menu');
  });
  it('while a meeting\'s pause or slide is shown nothing is offered but the press that ends a pause; the cards and the log are of that moment', () => {
    const s = shared(meeting()), then = twin(s.st); then.m.w16(P(0) + 24, 77); s.set({ meet: { m: then.m, pause: false }, free: false }); expect(s.src.site()).toBe('npc.wait'); expect(s.src.actions()).toEqual([]); expect(s.src.party().members[0]!.hp.cur).toBe(77); whole(s);
    s.set({ meet: { m: then.m, pause: true } }); expect(s.src.actions().map(a => a.id)).toEqual(['press']); whole(s); s.click('action:press'); expect(s.presses()).toBe(1); const n = s.src.frame()!.log!.length; s.src.note([{ tick: 0, what: 'npc-left' }] as never); expect(s.src.frame()!.log!.length).toBe(n); s.set({ meet: null, free: true }); s.src.note([]); expect(s.src.frame()!.log!.length).toBe(n + 1);
  });
  // --- level-up and rest
  const rising = (who: number, xp = 1100): W6State => { const st = found(1); st.m.w32(P(who) + 12, xp); E.step(st, [{ kind: 'device', mouse: 1 }]); const q = E.view(st).chest!.wait!.regions[E.view(st).loot.length]!; E.step(st, [{ kind: 'menuClick', x: q[0]! * 8 + 4, y: q[1]! * 8 + 4 }]); expect(st.mode).toBe('levelup'); return st; };
  it('a level: what it brought, the points given and taken back on any row; the same commands and save bytes as the clicks', () => {
    const st = rising(0), s = shared(st), o = original(twin(st)); expect(s.src.site()).toBe('level.spend'); expect(s.scr.screen()).toBe('sheet'); expect(s.src.party().selected).toBe(0); whole(s); shot('level', s);
    const rows = () => s.src.sheet()!.choose!.rows, left = () => E.view(s.st).levelup!.wait!.pick!.amount!, sheet = s.src.sheet()!; expect(sheet.close).toBeUndefined(); expect(sheet.ask!.note).toMatch(/HP \+\d/); expect(rows().length).toBeGreaterThan(2); expect(rows().some(q => q.step!.less)).toBe(false);
    const n = left(), was = Number(rows()[2]!.note); s.click(rows()[2]!.step!.more!); o.region(3); o.region(3); o.region(1); expect(left()).toBe(n - 1); expect(Number(rows()[2]!.note)).toBe(was + 1); expect(s.log).toEqual(o.log);
    s.click('action:skill.less.2'); o.region(0); expect(left()).toBe(n); expect(rows()[2]!.step!.less).toBeUndefined(); whole(s); s.right(); expect(s.log).toEqual(o.log);   // the right button leaves nothing
    for (let k = 0; k < n; k++) { s.click('action:skill.more.0'); if (k === 0) { o.region(2); o.region(2); } o.region(1); } expect(left()).toBe(0); expect(rows().some(q => q.step!.more)).toBe(false); shot('level-done', s);
    s.click('action:skill.next'); o.region(4); expect(s.log).toEqual(o.log); expect(s.st.mode).toBe('explore'); expect(save(s.st)).toBe(save(o.st));
  });
  it('a new spell is taken from the open list and cannot be left; the pools shown are the member\'s own', () => {
    const st = rising(2, 3000), s = shared(st), o = original(twin(st)); let learnt = 0;
    for (let k = 0; k < 60 && s.st.mode === 'levelup'; k++) {
      whole(s); if (s.src.site() === 'level.spend') { const q = s.src.sheet()!.choose!.rows.find(r => r.step?.more)?.step!.more; const w = E.view(o.st).levelup!.wait!.pick!; if (q) { s.click(q); const i = Number(q.slice(11)), f = w.sel!; for (let j = 0; j < Math.abs(i - f); j++) o.region(i < f ? 2 : 3); o.region(1); } else { s.click('action:skill.next'); o.region(4); } continue; }
      expect(s.src.site()).toMatch(/^spell/); expect(JSON.stringify(s.src.party().members)).not.toContain('999'); s.right(); expect(s.src.site()).toMatch(/^spell/); const c = s.src.sheet()!.choose!; expect(s.src.sheet()!.close).toBeUndefined(); shot('level-spell', s);
      const row = c.rows.find(r => r.action); if (row) { s.click(row.action!); learnt++; const w = E.view(o.st).levelup!.wait!.pick!; if (E.view(o.st).levelup!.wait!.prompt === 'realm') o.region(w.realm!); o.region(9); } else { const i = c.tabs!.findIndex((t, j) => t.action && j > (E.view(s.st).levelup!.wait!.pick!.realm ?? 0)), j = i < 0 ? 0 : i; s.click(c.tabs![j]!.action!); o.region(j); }
      expect(s.log).toEqual(o.log);
    }
    expect(learnt).toBeGreaterThan(0); expect(s.st.mode).toBe('explore'); expect(save(s.st)).toBe(save(o.st));
  });
  it('while the party rests the cards follow the time passing and the one press ends it', () => {
    const s = shared(), then = twin(s.st); then.m.w16(P(0) + 24, 3); s.set({ rest: { m: then.m }, free: false }); expect(s.src.site()).toBe('rest'); expect(s.src.party().members[0]!.hp.cur).toBe(3); expect(s.src.actions().map(a => a.id)).toEqual(['press']); whole(s); shot('rest', s); s.right(); expect(s.presses()).toBe(0); s.click('action:press'); expect(s.presses()).toBe(1); expect(s.log).toEqual([]);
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
