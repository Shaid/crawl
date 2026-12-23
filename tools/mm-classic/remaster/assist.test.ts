/**
 * The remaster's assist switch and text-size setting (docs/remake-ui-design.md phase 0). Assist is off by default and gates what the original game's screens do not
 * show; with it on or off the same clicks and keys give the same commands and save bytes (null control: the two screens do differ). Text size 100 composes the
 * scene unchanged; 125 / 150 only enlarge text where it stays inside its box and clear of its neighbours. Node renders go to the gitignored build/ui-phase0/.
 * Retail parts skip without data/; no retail text is asserted or written.
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { Mm2Engine, describeEvent, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2Event } from '../../mm2/remake/engine';
import { retailFiles, haveRetail, RETAIL_DIR } from '../../mm2/remake/node-files';
import { g } from '../../mm2/rules-mem';
import { Mm1Engine, type Mm1World, type Mm1State, type Mm1Cmd } from '../../mm1/remake/engine';
import { haveRetail as haveMm1, retailFiles as mm1Files } from '../../mm1/remake/node-files';
import { loadAssets, Mm2Presenter, type FetchData } from '../mm2/presenter';
import { Mm2Remaster, plainMessage } from '../mm2/remaster';
import { originalFrame } from '../mm2/remaster-frame';
import { Mm1Presenter } from '../mm1/presenter';
import { Mm1Remaster } from '../mm1/remaster';
import { cellFont, monsterState } from '../mm1/remaster-data';
import { wantsAssist } from './prefs';
import { drawAssistSwitch } from './widgets';
import { Raster, type CellFont, type RgbaImage } from './raster';
import { Scene, SW, SH, textW, type DrawOp } from './scene';

vi.setConfig({ testTimeout: 180000 });
const OUT = resolve('build/ui-phase0');
function png(name: string, s: Scene, images: (src: string) => RgbaImage | null, font: CellFont) {
  const r = new Raster(SW, SH, images, font).draw(s);
  mkdirSync(OUT, { recursive: true });
  const p = new PNG({ width: SW, height: SH }); p.data = Buffer.from(r.data.buffer);
  writeFileSync(resolve(OUT, `${name}.png`), PNG.sync.write(p));
}
const texts = (s: Scene) => s.ops.flatMap(o => (o.op === 'text' ? [o.text] : []));
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
const layout = (s: Scene) => JSON.stringify(s.regions.map(r => [r.id, r.x, r.y, r.w, r.h]));

type TextOp = Extract<DrawOp, { op: 'text' }>;
const box = (t: TextOp) => { const w = textW(t.text, t.size), x = t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x; return { x0: x, y0: t.y, x1: x + w, y1: t.y + t.size }; };
const hit = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** text at `big` next to the same screen at 100: something grows, nothing shrinks, every other op is as it was, and no two lines overlap that did not before */
function checkScaled(base: Scene, big: Scene) {
  const a = base.ops.filter((o): o is TextOp => o.op === 'text' && !o.fixed), b = big.ops.filter((o): o is TextOp => o.op === 'text' && !o.fixed);
  expect(b.map(o => o.text)).toEqual(a.map(o => o.text));
  b.forEach((o, i) => { expect(o.size).toBeGreaterThanOrEqual(a[i].size); const q = box(o); expect(q.x0).toBeGreaterThanOrEqual(Math.min(0, box(a[i]).x0)); expect(q.x1).toBeLessThanOrEqual(Math.max(SW, box(a[i]).x1)); });
  expect(b.filter((o, i) => o.size > a[i].size).length).toBeGreaterThan(5);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) if (!hit(box(a[i]), box(a[j]))) expect(hit(box(b[i]), box(b[j])), `${b[i].text} / ${b[j].text}`).toBe(false);
  expect(big.ops.filter(o => o.op !== 'text')).toEqual(base.ops.filter(o => o.op !== 'text'));
  expect(layout(big)).toBe(layout(base));
}

