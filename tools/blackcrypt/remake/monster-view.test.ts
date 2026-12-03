/**
 * Monsters where the game draws them (game-rules 34) in the remake's view: the list order on the package's painter (pure), the mirrored crop, the grey bank, and on the retail
 * files the drawn monster equal to the port's blit (frame, top-left, mirror) with the old placement as the null control. Retail parts skip without `data/blackcrypt/amiga/`,
 * the generated assets or `rules-tables.json` `monsterView`; frames go to `build/blackcrypt/` (gitignored).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { paintOrder, type DrawItem } from '@seer-project/dungeon';
import { fileSetFromMap } from '../../remake/engine';
import { BcEngine, type BcState } from './engine';
import { rules } from './synth';
import { inListOrder, cropMirrored, stoneBank, monsterFrame, withMonsters, STONE_BANK, type MonsterViewData } from './live-play';
import { monstersInView } from '../rules-monsterview';
import { OBJ } from '../rules-spell9';
import { haveAssets, loadViewHeadless, attachLive, renderRGBA, writePng } from './headless';

const prop = (o: Partial<DrawItem>): DrawItem => ({ kind: 'prop', depth: 1, lateral: 0, bank: 'b', frame: 'f', destX: 0, destY: 0, blend: 'mask', ...o } as DrawItem);

describe('the drain order on the package painter (pure)', () => {
  it('a lateral squares pieces go before the centre squares side wall of the same depth; the centre squares props after its walls', () => {
    const side = { kind: 'side', depth: 2, lateral: 0, bank: 'w', frame: 'side', destX: 0, destY: 0, blend: 'mask' } as DrawItem;
    const latWall = { kind: 'front', depth: 2, lateral: -1, bank: 'w', frame: 'front', destX: 0, destY: 0, blend: 'mask' } as DrawItem;
    const latMon = prop({ depth: 2, lateral: -1, propType: 'monster', frame: 'lat' }), cMon = prop({ depth: 2, lateral: 0, propType: 'monster', frame: 'c' });
    const far = prop({ depth: 3, lateral: 0, frame: 'far' });
    const order = paintOrder(inListOrder([cMon, side, latMon, far, latWall])).map(i => i.frame);
    expect(order).toEqual(['far', 'front', 'lat', 'side', 'c']);
    // null control: the package's own order puts the lateral monster over the side wall
    expect(paintOrder([cMon, side, latMon, far, latWall]).map(i => i.frame).indexOf('lat')).toBeGreaterThan(paintOrder([cMon, side, latMon, far, latWall]).map(i => i.frame).indexOf('side'));
  });
  it('the props of one square by list priority: plate, alcove, door frame, stairs, lock, others in their own order', () => {
    const items = [prop({ propType: 'door-lock', frame: 'lock' }), prop({ propType: 'door', frame: 'door' }), prop({ propType: 'floor-plate', frame: 'plate' }), prop({ propType: 'alcove', frame: 'alcove' })];
    expect(paintOrder(inListOrder(items)).map(i => i.frame)).toEqual(['plate', 'alcove', 'door', 'lock']);
  });
});

describe('the mirrored crop and the grey bank (pure)', () => {
  it('a mirrored sprite cut at the views left edge takes its columns from the sources right', () => {
    const r = { x: 100, y: 0, w: 40, h: 10 };
    expect(cropMirrored(r, -10, 0, false)).toMatchObject({ srcX: 110, srcW: 30, destX: 0 });
    expect(cropMirrored(r, -10, 0, true)).toMatchObject({ srcX: 100, srcW: 30, destX: 0 });
    expect(cropMirrored(r, 190, 0, true)).toMatchObject({ srcX: 122, srcW: 18, destX: 190 });
  });
  it('the grey bank maps every index through the table and keeps the mask and frames', () => {
    const fake = { palette: new Array(64).fill({ r: 0, g: 0, b: 0 }), index: Uint8Array.from([0, 1, 63, 7]), mask: Uint8Array.from([0, 1, 1, 1]), frame: () => ({ x: 0, y: 0, w: 1, h: 1 }) };
    const T = Array.from({ length: 64 }, (_, i) => (i * 3) & 63);
    const sb = stoneBank(fake as never, T)!;
    expect(Array.from(sb.index)).toEqual([0, 3, 61, 21]);
    expect(sb.mask).toBe(fake.mask);
    expect(stoneBank({ ...fake, palette: [] } as never, T)).toBeNull();   // a local-palette bank is not the game's colour order
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const DATA = resolve(__dirname, '../../../data/blackcrypt/amiga');
const ASSETS = resolve(__dirname, '../../../public/assets/blackcrypt/amiga');
const OUT = resolve(__dirname, '../../../build/blackcrypt');
const haveData = ['bcdfs', 'bcdfp', 'bcdft'].every(n => existsSync(resolve(DATA, n)));
const RT = existsSync(resolve(ASSETS, 'data/rules-tables.json')) ? JSON.parse(readFileSync(resolve(ASSETS, 'data/rules-tables.json'), 'utf8')) as { monsterView?: MonsterViewData } : null;
const MV = RT?.monsterView?.tables ? RT.monsterView : null;
const D4: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];

describe.skipIf(!haveData || !haveAssets() || !MV)('monsters where the game draws them, on the retail files (headless)', () => {
  const files = haveData ? fileSetFromMap(new Map(['bcdfs', 'bcdfp', 'bcdft'].map(n => [n, new Uint8Array(readFileSync(resolve(DATA, n)))]))) : (null as never);
  const w = BcEngine.withRules(rules).load(files, 'amiga') as ReturnType<typeof BcEngine.load>;
  const render = (map: number, st: BcState, pose: { x: number; y: number; facing: number }, name: string, monsters = true) => {
    const scene = loadViewHeadless(map, { level: map, x: pose.x, y: pose.y, facing: pose.facing as 0 | 1 | 2 | 3 });
    st.sim.party(pose.x, pose.y, pose.facing);
    attachLive(scene, () => st, { monsters });
    scene.view.setPose({ level: map, x: pose.x, y: pose.y, facing: pose.facing as 0 | 1 | 2 | 3 }); scene.view.refreshLive();
    const r = renderRGBA(scene, 2); writePng(resolve(OUT, `monsterview-${name}.png`), r.rgba, r.width, r.height);
    return scene.view.items.filter(i => i.propType === 'monster');
  };
  it('every monster in sight on maps 1-3: the drawn item is the ports blit (descriptor frame, top-left, mirror); the old placement differs', () => {
    let checked = 0, differ = 0;
    for (let map = 1; map <= 3; map++) {
      const st = BcEngine.newGame(w, 1, { map }), L = MV!.levels[map - 1]!;
      for (let y = 1; y < 63 && checked < 12; y++) for (let x = 1; x < 63 && checked < 12; x++) {
        const mon = st.sim.chain(x, y).find(id => (st.sim.a.w(OBJ(id)) & 0x8000) !== 0); if (!mon) continue;
        // stand two squares away on a free line, facing it
        for (let f = 0; f < 4; f++) {
          const p = { x: x - 2 * D4[f][0], y: y - 2 * D4[f][1], facing: f };
          if (p.x < 0 || p.y < 0 || p.x > 63 || p.y > 63 || st.sim.chain(p.x, p.y).length) continue;
          st.sim.party(p.x, p.y, f);
          const port = monstersInView(MV!.tables!, L, st.sim.a).flatMap(m => m.blits.map(b => ({ frame: monsterFrame(map, L.desc[b.desc]), x: b.x, y: b.y, mirror: b.mirror })));
          if (!port.length) continue;
          const drawn = render(map, st, p, `map${map}-${x}-${y}-f${f}`);
          for (const b of port) {
            const it = drawn.find(i => i.frame === b.frame && (i.destX === Math.max(0, b.x)) && (i.destY === Math.max(0, b.y)));
            expect(it, JSON.stringify(b)).toBeTruthy();
            expect(!!it!.mirrorX).toBe(b.mirror);
          }
          const old = render(map, st, p, `map${map}-${x}-${y}-f${f}-old`, false);
          if (JSON.stringify(old.map(i => [i.frame, i.destX, i.destY])) !== JSON.stringify(drawn.map(i => [i.frame, i.destX, i.destY]))) differ++;
          checked++; break;
        }
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(differ).toBeGreaterThan(checked / 2);
  }, 240000);
  it('Estoroth at stage 4 one square ahead (map 13): the fill and the vortex group are list items right before his sprite (game-rules 35.6); at stage 3 neither', () => {
    const st = BcEngine.newGame(w, 1, { map: 13 }), a = st.sim.a;
    let at: [number, number] | null = null;
    for (let y = 1; y < 63 && !at; y++) for (let x = 1; x < 63 && !at; x++) if (st.sim.chain(x, y).some(id => a.w(OBJ(id)) === 0x80c5)) at = [x, y];
    expect(at).toBeTruthy();
    const frames = (stage: number) => {
      for (let f = 0; f < 4; f++) {
        const p = { x: at![0] - D4[f][0], y: at![1] - D4[f][1], facing: f };
        if (st.sim.chain(p.x, p.y).length) continue;
        a.setW(0x1a1e, stage);
        const scene = loadViewHeadless(13, { level: 13, x: p.x, y: p.y, facing: f as 0 | 1 | 2 | 3 });
        st.sim.party(p.x, p.y, f);
        attachLive(scene, () => st); scene.view.setPose({ level: 13, x: p.x, y: p.y, facing: f as 0 | 1 | 2 | 3 }); scene.view.refreshLive();
        const r = renderRGBA(scene, 2); writePng(resolve(OUT, `monsterview-boss-stage${stage}.png`), r.rgba, r.width, r.height);
        return paintOrder(scene.view.items).filter(i => i.propType === 'monster').map(i => String(i.frame));
      }
      return null;
    };
    const s4 = frames(4)!, s3 = frames(3)!;
    expect(s4).toBeTruthy();
    const fill = s4.indexOf('fill'), boss = s4.findIndex(f => f.startsWith('m13_'));
    expect(fill).toBeGreaterThanOrEqual(0); expect(boss).toBeGreaterThan(fill);
    expect(s4.slice(fill + 1, boss).every(f => f.startsWith('gfk'))).toBe(true);
    expect(s3.includes('fill')).toBe(false);
  }, 60000);
  it("map 7's wall monster (gfx 0x80B9) two squares ahead is the front-wall piece of its square (+0x22C78 through the package slot front:0:1), not a sprite", () => {
    const st = BcEngine.newGame(w, 1, { map: 7 }), a = st.sim.a;
    const mon = st.sim.chain(7, 5).find(id => a.w(OBJ(id)) === 0x80b9);
    expect(mon).toBeTruthy();
    const scene = loadViewHeadless(7, { level: 7, x: 7, y: 3, facing: 0 });
    st.sim.party(7, 3, 0);
    attachLive(scene, () => st); scene.view.setPose({ level: 7, x: 7, y: 3, facing: 0 }); scene.view.refreshLive();
    const mine = scene.view.items.filter(i => String(i.origin ?? '').includes('0xB9'));
    expect(mine.map(i => [i.kind, i.depth, i.lateral])).toEqual([['front', 1, 0]]);
    expect(scene.view.items.some(i => i.propType === 'monster')).toBe(false);
    // null control: the old placement draws a creature sprite there
    const old = loadViewHeadless(7, { level: 7, x: 7, y: 3, facing: 0 });
    attachLive(old, () => st, { monsters: false }); old.view.setPose({ level: 7, x: 7, y: 3, facing: 0 }); old.view.refreshLive();
    expect(old.view.items.some(i => i.propType === 'monster')).toBe(true);
  }, 60000);
  it('a dying monster (the death routines first redraw) is drawn from the grey bank at its square; without the ghost nothing is there', () => {
    for (let map = 1; map <= 3; map++) {
      const st = BcEngine.newGame(w, 1, { map }), L = MV!.levels[map - 1]!;
      for (let y = 3; y < 61; y++) for (let x = 3; x < 61; x++) {
        const mon = st.sim.chain(x, y).find(id => (st.sim.a.w(OBJ(id)) & 0x8000) !== 0); if (!mon) continue;
        const p = { x: x - 2, y, facing: 1 };
        if (st.sim.chain(p.x, p.y).length) continue;
        st.sim.party(p.x, p.y, 1);
        const a = st.sim.a, S = OBJ(a.w(OBJ(mon) + 0x10));
        const ghost = { x, y, gfx: a.w(OBJ(mon)), hp: 0, b0a: 0, b0b: 4, b0c: a.b(S + 0xc) };
        const scene = loadViewHeadless(map, { level: map, x: p.x, y: p.y, facing: 1 });
        const banks = scene.banks;
        a.setW(OBJ(mon), a.w(OBJ(mon)) & 0x7fff);   // the monster gone from the image, as after the death routine
        const withG = withMonsters([], MV!, st, banks, [ghost]), without = withMonsters([], MV!, st, banks, []);
        a.setW(OBJ(mon), a.w(OBJ(mon)) | 0x8000);
        if (!withG.length) continue;
        expect(withG.every(i => i.bank === STONE_BANK)).toBe(true);
        expect(without.length).toBe(0);
        void L;
        return;
      }
    }
    throw new Error('no case');
  }, 120000);
});
