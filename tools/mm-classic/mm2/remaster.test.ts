/**
 * MM2 remaster mode (docs/mm-classic-ui-design.md phase A2): every clickable region of the composed screen maps to an action the adapter lists at that moment
 * (or a sequence of them, or presentation state only), a click sends exactly what the action's key sends, a stale or unlisted region sends nothing (null
 * control), the sheet's drags are the game's own key sequences, and a script played by clicks gives the engine the same commands and bytes as by keys.
 * Node renders of the screens go to the gitignored build/mm2-remaster/. Retail-gated; no retail text is asserted or written.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd } from '../../mm2/remake/engine';
import { retailFiles, haveRetail, RETAIL_DIR } from '../../mm2/remake/node-files';
import { loadAssets, Mm2Presenter, type FetchData } from './presenter';
import { Mm2Remaster, itemCategory, usableBy, keyName } from './remaster';
import { originalFrame } from './remaster-frame';
import { wantsRemaster } from './view';
import { actionById } from '../dispatch';
import { Raster } from '../remaster/raster';
import { Scene, SW, SH, fitText, wrapText } from '../remaster/scene';
import { ICONS } from '../remaster/icons';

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
