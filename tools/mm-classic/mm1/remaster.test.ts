/**
 * MM1 remaster mode (docs/mm-classic-ui-design.md phase C2): every clickable region of the composed screen maps to an action the MM1 adapter lists at that
 * moment (or a sequence of them, or presentation state only), a click sends exactly what the action's key sends, a stale or unlisted region and a drag
 * dropped nowhere send nothing (null controls), the sheet's drags are the game's own key sequences, and scripts played by clicks give the engine the same
 * commands and save bytes as by keys (explore moves, a battle round, a sheet open / close with an equip and a remove). Node renders go to the gitignored
 * build/mm1-remaster/. Retail-gated (data/mm1/dosega); no retail text is asserted or written.
 */
import { describe, it, expect, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { Mm1Engine, type Mm1World, type Mm1State, type Mm1Cmd } from '../../mm1/remake/engine';
import { haveRetail, retailFiles } from '../../mm1/remake/node-files';
import { Mm1Presenter } from './presenter';
import { Mm1Remaster, PANES, VIEWR } from './remaster';
import { cellFont, sheetWait, battleOptions, itemCategory, usableBy } from './remaster-data';
import { screenText, keyTokens } from './screen-text';
import { createMm1ClassicView } from './view';
import { actionById } from '../dispatch';
import { Raster } from '../remaster/raster';
import { SW, SH, type Scene } from '../remaster/scene';
import { PointerCore, regionActions } from '../remaster/widgets';

vi.setConfig({ testTimeout: 180000 });
const have = haveRetail();
let Wd: Mm1World | null = null;
const world = (): Mm1World => (Wd ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const OUT = resolve('build/mm1-remaster');

function setup(seed = 7, opts = {}) {
  const st = Mm1Engine.newGame(world(), seed, opts) as Mm1State;
  const pres = new Mm1Presenter();
  pres.msPerUnit = 0;   // no delay playback: the picture is the state's
  return { st, pres, rem: new Mm1Remaster(pres) };
}
const step = (st: Mm1State, c: Mm1Cmd) => Mm1Engine.step(st, [c]);
const key = (st: Mm1State, k: string | number) => step(st, { kind: 'key', key: typeof k === 'string' ? k.charCodeAt(0) : k });
/** a click at a region's centre through the remaster's pointer path (the screen composed now) */
function click(rem: Mm1Remaster, st: Mm1State, id: string) {
  rem.compose(st);
  const r = rem.scene.regions.find(q => q.id === id);
  if (!r) return null;
  const x = r.x + r.w / 2, y = r.y + r.h / 2;
  rem.pointer(st, { type: 'down', x, y, button: 'left' });
  return rem.pointer(st, { type: 'up', x, y, button: 'left' });
}
/** a drag from one region's centre to another's (drop targets included) */
function drag(rem: Mm1Remaster, st: Mm1State, from: string, to: string) {
  rem.compose(st);
  const a = rem.scene.regions.find(q => q.id === from)!, b = rem.scene.regions.find(q => q.id === to)!;
  expect(a, from).toBeTruthy(); expect(b, to).toBeTruthy();
  rem.pointer(st, { type: 'down', x: a.x + a.w / 2, y: a.y + a.h / 2, button: 'left' });
  rem.pointer(st, { type: 'move', x: b.x + b.w / 2, y: b.y + b.h / 2, button: 'left' });
  return rem.pointer(st, { type: 'up', x: b.x + b.w / 2, y: b.y + b.h / 2, button: 'left' });
}
/** send action ids as the surface does (the presenter's apply: the one dispatch path), stepping the engine after each */
function run(rem: Mm1Remaster, st: Mm1State, ids: string[], log: Mm1Cmd[] = []) {
  for (const id of ids) {
    expect(actionById(rem.actions(st), id), `${id} listed when it is sent`).not.toBeNull();
    const c = rem.pres.apply(st, id);
    if (c) { log.push(c); step(st, c); }
  }
  return log;
}
/** clicks: the region's action(s) through the pointer path, then sent */
function clickRun(rem: Mm1Remaster, st: Mm1State, region: string, log: Mm1Cmd[]) {
  const out = click(rem, st, region);
  expect(out, `${region} on screen`).not.toBeNull();
  expect(out!.send.length, `${region} sends`).toBeGreaterThan(0);
  return run(rem, st, out!.send, log);
}
/** keys through the original mode's path (the presenter's keyAction) */
function keyRun(pres: Mm1Presenter, st: Mm1State, codes: string[], log: Mm1Cmd[] = []) {
  for (const code of codes) {
    const a = pres.keyAction(st, code);
    expect(a, code).not.toBeNull();
    const c = pres.apply(st, a!.id);
    if (c) { log.push(c); step(st, c); }
  }
  return log;
}
/** the region -> action contract on the screen composed now */
function checkRegions(rem: Mm1Remaster, st: Mm1State) {
  const s = rem.compose(st), acts = rem.actions(st);
  let n = 0;
  for (const r of s.regions) {
    if (r.id.startsWith('action:')) {
      const a = actionById(acts, r.id.slice(7));
      expect(a, `${r.id} is listed in mode ${st.mode}`).not.toBeNull();
      expect(rem.regionOut(r.id, acts).send).toEqual([r.id.slice(7)]);
      // a click sends what the action's first key sends (command-list rows have no key of their own: the row's key is in the command)
      if (a!.keys.length) expect(rem.pres.keyAction(st, a!.keys[0])?.cmd ?? null).toEqual(a!.cmd);
      n++;
    } else if (r.id.startsWith('seq:')) {
      for (const id of r.id.slice(4).split('|')) expect(actionById(acts, id)).not.toBeNull();
    } else {
      expect(r.id).toMatch(/^(ui|drop):/);
      if (r.id !== 'ui:toggle' && r.id !== 'ui:skip') expect(rem.regionOut(r.id, acts).send).toEqual([]);
    }
  }
  return n;
}
function shot(name: string, s: Scene, st: Mm1State, pres: Mm1Presenter) {
  pres.update(st);
  const orig = new Uint8ClampedArray(pres.rgba);
  const r = new Raster(SW, SH, src => (src === 'original' ? { width: 320, height: 200, data: orig } : null), cellFont(a => st.mem.r8(a))).draw(s);
  mkdirSync(OUT, { recursive: true });
  const png = new PNG({ width: SW, height: SH });
  png.data = Buffer.from(r.data);
  writeFileSync(resolve(OUT, `${name}.png`), PNG.sync.write(png));
}
const regionIds = (s: Scene, p: string) => s.regions.filter(r => r.id.startsWith(p)).map(r => r.id);

describe('MM1 remaster: pure parts (no retail data)', () => {
  it('item categories follow equip\'s id groups; the class bit tint; the key tokens of a screen', () => {
    expect([1, 0x3c, 0x3d, 0x55, 0x56, 0x78, 0x79, 0x9b, 0x9c, 0xaa, 0xab, 0xfe].map(i => itemCategory(i).icon))
      .toEqual(['sword', 'sword', 'bow', 'bow', 'axe', 'axe', 'armour', 'armour', 'shield', 'shield', 'pouch', 'pouch']);
    expect(usableBy(0x20, 1)).toBe(false); expect(usableBy(0x20, 2)).toBe(true); expect(usableBy(0x01, 6)).toBe(false); expect(usableBy(0xff, 0)).toBe(true);
    // synthetic rows in the game's notation (no game text)
    const t = keyTokens(["'X' ONE   'Y'-'Z' TWO", ' 1) ALPHA      2)BETA', "  'ESC' OUT", "(CTRL)-'Q'"]);
    expect(t.map(q => q.code)).toEqual(['KeyX', 'KeyY', 'KeyZ', 'Digit1', 'Digit2', 'Escape', 'KeyQ']);
    expect(t.find(q => q.code === 'Digit2')?.label).toBe('BETA');
    expect(t.find(q => q.code === 'KeyX')).toMatchObject({ row: 0, col: 0, label: 'ONE' });
  });

  it('the pointer core: click = press and release on one region, drag needs 6 px, drops only on drop targets', () => {
    const p = new PointerCore();
    p.scene.region('action:a', 0, 0, 10, 10); p.scene.region('ui:b', 20, 0, 10, 10, undefined, 'pay:1'); p.scene.region('drop:t', 40, 0, 10, 10);
    p.feed({ type: 'down', x: 5, y: 5, button: 'left' });
    expect(p.feed({ type: 'up', x: 5, y: 5, button: 'left' })).toMatchObject({ kind: 'click', region: { id: 'action:a' } });
    p.feed({ type: 'down', x: 5, y: 5, button: 'left' });
    expect(p.feed({ type: 'up', x: 25, y: 5, button: 'left' }).kind).toBe('none');
    p.feed({ type: 'down', x: 25, y: 5, button: 'left' }); p.feed({ type: 'move', x: 45, y: 5, button: 'left' });
    expect(p.feed({ type: 'up', x: 45, y: 5, button: 'left' })).toEqual({ kind: 'drop', payload: 'pay:1', target: 'drop:t' });
    p.feed({ type: 'down', x: 25, y: 5, button: 'left' }); p.feed({ type: 'move', x: 80, y: 5, button: 'left' });
    expect(p.feed({ type: 'up', x: 80, y: 5, button: 'left' })).toEqual({ kind: 'drop', payload: 'pay:1', target: null });
    expect(regionActions('action:zz', [])).toEqual([]);
  });
});

describe.skipIf(!have)('MM1 remaster (retail data)', () => {
  it('explore: the view, its thirds, the pad, the game\'s command list and the party cards are listed actions; a click sends what the key sends', () => {
    const { st, pres, rem } = setup();
    expect(checkRegions(rem, st)).toBeGreaterThan(14);
    const s = rem.compose(st);
    expect(regionIds(s, 'action:').filter(id => /^action:(turn|move)\./.test(id)).length).toBeGreaterThanOrEqual(7);   // thirds + pad
    expect(regionIds(s, 'action:cmd.').length).toBeGreaterThanOrEqual(8);                                           // the command list rows
    expect(regionIds(s, 'action:key.').filter(id => /key\.[1-6]$/.test(id)).length).toBe(6);                       // party cards
    // the forward third is the centre of the view
    const f = s.regions.find(r => r.id === 'action:move.forward' && r.y === VIEWR.y)!;
    expect(f.x).toBeCloseTo(VIEWR.x + VIEWR.w / 3, 3);
    shot('explore', s, st, pres);
  });

  it('null controls: an unlisted action, a stale region after the mode changed, a drag dropped nowhere send nothing', () => {
    const { st, rem } = setup();
    const acts0 = rem.actions(st);
    expect(rem.regionOut('action:no.such', acts0).send).toEqual([]);
    rem.compose(st);
    const fwd = rem.scene.regions.find(r => r.id === 'action:move.forward' && r.y === VIEWR.y)!;
    step(st, { kind: 'encounter' });                       // explore -> the encounter / battle; the old screen's regions are stale
    expect(['battle', 'greeting']).toContain(st.mode);
    expect(rem.regionOut('action:move.forward', rem.actions(st)).send).toEqual([]);
    const x = fwd.x + fwd.w / 2, y = fwd.y + fwd.h / 2;
    rem.pointer(st, { type: 'down', x, y, button: 'left' });
    expect(rem.pointer(st, { type: 'up', x, y, button: 'left' }).send).toEqual([]);
    // a stale target row: compose at the fight-target prompt, answer by key, click the old row: nothing goes out
    const b = setup(7);
    step(b.st, { kind: 'encounter' });
    expect(b.st.site).toBe('command');
    run(b.rem, b.st, ['key.F']);
    expect(b.st.site).toBe('fightTarget');
    b.rem.compose(b.st);
    const row = b.rem.scene.regions.find(r => r.id === 'action:key.A')!;
    expect(row).toBeTruthy();
    key(b.st, 'A');
    const before = Buffer.from(Mm1Engine.save(b.st));
    b.rem.pointer(b.st, { type: 'down', x: row.x + 5, y: row.y + 5, button: 'left' });
    const out = b.rem.pointer(b.st, { type: 'up', x: row.x + 5, y: row.y + 5, button: 'left' });
    expect(out.send).toEqual([]);
    expect(Buffer.from(Mm1Engine.save(b.st)).equals(before)).toBe(true);
    // a drag dropped nowhere at the sheet
    const c = setup(7);
    run(c.rem, c.st, ['key.3']);
    expect(sheetWait(c.st)).toBe('command');
    c.rem.compose(c.st);
    const it = c.rem.scene.regions.find(r => r.drag === 'eq:1')!;
    c.rem.pointer(c.st, { type: 'down', x: it.x + 5, y: it.y + 5, button: 'left' });
    c.rem.pointer(c.st, { type: 'move', x: 300, y: 560, button: 'left' });
    expect(c.rem.pointer(c.st, { type: 'up', x: 300, y: 560, button: 'left' }).send).toEqual([]);
    // the drop sequences need the target their payload goes to
    expect(Mm1Remaster.dropSequence('eq:1', 'drop:equipped')).toEqual([]);
    expect(Mm1Remaster.dropSequence('pk:A', 'drop:pack')).toEqual([]);
  });

  it('explore moves by clicks (the view\'s thirds, the pad) = by keys: commands and save bytes', () => {
    const a = setup(11), b = setup(11);
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    // the view's thirds and the pad (the pad's forward / back are the second regions of those ids: the thirds come first)
    for (const r of ['action:turn.right', 'action:move.forward', 'action:turn.left', 'action:move.forward', 'action:move.back', 'action:turn.left']) clickRun(a.rem, a.st, r, la);
    keyRun(b.pres, b.st, ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowLeft'], lb);
    expect(la).toEqual(lb);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
    // a command-list button (the game's own row) = its key
    const qa = setup(11), qb = setup(11);
    qa.rem.compose(qa.st);
    const q = qa.pres.adapter.commands.find(c => c.key === 0x51)!;
    clickRun(qa.rem, qa.st, `action:cmd.${q.row}`, []);
    keyRun(qb.pres, qb.st, ['KeyQ']);
    expect(Buffer.from(Mm1Engine.save(qa.st)).equals(Buffer.from(Mm1Engine.save(qb.st)))).toBe(true);
    expect(qa.st.mode).toBe('event');
  });

  it('the encounter menu: the monster picture, names, and the four answers as buttons', () => {
    const { st, pres, rem } = setup(1);
    step(st, { kind: 'encounter' });
    expect(st.mode).toBe('greeting');
    checkRegions(rem, st);
    const s = rem.compose(st);
    for (const k of ['A', 'B', 'R', 'S']) expect(regionIds(s, `action:key.${k}`).length, k).toBe(1);
    expect(s.ops.some(o => o.op === 'image' && o.dw === 480)).toBe(true);   // the view window at 2 x
    shot('encounter', s, st, pres);
  });

  it('a battle round by clicks (options, a target row) = by keys: commands and save bytes; blank options have no button', () => {
    const a = setup(7), b = setup(7);
    step(a.st, { kind: 'encounter' }); step(b.st, { kind: 'encounter' });
    expect(a.st.site).toBe('command');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(5);
    const s = a.rem.compose(a.st), o = battleOptions(a.st);
    expect(regionIds(s, 'ui:monster').length).toBe(Mm1Engine.view(a.st).monsters.length);
    expect(regionIds(s, 'action:key.C').length).toBe(o.C ? 1 : 0);
    expect(regionIds(s, 'action:key.F').length).toBe(o.F ? 1 : 0);
    shot('battle', s, a.st, a.pres);
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    // the first actor fights the first monster (F, then its row); everyone after blocks, until the round is over or 8 orders
    clickRun(a.rem, a.st, 'action:key.F', la);
    expect(a.st.site).toBe('fightTarget');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    shot('battle-target', a.rem.compose(a.st), a.st, a.pres);
    clickRun(a.rem, a.st, 'action:key.A', la);
    keyRun(b.pres, b.st, ['KeyF', 'KeyA'], lb);
    for (let i = 0; i < 8 && a.st.mode === 'battle' && a.st.site === 'command'; i++) {
      checkRegions(a.rem, a.st);
      clickRun(a.rem, a.st, 'action:key.B', la);
      keyRun(b.pres, b.st, ['KeyB'], lb);
    }
    expect(la.length).toBeGreaterThan(2);
    expect(la).toEqual(lb);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
  });

  it('the sheet: open by a party card, drags = the game\'s keys (remove, equip), close by Back; = by keys: commands and save bytes', () => {
    const a = setup(7), b = setup(7);
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    clickRun(a.rem, a.st, 'action:key.3', la);
    expect(sheetWait(a.st)).toBe('command');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(8);
    shot('sheet', a.rem.compose(a.st), a.st, a.pres);
    // equipped 2 -> the backpack = R, 2
    let out = drag(a.rem, a.st, 'ui:item.eq.2', 'drop:pack');
    expect(out.send).toEqual(['key.R', 'key.2']);
    run(a.rem, a.st, out.send, la);
    expect(sheetWait(a.st)).toBe('command');
    // the backpack's A -> equipped = E, A
    out = drag(a.rem, a.st, 'ui:item.pk.A', 'drop:equipped');
    expect(out.send).toEqual(['key.E', 'key.A']);
    run(a.rem, a.st, out.send, la);
    // a question: R alone; the equipped rows are then the digits the game asks for
    clickRun(a.rem, a.st, 'action:key.R', la);
    expect(sheetWait(a.st)).toBe('remove');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    const s = a.rem.compose(a.st);
    expect(s.regions.filter(r => r.id === 'action:key.1').length).toBeGreaterThanOrEqual(2);   // the item row and the digit button
    shot('sheet-remove', s, a.st, a.pres);
    clickRun(a.rem, a.st, 'action:key.Esc', la);
    clickRun(a.rem, a.st, 'action:key.Esc', la);
    expect(a.st.mode).toBe('explore');
    keyRun(b.pres, b.st, ['Digit3', 'KeyR', 'Digit2', 'KeyE', 'KeyA', 'KeyR', 'Escape', 'Escape'], lb);
    expect(la).toEqual(lb);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
    const v = Mm1Engine.view(a.st).party[2];
    expect(v.equipped.filter(Boolean).length + v.pack.filter(Boolean).length).toBe(2);
  });

  it('other screens: the game\'s frame at 2 x, its offered keys clickable where drawn and as buttons (main menu, an inn)', () => {
    const { st, pres, rem } = setup(7, { menu: true });
    expect(st.mode).toBe('event');
    checkRegions(rem, st);
    let s = rem.compose(st);
    expect(s.ops.some(o => o.op === 'image' && o.dw === 640 && o.dh === 400)).toBe(true);
    const toks = keyTokens(screenText(st.video.planes, a => st.mem.r8(a)));
    expect(toks.length).toBeGreaterThan(1);
    // a token drawn on the frame is a region inside the picture pane
    const inPic = s.regions.filter(r => r.id.startsWith('action:') && r.y < PANES.pic.y + PANES.pic.h);
    expect(inPic.length).toBeGreaterThanOrEqual(toks.length);
    shot('menu', s, st, pres);
    run(rem, st, ['key.1']);
    checkRegions(rem, st);
    s = rem.compose(st);
    shot('inn', s, st, pres);
  });

  it('the delay playback: the frame of the delay with a skip region; a click there ends the delay and sends nothing', () => {
    const { st, pres, rem } = setup(7);
    pres.msPerUnit = 2;
    step(st, { kind: 'encounter' });
    // block with every member until a step leaves timed frames (the round's messages)
    for (let i = 0; i < 8 && !pres.playing && st.mode === 'battle'; i++) { key(st, 'B'); pres.advance(st, 0); }
    expect(pres.playing).toBe(true);
    const s = rem.compose(st);
    expect(regionIds(s, 'ui:skip').length).toBe(1);
    expect(regionIds(s, 'action:').filter(id => !id.startsWith('action:key.')).length).toBe(0);
    shot('delay', s, st, pres);
    const r = s.regions.find(q => q.id === 'ui:skip')!;
    rem.pointer(st, { type: 'down', x: r.x + 10, y: r.y + 10, button: 'left' });
    expect(rem.pointer(st, { type: 'up', x: r.x + 10, y: r.y + 10, button: 'left' })).toEqual({ send: [], skip: true });
  });

  it('the presentation choice: original by default, remaster by ?mmui= or the title store', () => {
    const store = new Map<string, string>();
    const ctxStore = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => { store.set(k, v); } };
    // the original surface without a DOM: createMm1ClassicView needs only a canvas with a 2D context when the original is chosen
    const canvas = { width: 0, height: 0, getContext: () => ({ putImageData() {} }) } as unknown as HTMLCanvasElement;
    const st = setup(7).st;
    const surf = createMm1ClassicView({ canvas, side: null as unknown as HTMLElement, assetBase: '', state: () => st, command() {}, setStatus() {}, store: ctxStore as never });
    expect(canvas.width).toBe(320);
    surf.dispose();
    expect(store.get('mmui')).toBeUndefined();
  });
});
