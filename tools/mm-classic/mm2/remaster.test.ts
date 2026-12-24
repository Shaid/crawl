/**
 * MM2 remaster mode (docs/mm-classic-ui-design.md phase A2): every clickable region of the composed screen maps to an action the adapter lists at that moment
 * (or a sequence of them, or presentation state only), a click sends exactly what the action's key sends, a stale or unlisted region sends nothing (null
 * control), the sheet's drags are the game's own key sequences, and a script played by clicks gives the engine the same commands and bytes as by keys.
 * Node renders of the screens go to the gitignored build/mm2-remaster/. Retail-gated; no retail text is asserted or written.
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { retailFiles, haveRetail, RETAIL_DIR } from '../../mm2/remake/node-files';
import { loadAssets, Mm2Presenter, type FetchData } from './presenter';
import { Mm2Remaster, itemCategory, usableBy, keyName, TWEEN_MS } from './remaster';
import { g } from '../../mm2/rules-mem';
import { originalFrame } from './remaster-frame';
import { wantsRemaster } from './view';
import { actionById } from '../dispatch';
import { Raster } from '../remaster/raster';
import { Scene, SW, SH, fitText, wrapText } from '../remaster/scene';
import { ICONS } from '../remaster/icons';
import { parsePlan, tradePlan } from './remaster-sheet';
import { sheetSite } from './sheet-wait';
import { frontTokens, keyboardOpen, type FeToken } from './remaster-front';
import type { Mm2View } from '../../mm2/remake/engine';

vi.setConfig({ testTimeout: 60000 });   // the machine may be busy
const have = haveRetail() && existsSync(resolve(RETAIL_DIR, 'fonts/mm2/8'));
const fetchDisk: FetchData = async n => { const p = resolve(RETAIL_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
let Wd: Mm2World | null = null;
const world = (): Mm2World => (Wd ??= Mm2Engine.load(retailFiles(), 'amiga') as Mm2World);
const OUT = resolve('build/mm2-remaster');

async function setup(seed = 1, opts = {}) {
  const st = Mm2Engine.newGame(world(), seed, opts) as Mm2State;
  const pres = new Mm2Presenter(await loadAssets(fetchDisk));
  return { st, pres, rem: new Mm2Remaster(pres) };
}
/** the original frame with its pictures loaded (the presenter loads `.32` / `.anm` files asynchronously) */
async function frame(pres: Mm2Presenter, st: Mm2State) {
  for (let i = 0; i < 4; i++) { originalFrame(pres, st); await new Promise(r => setTimeout(r, 0)); }
  return originalFrame(pres, st);
}
/** a click at a region's centre, through the remaster's pointer path */
function click(rem: Mm2Remaster, st: Mm2State, id: string) {
  const r = rem.scene.regions.find(q => q.id === id);
  if (!r) return null;
  const x = r.x + r.w / 2, y = r.y + r.h / 2;
  rem.pointer(st, { type: 'down', x, y, button: 'left' });
  return rem.pointer(st, { type: 'up', x, y, button: 'left' });
}
/** send action ids as the surface does (the presenter's apply: the one dispatch path), stepping the engine after each */
function run(rem: Mm2Remaster, st: Mm2State, ids: string[], log: Mm2Cmd[] = []) {
  for (const id of ids) {
    expect(actionById(rem.actions(st), id), `${id} listed when it is sent`).not.toBeNull();
    const c = rem.pres.apply(st, id);
    if (c) { log.push(c); Mm2Engine.step(st, [c]); }
  }
  return log;
}
/** the region -> action contract on the screen composed now */
function checkRegions(rem: Mm2Remaster, st: Mm2State) {
  const s = rem.compose(st), acts = rem.actions(st);
  let n = 0;
  for (const r of s.regions) {
    if (r.id.startsWith('action:')) {
      const a = actionById(acts, r.id.slice(7));
      expect(a, `${r.id} is listed in mode ${st.mode}`).not.toBeNull();
      expect(rem.regionOut(r.id, acts).send).toEqual([r.id.slice(7)]);
      // a click sends what the action's first key sends
      if (a!.keys.length) expect(rem.pres.keyAction(st, a!.keys[0])?.cmd ?? null).toEqual(a!.cmd);
      n++;
    } else if (r.id.startsWith('seq:')) {
      for (const id of r.id.slice(4).split('|')) expect(actionById(acts, id)).not.toBeNull();
    } else if (r.id.startsWith('plan:')) {
      // a guarded plan (the sheet): every step an action of the list, the first one at the wait the routine is at now
      const steps = parsePlan(r.id)!;
      for (const q of steps) expect(actionById(acts, q.id), q.id).not.toBeNull();
      expect(sheetSite(st)).toBe(steps[0].site);
    } else {
      expect(r.id).toMatch(/^(ui|drop):/);
      if (r.id !== 'ui:toggle' && r.id !== 'ui:frame') expect(rem.regionOut(r.id, acts).send).toEqual([]);
    }
  }
  return n;
}
function shot(name: string, s: Scene, pres: Mm2Presenter, orig: Uint8ClampedArray) {
  const f = pres.assets.font;
  const r = new Raster(SW, SH, src => (src === 'original' ? { width: 320, height: 200, data: orig } : null), { w: f.xSize, h: f.ySize, glyph: c => f.glyph(c) }).draw(s);
  mkdirSync(OUT, { recursive: true });
  const png = new PNG({ width: SW, height: SH });
  png.data = Buffer.from(r.data.buffer);
  writeFileSync(resolve(OUT, `${name}.png`), PNG.sync.write(png));
  return r;
}

describe('remaster drawing model (no retail data)', () => {
  it('text fitting, wrapping and the icon set are well formed', () => {
    expect(fitText('abcdefghij', 8 * 6, 10)).toBe('abcdef..');
    expect(fitText('abc', 8 * 6, 10)).toBe('abc');
    expect(fitText('abcdefghij', 6 * 8, 10).length).toBeLessThanOrEqual(8);
    expect(wrapText('one two three four', 9 * 6, 10)).toEqual(['one two', 'three', 'four']);
    for (const [id, shapes] of Object.entries(ICONS)) {
      expect(shapes.length, id).toBeGreaterThan(0);
      for (const sh of shapes) if (sh.k !== 'circle') { expect(sh.p.length % 2, id).toBe(0); for (const v of sh.p) expect(v >= -0.5 && v <= 16.5, `${id} in the grid`).toBe(true); }
    }
    const r = new Raster(32, 32).draw(Object.assign(new Scene(), {}));
    r.icon('sword', 0, 0, 32, '#ffffff');
    expect(r.data.some((v, i) => i % 4 === 3 && v === 255)).toBe(true);
    expect(keyName('KeyB')).toBe('B'); expect(keyName('Digit3')).toBe('3'); expect(keyName('Escape')).toBe('Esc');
  });
  it('the presentation switch: original is the default; the page flag or the title store picks the remaster', () => {
    const kv = new Map<string, string>();
    const store = { get: (k: string) => kv.get(k) ?? null, set: (k: string, v: string) => void kv.set(k, v), remove: (k: string) => void kv.delete(k) };
    expect(wantsRemaster({ store }, '')).toBe(false);
    expect(wantsRemaster({ store }, '?mmui=remaster')).toBe(true);
    expect(wantsRemaster({ store }, '')).toBe(true);           // kept in the store
    expect(wantsRemaster({ store }, '?mmui=original')).toBe(false);
    expect(wantsRemaster({ store }, '')).toBe(false);
    expect(wantsRemaster({}, '')).toBe(false);
  });
});

