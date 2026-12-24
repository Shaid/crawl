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
import { Mm1Engine, waitOf, type Mm1World, type Mm1State, type Mm1Cmd } from '../../mm1/remake/engine';
import { haveRetail, retailFiles } from '../../mm1/remake/node-files';
import { Mm1Presenter } from './presenter';
import { Mm1Remaster, PANES, VIEWR } from './remaster';
import { cellFont, sheetWait, battleOptions, itemCategory, usableBy, BATTLE_COMMAND_WAIT } from './remaster-data';
import { screenText, keyTokens } from './screen-text';
import { createMm1ClassicView } from './view';
import { actionById } from '../dispatch';
import { Raster } from '../remaster/raster';
import { SW, SH, type Scene } from '../remaster/scene';
import { PointerCore, regionActions } from '../remaster/widgets';
import { Tweens, TWEEN_MS } from '../remaster/tween';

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
  const a = rem.scene.regions.find(q => q.drag === from)!, b = rem.scene.regions.find(q => q.id === to)!;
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
    // a frame glyph one blank after the words is not part of the label (browser audit 2026-12-05); null control: punctuation inside the words stays
    expect(keyTokens(["  'ESC' QWERT ZXCV !"])[0].label).toBe('QWERT ZXCV');
    expect(keyTokens(["  'ESC' FOO BAR BAZ"])[0].label).toBe('FOO BAR BAZ');
    expect(keyTokens([" 1) A.B-C"])[0].label).toBe('A.B-C');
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

  it('a battle sub-screen the engine also calls \'command\' (after P) is the game\'s frame with its offered keys, not the option buttons; a click leads out (mouse-only fuzz 2026-12-05)', () => {
    const a = setup(7);
    step(a.st, { kind: 'encounter' });
    key(a.st, 'P');
    expect(a.st.site).toBe('command');
    expect(waitOf(a.st)).not.toBe(BATTLE_COMMAND_WAIT);
    checkRegions(a.rem, a.st);
    const s = a.rem.compose(a.st), sig = Buffer.from(Mm1Engine.save(a.st)).toString('base64');
    const ids = new Set(s.regions.map(r => r.id));
    for (const k of 'AFSCBRUDEPQ') expect(ids.has(`action:key.${k}`), k).toBe(false);   // no option buttons: the screen does not take them
    const outs = s.regions.filter(r => r.id.startsWith('action:')).map(r => r.id.slice(7)).filter(id => {
      const b = setup(7); step(b.st, { kind: 'encounter' }); key(b.st, 'P');
      run(b.rem, b.st, [id]);
      return Buffer.from(Mm1Engine.save(b.st)).toString('base64') !== sig || waitOf(b.st) !== waitOf(a.st);
    });
    expect(outs.length).toBeGreaterThan(0);
    // null control: at the option line itself the option buttons are there
    const c = setup(7); step(c.st, { kind: 'encounter' });
    expect(waitOf(c.st)).toBe(BATTLE_COMMAND_WAIT);
    expect(c.rem.compose(c.st).regions.some(r => r.id === 'action:key.B')).toBe(true);
  });

  it('the sheet: open by a party card, drags = the game\'s keys (remove, equip), close by Back; = by keys: commands and save bytes', () => {
    const a = setup(7), b = setup(7);
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    clickRun(a.rem, a.st, 'action:key.3', la);
    expect(sheetWait(a.st)).toBe('command');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(8);
    shot('sheet', a.rem.compose(a.st), a.st, a.pres);
    // equipped 2 -> the backpack = R, 2
    let out = drag(a.rem, a.st, 'eq:2', 'drop:pack');
    expect(out.send).toEqual(['key.R', 'key.2']);
    run(a.rem, a.st, out.send, la);
    expect(sheetWait(a.st)).toBe('command');
    // the backpack's A -> equipped = E, A
    out = drag(a.rem, a.st, 'pk:A', 'drop:equipped');
    expect(out.send).toEqual(['key.E', 'key.A']);
    run(a.rem, a.st, out.send, la);
    // a question: R alone; the equipped rows are then the digits the game asks for
    clickRun(a.rem, a.st, 'action:key.R', la);
    expect(sheetWait(a.st)).toBe('remove');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    const s = a.rem.compose(a.st);
    expect(s.regions.filter(r => r.id === 'action:key.1').length).toBe(1);   // the item row is the digit the game asks for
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

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- polish round (r3)

describe('MM1 remaster r3: the shared tween state (no retail data)', () => {
  it('Tweens: a one-square step or quarter turn starts an animation, other changes cancel it, off = none; settle ends it after TWEEN_MS', () => {
    const t = new Tweens();
    const p = (x: number, y: number, facing: number, screen = 0) => ({ screen, x, y, facing });
    expect(t.observe(p(8, 3, 0), 0)).toBe(false);                 // first pose: nothing to animate from
    expect(t.observe(p(8, 4, 0), 10)).toBe(true);                 // north is y + 1 in MM1 too
    expect(t.tween?.kind).toBe('forward');
    expect(t.observe(p(8, 4, 1), 20)).toBe(true);
    expect(t.tween?.kind).toBe('turnRight');
    expect(t.observe(p(3, 3, 1), 30)).toBe(false);                // a jump: no tween, the running one cancelled
    expect(t.tween).toBeNull();
    expect(t.observe(null, 40)).toBe(false);                      // not exploring
    t.observe(p(3, 3, 1), 50); t.observe(p(4, 3, 1), 60);
    t.settle(60 + TWEEN_MS / 2); expect(t.tween).not.toBeNull();
    t.settle(60 + TWEEN_MS); expect(t.tween).toBeNull();
    expect(t.toggle()).toBe(false);
    expect(t.observe(p(5, 3, 1), 70)).toBe(false);                 // off: no animation
  });
});

describe.skipIf(!have)('MM1 remaster r3: tweens (retail data)', () => {
  it('tweens never change the action stream or the state bytes: the same clicks with animations on and off, clicks arriving mid-animation', () => {
    const a = setup(11), b = setup(11);
    a.rem.tw.on = true; b.rem.tw.on = false;
    const script = ['action:move.forward', 'action:turn.right', 'action:move.forward', 'action:turn.left', 'action:move.back', 'action:turn.left', 'action:move.forward'];
    const logs: Mm1Cmd[][] = [[], []];
    let t = 1000, tweened = 0;
    for (const id of script) {
      const scenes = [a, b].map((x, k) => {
        x.rem.observe(x.st, t);
        const s = x.rem.compose(x.st, t + TWEEN_MS / 2);
        if (k === 0 && s.ops.some(o => o.op === 'image' && o.src === 'prev')) tweened++;
        return s;
      });
      // the same regions with and without the animation
      expect(scenes[0].regions.map(r => `${r.id}@${r.x},${r.y},${r.w},${r.h}`)).toEqual(scenes[1].regions.map(r => `${r.id}@${r.x},${r.y},${r.w},${r.h}`));
      [a, b].forEach((x, k) => {
        const r = x.rem.scene.regions.find(q => q.id === id);
        if (!r) return;
        x.rem.pointer(x.st, { type: 'down', x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' });
        const out = x.rem.pointer(x.st, { type: 'up', x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left' });
        run(x.rem, x.st, out.send, logs[k]);
      });
      // an event a move ran into (a sign, a message) is answered the same way on both
      for (const x of [a, b]) if (x.st.mode === 'event' && sheetWait(x.st) === null) key(x.st, 0x1b);
      t += 50;   // the next click arrives during the animation
    }
    expect(tweened).toBeGreaterThan(0);
    expect(logs[0].length).toBeGreaterThan(3);
    expect(logs[0]).toEqual(logs[1]);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
    // the setting is a ui: region that sends nothing (and the same id as MM2's)
    const s = a.rem.compose(a.st);
    const sw = s.regions.find(r => r.id === 'ui:tweens')!;
    a.rem.pointer(a.st, { type: 'down', x: sw.x + 3, y: sw.y + 3, button: 'left' });
    expect(a.rem.pointer(a.st, { type: 'up', x: sw.x + 3, y: sw.y + 3, button: 'left' })).toEqual({ send: [], tweens: false });
    expect(a.rem.tw.on).toBe(false);
    // a mid-step frame for the record
    a.rem.tw.on = true;
    a.rem.observe(a.st, 0); run(a.rem, a.st, ['turn.right']); a.rem.observe(a.st, 10);
    shot('explore-tween-r3', a.rem.compose(a.st, 10 + TWEEN_MS / 2), a.st, a.pres);
  });
});

describe.skipIf(!have)('MM1 remaster r3: the battle\'s member sheet, the quick reference, the use prompt (retail data)', () => {
  const bigFrame = (s: Scene) => s.ops.some(o => o.op === 'image' && o.src === 'original' && o.dw === 640 && o.dh === 400);
  it('the battle\'s member sheet and quick reference are remaster screens; cards and buttons are the keys they take; clicks = keys', () => {
    const a = setup(7), b = setup(7);
    step(a.st, { kind: 'encounter' }); step(b.st, { kind: 'encounter' });
    expect(a.st.site).toBe('command');
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    // a member digit at the option line: that member's sheet (doview), read only
    clickRun(a.rem, a.st, 'action:key.2', la);
    expect(a.st.site).toBe('view');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(5);
    let s = a.rem.compose(a.st);
    expect(bigFrame(s)).toBe(false);
    expect(s.ops.some(o => o.op === 'text' && o.text.startsWith('2) '))).toBe(true);
    expect(s.regions.some(r => r.id.startsWith('drop:') || r.drag)).toBe(false);
    shot('battle-view-r3', s, a.st, a.pres);
    // another member by its card
    const card = s.regions.find(r => r.id === 'action:key.4' && r.x >= PANES.party.x)!;
    expect(card).toBeTruthy();
    clickRun(a.rem, a.st, 'action:key.4', la);
    s = a.rem.compose(a.st);
    expect(s.ops.some(o => o.op === 'text' && o.text.startsWith('4) '))).toBe(true);
    clickRun(a.rem, a.st, 'action:key.Esc', la);
    expect(a.st.site).toBe('command');
    // the quick reference
    clickRun(a.rem, a.st, 'action:key.Q', la);
    expect(a.st.site).toBe('view');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    s = a.rem.compose(a.st);
    expect(bigFrame(s)).toBe(false);
    expect(regionIds(s, 'ui:member').length).toBeGreaterThanOrEqual(Mm1Engine.view(a.st).party.length);
    shot('battle-quickref-r3', s, a.st, a.pres);
    clickRun(a.rem, a.st, 'action:key.Esc', la);
    keyRun(b.pres, b.st, ['Digit2', 'Digit4', 'Escape', 'KeyQ', 'Escape'], lb);
    expect(la).toEqual(lb);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
    // explore Q: the same panel
    const q = setup(7);
    keyRun(q.pres, q.st, ['KeyQ']);
    expect(checkRegions(q.rem, q.st)).toBeGreaterThan(0);
    expect(bigFrame(q.rem.compose(q.st))).toBe(false);
  });

  it('the sheet\'s use prompt: the lists take the press; a click is the slot\'s key; = by keys', () => {
    const a = setup(7), b = setup(7);
    const la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
    clickRun(a.rem, a.st, 'action:key.3', la);
    clickRun(a.rem, a.st, 'action:key.U', la);
    expect(sheetWait(a.st)).toBe('use');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    const s = a.rem.compose(a.st), p = Mm1Engine.view(a.st).party[2];
    // every filled slot is a press while the game asks for an item (equipped and backpack)
    const n = p.equipped.filter(Boolean).length + p.pack.filter(Boolean).length;
    expect(s.regions.filter(r => /^action:key\.[1-6A-F]$/.test(r.id) && r.x < 640).length).toBe(n);
    shot('sheet-use-r3', s, a.st, a.pres);
    const btn = s.regions.find(r => r.id === 'action:key.1' && r.x < 640)!;
    a.rem.pointer(a.st, { type: 'down', x: btn.x + 4, y: btn.y + 4, button: 'left' });
    const out = a.rem.pointer(a.st, { type: 'up', x: btn.x + 4, y: btn.y + 4, button: 'left' });
    expect(out.send).toEqual(['key.1']);
    run(a.rem, a.st, out.send, la);
    for (let i = 0; i < 3 && a.st.mode !== 'explore'; i++) { if (actionById(a.rem.actions(a.st), 'key.Esc')) run(a.rem, a.st, ['key.Esc'], la); }
    keyRun(b.pres, b.st, ['Digit3', 'KeyU', 'Digit1'], lb);
    for (let i = 0; i < 3 && b.st.mode !== 'explore'; i++) { if (b.pres.keyAction(b.st, 'Escape')) keyRun(b.pres, b.st, ['Escape'], lb); }
    expect(la).toEqual(lb);
    expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st)))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- the shared screens (docs/remake-game-view-plan.md phase 5)

describe.skipIf(!have)('MM1 on the shared screens (retail data)', () => {
  const cards = (s: Scene) => s.regions.filter(r => r.w === 148 && r.h === 92 && !r.id.startsWith('drop:')).map(r => `${r.x},${r.y}`);
  it('the party stands at the same place exploring, on the sheet and in a fight; the right button is the sheet\'s Esc and sends nothing in a fight', () => {
    const { st, rem } = setup(7), at: string[][] = [], right = () => rem.pointer(st, { type: 'down', x: 300, y: 200, button: 'right' }).send;
    at.push(cards(rem.compose(st)));
    const open = right(); expect(open.length).toBe(1); expect(open[0]).toMatch(/^key\.[1-6]$/); run(rem, st, open);
    expect(sheetWait(st)).toBe('command'); at.push(cards(rem.compose(st)));
    expect(right()).toEqual(['key.Esc']); run(rem, st, ['key.Esc']); expect(st.mode).toBe('explore');
    step(st, { kind: 'encounter' }); at.push(cards(rem.compose(st)));
    expect(right()).toEqual([]);   // null control
    expect(at[0].length).toBe(Mm1Engine.view(st).party.length);
    for (const a of at) expect(a).toEqual(at[0]);
  });
  it('the sheet\'s questions: trade is answered on the cards, share and gather by the answers the game prints; every region is listed, clicks = keys', () => {
    for (const [k, wait] of [['T', 'trade'], ['S', 'share'], ['G', 'gather']] as const) {
      const a = setup(7), b = setup(7), la: Mm1Cmd[] = [], lb: Mm1Cmd[] = [];
      clickRun(a.rem, a.st, 'action:key.3', la); clickRun(a.rem, a.st, `action:key.${k}`, la);
      expect(sheetWait(a.st), k).toBe(wait);
      expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
      const s = a.rem.compose(a.st), side = s.regions.filter(r => r.id.startsWith('action:') && r.x >= 640);
      shot(`sheet-${wait}`, s, a.st, a.pres);
      expect(side.length, `${k}: answers beside the page`).toBeGreaterThan(0);
      expect(s.regions.some(r => !!r.drag), 'nothing is dragged at a question').toBe(false);
      clickRun(a.rem, a.st, side[0].id, la);
      const code = a.pres.actions(setup(7).st).find(q => q.id === side[0].id.slice(7))?.keys[0] ?? '';
      keyRun(b.pres, b.st, ['Digit3', `Key${k}`, code], lb);
      expect(la, k).toEqual(lb);
      expect(Buffer.from(Mm1Engine.save(a.st)).equals(Buffer.from(Mm1Engine.save(b.st))), k).toBe(true);
    }
  });
});
