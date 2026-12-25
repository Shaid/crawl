import { describe, expect, it } from 'vitest';
import vectors from '../vectors/host.json' with { type: 'json' };
import { blockHeader, blockLoaded, loadMapCommand, loadWallsCommand, menuKey, pictureCommand, typedText, yesNoFlags, blockTasks, forwardTasks, type WallBindings } from '../remake/host.ts';
import { BLOCKS, newGlobals, type ScriptMemory } from '../script-mem.ts';

function memory(): ScriptMemory {
  return {
    area: new Uint16Array(0x400), party: new Uint16Array(0x400), temp: new Uint16Array(0x200), script: new Uint8Array(0x1e00),
    globals: newGlobals(), record: new Uint8Array(0x1b2), members: [], host: { setArea() {}, loadWallSet() {} },
  };
}
const area = (m: ScriptMemory, a: number) => m.area[a - BLOCKS.area.first];
const party = (m: ScriptMemory, a: number) => m.party[a - BLOCKS.party.first];

describe('the commands the machine hands out', () => {
  it('loads maps and wall sets as the game does', () => {
    for (const v of vectors.loads) {
      const m = memory();
      m.area[0x4be7 - 0x4b00] = v.both[0];
      m.area[0x4be8 - 0x4b00] = v.both[1];
      m.party[0x7ec9 - 0x7c00] = 0xff;
      m.area[0x4bc5 - 0x4b00] = 0x1234;
      const walls: WallBindings = [1, 2, 3];
      if (v.map) {
        const block = loadMapCommand(m, v.args[0]);
        expect(block === null ? [] : [['map', block]]).toEqual(v.calls);
      } else {
        expect(loadWallsCommand(m, walls, v.args).map((c) => ['walls', ...c])).toEqual(v.calls);
      }
      expect([area(m, 0x4bc5), party(m, 0x7ec9)]).toEqual([v.mapWord, v.block]);
      // the game clears a slot's two words to 0xFFFF
      for (let i = 0; i < 3; i++) expect(walls[i] === null).toBe(v.slots[2 * i] === 0xffff);
    }
  });

  it('answers yes / no and stores typed text', () => {
    for (const v of vectors.yesNo) expect(yesNoFlags(v.key === 'Y').map(Number)).toEqual(v.flags);
    for (const v of vectors.typed) expect(String.fromCharCode(...typedText(v.typed))).toBe(v.stored);
  });

  it('numbers a menu across the screen from 0, Return being the first', () => {
    for (const v of vectors.menus) expect(menuKey(v.options, v.key)).toBe(v.index);
  });

  it('chooses the picture', () => {
    for (const v of vectors.pictures) {
      const m = memory();
      m.party[0x7ee1 - 0x7c00] = v.head;
      const p = pictureCommand(m, v.value);
      const call = !p ? [] : [p.kind === 'head' ? ['head', p.head, p.id] : p.kind === 'big' ? ['big', p.id] : ['load']];
      expect(call).toEqual(v.calls);
    }
  });

  it('clears what a block load clears', () => {
    for (const v of vectors.blockLoad) {
      const m = memory();
      m.area.fill(0x1111);
      m.party.fill(0x1111);
      blockLoaded(m, v.resume === 1);
      const code = [0x8123, 0x8234, 0x8345, 0x8456, 0x8567].flatMap((h) => [0, 2, h & 0xff, h >> 8]);
      expect(Object.values(blockHeader(Uint8Array.from(code)))).toEqual(v.head);
      const want = new Map(v.words.map(([a, value]) => [a, value]));
      for (let a = 0x4b00; a <= 0x4eff; a++) expect(area(m, a)).toBe(want.get(a) ?? 0x1111);
      for (let a = 0x7c00; a <= 0x7fff; a++) expect(party(m, a)).toBe(want.get(a) ?? 0x1111);
    }
  });

  it('runs the scripts in the game order', () => {
    for (const v of vectors.order) {
      const log: string[][] = [];
      let tasks = v.from === 'block' ? blockTasks() : forwardTasks();
      let runs = 0;
      while (tasks.length) {
        const t = tasks.shift()!;
        if (t === 'level') continue;
        if (t === 'move') { log.push(['move']); continue; }
        log.push(['run', t]);
        if (v.restarts.includes(runs++)) {
          if (v.from === 'forward') { log.push(['block']); break; }
          tasks = blockTasks();
        }
      }
      expect(log).toEqual(v.log);
    }
  });

  it('would fail on a wrong order or numbering', () => {
    expect(forwardTasks()).not.toEqual(['move', 'step', 'look']);
    expect(menuKey(['AB', 'CD'], 'C')).not.toBe(2);
    expect(String.fromCharCode(...typedText('abc'))).not.toBe('abc');
  });
});