describe.skipIf(!have)('MM2 remaster: regions -> actions, clicks = keys, the sheet, renders (retail files)', () => {
  it('explore: every region is a listed action whose click sends what its key sends; the pad, the view thirds, the commands and the party cards are there', async () => {
    const { st, pres, rem } = await setup();
    const n = checkRegions(rem, st);
    expect(n).toBeGreaterThan(15);
    const ids = rem.scene.regions.map(r => r.id);
    for (const id of ['move.forward', 'move.back', 'turn.left', 'turn.right', 'bash', 'rest', 'unlock', 'search', 'cmd.automap', 'cmd.quickref', 'view.1', 'view.6']) expect(ids).toContain(`action:${id}`);
    // the view's centre third steps forward, as the forward key
    const c = click(rem, st, 'action:move.forward')!;
    expect(c.send).toEqual(['move.forward']);
    expect(rem.pres.apply(st, c.send[0])).toEqual(rem.pres.keyAction(st, 'ArrowUp')!.cmd);
    shot('explore', rem.compose(st), pres, await frame(pres, st));
  });

  it('null controls: a region for an action not listed now sends nothing; a screen composed before a mode change sends nothing stale', async () => {
    const { st, rem } = await setup(5);
    rem.compose(st);
    const acts = rem.actions(st);
    expect(rem.regionOut('action:prompt.attack', acts).send).toEqual([]);
    expect(rem.regionOut('action:no.such.action', acts).send).toEqual([]);
    expect(rem.regionOut('seq:cmd.key.KeyE|cmd.key.KeyA', acts).send).toEqual([]);   // no sheet routine waiting
    expect(rem.regionOut('ui:member', acts).send).toEqual([]);
    // compose in explore, then the engine meets monsters: the old bash button no longer sends
    const old = rem.scene.regions.find(r => r.id === 'action:bash')!;
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    expect(st.mode).not.toBe('explore');
    rem.pointer(st, { type: 'down', x: old.x + 2, y: old.y + 2, button: 'left' });
    expect(rem.pointer(st, { type: 'up', x: old.x + 2, y: old.y + 2, button: 'left' }).send).toEqual([]);
  });

  it('encounter and battle: regions are the listed actions (targets as monster rows when the menu asks for one)', async () => {
    const { st, pres, rem } = await setup(5);
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    if (st.mode === 'prompt') {
      expect(checkRegions(rem, st)).toBeGreaterThanOrEqual(4);
      shot('encounter', rem.compose(st), pres, await frame(pres, st));
      run(rem, st, [click(rem, st, 'action:prompt.attack')!.send[0]]);
    }
    expect(st.mode).toBe('battle');
    expect(checkRegions(rem, st)).toBeGreaterThan(5);
    const ids = rem.scene.regions.map(r => r.id);
    expect(ids).toContain('action:battle.round');
    // an attack asks for a target when more than one group can be hit: the rows become the letter keys
    const att = rem.scene.regions.find(r => r.id === 'action:order.attack' || r.id === 'action:order.shoot' || r.id === 'action:order.block')!;
    run(rem, st, [att.id.slice(7)]);
    expect(checkRegions(rem, st)).toBeGreaterThan(0);
    const rows = rem.scene.regions.filter(r => r.id.startsWith('action:menu.letter.'));
    if (Mm2Engine.view(st).battle?.menu?.ctx === 'target') expect(rows.length).toBeGreaterThan(0);
    const tipAt = rem.scene.regions.find(r => r.id.startsWith('action:') && r.tip);
    if (tipAt) rem.hover = { x: tipAt.x + 10, y: tipAt.y + 10 };
    shot('battle', rem.compose(st), pres, await frame(pres, st));
  });

  it('the sheet: item slots are the game\'s slot keys, the drags are the game\'s own E / R / D sequences, and they leave the bytes the keys leave', async () => {
    const a = await setup(1), b = await setup(1);
    // open member 1's sheet by clicking the party card (the game's digit 1: the sheet routine CODE+0x907A)
    a.rem.compose(a.st);
    const logA = run(a.rem, a.st, click(a.rem, a.st, 'action:view.1')!.send);
    expect(a.st.mode).toBe('command');
    expect(a.rem.sheetMember(Mm2Engine.view(a.st))).toBe(0);
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(20);
    const v = Mm2Engine.view(a.st), m = v.command!.party![0];
    expect(m.equippedItems.length).toBeGreaterThan(0);
    const first = m.equippedItems[0];
    expect(itemCategory(first.id).icon).toBeTruthy();
    expect(typeof usableBy(world().itemsRaw, first.id, m.clsId)).toBe('boolean');
    shot('sheet', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    // drag equipped slot 1 onto the backpack: R then 1 (the game's remove)
    const src = a.rem.scene.regions.find(r => r.drag === `eq:${(first.slot ?? 0) + 1}`)!;
    const dst = a.rem.scene.regions.find(r => r.id === 'drop:pack')!;
    a.rem.pointer(a.st, { type: 'down', x: src.x + 5, y: src.y + 5, button: 'left' });
    a.rem.pointer(a.st, { type: 'move', x: dst.x + 40, y: dst.y + 60, button: 'left' });
    shot('sheet-drag', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    const out = a.rem.pointer(a.st, { type: 'up', x: dst.x + 40, y: dst.y + 60, button: 'left' });
    expect(out.send).toEqual(['cmd.key.KeyR', `cmd.key.Digit${(first.slot ?? 0) + 1}`]);
    run(a.rem, a.st, out.send, logA);
    const after = Mm2Engine.view(a.st).command!.party![0];
    expect(after.packItems.map(i => i.id)).toContain(first.id);
    expect(after.equippedItems.map(i => i.id)).not.toContain(first.id);
    // and back: drag backpack A onto Equipped: E then A
    a.rem.compose(a.st);
    const pk = a.rem.scene.regions.find(r => r.drag === 'pk:A')!, eq = a.rem.scene.regions.find(r => r.id === 'drop:equipped')!;
    a.rem.pointer(a.st, { type: 'down', x: pk.x + 5, y: pk.y + 5, button: 'left' });
    a.rem.pointer(a.st, { type: 'move', x: eq.x + 30, y: eq.y + 50, button: 'left' });
    const out2 = a.rem.pointer(a.st, { type: 'up', x: eq.x + 30, y: eq.y + 50, button: 'left' });
    expect(out2.send).toEqual(['cmd.key.KeyE', 'cmd.key.KeyA']);
    run(a.rem, a.st, out2.send, logA);
    // a drag dropped nowhere sends nothing (null control)
    a.rem.compose(a.st);
    const e1 = a.rem.scene.regions.find(r => r.drag?.startsWith('eq:'))!;
    a.rem.pointer(a.st, { type: 'down', x: e1.x + 5, y: e1.y + 5, button: 'left' });
    a.rem.pointer(a.st, { type: 'move', x: 5, y: 5, button: 'left' });
    expect(a.rem.pointer(a.st, { type: 'up', x: 5, y: 5, button: 'left' }).send).toEqual([]);
    // Back (Esc) by its button commits the routine's memory
    a.rem.compose(a.st);
    run(a.rem, a.st, click(a.rem, a.st, 'action:cmd.key.Escape')!.send, logA);
    expect(a.st.mode).toBe('explore');
    // the same play by the game's keys
    const logB: Mm2Cmd[] = [];
    for (const k of ['Digit1', 'KeyR', `Digit${(first.slot ?? 0) + 1}`, 'KeyE', 'KeyA', 'Escape']) {
      const act = b.pres.keyAction(b.st, k)!;
      const c = b.pres.apply(b.st, act.id);
      if (c) { logB.push(c); Mm2Engine.step(b.st, [c]); }
    }
    expect(logA).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });

  it('a script by clicks and by keys sends the same commands and leaves the same bytes (movement, a sheet, Esc)', async () => {
    const a = await setup(3), b = await setup(3);
    const clicks = ['action:move.forward', 'action:turn.right', 'action:move.forward', 'action:turn.left', 'action:view.2', 'action:cmd.key.Escape', 'action:search'];
    const logA: Mm2Cmd[] = [];
    for (const id of clicks) { a.rem.compose(a.st); const out = click(a.rem, a.st, id); if (!out) continue; run(a.rem, a.st, out.send, logA); }
    const logB: Mm2Cmd[] = [];
    for (const k of ['ArrowUp', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Digit2', 'Escape', 'KeyS']) {
      const act = b.pres.keyAction(b.st, k); if (!act) continue;
      const c = b.pres.apply(b.st, act.id); if (c) { logB.push(c); Mm2Engine.step(b.st, [c]); }
    }
    expect(logA.length).toBeGreaterThan(4);
    expect(logA).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });

  it('a shop: the stock rows are the service\'s letter keys with the routine\'s prices; every region is listed', async () => {
    const { st, pres, rem } = await setup(1);
    Mm2Engine.step(st, [{ kind: 'visit', service: 'shop' }]);
    expect(st.mode).toBe('service');
    checkRegions(rem, st);
    run(rem, st, ['service.key.Y', 'service.key.A']);
    const v = Mm2Engine.view(st);
    if (v.service?.shop?.stock.some(q => q.id)) {
      expect(checkRegions(rem, st)).toBeGreaterThan(2);
      expect(rem.scene.regions.some(r => /^action:service\.key\.[A-F]$/.test(r.id))).toBe(true);
    }
    shot('shop', rem.compose(st), pres, await frame(pres, st));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- round 2

/** click a region (its centre) and run what it sends; returns the ids sent and the key codes that send the same (each resolved at its own turn) */
function clickRun(rem: Mm2Remaster, st: Mm2State, id: string, log: Mm2Cmd[], codes: string[]) {
  rem.compose(st);
  const out = click(rem, st, id);
  expect(out, `${id} on the screen`).not.toBeNull();
  for (const a of out!.send) {
    const act = actionById(rem.actions(st), a);
    expect(act, `${a} listed when it is sent`).not.toBeNull();
    codes.push(act!.keys[0]);
    const c = rem.pres.apply(st, a);
    if (c) { log.push(c); Mm2Engine.step(st, [c]); }
  }
  return out!.send;
}
/** the same play by the game's keys */
function keysRun(pres: Mm2Presenter, st: Mm2State, codes: string[]) {
  const log: Mm2Cmd[] = [];
  for (const k of codes) {
    const act = pres.keyAction(st, k);
    expect(act, `key ${k}`).not.toBeNull();
    const c = pres.apply(st, act!.id);
    if (c) { log.push(c); Mm2Engine.step(st, [c]); }
  }
  return log;
}
const ctx = (st: Mm2State) => Mm2Engine.view(st).battle?.menu?.ctx ?? null;
const bigFrame = (s: Scene) => s.ops.some(o => o.op === 'image' && o.src === 'original' && o.dw === 640 && o.dh === 400);

describe('remaster round 2 (no retail data)', () => {
  it('tweens: a pose change maps to its animation (north is y + 1); other changes have none', async () => {
    const { poseTween } = await import('./remaster');
    const p = (x: number, y: number, facing: number, screen = 0) => ({ screen, x, y, facing });
    expect(poseTween(p(7, 5, 0), p(7, 6, 0))).toBe('forward');
    expect(poseTween(p(7, 5, 0), p(7, 4, 0))).toBe('back');
    expect(poseTween(p(7, 5, 1), p(8, 5, 1))).toBe('forward');
    expect(poseTween(p(7, 5, 0), p(7, 5, 1))).toBe('turnRight');
    expect(poseTween(p(7, 5, 0), p(7, 5, 3))).toBe('turnLeft');
    expect(poseTween(p(7, 5, 0), p(7, 5, 2))).toBeNull();
    expect(poseTween(p(7, 5, 0), p(9, 5, 0))).toBeNull();
    expect(poseTween(p(7, 5, 0), p(7, 6, 0, 1))).toBeNull();
  });
});

describe.skipIf(!have)('MM2 remaster round 2: battle layout, automap, spell list, tweens (retail files)', () => {
  it('battle: the picture box, monster rows and party cards replace the frame; every region is listed; targets are the monster rows', async () => {
    const { st, pres, rem } = await setup(5);
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    if (st.mode === 'prompt') {
      expect(checkRegions(rem, st)).toBeGreaterThanOrEqual(4);
      expect(bigFrame(rem.scene)).toBe(false);
      expect(rem.scene.regions.some(r => r.id === 'ui:picture')).toBe(true);
      shot('encounter-r2', rem.compose(st), pres, await frame(pres, st));
      run(rem, st, ['prompt.attack']);
    }
    expect(st.mode).toBe('battle');
    expect(checkRegions(rem, st)).toBeGreaterThan(5);
    expect(bigFrame(rem.scene)).toBe(false);
    const v = Mm2Engine.view(st);
    // the monster rows (one per listed monster, up to ten) and the acting member's card
    expect(rem.scene.regions.filter(r => r.id === 'ui:monster').length).toBe(Math.min(10, v.battle!.monsters.length));
    expect(rem.scene.ops.some(o => o.op === 'text' && o.text === 'acting')).toBe(v.battle!.menu !== null);
    // every menu action is a button
    for (const a of rem.actions(st)) if (!a.id.startsWith('menu.letter.')) expect(rem.scene.regions.some(r => r.id === `action:${a.id}`), a.id).toBe(true);
    shot('battle-r2', rem.compose(st), pres, await frame(pres, st));
    // an order that asks a target: the rows become the letters; a click on row B sends B
    const ord = ['order.attack', 'order.shoot'].find(id => actionById(rem.actions(st), id));
    if (ord) {
      run(rem, st, [ord]);
      if (ctx(st) === 'target') {
        expect(checkRegions(rem, st)).toBeGreaterThan(0);
        const rows = rem.scene.regions.filter(r => r.id.startsWith('action:menu.letter.'));
        expect(rows.length).toBeGreaterThan(0);
        shot('battle-target', rem.compose(st), pres, await frame(pres, st));
        // null control: a row composed now is stale once the target is given (the menu moves on)
        const old = rows[0];
        expect(click(rem, st, old.id)!.send).toEqual([old.id.slice(7)]);
        run(rem, st, [old.id.slice(7)]);
        if (ctx(st) !== 'target') {
          rem.pointer(st, { type: 'down', x: old.x + 3, y: old.y + 3, button: 'left' });
          expect(rem.pointer(st, { type: 'up', x: old.x + 3, y: old.y + 3, button: 'left' }).send).toEqual([]);
        }
      }
    }
  });

  it('a short battle by clicks and by keys sends the same commands and leaves the same bytes', async () => {
    const a = await setup(5), b = await setup(5);
    for (const x of [a, b]) Mm2Engine.step(x.st, [{ kind: 'encounter' }]);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    if (a.st.mode === 'prompt') clickRun(a.rem, a.st, 'action:prompt.attack', log, codes);
    for (let i = 0; i < 14 && a.st.mode === 'battle'; i++) {
      const c = ctx(a.st);
      const acts = a.rem.actions(a.st);
      if (c === 'target') clickRun(a.rem, a.st, `action:menu.letter.0`, log, codes);
      else if (c === 'menu') clickRun(a.rem, a.st, `action:${['order.attack', 'order.shoot', 'order.block'].find(id => actionById(acts, id))}`, log, codes);
      else if (c === null) clickRun(a.rem, a.st, 'action:battle.round', log, codes);
      else clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    }
    expect(codes.length).toBeGreaterThan(4);
    const logB = keysRun(b.pres, b.st, codes);
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });

  it('a cast: the caster\'s book is the spell list, one click plays the level and the spell digits; clicks = keys byte for byte', async () => {
    const a = await setup(5), b = await setup(5);
    for (const x of [a, b]) Mm2Engine.step(x.st, [{ kind: 'encounter' }]);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    if (a.st.mode === 'prompt') clickRun(a.rem, a.st, 'action:prompt.attack', log, codes);
    // block until the menu asks someone who may cast
    let cast = false;
    for (let i = 0; i < 12 && a.st.mode === 'battle' && !cast; i++) {
      const c = ctx(a.st), acts = a.rem.actions(a.st);
      if (c === 'menu' && actionById(acts, 'order.cast')) { clickRun(a.rem, a.st, 'action:order.cast', log, codes); cast = true; }
      else if (c === 'menu') clickRun(a.rem, a.st, 'action:order.block', log, codes);
      else if (c === null) clickRun(a.rem, a.st, 'action:battle.round', log, codes);
      else clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    }
    expect(cast, 'a caster was asked').toBe(true);
    expect(ctx(a.st)).toBe('level');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    const spells = a.rem.scene.regions.filter(r => r.id.startsWith('seq:menu.digit.'));
    const v = Mm2Engine.view(a.st), me = v.party[v.battle!.menu!.member];
    // one button per spell the book holds at the levels the picker takes
    expect(spells.length).toBe(me.spells.length);
    expect(spells.length).toBeGreaterThan(0);
    shot('spells', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    clickRun(a.rem, a.st, spells[0].id, log, codes);
    // the picker took both digits: the cast goes on (a target, a member, or the next member's turn)
    expect(ctx(a.st)).not.toBe('level');
    expect(ctx(a.st)).not.toBe('spell');
    if (ctx(a.st) === 'target' || ctx(a.st) === 'cast') {
      a.rem.compose(a.st);
      const t = a.rem.scene.regions.find(r => r.id.startsWith('action:menu.letter.') || r.id.startsWith('action:menu.digit.'))!;
      clickRun(a.rem, a.st, t.id, log, codes);
    }
    const logB = keysRun(b.pres, b.st, codes);
    expect(codes).toContain('KeyC');
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });

  it('the spell prompt after a level key: only that level\'s known spells are buttons (the level read from the round\'s keys)', async () => {
    const { st, rem } = await setup(5);
    Mm2Engine.step(st, [{ kind: 'encounter' }]);
    if (st.mode === 'prompt') run(rem, st, ['prompt.attack']);
    for (let i = 0; i < 12 && st.mode === 'battle'; i++) {
      const c = ctx(st), acts = rem.actions(st);
      if (c === 'menu' && actionById(acts, 'order.cast')) break;
      run(rem, st, [c === 'menu' ? 'order.block' : c === null ? 'battle.round' : 'menu.esc']);
    }
    run(rem, st, ['order.cast', 'menu.digit.1']);
    expect(ctx(st)).toBe('spell');
    expect(checkRegions(rem, st)).toBeGreaterThan(0);
    const v = Mm2Engine.view(st), me = v.party[v.battle!.menu!.member], lv1 = v.spellTable![0];
    const school = me.clsId === 2 || me.clsId === 4 ? 0 : 48;
    const known1 = me.spells.filter(f => f - school >= lv1.base && f - school < lv1.base + lv1.count).length;
    const btn = rem.scene.regions.filter(r => /^action:menu\.digit\.\d$/.test(r.id) && r.tip?.startsWith('level 1 spell'));
    expect(btn.length).toBe(known1);
    expect(rem.scene.regions.some(r => r.id.startsWith('seq:'))).toBe(false);
  });

  it('automap: only marked squares are drawn and are regions; a click on an unmarked square does nothing; M shows the same panel', async () => {
    const { st, pres, rem } = await setup(3);
    const v0 = Mm2Engine.view(st);
    expect(v0.automap!.seen.every(r => r === 0)).toBe(true);
    // mark rows y and y + 1 of the current screen in the game's own bits (as the view redraw would with a mapper)
    const base = g(-20300) + v0.automap!.screen * 32;
    for (const y of [v0.pose.y, v0.pose.y + 1]) st.mem.w16(base + 2 * y, 0xffff);
    st.mem.w16(base + 2 * 2, st.mem.r16(g(-30190) + 2 * 3));   // one square: (3, 2)
    const v = Mm2Engine.view(st);
    expect(v.automap!.seen[2]).toBe(1 << 3);
    rem.compose(st);
    click(rem, st, 'ui:automap');
    expect(rem.showMap).toBe(true);
    expect(checkRegions(rem, st)).toBeGreaterThan(10);
    const sq = rem.scene.regions.filter(r => r.id.startsWith('ui:map.'));
    expect(sq.length).toBe(33);
    expect(sq.some(r => r.id === 'ui:map.3.2')).toBe(true);
    // null control: an unmarked square has no region; a click there sends nothing and changes nothing
    const one = sq.find(r => r.id === 'ui:map.3.2')!, cw = one.w;
    const ux = one.x + cw + cw / 2, uy = one.y + cw / 2;   // (4, 2): not marked
    expect(rem.pick(ux, uy)).toBeNull();
    const before = Buffer.from(Mm2Engine.save(st));
    rem.pointer(st, { type: 'down', x: ux, y: uy, button: 'left' });
    expect(rem.pointer(st, { type: 'up', x: ux, y: uy, button: 'left' }).send).toEqual([]);
    expect(Buffer.from(Mm2Engine.save(st)).equals(before)).toBe(true);
    // the view's thirds still step and turn beside the map
    expect(rem.scene.regions.some(r => r.id === 'action:move.forward')).toBe(true);
    shot('automap', rem.compose(st), pres, await frame(pres, st));
    // M: the game's own routine waits; the remaster draws its map from the same marks, the routine's keys stay buttons
    rem.showMap = false;
    run(rem, st, ['cmd.automap']);
    expect(Mm2Engine.view(st).command?.name).toBe('mkey');
    expect(checkRegions(rem, st)).toBeGreaterThan(0);
    expect(rem.scene.regions.filter(r => r.id.startsWith('ui:map.')).length).toBe(33);
    expect(bigFrame(rem.scene)).toBe(false);
    shot('automap-m', rem.compose(st), pres, await frame(pres, st));
    run(rem, st, ['cmd.key.Escape']);
    expect(st.mode).toBe('explore');
  });

  it('tweens never change the action stream or the state bytes: the same clicks with animations on and off', async () => {
    const a = await setup(3), b = await setup(3);
    a.rem.tweens = true; b.rem.tweens = false;
    const script = ['action:move.forward', 'action:turn.right', 'action:move.forward', 'action:turn.left', 'action:move.back', 'action:turn.left', 'action:move.forward'];
    const logs: Mm2Cmd[][] = [[], []], codes: string[][] = [[], []];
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
      [a, b].forEach((x, k) => { if (x.rem.scene.regions.some(r => r.id === id)) clickRun(x.rem, x.st, id, logs[k], codes[k]); });
      t += 50;   // the next click arrives during the animation
    }
    expect(tweened).toBeGreaterThan(0);
    expect(logs[0].length).toBeGreaterThan(3);
    expect(logs[0]).toEqual(logs[1]);
    expect(codes[0]).toEqual(codes[1]);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
    // the setting is a ui: region that sends nothing
    a.rem.compose(a.st);
    expect(click(a.rem, a.st, 'ui:tweens')).toEqual({ send: [], tweens: false });
    expect(a.rem.tweens).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- polish round (r3)

/** send ids, then the plan's further keys as the surface does each frame (`resume` once the engine took the last key); records the key codes */
function drive(rem: Mm2Remaster, st: Mm2State, first: string[], log: Mm2Cmd[], codes: string[]) {
  const sent: string[] = [];
  let ids = first;
  for (let guard = 0; ids.length && guard < 8; guard++) {
    expect(rem.resume(st)).toEqual([]);   // a frame before the engine took the key: nothing more
    for (const a of ids) {
      const act = actionById(rem.actions(st), a);
      expect(act, `${a} listed when it is sent`).not.toBeNull();
      codes.push(act!.keys[0]); sent.push(a);
      const c = rem.pres.apply(st, a);
      if (c) { log.push(c); Mm2Engine.step(st, [c]); }
    }
    ids = rem.resume(st);
  }
  return sent;
}
/** click a region and drive what it sends (a plan's keys included) */
function clickPlan(rem: Mm2Remaster, st: Mm2State, id: string, log: Mm2Cmd[], codes: string[]) {
  rem.compose(st);
  const out = click(rem, st, id);
  expect(out, `${id} on the screen`).not.toBeNull();
  return drive(rem, st, out!.send, log, codes);
}
const dragTo = (rem: Mm2Remaster, st: Mm2State, payload: string, target: string) => {
  rem.compose(st);
  const src = rem.scene.regions.find(r => r.drag === payload)!, dst = rem.scene.regions.find(r => r.id === target)!;
  expect(src, payload).toBeTruthy(); expect(dst, target).toBeTruthy();
  rem.pointer(st, { type: 'down', x: src.x + 5, y: src.y + 5, button: 'left' });
  rem.pointer(st, { type: 'move', x: dst.x + dst.w / 2, y: dst.y + dst.h / 2, button: 'left' });
  return { out: rem.pointer(st, { type: 'up', x: dst.x + dst.w / 2, y: dst.y + dst.h / 2, button: 'left' }), dst };
};

describe('MM2 remaster r3: plans (no retail data)', () => {
  it('plan ids round-trip; the trade plan is T, 4, the member digit, the item letter, each at its question', () => {
    expect(parsePlan('plan:cmd.key.Digit1@castLevel|cmd.key.Digit2@castSpell')).toEqual([{ id: 'cmd.key.Digit1', site: 'castLevel' }, { id: 'cmd.key.Digit2', site: 'castSpell' }]);
    expect(parsePlan('action:x')).toBeNull();
    expect(parsePlan('plan:broken')).toBeNull();
    expect(tradePlan('B', 3).map(q => `${q.id}@${q.site}`)).toEqual(['cmd.key.KeyT@command', 'cmd.key.Digit4@tradeWhat', 'cmd.key.Digit3@tradeWith', 'cmd.key.KeyB@tradeItem']);
  });
});

describe.skipIf(!have)('MM2 remaster r3: the explore sheet\'s trade / use / cast (retail files)', () => {
  it('the sheet\'s key waits are read off the routine: each question lays out its answers, every region is listed', async () => {
    const { st, pres, rem } = await setup(1);
    run(rem, st, ['view.1']);
    expect(sheetSite(st)).toBe('command');
    expect(checkRegions(rem, st)).toBeGreaterThan(20);
    // the cards of the other members take a dragged backpack item (drop targets)
    expect(rem.scene.regions.filter(r => /^drop:member\.\d$/.test(r.id)).length).toBe(Mm2Engine.view(st).party.length - 1);
    run(rem, st, ['cmd.key.KeyT']);
    expect(sheetSite(st)).toBe('tradeWhat');
    expect(checkRegions(rem, st)).toBeGreaterThan(0);
    expect(rem.scene.regions.some(r => r.id === 'action:cmd.key.Digit4' && r.x >= 640), 'the item trade').toBe(true);
    run(rem, st, ['cmd.key.Digit4']);
    expect(sheetSite(st)).toBe('tradeWith');
    checkRegions(rem, st);
    // the party cards are the member digits
    expect(rem.scene.regions.filter(r => /^action:cmd\.key\.Digit\d$/.test(r.id) && r.x >= 640).length).toBe(Mm2Engine.view(st).party.length);
    shot('sheet-trade-with-r3', rem.compose(st), pres, await frame(pres, st));
    run(rem, st, ['cmd.key.Digit2']);
    expect(sheetSite(st)).toBe('tradeItem');
    checkRegions(rem, st);
    run(rem, st, ['cmd.key.Escape']);
    for (const [k, site] of [['KeyU', 'use'], ['KeyE', 'equip'], ['KeyR', 'remove'], ['KeyD', 'drop'], ['KeyS', 'share'], ['KeyG', 'gather']] as const) {
      while (sheetSite(st) !== 'command' && st.mode === 'command') run(rem, st, ['cmd.key.Escape']);
      run(rem, st, [`cmd.key.${k}`]);
      expect(sheetSite(st), k).toBe(site);
      expect(checkRegions(rem, st)).toBeGreaterThan(0);
      if (site === 'use') shot('sheet-use-r3', rem.compose(st), pres, await frame(pres, st));
    }
  });

  it('a trade by drag (a backpack item onto a member card) = the game\'s keys T 4 digit letter: commands and save bytes; a plan stops when the routine asks something else', async () => {
    const a = await setup(1), b = await setup(1);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    clickRun(a.rem, a.st, 'action:view.1', log, codes);
    // an item into the backpack first: equipped slot 1 -> the backpack (R 1)
    drive(a.rem, a.st, dragTo(a.rem, a.st, 'eq:1', 'drop:pack').out.send, log, codes);
    const item = Mm2Engine.view(a.st).command!.party![0].packItems[0];
    expect(item).toBeTruthy();
    // drag it onto member 2's card: the first key goes now, the rest only as the routine asks each question
    a.rem.compose(a.st);
    const src = a.rem.scene.regions.find(r => r.drag === 'pk:A')!, dst = a.rem.scene.regions.find(r => r.id === 'drop:member.2')!;
    a.rem.pointer(a.st, { type: 'down', x: src.x + 5, y: src.y + 5, button: 'left' });
    a.rem.pointer(a.st, { type: 'move', x: dst.x + 30, y: dst.y + 20, button: 'left' });
    shot('sheet-trade-drag-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    const out = a.rem.pointer(a.st, { type: 'up', x: dst.x + 30, y: dst.y + 20, button: 'left' });
    expect(out.send).toEqual(['cmd.key.KeyT']);
    expect(drive(a.rem, a.st, out.send, log, codes)).toEqual(['cmd.key.KeyT', 'cmd.key.Digit4', 'cmd.key.Digit2', 'cmd.key.KeyA']);
    expect(a.rem.plan.active).toBe(false);
    const p2 = Mm2Engine.view(a.st).command?.party ?? Mm2Engine.view(a.st).party;
    expect(p2[1].packItems.map(i => i.id)).toContain(item.id);
    expect(p2[0].packItems.map(i => i.id)).not.toContain(item.id);
    clickRun(a.rem, a.st, 'action:cmd.key.Escape', log, codes);
    expect(a.st.mode).toBe('explore');
    const logB = keysRun(b.pres, b.st, codes);
    expect(codes).toEqual(['Digit1', 'KeyR', 'Digit1', 'KeyT', 'Digit4', 'Digit2', 'KeyA', 'Escape']);
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);

    // null controls: a plan whose next question does not come (a key typed in between) sends nothing more; a drop on a card away from the command wait sends nothing
    const c = await setup(1);
    run(c.rem, c.st, ['view.1', 'cmd.key.KeyR', 'cmd.key.Digit1']);
    c.rem.compose(c.st);
    const s2 = c.rem.scene.regions.find(r => r.drag === 'pk:A')!, d2 = c.rem.scene.regions.find(r => r.id === 'drop:member.3')!;
    c.rem.pointer(c.st, { type: 'down', x: s2.x + 5, y: s2.y + 5, button: 'left' });
    c.rem.pointer(c.st, { type: 'move', x: d2.x + 30, y: d2.y + 20, button: 'left' });
    expect(c.rem.pointer(c.st, { type: 'up', x: d2.x + 30, y: d2.y + 20, button: 'left' }).send).toEqual(['cmd.key.KeyT']);
    run(c.rem, c.st, ['cmd.key.KeyT', 'cmd.key.Escape']);   // the T, then a key of the player's own: the routine is back at the command wait
    const before = Buffer.from(Mm2Engine.save(c.st));
    expect(c.rem.resume(c.st)).toEqual([]);
    expect(c.rem.plan.active).toBe(false);
    expect(Buffer.from(Mm2Engine.save(c.st)).equals(before)).toBe(true);
    run(c.rem, c.st, ['cmd.key.KeyU']);
    expect(sheetSite(c.st)).toBe('use');
    expect(c.rem.plan.start(c.st, tradePlan('A', 3), c.rem.actions(c.st))).toEqual([]);   // not at the command wait: nothing
    expect(c.rem.compose(c.st).regions.some(r => r.id.startsWith('drop:member.'))).toBe(false);
  });

  it('use by clicks (the Use button, then an item row) = by keys', async () => {
    const a = await setup(1), b = await setup(1);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    clickRun(a.rem, a.st, 'action:view.1', log, codes);
    clickRun(a.rem, a.st, 'action:cmd.key.KeyU', log, codes);
    expect(sheetSite(a.st)).toBe('use');
    // the equipped row 1 (the item's key 1)
    a.rem.compose(a.st);
    const row = a.rem.scene.regions.find(r => r.id === 'action:cmd.key.Digit1' && r.x < 640)!;
    expect(row).toBeTruthy();
    a.rem.pointer(a.st, { type: 'down', x: row.x + 5, y: row.y + 5, button: 'left' });
    const out = a.rem.pointer(a.st, { type: 'up', x: row.x + 5, y: row.y + 5, button: 'left' });
    expect(out.send).toEqual(['cmd.key.Digit1']);
    run(a.rem, a.st, out.send, log); codes.push('Digit1');
    for (let i = 0; i < 4 && a.st.mode === 'command'; i++) clickRun(a.rem, a.st, 'action:cmd.key.Escape', log, codes);
    const logB = keysRun(b.pres, b.st, codes);
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });

  it('cast at the sheet: the book is the picker\'s list, one click plays the level and the spell digits as each is asked, Enter casts; clicks = keys', async () => {
    const a = await setup(1), b = await setup(1);
    const v0 = Mm2Engine.view(a.st), caster = v0.party.findIndex(m => m.clsId === 4 && m.spells.length);
    expect(caster).toBeGreaterThanOrEqual(0);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    clickRun(a.rem, a.st, `action:view.${caster + 1}`, log, codes);
    clickRun(a.rem, a.st, 'action:cmd.key.KeyC', log, codes);
    expect(sheetSite(a.st)).toBe('castLevel');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    const plans = a.rem.scene.regions.filter(r => r.id.startsWith('plan:'));
    expect(plans.length).toBe(v0.party[caster].spells.length);
    shot('sheet-cast-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    // a spell that may be cast anywhere or outside combat (the user's spells.dat), so the routine goes on to its confirm
    const { spellBook, spellData } = await import('./remaster-battle');
    const sp = spellBook(v0, caster).flatMap(r => r.spells.map(q => ({ ...q, level: r.level }))).find(q => q.known && ['anywhere', 'outside combat'].includes(spellData(a.st.world.spellsRaw, q.flat).where))!;
    expect(sp).toBeTruthy();
    clickPlan(a.rem, a.st, `plan:cmd.key.Digit${sp.level}@castLevel|cmd.key.Digit${sp.n}@castSpell`, log, codes);
    expect(codes.slice(-2)).toEqual([`Digit${sp.level}`, `Digit${sp.n}`]);
    expect(sheetSite(a.st)).not.toBe('castLevel');
    expect(sheetSite(a.st)).not.toBe('castSpell');
    if (sheetSite(a.st) === 'castConfirm') {
      expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
      clickRun(a.rem, a.st, 'action:cmd.key.Enter', log, codes);
    }
    for (let i = 0; i < 4 && a.st.mode === 'command'; i++) clickRun(a.rem, a.st, 'action:cmd.key.Escape', log, codes);
    const logB = keysRun(b.pres, b.st, codes);
    expect(codes).toContain('KeyC');
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });
});

describe.skipIf(!have)('MM2 remaster r3: the battle menu\'s own screens (retail files)', () => {
  it('sheet, book page, quick reference and options are remaster screens with listed actions; protection stays the frame; clicks = keys', async () => {
    const a = await setup(5), b = await setup(5);
    for (const x of [a, b]) Mm2Engine.step(x.st, [{ kind: 'encounter' }]);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    if (a.st.mode === 'prompt') clickRun(a.rem, a.st, 'action:prompt.attack', log, codes);
    expect(ctx(a.st)).toBe('menu');
    const me = Mm2Engine.view(a.st).battle!.menu!.member;
    await frame(a.pres, a.st);
    clickRun(a.rem, a.st, 'action:order.view', log, codes);
    expect(ctx(a.st)).toBe('sheet');
    await frame(a.pres, a.st);
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(5);
    expect(bigFrame(a.rem.scene)).toBe(false);
    // the sheet of the member the menu asks; the cards are the sheet's member digits
    expect(a.rem.scene.ops.some(o => o.op === 'text' && o.text.startsWith(`${me + 1}) `))).toBe(true);
    expect(a.rem.scene.regions.filter(r => /^action:sheet\.member\.\d$/.test(r.id)).length).toBeGreaterThanOrEqual(Mm2Engine.view(a.st).party.length);
    expect(a.rem.scene.regions.some(r => r.id.startsWith('drop:'))).toBe(false);
    shot('battle-sheet-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    const other = me === 0 ? 2 : 1;
    clickRun(a.rem, a.st, `action:sheet.member.${other}`, log, codes);
    await frame(a.pres, a.st);
    a.rem.compose(a.st);
    expect(a.rem.scene.ops.some(o => o.op === 'text' && o.text.startsWith(`${other}) `))).toBe(true);
    clickRun(a.rem, a.st, 'action:sheet.book', log, codes);
    expect(ctx(a.st)).toBe('book');
    await frame(a.pres, a.st);
    expect(checkRegions(a.rem, a.st)).toBeGreaterThan(0);
    expect(bigFrame(a.rem.scene)).toBe(false);
    shot('battle-book-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    clickRun(a.rem, a.st, 'action:sheet.quickref', log, codes);
    await frame(a.pres, a.st);
    checkRegions(a.rem, a.st);
    if (!bigFrame(a.rem.scene)) shot('battle-quickref-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    for (let i = 0; i < 3 && ctx(a.st) !== 'menu'; i++) clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    expect(ctx(a.st)).toBe('menu');
    clickRun(a.rem, a.st, 'action:order.options', log, codes);
    expect(ctx(a.st)).toBe('options');
    await frame(a.pres, a.st);
    expect(checkRegions(a.rem, a.st)).toBeGreaterThanOrEqual(5);
    expect(bigFrame(a.rem.scene)).toBe(false);
    const was = a.st.mem.r8(g(-31150));
    clickRun(a.rem, a.st, 'action:options.difficulty', log, codes);
    expect(a.st.mem.r8(g(-31150))).toBe((was + 1) % 4);
    a.rem.compose(a.st);
    expect(a.rem.scene.ops.some(o => o.op === 'text' && o.text === `${(was + 1) % 4} of 0-3`)).toBe(true);
    shot('battle-options-r3', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    // protection: the original frame (the view has nothing to describe it)
    clickRun(a.rem, a.st, 'action:order.protection', log, codes);
    expect(ctx(a.st)).toBe('protection');
    await frame(a.pres, a.st);
    checkRegions(a.rem, a.st);
    expect(bigFrame(a.rem.scene)).toBe(true);
    clickRun(a.rem, a.st, 'action:menu.esc', log, codes);
    const logB = keysRun(b.pres, b.st, codes);
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });
});

describe.skipIf(!have)('MM2 remaster: the sheet\'s typed amount (game-rules 27, mm2-remake-cmd-line)', () => {
  it('trade gold by clicks (Gold, a member card, the amount pad 1 5 Delete 2, Hand over) = the same keys typed, command for command and save byte for byte', async () => {
    const a = await setup(1), b = await setup(1);
    a.st.mem.w32(g(-10712) + 130 * a.st.mem.r16(g(-31082)), 900);   // member 1's gold (roster slot of party slot 1)
    b.st.mem.w32(g(-10712) + 130 * b.st.mem.r16(g(-31082)), 900);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    clickRun(a.rem, a.st, 'action:view.1', log, codes);
    clickRun(a.rem, a.st, 'action:cmd.key.KeyT', log, codes);
    expect(sheetSite(a.st)).toBe('tradeWhat');
    a.rem.compose(a.st);
    for (const k of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) expect(a.rem.scene.regions.some(r => r.id === `action:cmd.key.${k}` && r.x >= 640), k).toBe(true);
    clickRun(a.rem, a.st, 'action:cmd.key.Digit1', log, codes);
    expect(sheetSite(a.st)).toBe('tradeWith');
    a.rem.compose(a.st);
    const card = a.rem.scene.regions.find(r => r.id === 'action:cmd.key.Digit2' && r.x >= 640)!;
    expect(card).toBeTruthy();
    a.rem.pointer(a.st, { type: 'down', x: card.x + 5, y: card.y + 5, button: 'left' });
    const up = a.rem.pointer(a.st, { type: 'up', x: card.x + 5, y: card.y + 5, button: 'left' });
    drive(a.rem, a.st, up.send, log, codes);
    expect(sheetSite(a.st)).toBe('amount');
    expect(checkRegions(a.rem, a.st)).toBeGreaterThanOrEqual(0);
    const pad = a.rem.scene.regions.filter(r => r.id.startsWith('plan:') && r.id.endsWith('@amount'));
    expect(pad.length).toBe(13);   // ten digits, Delete, Hand over, Cancel
    for (const k of ['Digit1', 'Digit5', 'Backspace', 'Digit2']) clickPlan(a.rem, a.st, `plan:cmd.key.${k}@amount`, log, codes);
    expect(Mm2Engine.view(a.st).command?.amount?.text).toBe('12');
    shot('sheet-trade-amount', a.rem.compose(a.st), a.pres, await frame(a.pres, a.st));
    clickPlan(a.rem, a.st, 'plan:cmd.key.Enter@amount', log, codes);
    expect(sheetSite(a.st)).toBe('command');
    const p = Mm2Engine.view(a.st).command!.party!;
    expect(p[0].gold).toBe(888);
    clickRun(a.rem, a.st, 'action:cmd.key.Escape', log, codes);
    expect(a.st.mode).toBe('explore');
    expect(codes).toEqual(['Digit1', 'KeyT', 'Digit1', 'Digit2', 'Digit1', 'Digit5', 'Backspace', 'Digit2', 'Enter', 'Escape']);
    const logB = keysRun(b.pres, b.st, codes);
    expect(log).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
    expect(Mm2Engine.view(a.st).party[0].gold).toBe(888);
  });
  it('null controls: the pad\'s keys send nothing away from the amount wait; Cancel (Esc) hands over nothing', async () => {
    const c = await setup(1);
    run(c.rem, c.st, ['view.1', 'cmd.key.KeyT']);
    expect(sheetSite(c.st)).toBe('tradeWhat');
    const acts = c.rem.actions(c.st);
    for (const k of ['Digit1', 'Enter', 'Escape']) expect(c.rem.plan.start(c.st, [{ id: `cmd.key.${k}`, site: 'amount' }], acts), k).toEqual([]);
    expect(c.rem.compose(c.st).regions.some(r => r.id.endsWith('@amount'))).toBe(false);
    const before = Buffer.from(Mm2Engine.save(c.st));
    c.rem.pointer(c.st, { type: 'down', x: 20, y: 500, button: 'left' });
    expect(Buffer.from(Mm2Engine.save(c.st)).equals(before)).toBe(true);
    // at the amount: a digit, then Cancel: the gold stays
    run(c.rem, c.st, ['cmd.key.Digit1', 'cmd.key.Digit2']);
    expect(sheetSite(c.st)).toBe('amount');
    const g0 = Mm2Engine.view(c.st).command!.party!.map(m => m.gold);
    const log: Mm2Cmd[] = [], codes: string[] = [];
    clickPlan(c.rem, c.st, 'plan:cmd.key.Digit7@amount', log, codes);
    clickPlan(c.rem, c.st, 'plan:cmd.key.Escape@amount', log, codes);
    expect(sheetSite(c.st)).toBe('command');
    expect(Mm2Engine.view(c.st).command!.party!.map(m => m.gold)).toEqual(g0);
  });
});

describe('MM2 remaster r4: the front end\'s keys read off its cells (no retail data)', () => {
  // a made-up screen in the game's notation (no retail text)
  const rows = [
    '   A- ZORP QUUX     D-',
    '   B-               E-',
    '   C- BLIP',
    "      'A' - 'E' to Look",
    "   (Ctrl) 'A' - 'E' to Toggle",
    "  'Space' for Plenty   'Z' to leave",
    '  Pick One (1-3)   (ENT) to Again',
    '  1) RED   2) BLUE',
    '  [ Really (Y/N)?  ]',
    '   F) NOT OFFERED   H-ORC',
  ];
  it('ranges take the listed rows\' words, empty rows and unoffered markers are no keys, (Ctrl) keys are Ctrl tokens', () => {
    const t = frontTokens(rows);
    const id = (x: FeToken) => `${x.ctrl ? '^' : ''}${x.code}:${x.label}${x.entry ? '*' : ''}`;
    expect(t.map(id)).toEqual(['KeyA:ZORP QUUX', 'KeyC:BLIP', '^KeyA:Toggle: ZORP QUUX', '^KeyC:Toggle: BLIP', 'Space:Plenty', 'KeyZ:leave',
      'Digit1:RED', 'Digit2:BLUE', 'Enter:Again', 'KeyY:Yes', 'KeyN:No']);
    // a marker sits where the game drew it (cells), a key of a range is not a picture region
    expect(t[0]).toMatchObject({ row: 0, col: 3, pic: true });
    expect(t[2].pic).toBe(false);
  });
  it('a long list is an entry list (the party pane\'s rows); the keyboard opens where the screen asks for \'Return\'', () => {
    const long = ['  A- ONE', '  B- TWO', "  'A' - 'X' to Look", "  (Ctrl) 'A' - 'X' to Mark"];
    const t = frontTokens(long);
    expect(t.filter(x => x.entry).map(x => `${x.ctrl ? '^' : ''}${x.key}`)).toEqual(['A', 'B', '^A', '^B']);
    const v = { mode: 'front', front: { screen: 'create', keys: 0 } } as unknown as Mm2View;
    expect(keyboardOpen({ keyboard: null, menuLabel: () => '' }, v, frontTokens(["  Type it and Press 'Return' to Keep"]))).toBe(true);
    expect(keyboardOpen({ keyboard: null, menuLabel: () => '' }, v, t)).toBe(false);
    expect(keyboardOpen({ keyboard: false, menuLabel: () => '' }, v, frontTokens(["  Press 'Return'"]))).toBe(false);
    expect(keyboardOpen({ keyboard: null, menuLabel: () => '' }, { mode: 'control' } as unknown as Mm2View, [])).toBe(true);
  });
});

describe.skipIf(!have)('MM2 remaster r4: front end and control room by mouse (retail files)', () => {
  const fe = async (seed: number, item?: string) => {
    const c = await setup(seed, { front: true });
    if (item) run(c.rem, c.st, [`menu.${item}`]);
    return c;
  };
  const clickRun = (c: Awaited<ReturnType<typeof setup>>, id: string, log: Mm2Cmd[]) => {
    c.rem.compose(c.st);
    const out = click(c.rem, c.st, id);
    expect(out, `${id} is a region`).not.toBeNull();
    run(c.rem, c.st, out!.send, log);
    return out!;
  };
  it('every front screen and the control room: regions are listed actions, and there are buttons beyond the frame', async () => {
    const shots: [string, Awaited<ReturnType<typeof setup>>][] = [];
    for (const item of ['about', 'town', 'roster', 'create']) shots.push([item, await fe(5, item)]);
    const t = await fe(5); shots.push(['title', t]);
    const v = await fe(5, 'roster'); run(v.rem, v.st, ['front.key.KeyA']); shots.push(['viewer-page', v]);
    const cr = await setup(5); run(cr.rem, cr.st, []); Mm2Engine.step(cr.st, [{ kind: 'controlRoom' }]); expect(cr.st.mode).toBe('control'); shots.push(['control', cr]);
    for (const [name, c] of shots) {
      const n = checkRegions(c.rem, c.st);
      expect(n, `${name}: action regions`).toBeGreaterThan(0);
      expect(c.rem.scene.regions.some(r => r.id === 'ui:frame' && name !== 'title'), name).toBe(false);
      if (process.env.MM2_REMASTER_SHOTS) shot(`front-${name}`, c.rem.scene, c.pres, await frame(c.pres, c.st));
    }
    // the viewer's character page offers its Ctrl keys (rename / delete) as buttons; the adapter lists them there now
    expect(v.rem.scene.regions.some(r => /^action:front\.ctrl\.[A-Z]$/.test(r.id))).toBe(true);
    // the control room: the keyboard is up, its keys are the room's own (ctl.key.*)
    expect(cr.rem.scene.regions.some(r => r.id === 'action:ctl.key.Enter')).toBe(true);
  });
  it('the roster by clicks (add a member, leave with Z) = by keys: the same commands and bytes; the game is then exploring', async () => {
    const a = await fe(7), b = await fe(7);
    const logA: Mm2Cmd[] = [];
    clickRun(a, 'action:menu.town', logA);
    clickRun(a, 'action:front.ctrl.A', logA);
    clickRun(a, 'action:front.key.KeyZ', logA);
    const logB: Mm2Cmd[] = [];
    for (const k of ['Enter']) { const act = b.pres.keyAction(b.st, k)!; const c = b.pres.apply(b.st, act.id)!; logB.push(c); Mm2Engine.step(b.st, [c]); }
    run(b.rem, b.st, ['front.ctrl.A'], logB);   // Ctrl-letters have no DOM code of their own in the list: the view sends them as feKey 1..24
    for (const k of ['KeyZ']) { const act = b.pres.keyAction(b.st, k)!; const c = b.pres.apply(b.st, act.id)!; logB.push(c); Mm2Engine.step(b.st, [c]); }
    expect(logA).toEqual(logB);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
    expect(a.st.mode).not.toBe('front');
  });
  it('creation\'s name by the on-screen keyboard; the keyboard switch is presentation only (null controls)', async () => {
    const c = await fe(9, 'create');
    const log: Mm2Cmd[] = [];
    // answer each question with the first offered digit button until the name is asked (the keyboard opens by itself)
    for (let i = 0; i < 8 && !c.rem.scene.regions.some(r => r.id === 'action:front.key.KeyQ'); i++) {
      c.rem.compose(c.st);
      if (c.rem.scene.regions.some(r => r.id === 'action:front.key.KeyQ')) break;
      const d = c.rem.scene.regions.find(r => /^action:front\.key\.Digit\d$/.test(r.id));
      expect(d, 'a digit button').toBeTruthy();
      clickRun(c, d!.id, log);
    }
    expect(c.rem.scene.regions.some(r => r.id === 'action:front.key.KeyQ')).toBe(true);
    const before = Mm2Engine.save(c.st);
    // the switch hides the keyboard: no command, no state change, no letter regions
    const out = clickRun(c, 'ui:keyboard', log);
    expect(out.send).toEqual([]);
    expect(Buffer.from(Mm2Engine.save(c.st)).equals(Buffer.from(before))).toBe(true);
    c.rem.compose(c.st);
    expect(c.rem.scene.regions.some(r => r.id === 'action:front.key.KeyQ')).toBe(false);
    clickRun(c, 'ui:keyboard', log);
    // two letters and Delete typed by clicks change the name line as the keys do
    const k = await fe(9, 'create');
    const keyLog: Mm2Cmd[] = [];
    for (const cmd of log) { keyLog.push(cmd); Mm2Engine.step(k.st, [cmd]); }
    for (const id of ['action:front.key.KeyQ', 'action:front.key.KeyX', 'action:front.key.Backspace']) clickRun(c, id, log);
    run(k.rem, k.st, ['front.key.KeyQ', 'front.key.KeyX', 'front.key.Backspace'], keyLog);
    expect(log).toEqual(keyLog);
    expect(Buffer.from(Mm2Engine.save(c.st)).equals(Buffer.from(Mm2Engine.save(k.st)))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------- the shared screens (docs/remake-game-view-plan.md phase 5)

describe.skipIf(!have)('MM2 on the shared screens (retail files)', () => {
  const cards = (rem: Mm2Remaster) => { const out: string[] = []; for (const r of rem.scene.regions) if (r.w === 148 && r.h === 92 && !r.id.startsWith('drop:')) out.push(`${r.x},${r.y}`); return out; };
  it('the party stands at the same place exploring, on the sheet, at an encounter and in a fight; a stale plan region sends nothing', async () => {
    const { st, rem } = await setup(5), at: string[][] = [];
    rem.compose(st); at.push(cards(rem));
    run(rem, st, ['view.2']); rem.compose(st); at.push(cards(rem));
    run(rem, st, ['cmd.key.Escape']); Mm2Engine.step(st, [{ kind: 'encounter' }]); rem.compose(st); at.push(cards(rem));
    if (st.mode === 'prompt') { run(rem, st, ['prompt.attack']); rem.compose(st); at.push(cards(rem)); }
    expect(at[0].length).toBe(Mm2Engine.view(st).party.length);
    for (const a of at) expect(a).toEqual(at[0]);
    expect(rem.plan.start(st, parsePlan('plan:cmd.key.Digit1@castLevel|cmd.key.Digit2@castSpell')!, rem.actions(st))).toEqual([]);
  });
  it('the right button opens the selected member\'s page and leaves it, by the game\'s own keys; at a question it is Esc', async () => {
    const { st, rem } = await setup(1), right = () => rem.pointer(st, { type: 'down', x: 300, y: 200, button: 'right' }).send;
    rem.compose(st); expect(right()).toEqual(['view.1']); run(rem, st, ['view.1', 'cmd.key.KeyT']);
    rem.compose(st); expect(right()).toEqual(['cmd.key.Escape']);
    // null control: a screen with no way back of its own sends nothing
    const b = await setup(5); Mm2Engine.step(b.st, [{ kind: 'encounter' }]); b.rem.compose(b.st);
    expect(b.rem.pointer(b.st, { type: 'down', x: 300, y: 200, button: 'right' }).send).toEqual([]);
  });
  it('another member\'s card on the sheet = the digit key; the bytes are the keys\' bytes', async () => {
    const a = await setup(1), b = await setup(1), log: Mm2Cmd[] = [], codes: string[] = [];
    clickRun(a.rem, a.st, 'action:view.1', log, codes); clickRun(a.rem, a.st, 'action:cmd.key.Digit3', log, codes);
    // the first region of that id is a row of the list; a card carries it too, at the right
    expect(codes).toEqual(['Digit1', 'Digit3']);
    a.rem.compose(a.st); const card = a.rem.scene.regions.find(r => r.id === 'action:cmd.key.Digit4' && r.x >= 640)!;
    a.rem.pointer(a.st, { type: 'down', x: card.x + 5, y: card.y + 5, button: 'left' });
    const out = a.rem.pointer(a.st, { type: 'up', x: card.x + 5, y: card.y + 5, button: 'left' }); run(a.rem, a.st, out.send, log); codes.push('Digit4');
    expect(a.rem.sheetMember(Mm2Engine.view(a.st))).toBe(3);
    clickRun(a.rem, a.st, 'action:cmd.key.Escape', log, codes);
    expect(keysRun(b.pres, b.st, codes)).toEqual(log);
    expect(Buffer.from(Mm2Engine.save(a.st)).equals(Buffer.from(Mm2Engine.save(b.st)))).toBe(true);
  });
  it('the game\'s map M: a press on a square ends it as any key does; zoom is presentation only', async () => {
    const { st, rem } = await setup(3), v = Mm2Engine.view(st);
    st.mem.w16(g(-20300) + v.automap!.screen * 32 + 2 * v.pose.y, 0xffff);
    run(rem, st, ['cmd.automap']); rem.compose(st);
    const before = Buffer.from(Mm2Engine.save(st));
    expect(click(rem, st, 'ui:zoom-out')!.send).toEqual([]); rem.compose(st);
    expect(Buffer.from(Mm2Engine.save(st)).equals(before)).toBe(true);
    const sq = rem.scene.regions.filter(r => r.id.startsWith('ui:map.')); expect(sq.length).toBe(16);
    expect(click(rem, st, sq[4].id)!.send).toEqual(['cmd.key.Escape']);
  });
});
