/**
 * The host's object and event behaviour on made-up bytecode (no data), and, when the user's files are present,
 * the shipped level files loaded and written back by the game's own restore handlers.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SopClassData } from '../../aesop/vm.ts';
import { decodeClassJson } from '../../aesop/vm.ts';
import { OPS } from './disasm.ts';
import { Host, START_OBJECT } from './host.ts';
import { ResFile } from './res.ts';

const op = (name: string): number => OPS.indexOf(name);
const w = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];

/** the program: create -> loop { dispatch_event }; message 5 adds its parameter to a static and ends */
function toy(): SopClassData {
  const code: number[] = new Array(14).fill(0);
  const h0 = code.length;
  code.push(...w(2),
    op('RCRS'), ...w(0), op('PUSH'), op('INTC'), ...w(START_OBJECT), op('PUSH'), op('SHTC'), 5, op('PUSH'), op('SHTC'), 40,
    op('PUSH'), op('SHTC'), 7, op('CALL'), 4); // notify(2000, 5, 40, 7)
  const loop = code.length;
  code.push(op('RCRS'), ...w(4), op('CALL'), 0, op('BRA'), ...w(loop));
  const h5 = code.length;
  code.push(...w(2), op('LSW'), ...w(0), op('PUSH'), op('LAD'), ...w(0), op('ADD'), op('SSW'), ...w(0), op('END'));
  return {
    number: 1, name: 'start', staticSize: 2, parent: -1, code: Uint8Array.from(code),
    handlers: new Map([[0, h0], [5, h5]]), exportedVars: new Map(), externs: new Map(),
    runtimeFns: new Map([[0, 'notify'], [4, 'dispatch_event']]),
  };
}
const total = (h: Host): number => h.sys.staticsOf(START_OBJECT)![0]!;

describe('host', () => {
  it('waits in the main loop, delivers, and goes on after a save', () => {
    const h = new Host([toy()]);
    h.boot();
    expect(h.run()).toBe(true);
    h.events.post(0, 40, 7);
    h.events.post(0, 40, 8); // nobody asked for 8
    h.run();
    h.run();
    expect(total(h)).toBe(7);

    const saved = structuredClone({ vm: h.sys.vm.snapshot(), events: h.events.s, statics: h.sys.staticsOf(START_OBJECT)!.slice() });
    const again = new Host([toy()]);
    again.sys.allocAt(START_OBJECT, 1);
    again.sys.staticsOf(START_OBJECT)!.set(saved.statics);
    again.events.s = saved.events;
    again.sys.vm.load(saved.vm);
    again.events.post(0, 40, 7);
    again.run();
    expect(total(again)).toBe(14);
    expect(again.missing.size).toBe(0);
  });
});

const DATA = 'data/eotb3/dosvga';
describe.skipIf(!existsSync(`${DATA}/EYE.RES`))('host on the shipped level files', () => {
  it('starts the game up to its main menu, which waits for the player', () => {
    const classes = ResFile.load(`${DATA}/EYE.RES`).classes().map(c => decodeClassJson({ ...c, code: Buffer.from(c.code).toString('base64') }));
    const first = new Host(classes);
    first.boot();
    expect(first.run(20_000_000)).toBe(true);
    expect(first.launched).not.toBeNull(); // the introduction is another program
    const h = new Host(classes);
    first.memory.forEach((v, k) => h.memory.set(k, v));
    h.boot();
    expect(h.run(20_000_000)).toBe(true);
    expect(h.launched).toBeNull();
    const top = h.sys.vm.frames.at(-1)!;
    expect(top.native === undefined && top.cls.name).toBe('main menu');
    expect(Object.values(h.events.s.lists).flat().length).toBeGreaterThan(0);
    // drawing and sound are the next round's work
    expect(h.missing.has('draw_bitmap')).toBe(true);
    for (const name of ['create_program', 'notify', 'dispatch_event', 'peekmem', 'pokemem', 'launch']) expect(h.missing.has(name)).toBe(false);
  });

  it('loads each level file, runs the restore handlers and writes the same objects back', () => {
    const classes = ResFile.load(`${DATA}/EYE.RES`).classes().map(c => decodeClassJson({ ...c, code: Buffer.from(c.code).toString('base64') }));
    const dir = `${DATA}/SAVEGAME`;
    const files = readdirSync(dir).filter(f => /^(LVL\d\d(_00)?|ITEMS(_00)?)\.(TMP|BIN)$/i.test(f));
    const h = new Host(classes);
    for (const f of files) h.disk.set(f.toUpperCase(), new Uint8Array(readFileSync(`${dir}/${f}`)));
    const live = (from: number, to: number): number[] => {
      const out: number[] = [];
      for (let i = from; i <= to; i++) if (h.sys.classOf(i) !== -1) out.push(i);
      return out;
    };
    const inFile = (name: string): number => {
      const b = h.disk.get(name)!;
      let n = 0;
      for (let p = 1; p + 8 <= b.length;) {
        const v = new DataView(b.buffer, b.byteOffset + p, 8);
        if (v.getInt32(2, true) !== -1) n++;
        p += 8 + v.getUint16(6, true);
      }
      return n;
    };
    h.load('ITEMS.TMP', 0, 999, 0);
    expect(h.run(50_000_000)).toBe(true);
    expect(h.sys.vm.frames.length).toBe(0);
    expect(live(0, 999).length).toBe(inFile('ITEMS.TMP'));
    for (let level = 1; level <= 14; level++) {
      const name = `LVL${String(level).padStart(2, '0')}.TMP`;
      const want = inFile(name);
      h.load(name, 1000, 1999, 1);
      expect(h.run(50_000_000)).toBe(true);
      expect([level, h.sys.vm.frames.length, live(1000, 1999).length]).toEqual([level, 0, want]);
      h.save('OUT', 1000, 1999);
      expect(inFile('OUT')).toBe(want);
    }
    // what the restore handlers asked for that the host does not have yet
    console.log('runtime calls without an implementation:', Object.fromEntries(h.missing));
  });
});
