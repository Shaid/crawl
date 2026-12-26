/** The wait for an answer: a made-up script stops at function 88, is saved, restored and goes on with the answer. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeLolEngine, type LolState, type LolView } from '../remake/engine';
import { loadAssets } from '../remake/level-data';

const DIR = 'public/assets/landsoflore/dosvga/engine', EXE = 'data/landsoflore/dosvga/MAIN.EXE';

/** an `.INF` of one function: `words` of code after the event mask */
function script(words: number[], text: number[] = []): Uint8Array {
  const chunk = (name: string, body: number[]) => [...Buffer.from(name), 0, 0, body.length >> 8, body.length & 255, ...body, ...(body.length & 1 ? [0] : [])];
  const data = [0xffff, ...words].flatMap(w => [w >> 8, w & 255]);
  const body = [...Buffer.from('EMC2'), ...chunk('ORDR', [...new Array<number>(0x800).fill(255), 0, 0]), ...chunk('DATA', data), ...chunk('TEXT', text)];
  return Uint8Array.from([...Buffer.from('FORM'), 0, 0, body.length >> 8, body.length & 255, ...body]);
}

describe.skipIf(!existsSync(`${DIR}/text.json`) || !existsSync(EXE))('Lands of Lore waiting for an answer', () => {
  it('stops at 88, keeps the place through a save, and goes on with the button chosen', async () => {
    const assets = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(`${DIR}/${p}`, 'utf8')) as T))!;
    // made-up strings: "one", "two"
    const strings = Uint8Array.from([4, 0, 8, 0, ...Buffer.from('one\0two\0')]);
    // two buttons (69), wait (88), then the answer is stored in global 3 (function 46)
    const push = (v: number) => [0x4300 | v], call = (k: number) => [0x4e00 | k], drop = (n: number) => [0x4c00 | n];
    const code = [...push(1), ...push(0), ...push(2), ...call(69), ...drop(3), ...call(88), 0x4200, ...push(3), ...call(46), ...drop(2), 0x4801];
    const world = { exe: readFileSync(EXE), ...assets, text: { ...assets.text, levels: { ...assets.text.levels, 1: strings } } };
    const engine = makeLolEngine(assets.levels, world);
    const s = engine.newGame(world, 1) as LolState;
    while ((engine.view(s) as LolView).box.more || s.held) engine.step(s, [{ kind: 'answer' }]);
    const files = world.levels.find(l => l.level === 1)!;
    const was = files.inf;
    try {
      files.inf = script(code);
      const t = engine.newGame(world, 1) as LolState;
      let v = engine.view(t) as LolView;
      expect(v.box.buttons?.labels.map(l => String.fromCharCode(...l))).toEqual(['one', 'two']);
      const at = t.g.u16(0x7fd0);
      engine.step(t, [{ kind: 'move', dir: 'forward' }]);
      expect(t.g.u16(0x7fd0)).toBe(at);                    // nothing else while it waits
      const saved = engine.save(t);
      for (const answer of [1, 2]) {
        const r = engine.restore(world, saved) as LolState;
        v = engine.view(r) as LolView;
        expect(v.box.waiting).toBe(true);
        engine.step(r, [{ kind: 'answer', button: answer }]);
        expect(r.held).toBeNull();
        expect(r.g.u16(0x8114 + 6)).toBe(answer);
      }
    } finally { files.inf = was; }
  });

  it('runs a timed script with its picture and buttons, through a save, to the chosen button', async () => {
    const assets = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(`${DIR}/${p}`, 'utf8')) as T))!;
    const strings = Uint8Array.from([4, 0, 8, 0, ...Buffer.from('one\0two\0')]);
    // a made-up timed script: open a picture, ask for an answer, flip between two frames until it comes, end
    const cmd = (op: number, args: number[] = [], delay = 0) => [3 + args.length, delay, op, ...args];
    const body = [...cmd(2, [0, 0, 112, 0, 0, 40]), ...cmd(6, [0, 0]), ...cmd(29, [2, 0, 1, 0xffff]), ...cmd(20),
      ...cmd(6, [0, 1], 4), ...cmd(6, [0, 0], 4), ...cmd(21, [0], 1), ...cmd(1, [], 1), 0, 0, 0];
    const words = [10, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...body], avtl = words.flatMap(w => [w & 255, w >> 8]);
    const tim = Uint8Array.from([...Buffer.from('FORM'), 0, 0, 0, 0, ...Buffer.from('AVFSAVTL'), 0, 0, avtl.length >> 8, avtl.length & 255, ...avtl,
      ...Buffer.from('TEXT'), 0, 0, 0, 6, 2, 0, ...Buffer.from('art\0')]);
    const push = (v: number) => [0x4300 | v], call = (k: number) => [0x4e00 | k], drop = (n: number) => [0x4c00 | n];
    const code = [...push(0), ...push(0), ...call(78), ...drop(2), ...push(1), ...push(0), ...call(79), ...drop(2), 0x4200, ...push(3), ...call(46), ...drop(2), 0x4801];
    const world = { exe: readFileSync(EXE), ...assets, text: { ...assets.text, levels: { ...assets.text.levels, 1: strings } }, tims: { 'T.TIM': tim } };
    const engine = makeLolEngine(assets.levels, world);
    const s = engine.newGame(world, 1) as LolState;
    while ((engine.view(s) as LolView).box.more || s.held) engine.step(s, [{ kind: 'answer' }]);
    const files = world.levels.find(l => l.level === 1)!;
    const was = files.inf;
    try {
      files.inf = script(code, [0, 2, ...Buffer.from('t\0')]);
      const t = engine.newGame(world, 1) as LolState;
      let v = engine.view(t) as LolView;
      expect(t.held?.tim).toEqual({ slot: 0, loop: true });
      expect(v.box.buttons?.labels.map(l => String.fromCharCode(...l))).toEqual(['one', 'two']);
      expect(v.pictures).toEqual([{ name: 'ART.WSA', frame: 0, x: 112, y: 0, clear: false }]);
      const frames = new Set<number>();
      for (let i = 0; i < 12; i++) { engine.step(t, []); frames.add((engine.view(t) as LolView).pictures[0]!.frame); }
      expect([...frames].sort()).toEqual([0, 1]);
      expect(t.held?.tim).toBeDefined();                   // it waits for the answer however long
      const saved = engine.save(t);
      for (const answer of [1, 2]) {
        const r = engine.restore(world, saved) as LolState;
        v = engine.view(r) as LolView;
        expect(v.box.waiting).toBe(true);
        engine.step(r, [{ kind: 'answer', button: answer }]);
        for (let i = 0; i < 20 && r.held; i++) engine.step(r, []);
        expect(r.held).toBeNull();
        expect(r.g.u16(0x8114 + 6)).toBe(answer);
      }
    } finally { files.inf = was; }
  });
});