describe('assist and text size (no retail data)', () => {
  it('assist is off by default; ?assist= overrides and is kept in the title store', () => {
    const kv = new Map<string, string>(), ctx = { store: { get: (k: string) => kv.get(k) ?? null, set: (k: string, v: string) => void kv.set(k, v), remove: (k: string) => void kv.delete(k) } };
    expect(wantsAssist(ctx, '')).toBe(false);
    expect(wantsAssist(ctx, '?assist=1')).toBe(true);
    expect(kv.get('assist')).toBe('on');
    expect(wantsAssist(ctx, '')).toBe(true);
    expect(wantsAssist(ctx, '?assist=0')).toBe(false);
    expect(wantsAssist({}, '')).toBe(false);
  });
  it('the switch is a ui: region (it sends nothing)', () => {
    const s = new Scene(); drawAssistSwitch(s, false, 0, 0);
    expect(s.regions.map(r => r.id)).toEqual(['ui:assist']);
  });
  it('scaleText: 1 changes nothing; a line grows only inside its box and clear of its neighbours', () => {
    const make = () => { const s = new Scene(); s.rect(0, 0, 200, 100, '#000000', '#ffffff'); s.rect(10, 10, 60, 14, '#111111'); s.text(12, 11, 'tight!', 10); s.text(10, 40, 'free', 10); s.text(10, 60, 'one', 10); s.text(10, 70, 'two', 10); return s; };
    const a = make(), b = make(), c = make();
    b.scaleText(1); expect(b.ops).toEqual(a.ops);
    c.scaleText(1.5);
    const size = (s: Scene, t: string) => (s.ops.find(o => o.op === 'text' && o.text === t) as TextOp).size;
    expect(size(c, 'free')).toBe(15);
    expect(size(c, 'tight!')).toBeLessThanOrEqual(12);
    expect(size(c, 'one')).toBe(10); expect(size(c, 'two')).toBe(10);   // lines 10 px apart have no room
  });
  it('the shell turns touch gestures off on the game surface only', () => {
    const css = readFileSync(resolve('tools/remake/shell.css'), 'utf8');
    const rules = css.split('}').filter(r => r.includes('touch-action'));
    expect(rules.length).toBe(1);
    expect(rules[0].replace(/\/\*[\s\S]*?\*\//g, '').split('{')[0].trim()).toBe('.screen, .screen canvas');
  });
  it('the message pane loses the lines that say more than the original: treasure left on a square, a screen number', () => {
    const ev = (e: object) => describeEvent(e as unknown as Mm2Event)!;
    expect(plainMessage(ev({ what: 'treasure', gold: 5, gems: 1, items: ['x'] }))).toBeNull();
    expect(plainMessage(ev({ what: 'command-goto', screen: 3, x: 1, y: 2 }))).toBe('the party is moved (1,2)');
    expect(plainMessage(ev({ what: 'victory' }))).toBe('victory');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- MM2
const have2 = haveRetail() && existsSync(resolve(RETAIL_DIR, 'fonts/mm2/8'));
const fetchDisk: FetchData = async n => { const p = resolve(RETAIL_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
let W2: Mm2World | null = null;
const world2 = (): Mm2World => (W2 ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
async function mm2(seed = 1, assist = false) {
  const st = Mm2Engine.newGame(world2(), seed, {}) as Mm2State;
  const pres = new Mm2Presenter(await loadAssets(fetchDisk));
  const rem = new Mm2Remaster(pres);
  rem.assist = assist;
  return { st, pres, rem };
}
type M2 = Awaited<ReturnType<typeof mm2>>;
async function shot2(name: string, x: M2) {
  for (let i = 0; i < 4; i++) { originalFrame(x.pres, x.st); await new Promise(r => setTimeout(r, 0)); }
  const orig = originalFrame(x.pres, x.st), f = x.pres.assets.font;
  png(name, x.rem.compose(x.st), src => (src === 'original' ? { width: 320, height: 200, data: orig } : null), { w: f.xSize, h: f.ySize, glyph: c => f.glyph(c) });
}
/** a click at a region's centre, then its action ids through the one dispatch path */
function click2(x: M2, id: string, log: Mm2Cmd[]) {
  x.rem.compose(x.st);
  const r = x.rem.scene.regions.find(q => q.id === id)!;
  expect(r, id).toBeTruthy();
  const at = { x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' as const };
  x.rem.pointer(x.st, { type: 'down', ...at });
  for (const a of x.rem.pointer(x.st, { type: 'up', ...at }).send) { const c = x.rem.pres.apply(x.st, a); if (c) { log.push(c); Mm2Engine.step(x.st, [c]); } }
}
function key2(x: M2, code: string, log: Mm2Cmd[]) {
  const a = x.pres.keyAction(x.st, code)!;
  expect(a, code).toBeTruthy();
  const c = x.pres.apply(x.st, a.id);
  if (c) { log.push(c); Mm2Engine.step(x.st, [c]); }
}

describe.skipIf(!have2)('MM2 remaster: assist gates what the game does not show (retail files)', () => {
  it('the battle screen has no monster hit points until assist is on; clicks with either setting = keys: commands and save bytes', async () => {
    const off = await mm2(5), on = await mm2(5, true), keys = await mm2(5);
    const logs: Mm2Cmd[][] = [[], [], []];
    const all = [off, on, keys];
    for (const x of all) Mm2Engine.step(x.st, [{ kind: 'encounter' }]);
    if (off.st.mode === 'prompt') { click2(off, 'action:prompt.attack', logs[0]); click2(on, 'action:prompt.attack', logs[1]); key2(keys, keys.rem.actions(keys.st).find(a => a.id === 'prompt.attack')!.keys[0], logs[2]); }
    expect(off.st.mode).toBe('battle');
    const a = off.rem.compose(off.st), b = on.rem.compose(on.st);
    expect(texts(a).some(t => / hp$/.test(t))).toBe(false);
    expect(a.regions.some(r => / hp[,:]|condition byte/.test(r.tip ?? '') && r.id.includes('menu.letter') )).toBe(false);
    expect(a.regions.filter(r => r.id === 'ui:monster').some(r => /\d hp/.test(r.tip ?? ''))).toBe(false);
    expect(texts(b).some(t => / hp$/.test(t))).toBe(true);        // null control: the gate is what hides them
    expect(layout(a)).toBe(layout(b));
    await shot2('mm2-battle-assist-off', off); await shot2('mm2-battle-assist-on', on);
    off.rem.textScale = 1.5; checkScaled(a, off.rem.compose(off.st)); await shot2('mm2-battle-150', off); off.rem.textScale = 1;
    // a round of clicks / keys
    for (let i = 0; i < 6 && off.st.mode === 'battle'; i++) {
      const act = off.rem.actions(off.st).find(q => q.id === 'order.block') ?? off.rem.actions(off.st).find(q => q.id === 'battle.round')!;
      click2(off, `action:${act.id}`, logs[0]); click2(on, `action:${act.id}`, logs[1]); key2(keys, act.keys[0], logs[2]);
    }
    expect(logs[0].length).toBeGreaterThan(1);
    expect(logs[1]).toEqual(logs[0]); expect(logs[2]).toEqual(logs[0]);
    expect(same(Mm2Engine.save(off.st), Mm2Engine.save(on.st))).toBe(true);
    expect(same(Mm2Engine.save(off.st), Mm2Engine.save(keys.st))).toBe(true);
  });

  it('explore, map and sheet: screen number, locked door, the dark, torch walls, base stats and class restrictions are assist; the switch itself changes nothing', async () => {
    const off = await mm2(1), on = await mm2(1, true);
    for (const x of [off, on]) x.rem.showMap = true;
    const a = off.rem.compose(off.st), b = on.rem.compose(on.st);
    expect(texts(a).some(t => /Screen \d|screen \d/.test(t))).toBe(false);
    expect(texts(b).some(t => /screen \d/i.test(t))).toBe(true);
    expect(texts(a).some(t => / facing .*(open|wall|door) ahead/.test(t))).toBe(true);   // in the light: what the view shows anyway
    expect(a.regions.some(r => r.id === 'ui:dimdark')).toBe(false);
    expect(b.regions.some(r => r.id === 'ui:dimdark')).toBe(true);
    await shot2('mm2-explore-assist-off', off); await shot2('mm2-explore-assist-on', on);
    off.rem.textScale = 1.25; checkScaled(a, off.rem.compose(off.st)); await shot2('mm2-explore-125', off);
    off.rem.textScale = 1.5; await shot2('mm2-explore-150', off); off.rem.textScale = 1;
    // a torch wall on the map: mark every square of this screen seen and put one in the visual page
    for (const x of [off, on]) { const scr = x.st.mem.r8(g(-31218)); for (let y = 0; y < 16; y++) x.st.mem.w16(g(-20300) + scr * 32 + y * 2, 0xffff); x.st.mem.w8(g(-21946), 3); x.st.mem.w8(g(-31147), 0); x.st.mem.w8(g(-22016), x.st.mem.r8(g(-22016)) | 0x80); }
    const da = off.rem.compose(off.st), db = on.rem.compose(on.st);
    expect(da.regions.some(r => r.id.startsWith('ui:map.') && /torch/.test(r.tip ?? ''))).toBe(false);
    expect(db.regions.some(r => r.id.startsWith('ui:map.') && /torch/.test(r.tip ?? ''))).toBe(true);
    expect(texts(da).some(t => /(open|wall|door) ahead/.test(t))).toBe(false);   // dark: the game shows a black window
    expect(texts(db).some(t => /Screen 0 .* open ah/.test(t))).toBe(true);   // assist: carried (cut where the line is narrow, as before the switch)
    // the sheet
    const s0 = await mm2(1), s1 = await mm2(1, true), l0: Mm2Cmd[] = [], l1: Mm2Cmd[] = [];
    click2(s0, 'action:view.1', l0); click2(s1, 'action:view.1', l1);
    expect(l0).toEqual(l1);
    // a worn statistic (working copy against base) for the null control
    for (const x of [s0, s1]) { const m = Mm2Engine.view(x.st).command!.party![0]; expect(m).toBeTruthy(); }
    const p = s0.rem.compose(s0.st), q = s1.rem.compose(s1.st);
    expect(p.regions.some(r => /cannot use/.test(r.tip ?? ''))).toBe(false);
    expect(layout(p)).toBe(layout(q));
    await shot2('mm2-sheet-assist-off', s0); await shot2('mm2-sheet-assist-on', s1);
    // the switch: a click flips it, sends no action and leaves the save bytes
    const before = Mm2Engine.save(off.st);
    const r = off.rem.compose(off.st).regions.find(z => z.id === 'ui:assist')!;
    off.rem.pointer(off.st, { type: 'down', x: r.x + 2, y: r.y + 2, button: 'left' });
    expect(off.rem.pointer(off.st, { type: 'up', x: r.x + 2, y: r.y + 2, button: 'left' })).toEqual({ send: [], assist: true });
    expect(off.rem.assist).toBe(true);
    expect(same(Mm2Engine.save(off.st), before)).toBe(true);
  });

  it('the original frame does not depend on the remaster settings', async () => {
    const x = await mm2(5);
    for (let i = 0; i < 4; i++) { originalFrame(x.pres, x.st); await new Promise(r => setTimeout(r, 0)); }
    const before = Buffer.from(originalFrame(x.pres, x.st));
    x.rem.assist = true; x.rem.textScale = 1.5; x.rem.compose(x.st);
    expect(Buffer.from(originalFrame(x.pres, x.st)).equals(before)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- MM1
let W1: Mm1World | null = null;
const world1 = (): Mm1World => (W1 ??= Mm1Engine.load(mm1Files(), 'dosega') as Mm1World);
function mm1(seed = 7, assist = false) {
  const st = Mm1Engine.newGame(world1(), seed, {}) as Mm1State;
  const pres = new Mm1Presenter(); pres.msPerUnit = 0;
  const rem = new Mm1Remaster(pres);
  rem.assist = assist;
  return { st, pres, rem };
}
type M1 = ReturnType<typeof mm1>;
const shot1 = (name: string, x: M1) => { x.pres.advance(x.st, 0); png(name, x.rem.compose(x.st), src => (src === 'original' ? { width: 320, height: 200, data: x.pres.rgba } : null), cellFont(a => x.st.mem.r8(a))); };
function click1(x: M1, id: string, log: Mm1Cmd[]) {
  x.rem.compose(x.st);
  const r = x.rem.scene.regions.find(q => q.id === id)!;
  expect(r, id).toBeTruthy();
  const at = { x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' as const };
  x.rem.pointer(x.st, { type: 'down', ...at });
  for (const a of x.rem.pointer(x.st, { type: 'up', ...at }).send) { const c = x.pres.apply(x.st, a); if (c) { log.push(c); Mm1Engine.step(x.st, [c]); } }
}
function key1(x: M1, code: string, log: Mm1Cmd[]) {
  const a = x.pres.keyAction(x.st, code)!;
  expect(a, code).toBeTruthy();
  const c = x.pres.apply(x.st, a.id);
  if (c) { log.push(c); Mm1Engine.step(x.st, [c]); }
}

describe.skipIf(!haveMm1())('MM1 remaster: assist gates what the game does not show (retail data)', () => {
  it('explore names no screen, square or facing; the battle rows have no level or hit points; clicks with either setting = keys', () => {
    const off = mm1(), on = mm1(7, true), keys = mm1(), all = [off, on, keys], logs: Mm1Cmd[][] = [[], [], []];
    const e = off.rem.compose(off.st), f = on.rem.compose(on.st);
    expect(texts(e).some(t => /screen \d|facing/.test(t))).toBe(false);
    expect(texts(f).some(t => /facing/.test(t))).toBe(true);
    expect(layout(e)).toBe(layout(f));
    shot1('mm1-explore-assist-off', off); shot1('mm1-explore-assist-on', on);
    off.rem.textScale = 1.5; checkScaled(e, off.rem.compose(off.st)); shot1('mm1-explore-150', off); off.rem.textScale = 1;
    for (const x of all) Mm1Engine.step(x.st, [{ kind: 'encounter' }]);
    if (off.st.mode === 'greeting') { click1(off, 'action:key.A', logs[0]); click1(on, 'action:key.A', logs[1]); key1(keys, 'KeyA', logs[2]); }
    expect(off.st.mode).toBe('battle');
    for (const x of all) x.pres.advance(x.st, 0);
    const a = off.rem.compose(off.st), b = on.rem.compose(on.st);
    const tips = (s: Scene) => s.regions.filter(r => r.id === 'ui:monster' || /^action:key\.[A-O]$/.test(r.id)).map(r => r.tip ?? '');
    expect(texts(a).some(t => /^L\d+$| hp$/.test(t) && !/^L\d+ /.test(t))).toBe(false);
    expect(tips(a).some(t => /: level \d|\d hp/.test(t))).toBe(false);
    expect(texts(b).some(t => / hp$/.test(t))).toBe(true);
    expect(layout(a)).toBe(layout(b));
    shot1('mm1-battle-assist-off', off); shot1('mm1-battle-assist-on', on);
    // the game's own mark for a hurt monster stays with assist off (read from the image); an unhurt one has none
    const slot = Mm1Engine.view(off.st).monsters[0].slot, hp = off.st.mem.r8(0x3888 + slot);
    expect(monsterState(off.st, slot)).toBe('');
    off.st.mem.w8(0x3888 + slot, hp - 1);
    expect(monsterState(off.st, slot).length).toBeGreaterThan(0);
    off.st.mem.w8(0x3888 + slot, hp);
    for (let i = 0; i < 6 && off.st.mode === 'battle' && off.st.site === 'command'; i++) { click1(off, 'action:key.B', logs[0]); click1(on, 'action:key.B', logs[1]); key1(keys, 'KeyB', logs[2]); for (const x of all) x.pres.advance(x.st, 0); }
    expect(logs[0].length).toBeGreaterThan(0);
    const strip = (l: Mm1Cmd[]) => l.map(c => ({ ...c, polls: undefined }));
    expect(strip(logs[1])).toEqual(strip(logs[0])); expect(strip(logs[2])).toEqual(strip(logs[0]));
    expect(same(Mm1Engine.save(off.st), Mm1Engine.save(on.st))).toBe(true);
    expect(same(Mm1Engine.save(off.st), Mm1Engine.save(keys.st))).toBe(true);
  });
});
